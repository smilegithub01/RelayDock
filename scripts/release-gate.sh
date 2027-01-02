#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077

# release.sh sources these helpers so both phases see exactly the same assignments.
load_release_env() {
  if [[ -n ${RELAYDOCK_ENV_FILE:-} ]]; then
    [[ -f $RELAYDOCK_ENV_FILE && -r $RELAYDOCK_ENV_FILE ]] || return 1
    set -a
    # shellcheck source=/dev/null
    source "$RELAYDOCK_ENV_FILE" >/dev/null 2>&1 || return 1
    set +a
  fi
  export -n RELAYDOCK_TOKEN RELAYDOCK_WEBHOOK_URL RELAYDOCK_GATE_PUSH_ENDPOINT
}

release_gate() (
  export RELAYDOCK_TOKEN RELAYDOCK_GATE_PUSH_ENDPOINT
  TSX_DISABLE_CACHE=1 node --import tsx scripts/release-gate.mjs "$@"
)

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  [[ $# == 1 && ( $1 == pre || $1 == post ) ]] || { echo 'Usage: scripts/release-gate.sh pre|post' >&2; exit 2; }
  load_release_env || release_gate "$1" env-error
  release_gate "$1"
fi
