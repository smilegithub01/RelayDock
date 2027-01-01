# RelayDock

A multi-agent command workbench for running **Codex**, **Antigravity**, and **OpenCode** from one browser tab.

在一个工作台中派发任务、跟进多轮对话并审查代码改动。

![Node.js tested on 26.15.1](https://img.shields.io/badge/Node.js-26.15.1-417E38?logo=nodedotjs&logoColor=white)
![pnpm 12.31.0](https://img.shields.io/badge/pnpm-12.31.0-C47D13?logo=pnpm&logoColor=white)
![TypeScript strict mode](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)

[Features](#features) · [Quick start](#quick-start) · [Configuration](#configuration) · [Security](#security) · [Architecture](#architecture) · [Development](#development)

> [!WARNING]
> **Test and practice data only.** Agents can run local commands with the server account's permissions. Public access requires a token and HTTPS. Read [Security](#security) before enabling a CLI.

![RelayDock Demo dashboard with a review request pinned above three active tasks, one queued task, and one completed task](assets/relaydock-demo.png)

*Demo mode with six built-in sample tasks. All providers are simulated here. The CPU, memory, and disk readings come from the host.*

## Features

| Workflow | What you can do |
| --- | --- |
| Dispatch tasks | Choose a CLI or prefix a prompt with `@codex`, `@antigravity`, or `@opencode`. Each CLI task gets its own Git workspace by default. The [dispatch API](#dispatch-api) can target an existing directory. |
| Follow the conversation | Your prompt appears immediately, before the server confirms delivery. The stream shows Markdown replies and inline tool calls as the CLI reports them. Scroll up to pause auto-scroll and return to the bottom to resume. |
| Review changes | Open a diff summary card to inspect one turn's patch, switch to the cumulative diff, or download individual `.patch` files. |
| Continue a session | Send a follow-up in the same CLI session and workspace, or queue instructions while a turn runs. [Import local history](#local-history) to pick up an earlier conversation. |
| See what needs attention | The inbox pins `needs_review` and `failed` tasks above active work. Accept a review, retry a failed turn if its session is available, or stop a running task in one click. |
| Monitor usage | Check active concurrency slots, today's reported input and output tokens, and Linux host CPU, memory, and disk usage when available. |
| Organize work | Search task and history titles with **Ctrl/⌘ + K**. Archive tasks or hide history entries, undo within five seconds, or restore later in **Settings**. Archiving leaves running tasks active. |

## Quick start

Tested with **Node.js 26.15.1** and **pnpm 12.31.0** (pinned in [package.json](package.json)). Demo mode needs no agent CLI or provider account.

For the default demo, leave the [CLI switches](#configuration) and `RELAYDOCK_TOKEN` unset. Run these commands from the repository root.

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Open [http://localhost:5173](http://localhost:5173) and look for **Demo** in the header. Vite proxies `/api` to the server on `127.0.0.1:8787`. Press **Ctrl+C** to stop both processes.

### Try a review in Demo mode

1. Enter `@codex Add a cache option` in **Dispatch** and press **Enter**. The task opens in the conversation view.
2. When **Needs review** appears, open the diff summary card to inspect the simulated change to `src/options.ts`.
3. Under **Steer agent**, send `Check the cache setting.` with **Follow up**. Watch **Turn 2** in the same conversation, then choose **Approve** when the review returns.

### Preview a build

Stop the development servers. Build from the repository root, then start the API and web preview in separate terminals.

```bash
# Terminal 1
pnpm build
pnpm --filter @relaydock/server start
```

```bash
# Terminal 2
pnpm --filter @relaydock/web preview
```

Open [http://localhost:4173](http://localhost:4173). The preview uses the same API proxy.

## Configuration

The [Adapter Hub](apps/server/src/hub.ts) selects its mode at startup.

- **Demo (default)** runs every provider through `MockAdapter` when none of the three CLI switches equals `1`. A fresh data directory starts with six sample tasks. Dispatch never launches a CLI. Host readings still come from the server machine.
- **Real** starts when any CLI switch equals `1`. Only the selected executors accept new tasks. If a CLI is missing or exits with an error, the task fails without falling back to simulation.

For real tasks, put Git and the chosen CLI on the server account's `PATH` and configure the CLI's own authentication. Follow the [build instructions](#preview-a-build) to run the server separately. To try Codex, set `RELAYDOCK_CODEX=1` and a strong `RELAYDOCK_TOKEN` **only for the server process**. Keep the token out of Vite, including `VITE_*` variables.

| Server variable | Default | Purpose |
| --- | --- | --- |
| `RELAYDOCK_CODEX` | Off | Set to `1` to run [`codex exec`](apps/server/src/CodexAdapter.ts). Codex uses its own model configuration. |
| `RELAYDOCK_ANTIGRAVITY` | Off | Set to `1` to run [`agy`](apps/server/src/AntigravityAdapter.ts). |
| `RELAYDOCK_OPENCODE` | Off | Set to `1` to run [`opencode run`](apps/server/src/OpenCodeAdapter.ts). |
| `RELAYDOCK_TOKEN` | Unset | Require a shared access token for all API requests and enable local history in either mode. |
| `RELAYDOCK_PORT` | `8787` | API port on `127.0.0.1`. Set the same port in the Vite terminal. |
| `RELAYDOCK_DATA_DIR` | `~/.local/share/relaydock` | Store task snapshots and archive or hide flags. Use separate directories for demo and real data. |
| `RELAYDOCK_WORKSPACE_ROOT` | `~/work/relaydock-workspaces` | Parent directory for isolated CLI workspaces. |
| `RELAYDOCK_<CLI>_MAX` | `2` | Concurrent tasks per executor. |
| `RELAYDOCK_<CLI>_TIMEOUT_MS` | `1800000` | Per-turn timeout in milliseconds, including time paused during execution. |
| `RELAYDOCK_ANTIGRAVITY_MODEL` | CLI default | Pass a model to Antigravity. |
| `RELAYDOCK_OPENCODE_MODEL` | CLI default | Pass a model to OpenCode. |

Replace `<CLI>` with `CODEX`, `ANTIGRAVITY`, or `OPENCODE`. In **Settings**, you can pause new work for a provider or change the shared concurrency limit (six slots by default). These settings reset on restart.

Daily usage counts CLI-reported tokens by each turn's start date in `Asia/Shanghai`. It includes archived tasks and excludes simulated turns and pre-import history. Missing counts stay unreported.

### Dispatch API

Send a JSON body to `POST /api/tasks/dispatch`. Omit `cwd` to create an isolated Git workspace. To run Codex, Antigravity, or OpenCode in an existing project, supply its absolute path **on the server**.

```json
{
  "provider": "opencode",
  "taskType": "coding",
  "prompt": "Add a test for the cache option.",
  "cwd": "/srv/projects/example"
}
```

The server resolves symlinks and checks that `cwd` is a string pointing to an existing directory. Invalid values, including relative paths, missing paths, and files, return HTTP 400 without creating a task. Demo mode applies the same validation and then ignores the directory.

RelayDock uses the supplied directory without running `git init` or deleting it. Follow-ups reuse the resolved path across server restarts. If the directory disappears, the task reports `workspace_missing`.

In a Git working tree, `GET /api/tasks/:id` returns `diffs` with file paths relative to `cwd` and line counts for additions and deletions. RelayDock captures the working files before the first turn and keeps its own Git index and objects under `RELAYDOCK_DATA_DIR/snapshots`. Outside a Git working tree, `diffs` stays empty.

**The CLI edits files in place.** Path validation helps prevent mistakes. It provides no sandbox. Anyone with the server token can already use prompts to run commands with the server account's permissions. Keep the data directory private and outside the project because snapshots can contain file contents.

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

- **Use only test or practice data.** Keep production code, personal data, and secrets out of tasks and history sources. [History import](#local-history) is read-only, but anyone with the shared token can read available sessions and control enabled executors.
- **Workspace isolation is not a strong sandbox.** Agents inherit the server account's permissions. Use a dedicated, low-privilege account. Codex bypasses approvals and sandboxing, and Antigravity skips permission prompts. Review happens after execution. Rejecting a result does not undo file changes.
- **Public exposure requires both `RELAYDOCK_TOKEN` and HTTPS.** Restrict access to trusted users and verify that an unauthenticated `GET /api/overview` returns `401`. REST uses bearer authentication. The browser sends the token in the SSE query string, so redact `token` from proxy logs or disable full URL logging.
- **Protect stored data.** The browser saves the token and follow-up drafts in local storage. Use a trusted device. Server snapshots are plaintext JSON. Keep the data directory private, outside the repository and web root, with one server writing to it.

## Architecture

```mermaid
flowchart LR
    Web[React web UI] -->|REST| API[Hono server]
    API -->|SSE| Web
    API <--> Hub[Adapter Hub]
    Hub <--> CLI["Codex · Antigravity · OpenCode"]
    Hub <--> Mock["MockAdapter (demo only)"]
```

| Workspace | Responsibility |
| --- | --- |
| [`apps/web`](apps/web) | React 19 and Vite dashboard, conversation view, diff inspector, and virtualized logs. |
| [`apps/server`](apps/server) | Node.js and Hono API, access control, adapter registry, CLI processes, history readers, and persistence. |
| [`packages/protocol`](packages/protocol) | Single source of truth for task types, event and API payloads, and the `resolveBotState` mapping. |

### Live updates and recovery

The browser loads `GET /api/overview`, then subscribes to server-sent events (SSE) at `GET /api/events/stream` with the snapshot cursor. On reconnect, the server uses `Last-Event-ID` to replay missed events from a 2,048-event memory buffer. An expired cursor or server restart triggers a fresh snapshot.

After a restart, RelayDock restores saved tasks from disk, marks interrupted turns as stopped, and leaves queued tasks paused until you choose **Resume**. Keep the same data directory, workspaces, and CLI login to continue sessions. If a session expires, **New task with summary** carries the goal, recent result, and draft into a separate task.

## Roadmap

- **Planned executors** — Claude Code and Local Ollama. Both currently appear only as simulated providers in Demo mode.
- **Planned desktop app** — Tauri.

## Development

Run the workspace checks from the repository root.

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

All **64 tests** passed on Node.js 26.15.1. The CLI tests use [local fixtures](apps/server/test/fixtures) and require no provider credentials.

## Contributing

Read the [engineering guide](AGENTS.md) before making changes. Start new UI behavior with `MockAdapter`, keep shared contracts in `packages/protocol`, and include tests for changed behavior. Run the [development checks](#development) before submitting a pull request.

## License

No license has been chosen yet. All rights reserved for now.
