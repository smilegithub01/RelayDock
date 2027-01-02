# Configuration

[Installation](#installation-details) · [First task](#first-task) · [Executors](#executors) · [Server settings](#server-settings) · [Models](#model-selection) · [Security](#security) · [Notifications](#mobile-approval-notifications) · [Architecture](#architecture)

Follow the [quick start](../README.md#quick-start) to use Docker or the installer. For a local trial with simulated tasks, see [manual development](#manual-development).

## Installation details

### Docker

Keep the [quick start](../README.md#quick-start) shell open for subsequent Compose commands. Compose requires the token at runtime and publishes only on loopback. The container runs as `node` and keeps state and workspaces in the `relaydock-data` volume under `/data`. Stop with `docker compose down` to retain that volume. Docker administrators can inspect container environment variables.

Host CLIs and logins are unavailable inside the container. For real tasks, extend the image with Git and the CLI, provide its login at runtime and set the executor switch in Compose. Keep credentials out of image layers.

### One-click installer

Use Node.js 22.13+ on the 22.x line or Node.js 24+ and [pnpm 12.31.0](../package.json) (`npm install -g pnpm@12.31.0`). Use a dedicated account or point [local history](api.md#local-history) at test data first.

The [installer](../scripts/install.sh) checks versions, installs locked dependencies, builds the workspaces and creates or reuses `~/.config/relaydock/.env`. Preview with `scripts/install.sh --dry-run`. After installation, check the configuration and use the printed start command.

```bash
scripts/doctor.sh --installed
node --env-file="$HOME/.config/relaydock/.env" apps/server/dist/index.js --serve-web
```

The dashboard and API share `RELAYDOCK_PORT` on loopback. Open the printed URL and enter the value after `RELAYDOCK_TOKEN=`. Exported variables take precedence over the file. Press **Ctrl+C** to stop. To enable a signed-in CLI, set its switch in the private file and start the server again.

### First-run doctor

After installing dependencies, run [`scripts/doctor.sh`](../scripts/doctor.sh) or `pnpm run doctor` before startup. The shorter `pnpm doctor` runs pnpm's own diagnostics. Add `--installed` to the script to load the installer's private file. For [manual development](#manual-development), the default check uses the shell and `relaydock.config.json`.

The check stays offline and leaves configuration untouched. It checks Node and pnpm versions, API and preview ports on loopback, token presence, executable paths and write permissions on the data and workspace directories or their nearest existing parents. It shows configured models and manual login checks. It never launches an executor or verifies a provider session.

| Exit | What to do |
| --- | --- |
| `0` | Checks passed. Disabled executors (`OFF`) are optional. |
| `2` | Local development has no token. Set `RELAYDOCK_TOKEN` before sharing access. |
| `1` | Follow each `FAIL` suggestion and rerun. Installed mode requires a token. A running server can already occupy the ports. |

### Manual development

Use the same Node.js and pnpm versions as the installer. For a local trial with simulated tasks, run

```bash
pnpm install --frozen-lockfile
pnpm dev:demo
```

Open `http://127.0.0.1:5173` and look for **演示** in the header. This command ignores executor settings and tokens, keeps state in memory and uses API port 8790. Press **Ctrl+C** to stop both processes.

For configured development, set [server variables](#server-settings) in your shell, run `pnpm run doctor` and resolve any failures. Run `pnpm dev` for hot reload at `http://localhost:5173` or `pnpm start` to build and preview at `http://127.0.0.1:4173`. Both proxy to the local API on port 8787 by default.

> [!IMPORTANT]
> **Remote access** requires a trusted HTTPS tunnel or reverse proxy and a strong `RELAYDOCK_TOKEN`. Point it at the authenticated dashboard, verify that anonymous `GET /api/overview` returns `401` and redact SSE query strings from logs. Keep `dev:demo` local. RelayDock starts no tunnel. A temporary hostname change requires a fresh sign-in and [PWA installation](#pwa-and-temporary-tunnel-domains). See [Security](#security).

<details>
<summary>Try a review in Demo mode</summary>

1. Enter `@codex Add a cache option` in **派发任务** and press **Enter**. The task opens in the conversation view.
2. When **待审批** appears, choose **查看变更** in **待处理** or task detail to inspect the simulated change to `src/options.ts`. Task detail also shows **验收证据** with checks, net changes, tool calls and steps.
3. Under **追加指令**, send `Check the cache setting.` with **追问**. Watch **第 2 轮** in the same conversation, then choose **接受** to approve in one click. To reject, choose **拒绝** and then **确认拒绝**. Rejection sets the task to `stopped` and leaves workspace changes in place.

</details>

### Static demo

After installing dependencies, run `pnpm build:demo` from the repository root. The entire contents of `apps/web/demo/dist/` can be served from a static HTTPS site at the root or a subdirectory. To preview locally, run `python3 -m http.server 8080 --bind 127.0.0.1 --directory apps/web/demo/dist` and open `http://127.0.0.1:8080/`.

Look for **Mock data** in the header. MockAdapter runs in the browser and supports dispatch, follow-ups, reviews, logs and the **Usage** page. Hash routes work without rewrites. No API server, CLI or token is required. Refreshing resets simulated tasks. Use practice prompts because the browser can retain drafts.

Publish only the static demo output. Keep the unauthenticated `pnpm dev:demo` server on loopback. See [network exposure and tunnels](../SECURITY.md#network-exposure-and-tunnels).

## First task

1. Enter your Docker token or copy the installer token from `~/.config/relaydock/.env` on a trusted device.
2. In **派发任务 → 示例任务**, choose **只读检查** to inspect Git status or **新建文件** to create `hi.txt` if absent. Both work in a fresh Git workspace. You can edit the prompt before sending.
3. Check the mode and provider, then press **派发**. In **演示数据**, MockAdapter simulates the conversation and diff. With a [real executor](#executors), the selected CLI receives the prompt and can run local commands.

The buttons keep your provider and model, set the task type and clear any role instructions. Clear a custom draft before choosing an example. A read-only prompt is a request to the agent. It does not restrict file permissions.

> [!WARNING]
> Use test or practice data only. A token also grants access to supported [local history](api.md#local-history). Read [Security](#security) before enabling a CLI or sharing access.

## Features

| When you want to… | In RelayDock |
| --- | --- |
| Run tasks side by side | Choose an executor and [model](#model-selection) in **派发任务**. Each CLI task starts in its own Git workspace by default. Select [独立工作树](api.md#linked-git-worktrees) to start from an existing repository. |
| Follow a long job | Watch replies and tool calls stream in. Queue a follow-up in the same session or [resume local history](api.md#local-history). |
| Review changes | Open **待处理** for reviews, failures and stalls. Inspect a turn's patch or the cumulative diff and download individual patch files. |
| Find past work | Press **Ctrl/⌘ + K** to [search](api.md#global-task-search) titles, replies, paths and metadata. Restore archived tasks in **设置**. |
| Check usage | Inspect concurrency, reported tokens and available host metrics. [Executor health](api.md#executor-health) shows recent activity and suspected stalls. |

## Executors

All CLI switches default to **off**. Install Git and your chosen CLI, sign in as the server user and set its [server switch](#server-settings) before starting RelayDock. Run the [offline checks](#first-run-doctor) first.

| Executor | Dispatch prefix | Server switch | Support |
| --- | --- | --- | --- |
| [Claude Code](#claude-code) | `@claude` | `RELAYDOCK_CLAUDE=1` | Real CLI, **off by default**. Configure permissions for noninteractive runs. |
| Codex | `@codex` | `RELAYDOCK_CODEX=1` | Real CLI via `codex exec`. |
| Antigravity | `@antigravity` | `RELAYDOCK_ANTIGRAVITY=1` | Real CLI via `agy`. |
| OpenCode | `@opencode` | `RELAYDOCK_OPENCODE=1` | Real CLI via `opencode run`. |
| Local Ollama | `@ollama` | None | **Mock-only** in demo mode. A real Ollama executor is **planned**. |

When any switch is on, new tasks run only on enabled CLIs. Failures never switch to simulation. Neither installation path installs or signs in to a provider.

## Server settings

The [Adapter Hub](../apps/server/src/hub.ts) selects its [execution mode](#executors) at startup. For real tasks, configure the CLI's own auth and keep `RELAYDOCK_TOKEN` out of Vite (no `VITE_*`).

The optional `relaydock.config.json` in the repo root accepts `workspaceRoot`, `dataDir`, `port`, `webPort`, `timeZone`, `hostLabel`, `stuckThresholdMs`, and `executors`. Each executor (`claude`, `codex`, `antigravity`, `opencode`) accepts `enabled`, `bin` (absolute path), `defaultModel`, `models`, and `discoverModels`. Environment variables take priority over individual config fields. All fields are optional.

<details>
<summary>Environment variables</summary>

| Server variable | Default | Purpose |
| --- | --- | --- |
| `RELAYDOCK_CLAUDE` | Off | Set to `1` to run [Claude Code](../apps/server/src/ClaudeAdapter.ts) with `claude --print`. |
| `RELAYDOCK_CODEX` | Off | Set to `1` to run [`codex exec`](../apps/server/src/CodexAdapter.ts). |
| `RELAYDOCK_ANTIGRAVITY` | Off | Set to `1` to run [`agy`](../apps/server/src/AntigravityAdapter.ts). |
| `RELAYDOCK_OPENCODE` | Off | Set to `1` to run [`opencode run`](../apps/server/src/OpenCodeAdapter.ts). |
| `RELAYDOCK_TOKEN` | Unset | Require a shared access token for all API requests and enable local history. |
| `RELAYDOCK_VAPID_SUBJECT` | Project URL | Public `mailto:` or HTTPS contact URI sent to push services. Set this to the operator’s contact URI. |
| `RELAYDOCK_PORT` | `8787` | API port on loopback. Also serves the dashboard with `--serve-web`. Only `--container` listens on all container interfaces. |
| `RELAYDOCK_WEB_PORT` | `4173` | Vite preview port for `pnpm start`. |
| `RELAYDOCK_DATA_DIR` | `~/.local/share/relaydock` | Task snapshots, flags and private push data. Use a separate directory per instance. |
| `RELAYDOCK_WORKSPACE_ROOT` | `~/work/relaydock-workspaces` | Parent dir for isolated CLI workspaces. |
| `RELAYDOCK_<CLI>_MAX` | `2` | Concurrent tasks per executor (`<CLI>` = `CLAUDE`/`CODEX`/`ANTIGRAVITY`/`OPENCODE`). |
| `RELAYDOCK_<CLI>_TIMEOUT_MS` | `1800000` | Per-turn timeout ms. |
| `RELAYDOCK_TIME_ZONE` | `Asia/Shanghai` | Time zone for **今日用量** on the overview. Use a name like `America/New_York` or `UTC`. |
| `RELAYDOCK_HOST_LABEL` | Server hostname in real mode | Public label next to the host metrics. Use a non-sensitive alias to hide the hostname. |
| `RELAYDOCK_STUCK_THRESHOLD_MS` | `720000` | Warn after 12 minutes without a task event. Accepts positive integer milliseconds. |
| `RELAYDOCK_<CLI>_BIN` | CLI command on PATH | Absolute path to the executable. |
| `RELAYDOCK_<CLI>_MODEL` | CLI default | Default model for new tasks. |
| `RELAYDOCK_<CLI>_MODELS` | Unset | Comma-separated model IDs without spaces. |
| `RELAYDOCK_<CLI>_DISCOVER_MODELS` | On unless a list is supplied | Set to `1` to try a supported CLI first or `0` to skip discovery. Claude Code uses configured options only. |

Restart the server after changing `timeZone` or `hostLabel` in `relaydock.config.json` or their environment overrides. For example, `{"timeZone":"UTC","hostLabel":"build-node"}` changes the overview labels and the midnight cutoff. Demo mode marks host metrics as simulated and omits the system hostname. `pnpm dev:demo` accepts the two environment overrides only. The static demo uses defaults.

In **设置** you can pause an executor or change the shared concurrency limit until restart. In real mode, **今日用量** counts CLI-reported tokens by each turn's start date in the configured zone, including archived tasks and excluding simulated and pre-import turns. The **用量** trend groups visible tasks by creation date in the browser's local time.

</details>

### Claude Code

Install `claude` and sign in as the server user. Set `RELAYDOCK_CLAUDE=1` or enable `executors.claude` in the config. Use `RELAYDOCK_CLAUDE_BIN` if the command is outside PATH. Run `pnpm run doctor` to check the executable. Select **Claude Code CLI** or type `@claude` in **派发任务**. API clients can use `claude` for either `provider` or `fallbackProvider`.

RelayDock sends the prompt over stdin to `claude --print --verbose --output-format stream-json` and keeps Claude's permission checks in place. Configure allowed tools for noninteractive use in Claude Code. Follow-ups pass `--resume` with the private session ID saved for that task. Local history import covers only the [listed sources](api.md#local-history). Old `claude_code` Demo tasks remain simulated.

For the model picker, set `RELAYDOCK_CLAUDE_MODELS` to a comma-separated list of IDs or aliases available to your account. `GET /api/models?provider=claude` reads this configuration without starting a conversation.

### Model selection

In **派发任务**, choose an executor and then a model. A prompt prefix such as `@codex` also switches the picker. The browser remembers the last selection per executor in local storage. Choose the first option to clear it and use the executor default. The picker shows the configured default or **默认（未指定）**. A saved choice that's no longer in the list falls back to this option.

Set a default for new tasks with `RELAYDOCK_CLAUDE_MODEL`, `RELAYDOCK_OPENCODE_MODEL`, `RELAYDOCK_CODEX_MODEL`, or `RELAYDOCK_ANTIGRAVITY_MODEL`. The task's `model` keeps the explicit ID, the configured default or, when both are absent, the first model ID the CLI reports. Follow-ups keep that choice and session across restarts.

Cards, details and the **用量** page prefer `actualModel`, the latest valid model ID reported by the CLI. This can differ from a selected alias. The UI falls back to `model` and then **默认（未指定）**. Reports and briefs omit `actualModel` when the CLI supplies no ID. A missing `model` remains `null` in those responses.

The **用量** page shows the share of input tokens for the selected executor and time window. It divides total input by total input plus output, using only tasks with both counters. A zero denominator shows **暂不可用**. Claude's turn result reports fresh input, cache writes and cache reads separately. RelayDock adds these once. A high share can signal repeated context reads. Review the prompts before drawing conclusions about costs. Real mode does not estimate charges. In Demo, quota bars include simulated prior activity and session costs cover visible simulated tasks only.

RelayDock queries enabled CLIs on demand with `opencode models --standalone`, `codex debug models`, or `agy models`. Each lookup has a five-second timeout and a five-minute cache. Overview loading is independent. The [doctor](#first-run-doctor) reports only configured defaults and model counts. The picker shows live discovery results.

To pin the picker options, set `models` in `relaydock.config.json`. Replace these example IDs with ones available to your account.

```json
{
  "executors": {
    "opencode": {
      "enabled": true,
      "defaultModel": "opencode/deepseek-v4.1-flash-free",
      "models": ["opencode/deepseek-v4.1-flash-free", "opencode/hy4-flash-free"]
    }
  }
}
```

Add `"discoverModels": true` to that executor to use the list only when CLI discovery fails, times out, or returns no valid IDs. With no available IDs, the picker offers only the default option. Restart RelayDock after editing the config.

## Security

See [SECURITY.md](../SECURITY.md) for supported versions, private vulnerability reporting and the full trust model.

- **Use only test or practice data.** Keep production code, personal data, and secrets out of tasks and history sources. [History import](api.md#local-history) is read-only, but anyone with the shared token can read available sessions and control enabled executors.
- **Workspace isolation is not a strong sandbox.** Agents inherit the server account's permissions. Use a dedicated, low-privilege account. Codex bypasses approvals and sandboxing, and Antigravity skips permission prompts. Review happens after execution. Rejecting a result does not undo file changes.
- **Public exposure requires both `RELAYDOCK_TOKEN` and HTTPS.** Restrict access to trusted users and verify that an unauthenticated `GET /api/overview` returns `401`. REST uses bearer authentication. The browser sends the token in the SSE query string, so redact `token` from proxy logs or disable full URL logging.
- **Protect stored data.** The browser saves the token and follow-up drafts in local storage. Use a trusted device. Server snapshots are plaintext JSON. Keep the data directory private, outside the repository and web root, with one server writing to it.

### PWA and temporary tunnel domains

RelayDock includes an installable PWA shell and a needs-you inbox at `/inbox`. The service worker caches only same-origin static shell assets. Overview, inbox, SSE, and every `/api/*` request stay network-backed so task data remains fresh. A temporary tunnel hostname is a different browser origin, so an installed PWA and its cache do not carry over when that hostname changes. Reinstall from the new HTTPS hostname when a tunnel rotates.

### Mobile approval notifications

Web Push is opt-in per browser. Use a trusted HTTPS origin (or localhost for development), set `RELAYDOCK_TOKEN` and sign in. The unauthenticated `dev:demo` mode cannot subscribe. On iOS or iPadOS 16.4 or later, first choose **Share → Add to Home Screen** in Safari and open RelayDock from that icon.

1. In **设置 → 手机任务推送**, choose **开启推送** and allow notifications. If blocked, allow notifications for this site or installed app in browser or system settings and reload.
2. Choose **测试推送**. Success means the push service accepted the request. Check the device for actual delivery. Choose **关闭推送** to unsubscribe that browser.
3. Tap a notification to open the task. Where supported, **接受** and **拒绝** open the corresponding confirmation in the authenticated task view. Check the current turn and choose **确认接受** or **确认拒绝**. Declining stops the task and preserves workspace changes. A link, dismissal, timeout or delivery failure never approves anything. The inbox at `/inbox` remains available without notifications.

**任务完成通知** defaults to on for new and existing subscriptions. Turn it off for this browser to keep only the alerts below. A completion shows the executor and up to 40 characters of the separate dispatch `title` on the lock screen. Use a non-sensitive title. For prompt-derived, legacy or filtered titles the hub shows a short task ID instead. Tap to open the task details.

The hub sends at most one completion per task turn. Each subscription gets at most three completion attempts per rolling 60 seconds. The hub drops excess completions and resets the limit on restart. This limit and the switch leave pending reviews, failures, suspected stalls and handoff reminders unaffected.

Blocking alerts use the inbox priority and fire once per task, turn and reason, with one Codex handoff reminder per task. Their encrypted payload contains only the task ID and message key. Demo alerts are labeled. Test messages carry only the test key. Delivery is best effort with a five-minute push service TTL.

The hub uses Node crypto for VAPID and encrypted Web Push (RFC 8292, 8291 and 8188). It generates the P-256 key on first use and stores it with subscriptions in `RELAYDOCK_DATA_DIR/relaydock-push.json` (0600). Keep this file private and outside the web root and repository. Changing keys or origins requires subscribing again. Outbound HTTPS is limited to Apple, Google FCM, Mozilla and Windows push service hosts. Redirects are disabled and expired subscriptions (404 or 410) are removed.

| Bearer-authenticated endpoint | Request and result |
| --- | --- |
| `GET /api/push/config` | Returns only the VAPID `publicKey` in base64url. |
| `POST /api/push/subscribe` | Send `endpoint`, `keys` (`p256dh`, `auth`) and optional boolean `notifyCompleted`. Updating the same endpoint without the flag preserves its preference. |
| `POST /api/push/status`, `/api/push/unsubscribe`, `/api/push/test` | Send `endpoint` in the JSON body. Returns `subscribed`. Status also returns `notifyCompleted` for a registered browser. A test targets that subscription alone. Never log subscription URLs or keys. |
| `POST /api/tasks/:id/action` | Send `action` (`approve` or `reject`) and `reviewTurn` (the displayed turn index). Successful retries of the same decision are deduplicated for 24 hours on that turn. Stale turns and conflicting decisions return 409. Task logs record the decision. |

## Architecture

```mermaid
flowchart LR
    Web[React web UI] -->|REST| API[Hono server]
    API -->|SSE| Web
    API <--> Hub[Adapter Hub]
    Hub <--> CLI["Enabled CLIs (real mode)"]
    Hub <--> Mock["MockAdapter (Demo only)"]
    Hub <--> Store["Task events and snapshots"]
```

| Workspace | Responsibility |
| --- | --- |
| [`apps/web`](../apps/web) | React 19 and Vite dashboard, conversation view, diff inspector, and virtualized logs. |
| [`apps/server`](../apps/server) | Node.js and Hono API, access control, adapter registry, CLI processes, history readers, and persistence. |
| [`packages/protocol`](../packages/protocol) | Single source of truth for task types, event and API payloads, and the `resolveBotState` mapping. |

## Roadmap

See the [README](../README.md#roadmap) for plans to connect multiple machines.

- [x] Run Claude Code, Codex, Antigravity and OpenCode through one hub.
- [x] Start with Docker or the installer, check local setup and try an editable example.
- [ ] Add a real Local Ollama executor. Today its tasks are simulated.
- [ ] Package the web dashboard for desktop with Tauri.
