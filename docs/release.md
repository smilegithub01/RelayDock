# Release from a checkout

On Linux with Bash, `ss`, `flock`, `nohup` and curl, install the locked dependencies first. From a clean repository root, select the branch and commit you intend to run. **Match the ports and data directory of the running instance.** A release interrupts active work.

```bash
scripts/release.sh --dry-run
scripts/release.sh
```

The dry run prints the plan without changing services. A release requires `RELAYDOCK_TOKEN`. It verifies both listeners belong to this checkout, backs up the server, web and shared protocol builds under the state directory, then sends SIGTERM and waits for exit before running `pnpm build`. An unknown listener or shutdown timeout cancels the build. The script starts the server and Vite preview on loopback and records their PIDs.

Use the [server configuration](configuration.md#server-settings) for `RELAYDOCK_PORT` (8787), `RELAYDOCK_WEB_PORT` (4173) and `RELAYDOCK_DATA_DIR` (default `~/.local/share/relaydock`). Supply secrets through the environment or set `RELAYDOCK_ENV_FILE` to a trusted, private Bash file outside the repository. Both commands source that file, so use assignments only. Its values override inherited variables.

| Release variable | Default or behavior |
| --- | --- |
| `RELAYDOCK_TIMEOUT` | 30 seconds each for shutdown and health checks. |
| `RELAYDOCK_STATE_DIR` | `~/.local/state/relaydock` for `server.pid`, `web.pid` and logs. |
| `RELAYDOCK_SERVER_LOG`, `RELAYDOCK_WEB_LOG` | Append to `server.log` and `web.log` in the state directory. |
| `RELAYDOCK_VITE_CONFIG` | Optional absolute path to an existing private Vite preview config. Keep its API proxy aligned with the server port. |
| `RELAYDOCK_TUNNEL_LOG` | Read the current quick tunnel from `/tmp/relaydock-tunnel.log`. The script never manages cloudflared. |
| `RELAYDOCK_TUNNEL_URL_FILE` | Save the confirmed HTTPS URL to `~/.config/relaydock/tunnel-url` and print it. An unconfirmed tunnel emits a warning and leaves any previous file untouched. |
| `RELAYDOCK_WEBHOOK_URL` | Optional trusted endpoint. After a confirmed URL, POST JSON with `domain` (hostname), `commit` (Git SHA) and `time` (UTC). Delivery failures warn and the release still succeeds. |

## Release gates

Run `scripts/release-gate.sh pre` or `scripts/release-gate.sh post` from the checkout to inspect either phase independently. Each assertion prints PASS, FAIL or SKIP with a reason. The final line is JSON with the phase, branch, commit and counts. Any failure exits nonzero.

- **Pre** runs before shutdown. It checks the working tree, private files and requested executor switches. If a tunnel URL file exists, list its exact hostname in a literal Vite `preview.allowedHosts` array (or the inherited `server.allowedHosts`). A wildcard fails this check. Without a URL file the gate reports a tunnel skip.
- **Post** runs after startup health checks. It verifies web access, anonymous API rejection, authenticated overview, expected real executors, VAPID configuration, viewport and safe-area CSS. It compares the served main JS filename with the local build and repeats the public checks through the configured tunnel. Credentials stay on the loopback API.
- A build, startup or post failure restores the saved builds, restarts previously running services, reports recovery status and exits nonzero. The backup directory ends with the attempted commit. Rollback uses the current release environment and leaves application data and Git history untouched.

| Gate variable | Behavior |
| --- | --- |
| `RELAYDOCK_GATE_REQUIRE_ENV=1` | Require a readable `RELAYDOCK_ENV_FILE`. Set this in the calling environment to detect an omitted file. |
| `RELAYDOCK_GATE_EXPECT_EXECUTORS` | Comma-separated names such as `codex,antigravity,opencode`. Each corresponding environment switch must be `1` and the running hub must report it enabled in real mode. |
| `RELAYDOCK_GATE_TEST_PUSH=1` | Opt in to one test after the other checks pass. Set `RELAYDOCK_GATE_PUSH_ENDPOINT` privately to an existing subscription endpoint. By default the gate only reads `/api/push/config` and checks the configured or default VAPID subject. |

## Development

Run the workspace checks from the repository root.

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

The CLI tests use [local fixtures](../apps/server/test/fixtures) and require no provider credentials.

## Contributing

See [CONTRIBUTING.md](../CONTRIBUTING.md) for local setup, test expectations and the pull request workflow. The [engineering guide](../AGENTS.md) covers implementation conventions. Please follow the [Code of Conduct](../CODE_OF_CONDUCT.md).

### Automatic pull requests

On pushes to `feat/**`, [GitHub Actions](../.github/workflows/auto-pr.yml) checks for an open PR from the same branch. If none exists, it opens one against `main` using the latest commit subject and a fixed review notice. Pushes to `main` do not trigger it. The workflow never approves or merges PRs. A human must approve the merge.

The workflow uses the built-in `GITHUB_TOKEN` with `contents: read` and `pull-requests: write`. Repository and organization policies must allow GitHub Actions to create pull requests. Check **Settings → Actions → General → Workflow permissions** if GitHub rejects creation.
