#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077

fail() { printf 'Release stopped: %s\n' "$*" >&2; exit 1; }
[[ $# == 0 || ( $# == 1 && $1 == --dry-run ) ]] || fail 'Usage: scripts/release.sh [--dry-run]'
dry_run=${1:-}
root=$(pwd -P)
[[ $(git rev-parse --show-toplevel) == "$root" && -f apps/server/src/config.ts ]] || fail 'Run from the RelayDock repository root.'
source scripts/release-gate.sh
load_release_env || release_gate pre env-error
for tool in node pnpm curl ss flock nohup; do
  command -v "$tool" >/dev/null || fail "Missing $tool."
done
[[ -d /proc/self && -x apps/web/node_modules/.bin/vite ]] || fail 'Requires Linux and installed workspace dependencies.'
if [[ -z $dry_run ]]; then
  # Lock this checkout even if two callers choose different state directories.
  exec 9< .
  flock -n 9 || fail 'Another release is in progress.'
  echo '1. Run release gate pre.'
  release_gate pre || fail 'Pre gate failed. Existing services untouched.'
  [[ -n ${RELAYDOCK_TOKEN:-} ]] || fail 'Post gate requires RELAYDOCK_TOKEN. Existing services untouched.'
fi
branch=$(git symbolic-ref -q --short HEAD) || fail 'Detached HEAD.'
commit=$(git rev-parse HEAD)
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

if [[ -n $dry_run ]]; then
  if [[ -n $(git --no-optional-locks status --porcelain) ]]; then
    echo 'Working tree dirty: a real release would stop here.'
  fi
  cat <<PLAN
1. Run release gate pre for $branch @ $commit. On failure leave services untouched.
2. Verify listeners on server :$api and web :$web in this checkout. Back up server, web and protocol dist under $state. Leave cloudflared alone.
3. TERM only matching Node processes, wait up to ${timeout}s for exit and run pnpm build once ports are free.
4. Start node apps/server/dist/index.js and Vite preview on 127.0.0.1. Record logs and PIDs.
5. Check HTTP health (timeout ${timeout}s), then run release gate post. On failure restore dist and restart the previous release.
6. On success save and print the confirmed tunnel URL and optionally POST the webhook.
Dry run complete. No services, builds, files or notifications changed.
PLAN
  exit 0
fi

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

wait_for_shutdown() {
  local deadline=$((SECONDS + timeout)) pid remaining
  for pid in "$@"; do
    [[ -n $pid ]] || continue
    while [[ -e /proc/$pid/exe ]]; do
      (( SECONDS < deadline )) || fail "PID $pid did not stop."
      sleep 0.2
    done
  done
  remaining=$(ss -H -ltn "sport = :$api or sport = :$web")
  [[ -z $remaining ]] || fail 'Ports still in use.'
  rm -f -- "$state/server.pid" "$state/web.pid"
}

start_services() {
  ( export RELAYDOCK_TOKEN; exec nohup node apps/server/dist/index.js ) 9<&- </dev/null >>"$server_log" 2>&1 &
  server_pid=$!
  ( cd apps/web && exec nohup ./node_modules/.bin/vite "${preview[@]}" ) 9<&- </dev/null >>"$web_log" 2>&1 &
  web_pid=$!
  echo "$server_pid" > "$state/server.pid"
  echo "$web_pid" > "$state/web.pid"
}

status() {
  curl -q --noproxy '*' --max-time 1 -so /dev/null -w '%{http_code}' "http://127.0.0.1:$1$2" || true
}

health() {
  local deadline=$((SECONDS + timeout))
  while (( SECONDS < deadline )); do
    [[ -e /proc/$server_pid/exe && -e /proc/$web_pid/exe ]] || break
    api_code=$(status "$api" /api/overview)
    web_code=$(status "$web" /)
    if [[ $web_code == 200 && ( $api_code == 200 || $api_code == 401 ) &&
          $(listener server "$api") == "$server_pid" && $(listener web "$web") == "$web_pid" ]]; then
      return 0
    fi
    sleep 0.3
  done
  fail "Health check failed. Inspect log tails: $server_log and $web_log"
}

rollback() {
  local pid dir
  echo 'Release failed. Rolling back.' >&2
  # A failed start may not have bound its ports. Only terminate our own children.
  for pid in "$server_pid" "$web_pid"; do
    if [[ -n $pid && -e /proc/$pid/exe && $(awk '/^PPid:/ {print $2}' "/proc/$pid/status") == "$$" ]]; then
      kill -TERM "$pid" || [[ ! -e /proc/$pid/exe ]]
    fi
  done
  wait_for_shutdown "$server_pid" "$web_pid"
  for dir in "${outputs[@]}"; do
    rm -rf -- "$dir"
    if [[ -d $backup/$dir ]]; then cp -a -- "$backup/$dir" "$dir"; fi
  done
  if [[ -n $old_server || -n $old_web ]]; then
    start_services
    health
    echo "Rollback succeeded. Restored dist and restarted previous services. Server HTTP $api_code, web HTTP $web_code." >&2
  else
    echo 'Rollback restored previous build state. No previous services to restart.' >&2
  fi
}

release_failed() {
  local result=$?
  trap - EXIT
  # A failed restore must stop immediately, report its own failure and leave
  # the original release error visible to the caller.
  set +e
  ( set -e; rollback )
  if (( $? != 0 )); then echo "Rollback FAILED. Backup retained at $backup" >&2; fi
  exit "$result"
}

echo "2. Verify server :$api and web :$web and back up existing dist."
old_server=$(listener server "$api")
old_web=$(listener web "$web")
if [[ -n $old_server || -n $old_web ]]; then
  [[ -f apps/server/dist/index.js && -f apps/web/dist/index.html && -f packages/protocol/dist/index.js ]] ||
    fail 'Cannot back up a complete running build.'
fi
# The server imports the built protocol at runtime. Restore all three together.
outputs=(apps/server/dist apps/web/dist packages/protocol/dist)
backup=$(mktemp -d "$state/backup.XXXXXXXX-$commit")
for dir in "${outputs[@]}"; do
  if [[ -d $dir ]]; then cp -a --parents -- "$dir" "$backup"; fi
done
echo "Backup: $backup"
echo '3. Stop services and build.'
stop_listener server "$api" "$old_server"
stop_listener web "$web" "$old_web"
wait_for_shutdown "$old_server" "$old_web"
server_pid=
web_pid=
trap release_failed EXIT
pnpm build
echo '4. Start server and Vite preview.'
start_services
echo '5. Check HTTP health and run release gate post.'
health
release_gate post || fail 'Post gate failed.'
trap - EXIT

echo "6. Released $commit. Server :$api HTTP $api_code, web :$web HTTP $web_code."
export RELAYDOCK_WEBHOOK_URL
node scripts/tunnel-url.mjs "$commit"
