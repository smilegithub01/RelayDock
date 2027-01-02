#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077

fail() { printf 'Release stopped: %s\n' "$*" >&2; exit 1; }
[[ $# == 0 || ( $# == 1 && $1 == --dry-run ) ]] || fail 'Usage: scripts/release.sh [--dry-run]'
dry_run=${1:-}
root=$(pwd -P)
[[ $(git rev-parse --show-toplevel) == "$root" && -f apps/server/src/config.ts ]] || fail 'Run from the RelayDock repository root.'
if [[ -n ${RELAYDOCK_ENV_FILE:-} ]]; then
  set -a
  # Trusted shell assignments only. Keep diagnostics and values out of the release log.
  # shellcheck source=/dev/null
  source "$RELAYDOCK_ENV_FILE" >/dev/null 2>&1 || fail 'Cannot load RELAYDOCK_ENV_FILE.'
  set +a
fi
# Export each secret only to the process that needs it.
export -n RELAYDOCK_TOKEN RELAYDOCK_WEBHOOK_URL
for tool in node pnpm curl ss flock nohup; do
  command -v "$tool" >/dev/null || fail "Missing $tool."
done
[[ -d /proc/self && -x apps/web/node_modules/.bin/vite ]] || fail 'Requires Linux and installed workspace dependencies.'
branch=$(git symbolic-ref -q --short HEAD) || fail 'Detached HEAD.'
commit=$(git rev-parse HEAD)
changes=$(git --no-optional-locks status --porcelain)
# Resolve ports and validate config exactly as the server will, even before the first build.
ports=$(export RELAYDOCK_TOKEN
TSX_DISABLE_CACHE=1 node --import tsx --input-type=module 2>/dev/null <<'NODE'
import { startupEnv } from './apps/server/src/config.ts'
const env = startupEnv()
console.log(Number(env.RELAYDOCK_PORT), Number(env.RELAYDOCK_WEB_PORT))
NODE
) || fail 'Invalid server configuration. Run pnpm run doctor.'
read -r api web <<< "$ports"
export RELAYDOCK_PORT=$api RELAYDOCK_WEB_PORT=$web
preview=(preview --host 127.0.0.1 --port "$web" --strictPort)
if [[ -n ${RELAYDOCK_VITE_CONFIG:-} ]]; then
  [[ $RELAYDOCK_VITE_CONFIG == /* && -r $RELAYDOCK_VITE_CONFIG && -f $RELAYDOCK_VITE_CONFIG ]] ||
    fail 'RELAYDOCK_VITE_CONFIG must be a readable absolute file path.'
  preview+=(--config "$RELAYDOCK_VITE_CONFIG")
fi
timeout=${RELAYDOCK_TIMEOUT:-30}
[[ $timeout =~ ^[1-9][0-9]{0,4}$ ]] || fail 'RELAYDOCK_TIMEOUT must be 1–99999 seconds.'
state=${RELAYDOCK_STATE_DIR:-$HOME/.local/state/relaydock}
server_log=${RELAYDOCK_SERVER_LOG:-$state/server.log}
web_log=${RELAYDOCK_WEB_LOG:-$state/web.log}

echo "1. Preflight: $branch @ $commit, node/pnpm available, config valid."
if [[ -n $changes ]]; then
  [[ -n $dry_run ]] || fail 'Working tree is dirty.'
  echo '   Working tree dirty: a real release would stop here.'
else
  echo '   Working tree clean.'
fi
if [[ -n $dry_run ]]; then
  cat <<PLAN
2. Verify listeners on server :$api and web :$web in this checkout. TERM only matching Node processes and wait up to ${timeout}s for exit. Leave cloudflared alone.
3. Run pnpm build only after both ports are free.
4. Start node apps/server/dist/index.js and Vite preview on 127.0.0.1. Record logs and PIDs.
5. Check web / = 200 and server /api/overview = 200 or 401 without credentials (timeout ${timeout}s).
6. Print result, read the tunnel log, save and print the confirmed URL, optionally POST the webhook.
Dry run complete. No services, builds, files or notifications changed.
PLAN
  exit 0
fi

# Lock this checkout even if two callers choose different state directories.
exec 9< .
flock -n 9 || fail 'Another release is in progress.'
mkdir -p -- "$state" "$(dirname -- "$server_log")" "$(dirname -- "$web_log")"
touch -- "$server_log" "$web_log"

# PID files are informational. Refuse hidden, ambiguous or unrelated listeners.
listener() {
  local role=$1 port=$2 row pid cwd entry
  local -a args
  row=$(ss -H -ltnp "sport = :$port") || fail "Cannot inspect :$port."
  [[ -n $row ]] || return 0
  [[ $row != *$'\n'* && $row != *pid=*pid=* && $row =~ pid=([0-9]+), ]] || fail "Unknown listeners on :$port."
  pid=${BASH_REMATCH[1]}
  [[ $(readlink "/proc/$pid/exe") == */node ]] || fail "Non-Node listener on :$port."
  cwd=$(readlink "/proc/$pid/cwd") || fail "Cannot verify PID $pid."
  mapfile -d '' -t args < "/proc/$pid/cmdline"
  entry=${args[1]:-}
  [[ $entry == /* ]] || entry=$cwd/$entry
  if [[ $role == server ]]; then
    [[ ( $cwd == "$root" || $cwd == "$root/apps/server" ) && $entry -ef apps/server/dist/index.js ]] ||
      fail "Not this checkout's server on :$port."
  else
    [[ $cwd == "$root/apps/web" && $entry -ef apps/web/node_modules/vite/bin/vite.js && ${args[2]:-} == preview ]] ||
      fail "Not this checkout's Vite preview on :$port."
  fi
  echo "$pid"
}

stop_listener() {
  local role=$1 port=$2 pid=$3 current
  [[ -n $pid ]] || return 0
  current=$(listener "$role" "$port")
  [[ $current == "$pid" ]] || fail "Listener changed on :$port."
  kill -TERM "$pid" || fail "Cannot stop $role."
}

echo "2. Verify and stop server :$api and web :$web."
old_server=$(listener server "$api")
old_web=$(listener web "$web")
stop_listener server "$api" "$old_server"
stop_listener web "$web" "$old_web"
deadline=$((SECONDS + timeout))
for pid in "$old_server" "$old_web"; do
  [[ -n $pid ]] || continue
  while [[ -e /proc/$pid/exe ]]; do
    (( SECONDS < deadline )) || fail "PID $pid did not stop. Build cancelled."
    sleep 0.2
  done
done
remaining=$(ss -H -ltn "sport = :$api or sport = :$web")
[[ -z $remaining ]] || fail 'Ports still in use. Build cancelled.'
rm -f -- "$state/server.pid" "$state/web.pid"

echo '3. Run pnpm build.'
pnpm build
echo '4. Start server and Vite preview.'
( export RELAYDOCK_TOKEN; exec nohup node apps/server/dist/index.js ) 9<&- </dev/null >>"$server_log" 2>&1 &
server_pid=$!
( cd apps/web && exec nohup ./node_modules/.bin/vite "${preview[@]}" ) 9<&- </dev/null >>"$web_log" 2>&1 &
web_pid=$!
echo "$server_pid" > "$state/server.pid"
echo "$web_pid" > "$state/web.pid"

status() {
  curl -q --noproxy '*' --max-time 1 -so /dev/null -w '%{http_code}' "http://127.0.0.1:$1$2" || true
}
echo '5. Check unauthenticated HTTP status.'
deadline=$((SECONDS + timeout))
while (( SECONDS < deadline )); do
  [[ -e /proc/$server_pid/exe && -e /proc/$web_pid/exe ]] || break
  api_code=$(status "$api" /api/overview)
  web_code=$(status "$web" /)
  if [[ $web_code == 200 && ( $api_code == 200 || $api_code == 401 ) &&
        $(listener server "$api") == "$server_pid" && $(listener web "$web") == "$web_pid" ]]; then
    echo "6. Released $commit. Server :$api HTTP $api_code, web :$web HTTP $web_code."
    export RELAYDOCK_WEBHOOK_URL
    node scripts/tunnel-url.mjs "$commit"
    exit 0
  fi
  sleep 0.3
done
fail "Health check failed. Inspect log tails: $server_log and $web_log"
