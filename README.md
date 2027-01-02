# RelayDock

[English](README.md) | [简体中文](README.zh-CN.md)

RelayDock is a self-hosted multi-agent workbench. Dispatch tasks to **Claude Code, Codex, Antigravity and OpenCode**, follow their progress and review changes from a desktop or phone.

在一个工作台中派发任务、跟进多轮对话并审查代码改动。

[![License MIT](https://img.shields.io/badge/license-MIT-417E38)](LICENSE)
[![Run tests with pnpm test](https://img.shields.io/badge/tests-pnpm%20test-3769A2)](#development)
[![Node.js 22.13+ on 22.x or 24+](https://img.shields.io/badge/Node.js-22.13%2B%20on%2022.x%20or%2024%2B-417E38)](#one-click-installer)

[Quick start](#quick-start) · [First task](#first-task) · [FAQ and comparison](docs/FAQ.md) · [Executors](#executors) · [Doctor](#first-run-doctor) · [Architecture](#architecture) · [Changelog](CHANGELOG.md) · [Contribute](CONTRIBUTING.md) · [API for agents](llms.txt)

**Demo (mock data)** · Hosted demo link pending · [Run locally](#manual-development) · [Build the browser-only demo](#static-demo)

![RelayDock Demo showing six animated task states, a streaming reply and live logs](docs/assets/demo.gif)

Recorded with MockAdapter. Tasks, host readings, usage, quotas and costs are simulated.

<details>
<summary>View desktop and mobile screenshots</summary>

| View | Desktop (1280px) | Mobile (390px) |
| --- | --- | --- |
| Overview | ![Demo dashboard](docs/assets/overview.png) | ![Mobile demo dashboard](docs/assets/overview-mobile.png) |
| Task detail | ![Demo conversation and patch](docs/assets/detail.png) | ![Mobile demo conversation](docs/assets/detail-mobile.png) |
| Quotas | ![Simulated provider budgets and usage](docs/assets/quotas.png) | ![Mobile simulated quotas](docs/assets/quotas-mobile.png) |

</details>

## Quick start

Choose one path in Bash. **Demo simulates tasks.**

```bash
git clone https://github.com/smilegithub01/RelayDock.git
cd RelayDock
```

**[Docker Compose v2](#docker)** — enter a strong token.

```bash
read -rsp 'RelayDock token: ' RELAYDOCK_TOKEN && echo
export RELAYDOCK_TOKEN
docker compose up --build -d --wait
```

**[Installer](#one-click-installer)** — Node 24 LTS, pnpm 12.31.0.

```bash
scripts/install.sh
```

Run its printed command. Open `http://127.0.0.1:8787`.

## First task

1. Enter your Docker token or copy the installer token from `~/.config/relaydock/.env` on a trusted device.
2. In **派发任务 → 示例任务**, choose **只读检查** to inspect Git status or **新建文件** to create `hi.txt` if absent. Both work in a fresh Git workspace. You can edit the prompt before sending.
3. Check the mode and provider, then press **派发**. In **演示数据**, MockAdapter simulates the conversation and diff. With a [real executor](#executors), the selected CLI receives the prompt and can run local commands.

The buttons keep your provider and model, set the task type and clear any role instructions. Clear a custom draft before choosing an example. A read-only prompt is a request to the agent. It does not restrict file permissions.

> [!WARNING]
> Use test or practice data only. A token also grants access to supported [local history](#local-history). Read [Security](#security) before enabling a CLI or sharing access.

## Features

| When you want to… | In RelayDock |
| --- | --- |
| Run tasks side by side | Choose an executor and [model](#model-selection) in **派发任务**. Each CLI task starts in its own Git workspace by default. Select [独立工作树](#linked-git-worktrees) to start from an existing repository. |
| Follow a long job | Watch replies and tool calls stream in. Queue a follow-up in the same session or [resume local history](#local-history). |
| Review changes | Open **待处理** for reviews, failures and stalls. Inspect a turn's patch or the cumulative diff and download individual patch files. |
| Find past work | Press **Ctrl/⌘ + K** to [search](#global-task-search) titles, replies, paths and metadata. Restore archived tasks in **设置**. |
| Check usage | Inspect concurrency, reported tokens and available host metrics. [Executor health](#executor-health) shows recent activity and suspected stalls. |

## Executors

All CLI switches default to **off**. Install Git and your chosen CLI, sign in as the server user and set its [server switch](#configuration) before starting RelayDock. Run the [offline checks](#first-run-doctor) first.

| Executor | Dispatch prefix | Server switch | Support |
| --- | --- | --- | --- |
| [Claude Code](#claude-code) | `@claude` | `RELAYDOCK_CLAUDE=1` | Real CLI, **off by default**. Configure permissions for noninteractive runs. |
| Codex | `@codex` | `RELAYDOCK_CODEX=1` | Real CLI via `codex exec`. |
| Antigravity | `@antigravity` | `RELAYDOCK_ANTIGRAVITY=1` | Real CLI via `agy`. |
| OpenCode | `@opencode` | `RELAYDOCK_OPENCODE=1` | Real CLI via `opencode run`. |
| Local Ollama | `@ollama` | None | **Mock-only** in demo mode. A real Ollama executor is **planned**. |

When any switch is on, new tasks run only on enabled CLIs. Failures never switch to simulation. Neither installation path installs or signs in to a provider.

## Installation details

### Docker

Keep the [quick start](#quick-start) shell open for subsequent Compose commands. Compose requires the token at runtime and publishes only on loopback. The container runs as `node` and keeps state and workspaces in the `relaydock-data` volume under `/data`. Stop with `docker compose down` to retain that volume. Docker administrators can inspect container environment variables.

Host CLIs and logins are unavailable inside the container. For real tasks, extend the image with Git and the CLI, provide its login at runtime and set the executor switch in Compose. Keep credentials out of image layers.

### One-click installer

Use Node.js 22.13+ on the 22.x line or Node.js 24+ and [pnpm 12.31.0](package.json) (`npm install -g pnpm@12.31.0`). Use a dedicated account or point [local history](#local-history) at test data first.

The [installer](scripts/install.sh) checks versions, installs locked dependencies, builds the workspaces and creates or reuses `~/.config/relaydock/.env`. Preview with `scripts/install.sh --dry-run`. After installation, check the configuration and use the printed start command.

```bash
scripts/doctor.sh --installed
node --env-file="$HOME/.config/relaydock/.env" apps/server/dist/index.js --serve-web
```

The dashboard and API share `RELAYDOCK_PORT` on loopback. Open the printed URL and enter the value after `RELAYDOCK_TOKEN=`. Exported variables take precedence over the file. Press **Ctrl+C** to stop. To enable a signed-in CLI, set its switch in the private file and start the server again.

### First-run doctor

After installing dependencies, run [`scripts/doctor.sh`](scripts/doctor.sh) or `pnpm run doctor` before startup. The shorter `pnpm doctor` runs pnpm's own diagnostics. Add `--installed` to the script to load the installer's private file. For [manual development](#manual-development), the default check uses the shell and `relaydock.config.json`.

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

For configured development, set [server variables](#configuration) in your shell, run `pnpm run doctor` and resolve any failures. Run `pnpm dev` for hot reload at `http://localhost:5173` or `pnpm start` to build and preview at `http://127.0.0.1:4173`. Both proxy to the local API on port 8787 by default.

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

Publish only the static demo output. Keep the unauthenticated `pnpm dev:demo` server on loopback. See [network exposure and tunnels](SECURITY.md#network-exposure-and-tunnels).

## Release from a checkout

On Linux with Bash, `ss`, `flock`, `nohup` and curl, install the locked dependencies first. From a clean repository root, select the branch and commit you intend to run. **Match the ports and data directory of the running instance.** A release interrupts active work.

```bash
scripts/release.sh --dry-run
scripts/release.sh
```

The dry run prints the plan without changing services. A release requires `RELAYDOCK_TOKEN`. It verifies both listeners belong to this checkout, backs up the server, web and shared protocol builds under the state directory, then sends SIGTERM and waits for exit before running `pnpm build`. An unknown listener or shutdown timeout cancels the build. The script starts the server and Vite preview on loopback and records their PIDs.

Use the [server configuration](#configuration) for `RELAYDOCK_PORT` (8787), `RELAYDOCK_WEB_PORT` (4173) and `RELAYDOCK_DATA_DIR` (default `~/.local/share/relaydock`). Supply secrets through the environment or set `RELAYDOCK_ENV_FILE` to a trusted, private Bash file outside the repository. Both commands source that file, so use assignments only. Its values override inherited variables.

| Release variable | Default or behavior |
| --- | --- |
| `RELAYDOCK_TIMEOUT` | 30 seconds each for shutdown and health checks. |
| `RELAYDOCK_STATE_DIR` | `~/.local/state/relaydock` for `server.pid`, `web.pid` and logs. |
| `RELAYDOCK_SERVER_LOG`, `RELAYDOCK_WEB_LOG` | Append to `server.log` and `web.log` in the state directory. |
| `RELAYDOCK_VITE_CONFIG` | Optional absolute path to an existing private Vite preview config. Keep its API proxy aligned with the server port. |
| `RELAYDOCK_TUNNEL_LOG` | Read the current quick tunnel from `/tmp/relaydock-tunnel.log`. The script never manages cloudflared. |
| `RELAYDOCK_TUNNEL_URL_FILE` | Save the confirmed HTTPS URL to `~/.config/relaydock/tunnel-url` and print it. An unconfirmed tunnel emits a warning and leaves any previous file untouched. |
| `RELAYDOCK_WEBHOOK_URL` | Optional trusted endpoint. After a confirmed URL, POST JSON with `domain` (hostname), `commit` (Git SHA) and `time` (UTC). Delivery failures warn and the release still succeeds. |

### Release gates

Run `scripts/release-gate.sh pre` or `scripts/release-gate.sh post` from the checkout to inspect either phase independently. Each assertion prints PASS, FAIL or SKIP with a reason. The final line is JSON with the phase, branch, commit and counts. Any failure exits nonzero.

- **Pre** runs before shutdown. It checks the working tree, private files and requested executor switches. If a tunnel URL file exists, list its exact hostname in a literal Vite `preview.allowedHosts` array (or the inherited `server.allowedHosts`). A wildcard fails this check. Without a URL file the gate reports a tunnel skip.
- **Post** runs after startup health checks. It verifies web access, anonymous API rejection, authenticated overview, expected real executors, VAPID configuration, viewport and safe-area CSS. It compares the served main JS filename with the local build and repeats the public checks through the configured tunnel. Credentials stay on the loopback API.
- A build, startup or post failure restores the saved builds, restarts previously running services, reports recovery status and exits nonzero. The backup directory ends with the attempted commit. Rollback uses the current release environment and leaves application data and Git history untouched.

| Gate variable | Behavior |
| --- | --- |
| `RELAYDOCK_GATE_REQUIRE_ENV=1` | Require a readable `RELAYDOCK_ENV_FILE`. Set this in the calling environment to detect an omitted file. |
| `RELAYDOCK_GATE_EXPECT_EXECUTORS` | Comma-separated names such as `codex,antigravity,opencode`. Each corresponding environment switch must be `1` and the running hub must report it enabled in real mode. |
| `RELAYDOCK_GATE_TEST_PUSH=1` | Opt in to one test after the other checks pass. Set `RELAYDOCK_GATE_PUSH_ENDPOINT` privately to an existing subscription endpoint. By default the gate only reads `/api/push/config` and checks the configured or default VAPID subject. |

## Configuration

The [Adapter Hub](apps/server/src/hub.ts) selects its [execution mode](#executors) at startup. For real tasks, configure the CLI's own auth and keep `RELAYDOCK_TOKEN` out of Vite (no `VITE_*`).

The optional `relaydock.config.json` in the repo root accepts `workspaceRoot`, `dataDir`, `port`, `webPort`, `timeZone`, `hostLabel`, `stuckThresholdMs`, and `executors`. Each executor (`claude`, `codex`, `antigravity`, `opencode`) accepts `enabled`, `bin` (absolute path), `defaultModel`, `models`, and `discoverModels`. Environment variables take priority over individual config fields. All fields are optional.

<details>
<summary>Environment variables</summary>

| Server variable | Default | Purpose |
| --- | --- | --- |
| `RELAYDOCK_CLAUDE` | Off | Set to `1` to run [Claude Code](apps/server/src/ClaudeAdapter.ts) with `claude --print`. |
| `RELAYDOCK_CODEX` | Off | Set to `1` to run [`codex exec`](apps/server/src/CodexAdapter.ts). |
| `RELAYDOCK_ANTIGRAVITY` | Off | Set to `1` to run [`agy`](apps/server/src/AntigravityAdapter.ts). |
| `RELAYDOCK_OPENCODE` | Off | Set to `1` to run [`opencode run`](apps/server/src/OpenCodeAdapter.ts). |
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

RelayDock sends the prompt over stdin to `claude --print --verbose --output-format stream-json` and keeps Claude's permission checks in place. Configure allowed tools for noninteractive use in Claude Code. Follow-ups pass `--resume` with the private session ID saved for that task. Local history import covers only the [listed sources](#local-history). Old `claude_code` Demo tasks remain simulated.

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

### Dispatch API

`GET /api/models?provider=opencode` returns `provider`, optional `defaultModel`, `models` (an array of IDs), and `source` (`cli`, `configured`, or `default`). Use the same endpoint for other enabled providers.

`POST /api/tasks/dispatch` accepts an optional string `model`. An explicit ID overrides the server default. Omitting it uses the configured default or leaves the choice to the CLI. The list provides suggestions, so an API caller can supply a new ID before discovery lists it. RelayDock passes the ID as a single `--model` argument on initial and resumed CLI runs.

IDs must start with an ASCII letter or digit and contain at most 256 characters. Subsequent characters may include letters, digits, `.`, `_`, `/`, `@`, `:`, `+`, and `-`. OpenCode's `#variant` suffix is supported. Empty, non-string, or malformed values (including whitespace or semicolons) return HTTP 400 without creating a task.

**Job roles.** `POST /api/tasks/dispatch` accepts an optional `role` field with one of six values: `research`, `formalizer`, `executor`, `perf`, `lander`, `verifier`. An unknown or non-string value returns HTTP 400 without creating a task. The role is stored on the task and appears in task cards, the task detail, report and brief. Tasks dispatched without a role store `null`, and older snapshots without the field are read as `null`.

| Role | Dedicated constraints |
| --- | --- |
| `research` | Research only: investigate and verify, do not modify code; for the open-source vision, research related needs and product ideas online; produce a candidate list with sources and rejection reasons; the owner decides adoption. |
| `formalizer` | Formalize only: turn a fuzzy request into an explicit task with falsifiable done checks; do not modify code. |
| `executor` | Implement and self-test; push a branch and open a PR; do not merge. |
| `perf` | Measure first to locate bottlenecks; optimizations must report before/after data at the same baseline; never fabricate numbers. |
| `lander` | Review branches and PRs and give a pass or send-back; never write to main and never merge; merging belongs to the owner. |
| `verifier` | Read the job card, diff and evidence. Return a verdict for each done check. Never edit code or merge. |

Every role template shares a skeleton with the true target, the scope and the explicit out-of-scope items, falsifiable done checks, evidence requirements, stop conditions and red lines (never fabricate numbers, never present mock or demo data as real, process documents must not enter the public repository). The server assembles the role's prompt prefix from the skeleton plus the role constraints. A supplied prompt follows the prefix. If the prompt is empty or missing, the prefix is the prompt placeholder.

Every role asks agents to stop and report before exceeding three handoff round trips by default, isolate routine and scheduled work in separate sessions, and reuse skills for repeatable capabilities. These are prompt instructions. The server does not automatically hand off tasks or enforce a turn cap.

The Web dispatch form has a role selector (optional, default no role). Task cards and the task detail show the role when a task has one.

Send a JSON body to `POST /api/tasks/dispatch`. Omit `cwd` to create an isolated Git workspace. To run Claude Code, Codex, Antigravity, or OpenCode in an existing project, supply its absolute path **on the server**.

```json
{
  "provider": "opencode",
  "model": "opencode/deepseek-v4.1-flash-free",
  "taskType": "coding",
  "prompt": "Add a test for the cache option.",
  "cwd": "/srv/projects/example"
}
```

The server resolves symlinks and checks that `cwd` is a string pointing to an existing directory. Invalid values, including relative paths, missing paths, and files, return HTTP 400 without creating a task. For ordinary dispatches Demo mode validates the directory and then ignores it.

With `worktree` omitted or false, RelayDock uses the supplied directory without running `git init` or deleting it. Follow-ups reuse the resolved path across server restarts. If the directory disappears, the task reports `workspace_missing`.

To allow a second provider at dispatch, send a distinct `fallbackProvider`.

```json
{
  "provider": "codex",
  "fallbackProvider": "opencode",
  "taskType": "coding",
  "prompt": "Run the unit tests.",
  "idempotencyKey": "tests-42"
}
```

An enabled primary always wins. If Codex is disabled and OpenCode is enabled, the task has `provider: "opencode"` and `routedFrom: "codex"`. Both report and brief return `routedFrom: null` for direct dispatches. Omit `model` to use the selected provider's default. An explicit model ID passes through unchanged.

An unknown fallback or one equal to the primary returns HTTP 400. A disabled primary without an enabled fallback returns HTTP 409. Neither error creates a task. [Retries](#retrying-commands) return the accepted task even if switches have changed. Routing is decided once at dispatch. Stalls, rate limits and runtime failures never switch executors.

In a Git working tree, `GET /api/tasks/:id` returns `diffs` with file paths relative to `cwd` and line counts for additions and deletions. RelayDock captures the working files before the first turn and keeps its own Git index and objects under `RELAYDOCK_DATA_DIR/snapshots`. Outside a Git working tree, `diffs` stays empty.

**The CLI edits files in place.** Path validation helps prevent mistakes. It provides no sandbox. Anyone with the server token can already use prompts to run commands with the server account's permissions. Keep the data directory private and outside the project because snapshots can contain file contents.

#### Task dependencies

To run B after A, include `"dependsOn": ["<A's task ID>"]` in B’s dispatch. B stays `queued` without taking a slot. Its `blockedBy` list shrinks as prerequisites finish. When all are `completed`, B competes for a slot under the usual concurrency limits. After a restart, queued tasks keep their dependencies and require **Resume**.

If a prerequisite fails or stops, B moves to `needs_review` with the responsible IDs in `blockedBy`. B will not start automatically. A self-reference, cycle, duplicate or unknown ID returns HTTP 400 without creating a task.

The overview and `GET /api/graph` show visible tasks and directed edges. A `dependency` edge points from prerequisite to dependent. A `parent` edge records lineage and has no scheduling effect.

### Linked Git worktrees

Turn on **独立工作树** in **派发任务** and enter the repository’s absolute path on the server. The equivalent request to `POST /api/tasks/dispatch` is

```json
{
  "provider": "codex",
  "taskType": "coding",
  "prompt": "Update the parser tests on a separate branch.",
  "cwd": "/srv/projects/example",
  "worktree": true
}
```

The option defaults to false. A non-boolean value, missing directory, non-Git directory or repository without a commit returns HTTP 400. Creation failure returns 409. Neither case starts a task in the source directory. Demo validates the Git directory, simulates the lifecycle and leaves the repository untouched.

Each CLI task starts at the root of a linked checkout of the source `HEAD`, on `relaydock/<short-task-id>`. The path is `<git-common-dir>/relaydock-<short-task-id>` so the source working tree and index stay untouched. Local edits, ignored files and untracked files are not copied. Follow-ups reuse this checkout. Git objects and refs are shared, and the CLI still has the server account’s permissions. RelayDock retries Git lock contention up to three times after 200, 400 and 800 ms.

The card, detail and report expose `worktree.path`, `branch`, `baseRef`, `cleanup` and `mergeTree`. Treat these responses and the event feed as private. Older tasks omit `worktree`. Cleanup states are `unchecked`, `clean`, `dirty` and `removed`. RelayDock keeps the checkout when the task ends. Before merging, review the latest result and run the project’s tests.

- **重新检查** sends `{"action":"check"}` to `POST /api/tasks/:id/worktree`. Use this after changes to either branch. The report records the last check. On a clean checkout, `git merge-tree --write-tree` compares the latest tip of the original branch with the task commit. The `merge_tree` check and `worktree.mergeTree` are `true` for no detected text conflicts, `false` for conflicts, or `null` when unverified, including dirty files, detached source HEAD, an unavailable target or unsupported Git. A passing check provides no guarantee of a safe merge.
- **清理工作树 → 确认清理** sends `{"action":"cleanup","confirm":true}` to the same endpoint. Only a completed, clean task qualifies. RelayDock checks the path, branch and `git status --porcelain` again, including staged, untracked and ignored files. Handle any remaining files at the displayed path, then recheck. Missing confirmation returns 400. A blocked cleanup returns 409. Removal uses Git without force, keeps the branch and commits, and ends follow-ups in that directory.

### Global task search

The header search opens the global search page with **Ctrl/⌘ + K**. Input is debounced and each result links to the task detail page. The page shows a title, executor, status, update time and bounded excerpts with the matching field labeled. API responses are fetched directly and are not cached by the service worker.

`GET /api/search?q=<keywords>&limit=<n>` searches the current in-memory task details. Matching is case-insensitive substring matching across the task title, latest reply block, changed file paths, executor, model, source and status. Space-separated keywords use AND semantics, including when terms match different fields. `limit` defaults to 20 and values above 50 are capped at 50. An empty or whitespace-only `q`, and a non-positive or non-numeric `limit`, return HTTP 400.

The response has this shape.

```json
{
  "query": "payment codex",
  "limit": 20,
  "total": 1,
  "searchedTasks": 6,
  "archivedIncluded": false,
  "results": [{
    "id": "t_123",
    "title": "Review payment flow",
    "executor": "codex",
    "status": "needs_review",
    "updatedAt": "2026-12-31T23:59:00.000Z",
    "matchedFields": ["title", "executor"],
    "excerpts": [{"field": "title", "text": "Review payment flow", "truncated": false}]
  }]
}
```

Results are ordered by `updatedAt` descending. Each excerpt is at most 240 Unicode code points and contains a short context window around the first matching term. `searchedTasks` documents the current in-memory data scope. `archivedIncluded` is true when that scope contains an archived task. Search never returns full conversation content.

#### Retrying commands

Supply an optional `idempotencyKey` in the JSON body of `POST /api/tasks/dispatch`, `POST /api/tasks/:id/steer` or `POST /api/history/:id/resume`. It follows the same rules as `source` (1–64 characters). Invalid keys return HTTP 400. For example, send `{"instruction":"Run the checks","idempotencyKey":"client-7/checks-42"}` to a task's steer endpoint.

Generate a unique key per operation and reuse it if the response is lost. The first successful request starts a **24-hour** window. Concurrent or later retries return HTTP 200 with the original task's current state and `deduplicated: true`, without scheduling more work. Retries do not extend the window. All callers share the dispatch namespace. Steer and history resume each scope keys to the target ID. Use a fresh key for a different instruction, including cancellation.

The browser generates keys automatically and reuses them for rapid dispatch clicks and retries of an unchanged draft. The server keeps accepted keys in private task snapshots under `RELAYDOCK_DATA_DIR`. The in-memory demo loses them on restart.

#### Dispatch, wait and collect a report

These optional dispatch fields stay with the task across follow-ups and restarts. They appear in task snapshots, including the overview and detail responses. Invalid values return HTTP 400 before task creation.

| Field | Meaning |
| --- | --- |
| `title` | A nonblank single line of up to 120 Unicode code points. Omit it to use the first nonempty prompt line after the role template, shortened to 80 code points including any ellipsis. A role without a prompt uses the role name. Existing titles stay unchanged. |
| `source` | Caller label using the model ID syntax above, limited to 64 characters. The web UI sends `window`. Omitted or legacy values appear as `unknown`. This label is self-reported. |
| `jobCardPath` | Absolute path in the server's path syntax, up to 4,096 UTF-16 code units, without control characters. The file can live on another machine. RelayDock stores the path as supplied and never opens the file or checks its existence. Open **任务信息** in the task detail to see the path. |
| `parentTaskId` | ID of an existing RelayDock task, including an archived one. Omit the field for a root task. Root tasks and older snapshots return `null`. |
| `role` | One of the six job roles: `research`, `formalizer`, `executor`, `perf`, `lander`, `verifier`. Omitted or `null` stores `null`. Invalid values return 400. |

For a handoff, send the previous task's `id` as `parentTaskId` with a fresh dispatch key. The new task has its own prompt, session and workspace selection. **New task with summary** sets the parent automatically. [Retries](#retrying-commands) preserve the original parent.

Click **续自** on a card to open its parent. In task detail, **谱系** links to the parent and lists direct children from the overview with their titles and statuses. An archived parent remains reachable by ID. The section stays hidden for tasks without a parent or visible children.

Try this with the [in-memory Demo server](#manual-development), curl and jq. For a secured server, change the base URL and use your private curl configuration for authentication.

```bash
api=http://127.0.0.1:8790/api
id=$(curl -fsS --json '{
  "provider": "opencode", "taskType": "coding", "prompt": "Check the cache option.",
  "source": "xiaolian", "jobCardPath": "/srv/cards/cache.md"
}' "$api/tasks/dispatch" | jq -er .id)
curl -fsS "$api/tasks/$id/wait?timeoutMs=30000" | jq
curl -fsS "$api/tasks/$id/report" | jq
```

`GET /api/tasks/:id/wait` returns `id`, `status`, `updatedAt` and `timedOut`. It returns immediately for `completed`, `failed`, `stopped` or `needs_review`. Otherwise it waits for one of those states or the deadline. Supply one integer `timeoutMs` from 1 to 600,000 (default 30,000). Invalid values return HTTP 400. A timeout returns HTTP 200 with the latest state and `timedOut: true`. Call again to keep waiting. Waiting uses no executor slot, and disconnecting leaves the task running.

`GET /api/tasks/:id/report` works in any state. Both reads return HTTP 404 for an unknown task. The report includes `id`, `title`, `parentTaskId`, `provider`, `routedFrom`, `model`, optional `actualModel`, `source`, `jobCardPath`, `role`, absolute `cwd`, `status`, `createdAt` and `updatedAt`. Missing parent, model, job card, workspace or creation time is `null`; a missing role is `null`. Treat the report as private because it can include local paths and reply text.

| Report field | Interpretation |
| --- | --- |
| `durationMs` | Wall time since creation, including queue time. Stops at `updatedAt` in the four terminal states. Null if unavailable. |
| `usage` | Cumulative CLI-reported `input_tokens` and/or `output_tokens`. Explicit zero counts are preserved. Unreported counters are omitted. With no counters or in Demo mode the value is `null`. |
| `changedFiles` | Number of files in the stored net diff across turns. Reverted files are excluded. Zero also covers tasks without a captured diff. |
| `finalReply` | First 2,000 Unicode code points of the current turn's last reply in a terminal state. Otherwise `null`. `finalReplyLimit` and `finalReplyTruncated` give the limit and whether text was omitted. |
| `evidence.files` | First 50 net changes as `{path, additions, deletions}`. `evidence.filesTruncated` is true when more files exist. |
| `evidence.totals` | `{files, additions, deletions}` across the entire net diff. `files` equals `changedFiles`. |
| `evidence.tools` | Tool call counts across turns as `{total, ok, error, running}`. |
| `evidence.steps` | Step counts across turns as `{total, done, failed, active, pending}`. |
| `checks` | Array of `{id, label, passed}`. Only `true` means a check passed. `false` means it failed and `null` means unknown or inapplicable. |

RelayDock derives evidence and checks from the stored task snapshot without running tools or calling a model. These checks describe recorded activity. They cannot establish that the work meets the original request.

| Check ID | When it passes | When it returns `null` |
| --- | --- | --- |
| `terminal` | Task reached any of the four states that end a wait, including `needs_review`. | Never |
| `reply_present` | Current turn has a nonblank final reply. | Nonterminal task |
| `usage_reported` | At least one CLI token counter was reported, including an explicit zero. | Demo or missing counters |
| `no_tool_errors` | No recorded tool call has status `error`. | No tool calls |
| `diff_captured` | The net diff contains at least one file. | No recorded `cwd` |
| `not_interrupted` | No server interruption is recorded. | Never |
| `not_stuck` | The activity monitor has no stall warning. | Paused or outside `running`, `streaming` and `building` |
| `merge_tree` (linked worktrees only) | Git found no text conflicts between the checked commits. | Pending, dirty or unverified checkout |

#### Independent verification

1. Send an evidence package to `POST /api/tasks/:id/evidence` on a finished worker task or one awaiting approval. Include a Git hash in `commit`, `tests` with a nonblank `command` and equal positive integer `passed` and `total`, a nonempty array of paths in `changedFiles`, and an array of screenshot references in `screenshots`. Include `tunnelCheck` with a numeric HTTP 2xx `status` and an ISO timestamp with time zone in `checkedAt`.
2. A nonblank top-level `skipReason` can explain an omitted tunnel check or an empty screenshot array for backend or documentation work. UI changes always require screenshots. The response includes `passed` and a reason per field. HTTP 422 records a failed checklist. HTTP 200 confirms completeness. The verifier still needs to inspect the referenced artifacts.
3. Dispatch `role: "verifier"` with the worker’s `parentTaskId`. Supply the job card and diff or readable references in the prompt. RelayDock forwards the validated package. The requested and routed providers must differ from the worker’s provider or dispatch returns HTTP 400 without creating a task. Standalone verifiers have no provider restriction.
4. Task details and `GET /api/tasks/:id/report` show `verification`. The read-only verifier returns a JSON `verdict` of `pass` or `fail` and a `checks` array with `check`, `result`, an `evidence` reference and, on failure, `missing`. A missing or invalid package cannot pass. Replacing evidence or starting a new worker turn clears the old verdict. Verification never merges changes.

### Handoff brief

Use `GET /api/tasks/:id/brief` before changing executors or continuing a long conversation. It reads the stored snapshot in any state, calls no model and returns HTTP 404 for an unknown task. Treat the response as private. It includes the report's `id`, `title`, `parentTaskId`, `provider`, `routedFrom`, `model`, optional `actualModel`, `status`, `source`, `jobCardPath`, `role`, masked `cwd`, `observedTurns` and `usage`, including the same nulls for unavailable values.

| Field | Content | Omission flag |
| --- | --- | --- |
| `changedFilePaths` | First 20 paths in the net diff across turns, excluding reverted files. | `changedFilePathsTruncated` |
| `firstPromptExcerpt` | First 500 Unicode code points of the first prompt, or `null`. | `firstPromptExcerptTruncated` |
| `lastReplyExcerpt` | First 1,000 Unicode code points of the latest nonempty reply across turns, including live text, or `null`. | `lastReplyExcerptTruncated` |

`contextEstimate` contains `estimated: true`, a readable `basis` and `estimatedTokens`. It counts all stored turn prompts and reply blocks before excerpt limits, excluding tools, logs and patches. Each ASCII code point contributes ¼ token and each other code point (including Chinese) contributes one. Round the sum up once. With no text the estimate is `null`. This rough estimate cannot determine billing or remaining context. Only `usage` contains CLI-reported counts.

### Handoff continuation

`POST /api/tasks/:id/handoff` creates a fresh child task from the stored handoff brief. The endpoint never starts a handoff on its own. A person or another explicitly authorized client must request it after reviewing the brief. The parent must exist or the endpoint returns 404.

The optional JSON fields are `provider`, `fallbackProvider`, `prompt` and `idempotencyKey`. The provider defaults to the parent provider. Provider selection follows the dispatch rules, so a disabled provider can be routed once to an enabled fallback. If neither is enabled the endpoint returns 409 and creates no task. The child uses `source: "handoff"`, `parentTaskId` set to the parent ID and the parent's workspace when one is available. It receives its own task ID and session.

The child prompt is assembled on the server from a bounded, deterministic excerpt containing the parent title, status, observed turns, changed file names, latest reply excerpt and any optional appended instruction. Absolute workspace paths are omitted from this prompt and token-like values are redacted. Long excerpts are marked as truncated. The response is 201 with the child task. Reusing an accepted idempotency key returns the same child with 200 and `deduplicated: true` without creating another task.

Task reports and briefs expose `handoffSuggested`. It is true only when the task provider is Codex and `observedTurns` is at least 65. The Web detail page shows **交接续跑** for that reminder and for terminal tasks. It first opens a brief preview and optional instruction field. A second **确认交接续跑** click is required before the POST, and a successful response navigates to the child detail page. The 65-turn warning uses the same manual confirmation entry. There is no automatic handoff.

### Task digest and activity

`GET /api/digest` uses the overview's unarchived task set for `counts` and `attention`. `counts` includes every primary status, even when zero. `attention` is an empty array when nothing needs attention. Each entry has `id`, `provider`, `source`, `updatedAt`, `status`, a title capped at 80 Unicode code points and one `reason` from `needs_review`, `failed`, `suspected_stuck` or `interrupted`. The compact `executors` object maps each configured provider to `{enabled, running, suspectedStuck}` from [executor health](#executor-health).

An unpaused `running`, `streaming` or `building` task gets `suspectedStuck: true` after **more than 12 minutes** without an adapter event for that task. Set `stuckThresholdMs` in the config file or `RELAYDOCK_STUCK_THRESHOLD_MS` in the environment to change the threshold. A state, step, log, reply, tool or diff event clears the warning. Host metrics, archiving and the warning itself leave the clock alone. The flag appears in the overview, detail, report, digest entry and live feed. It leaves the primary status, CLI process and execution timeout unchanged.

Cards, details and reports show `observedTurns`, the number of turns RelayDock has started for this task. A batch of queued instructions counts once when it starts. Pausing and resuming the same turn, cancelled drafts and imported CLI history add nothing. The Codex count turns amber at 65 as a reminder to check context. For nonterminal Codex tasks at or above this threshold, choose **查看交接 brief** in task detail to preview the first prompt, latest reply and estimated context size. This preview never starts a new turn. The CLI's internal turn count and limit are unknown.

### Local history

Local history requires `RELAYDOCK_TOKEN`. By default, RelayDock reads supported sessions from the server account's home directory. Point the sources below at test data before enabling the token. Sign in and open **本机历史** (local history) on the overview.

| Source | Server variable | Default location |
| --- | --- | --- |
| Codex JSONL | `RELAYDOCK_CODEX_SESSIONS` | `~/.codex/sessions` |
| Antigravity SQLite or JSON | `RELAYDOCK_ANTIGRAVITY_CONVERSATIONS` | `~/.gemini/antigravity/conversations` |
| OpenCode SQLite | `RELAYDOCK_OPENCODE_DB` | `~/.local/share/opencode/opencode.db` |

**Import and browsing are read-only.** RelayDock leaves the original session files untouched and reads SQLite data from temporary copies.

**Resuming runs the CLI.** Enable the matching executor and send a follow-up with **续聊** (resume). RelayDock creates a task using the original session ID and working directory. If the directory is missing, supply an existing absolute path. The CLI must still recognize the session and can write to its history and project files. RelayDock skips automatic Git patches for tasks resumed from imported history.

## Security

See [SECURITY.md](SECURITY.md) for supported versions, private vulnerability reporting and the full trust model.

- **Use only test or practice data.** Keep production code, personal data, and secrets out of tasks and history sources. [History import](#local-history) is read-only, but anyone with the shared token can read available sessions and control enabled executors.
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
| [`apps/web`](apps/web) | React 19 and Vite dashboard, conversation view, diff inspector, and virtualized logs. |
| [`apps/server`](apps/server) | Node.js and Hono API, access control, adapter registry, CLI processes, history readers, and persistence. |
| [`packages/protocol`](packages/protocol) | Single source of truth for task types, event and API payloads, and the `resolveBotState` mapping. |

### Executor health

`GET /api/executors/health` returns an array with one entry per configured provider, including disabled switches. It reads only the hub's stored state and never launches a CLI or calls a model. Archived tasks still contribute to executor activity.

| Field | Meaning |
| --- | --- |
| `provider`, `enabled` | Provider ID and current dispatch switch. |
| `runningTasks`, `queuedTasks`, `suspectedStuckTasks` | Unpaused running, streaming or building tasks, tasks with queued status, and tasks with a stall warning, respectively. |
| `lastEventAt` | Timestamp of the latest adapter task event, or `null`. Host metrics, archive actions and stall warnings leave it unchanged. |
| `lastTerminal` | Latest terminal state as `{status, at}`, including review requests, or `null`. |
| `quota` | Stored `{reported, online, usedTokens}` from `resources.providerQuotas`, or `null` if absent or in Demo. Check `reported` before interpreting a zero. |

In Overview, hover over or tap a provider under **Executor health** to see its latest event in local time. Green means enabled with no stall warnings, amber indicates a suspected stall, and gray means disabled.

### Live updates and recovery

The browser loads `GET /api/overview`, then subscribes to server-sent events (SSE) at `GET /api/events/stream` with the snapshot cursor. On reconnect, the server uses `Last-Event-ID` to replay missed events from a 2,048-event memory buffer. An expired cursor or server restart triggers a fresh snapshot.

If SSE goes quiet, **Polling fallback** requests `GET /api/events?since=<cursor>` and applies the same ordered events to the current view. Start with the overview cursor (`UUID:sequence`). A missing, repeated or malformed `since` returns HTTP 400.

- The response contains `events` strictly after `since`, the latest hub `cursor`, `truncated` and `reset`. A current cursor yields an empty array.
- Each page holds at most 500 events. When `truncated` is true, `latestCursor` also names the hub head. Continue with **the last returned event's `id`** to avoid skipping events.
- An expired, future or previous-process cursor yields `reset: true` and no events. On reset or a failed delta request, the browser reloads the overview and the open task or log window. Live events end polling.

RelayDock writes task and session data to a private temporary file, flushes it to disk and atomically replaces the JSON snapshot. It keeps up to two previous copies (`.bak` and `.bak.1`). On startup it repairs a damaged or missing file from the newest usable copy and logs the filename. Recovery can lose changes newer than that copy. If all copies are invalid, startup stops and preserves the files for recovery.

After a restart, queued tasks stay paused until you choose **Resume**. A previously active turn becomes `stopped` with an `interrupted` record. Its `reason` is `server_shutdown` for an orderly CLI shutdown or `server_restart` for active work discovered during recovery. The `at` timestamp records when the interruption was detected. Operator stops have no interruption record. Keep the same data directory, workspaces, and CLI login to continue sessions. If a session expires, **New task with summary** carries the goal, recent result, and draft into a separate task.

## Roadmap

- [x] Run Claude Code, Codex, Antigravity and OpenCode through one hub.
- [x] Start with Docker or the installer, check local setup and try an editable example.
- [ ] Add a real Local Ollama executor. Today its tasks are simulated.
- [ ] Package the web dashboard for desktop with Tauri.

## Development

Run the workspace checks from the repository root.

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

The CLI tests use [local fixtures](apps/server/test/fixtures) and require no provider credentials.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, test expectations and the pull request workflow. The [engineering guide](AGENTS.md) covers implementation conventions. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

### Automatic pull requests

On pushes to `feat/**`, [GitHub Actions](.github/workflows/auto-pr.yml) checks for an open PR from the same branch. If none exists, it opens one against `main` using the latest commit subject and a fixed review notice. Pushes to `main` do not trigger it. The workflow never approves or merges PRs. A human must approve the merge.

The workflow uses the built-in `GITHUB_TOKEN` with `contents: read` and `pull-requests: write`. Repository and organization policies must allow GitHub Actions to create pull requests. Check **Settings → Actions → General → Workflow permissions** if GitHub rejects creation.

## License

RelayDock is licensed under the [MIT License](LICENSE).
