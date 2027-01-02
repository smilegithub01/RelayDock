#!/usr/bin/env bash
set +x
set -euo pipefail

fail() { printf 'Install stopped: %s\n' "$*" >&2; exit 1; }
[[ $# == 0 || ( $# == 1 && $1 == --dry-run ) ]] || fail 'Usage: scripts/install.sh [--dry-run]'
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." || fail 'Check that the checkout is accessible.'
[[ -f pnpm-lock.yaml && -f apps/server/src/index.ts ]] || fail 'Use a complete RelayDock checkout.'
[[ ${HOME:-} == /* ]] || fail 'Set HOME to your absolute home directory.'
config_dir=$HOME/.config/relaydock
env_file=$config_dir/.env

# Keep inherited credentials out of dependency scripts and the web build.
unset RELAYDOCK_TOKEN
command -v node >/dev/null || fail 'Install Node.js 24 LTS and rerun scripts/install.sh.'
node -e '
  const [major, minor] = process.versions.node.split(".").map(Number)
  if (!(major >= 24 || (major === 22 && minor >= 13))) process.exit(1)
' || fail 'Use Node.js 22.13+ on the 22.x line, or Node.js 24 or newer.'
required=$(node -p 'require("./package.json").packageManager.split("@")[1]')
version=$(pnpm --version 2>/dev/null) || fail "Install pnpm with npm install -g pnpm@$required and check PATH."
[[ $version == "$required" ]] || fail "Expected pnpm $required. Run npm install -g pnpm@$required and retry."
printf 'Node %s, pnpm %s\n' "$(node --version)" "$version"

if [[ ${1:-} == --dry-run ]]; then
  printf '%s\n' 'Dry run. No install, build, configuration changes or service startup.' \
    '1. pnpm install --frozen-lockfile' '2. pnpm build' \
    '3. Create or reuse the private token in ~/.config/relaydock/.env' \
    '4. Print the start command and local URL (default http://127.0.0.1:8787).'
  exit 0
fi

pnpm install --frozen-lockfile || fail 'Check registry access and the lockfile, then rerun scripts/install.sh.'
pnpm build || fail 'Fix the build errors above, then rerun scripts/install.sh.'

umask 077
mkdir -p -- "$config_dir" || fail 'Check write access to ~/.config/relaydock.'
[[ -O $config_dir && ! -L $config_dir ]] || fail 'Use a private directory you own at ~/.config/relaydock.'
if [[ -e $env_file || -L $env_file ]]; then
  [[ -f $env_file && -O $env_file && ! -L $env_file ]] || fail 'Use a regular .env file you own in ~/.config/relaydock.'
  chmod 600 "$env_file" || fail 'Restrict ~/.config/relaydock/.env to its owner.'
  echo 'Keeping existing ~/.config/relaydock/.env'
else
  node -e '
    const token = require("node:crypto").randomBytes(32).toString("hex")
    require("node:fs").writeFileSync(process.argv[1], "RELAYDOCK_TOKEN=" + token + "\n", { flag: "wx", mode: 0o600 })
  ' "$env_file" || fail 'Check permissions on ~/.config/relaydock and rerun scripts/install.sh.'
  echo 'Created ~/.config/relaydock/.env'
fi

port=$(node --env-file="$env_file" --input-type=module -e '
  import { startupEnv } from "./apps/server/dist/config.js"
  const env = startupEnv()
  if (!env.RELAYDOCK_TOKEN) process.exit(1)
  console.log(Number(env.RELAYDOCK_PORT))
') || fail 'Check RELAYDOCK_TOKEN in ~/.config/relaydock/.env and run pnpm run doctor to diagnose configuration errors.'

echo "From the checkout root, run"
echo "  node --env-file=\"\$HOME/.config/relaydock/.env\" apps/server/dist/index.js --serve-web"
printf 'Open http://127.0.0.1:%s and enter the token from ~/.config/relaydock/.env on a trusted device.\n' "$port"
echo 'With no executor enabled, all tasks are simulated (Demo). See README.md before enabling a CLI or sharing access.'
