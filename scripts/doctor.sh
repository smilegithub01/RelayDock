#!/usr/bin/env bash
set +x
set -euo pipefail

fail() { printf '[FAIL] %s\n' "$*" >&2; exit 1; }
[[ $# == 0 || ( $# == 1 && $1 == --installed ) ]] || fail 'Usage: scripts/doctor.sh [--installed]'
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." || fail 'Run from a RelayDock checkout.'
command -v node >/dev/null || fail 'Install Node.js 24 LTS and check PATH.'
[[ -d node_modules/tsx ]] || fail 'Use Node.js 24 LTS and the pnpm version in package.json, then run pnpm install --frozen-lockfile.'

# Match the working directory used to resolve relative paths at startup.
if [[ $# == 0 ]]; then
  cd apps/server
  exec node --conditions=development --import tsx src/doctor.ts
fi

file=$HOME/.config/relaydock/.env
[[ -r $file ]] || fail 'Check read access to ~/.config/relaydock/.env or run scripts/install.sh first.'
exec node --env-file="$file" --conditions=development --import tsx apps/server/src/doctor.ts --installed
