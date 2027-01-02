# RelayDock API

[Dispatch](#dispatch-api) · [Dependencies](#task-dependencies) · [Worktrees](#linked-git-worktrees) · [Reports](#dispatch-wait-and-collect-a-report) · [Verification](#independent-verification) · [Search](#global-task-search) · [Handoff](#handoff-brief) · [Digest](#task-digest-and-activity) · [History](#local-history) · [Health](#executor-health) · [Events](#live-updates-and-recovery)

Use JSON for requests. When the server has a token, send `Authorization: Bearer <token>` on REST requests. Keep task data and paths private. See [Security](configuration.md#security) and the [agent reference](../llms.txt).

## Dispatch API

`GET /api/models?provider=opencode` returns `provider`, optional `defaultModel`, `models` (an array of IDs), and `source` (`cli`, `configured`, or `default`). Use the same endpoint for other enabled providers.

`POST /api/tasks/dispatch` accepts an optional string `model`. An explicit ID overrides the server default. Omitting it uses the configured default or leaves the choice to the CLI. The list provides suggestions, so an API caller can supply a new ID before discovery lists it. RelayDock passes the ID as a single `--model` argument on initial and resumed CLI runs.

IDs must start with an ASCII letter or digit and contain at most 256 characters. Subsequent characters may include letters, digits, `.`, `_`, `/`, `@`, `:`, `+`, and `-`. OpenCode's `#variant` suffix is supported. Empty, non-string, or malformed values (including whitespace or semicolons) return HTTP 400 without creating a task.

**Job roles.** `POST /api/tasks/dispatch` accepts an optional `role` field. Choose from `research`, `formalizer`, `executor`, `perf`, `lander` and `verifier`. Omit the field or send `null` for no role. Any other value returns HTTP 400 without creating a task. The role is stored on the task and appears in task cards, the task detail, report and brief. Tasks dispatched without a role store `null`, and older snapshots without the field are read as `null`.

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

### Task dependencies

To run B after A, include `"dependsOn": ["<A's task ID>"]` in B’s dispatch. B stays `queued` without taking a slot. Its `blockedBy` list shrinks as prerequisites finish. When all are `completed`, B competes for a slot under the usual concurrency limits. After a restart, queued tasks keep their dependencies and require **Resume**.

If a prerequisite fails or stops, B moves to `needs_review` with the responsible IDs in `blockedBy`. B will not start automatically. A self-reference, cycle, duplicate or unknown ID returns HTTP 400 without creating a task.

The overview and `GET /api/graph` show visible tasks and directed edges. A `dependency` edge points from prerequisite to dependent. A `parent` edge records lineage and has no scheduling effect.

## Linked Git worktrees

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

## Retrying commands

Supply an optional `idempotencyKey` in the JSON body of `POST /api/tasks/dispatch`, `POST /api/tasks/:id/steer` or `POST /api/history/:id/resume`. It follows the same rules as `source` (1–64 characters). Invalid keys return HTTP 400. For example, send `{"instruction":"Run the checks","idempotencyKey":"client-7/checks-42"}` to a task's steer endpoint.

Generate a unique key per operation and reuse it if the response is lost. The first successful request starts a **24-hour** window. Concurrent or later retries return HTTP 200 with the original task's current state and `deduplicated: true`, without scheduling more work. Retries do not extend the window. All callers share the dispatch namespace. Steer and history resume each scope keys to the target ID. Use a fresh key for a different instruction, including cancellation.

The browser generates keys automatically and reuses them for rapid dispatch clicks and retries of an unchanged draft. The server keeps accepted keys in private task snapshots under `RELAYDOCK_DATA_DIR`. The in-memory demo loses them on restart.

## Dispatch, wait and collect a report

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

Try this with the [in-memory Demo server](configuration.md#manual-development), curl and jq. For a secured server, change the base URL and use your private curl configuration for authentication.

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

## Independent verification

1. Send an evidence package to `POST /api/tasks/:id/evidence` on a finished worker task or one awaiting approval. Include a Git hash in `commit`, `tests` with a nonblank `command` and equal positive integer `passed` and `total`, a nonempty array of paths in `changedFiles`, and an array of screenshot references in `screenshots`. Include `tunnelCheck` with a numeric HTTP 2xx `status` and an ISO timestamp with time zone in `checkedAt`.
2. A nonblank top-level `skipReason` can explain an omitted tunnel check or an empty screenshot array for backend or documentation work. UI changes always require screenshots. The response includes `passed` and a reason per field. HTTP 422 records a failed checklist. HTTP 200 confirms completeness. The verifier still needs to inspect the referenced artifacts.
3. Dispatch `role: "verifier"` with the worker’s task ID as `parentTaskId`. Supply the job card and diff or readable references in the prompt. RelayDock forwards the validated package. The requested and routed providers must differ from the worker’s provider or dispatch returns HTTP 400 without creating a task. Standalone verifiers have no provider restriction.
4. Task details and `GET /api/tasks/:id/report` show `verification`. The read-only verifier returns a JSON `verdict` of `pass` or `fail` and a `checks` array with `check`, `result`, an `evidence` reference and, on failure, `missing`. A missing or invalid package cannot pass. Replacing evidence or starting a new worker turn clears the old verdict. Verification never merges changes.

## Global task search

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

## Handoff brief

Use `GET /api/tasks/:id/brief` before changing executors or continuing a long conversation. It reads the stored snapshot in any state, calls no model and returns HTTP 404 for an unknown task. Treat the response as private. It includes the report's `id`, `title`, `parentTaskId`, `provider`, `routedFrom`, `model`, optional `actualModel`, `status`, `source`, `jobCardPath`, `role`, masked `cwd`, `observedTurns` and `usage`, including the same nulls for unavailable values.

| Field | Content | Omission flag |
| --- | --- | --- |
| `changedFilePaths` | First 20 paths in the net diff across turns, excluding reverted files. | `changedFilePathsTruncated` |
| `firstPromptExcerpt` | First 500 Unicode code points of the first prompt, or `null`. | `firstPromptExcerptTruncated` |
| `lastReplyExcerpt` | First 1,000 Unicode code points of the latest nonempty reply across turns, including live text, or `null`. | `lastReplyExcerptTruncated` |

`contextEstimate` contains `estimated: true`, a readable `basis` and `estimatedTokens`. It counts all stored turn prompts and reply blocks before excerpt limits, excluding tools, logs and patches. Each ASCII code point contributes ¼ token and each other code point (including Chinese) contributes one. Round the sum up once. With no text the estimate is `null`. This rough estimate cannot determine billing or remaining context. Only `usage` contains CLI-reported counts.

## Handoff continuation

`POST /api/tasks/:id/handoff` creates a fresh child task from the stored handoff brief. The endpoint never starts a handoff on its own. A person or another explicitly authorized client must request it after reviewing the brief. The parent must exist or the endpoint returns 404.

The optional JSON fields are `provider`, `fallbackProvider`, `prompt` and `idempotencyKey`. The provider defaults to the parent provider. Provider selection follows the dispatch rules, so a disabled provider can be routed once to an enabled fallback. If neither is enabled the endpoint returns 409 and creates no task. The child uses `source: "handoff"`, `parentTaskId` set to the parent ID and the parent's workspace when one is available. It receives its own task ID and session.

The child prompt is assembled on the server from a bounded, deterministic excerpt containing the parent title, status, observed turns, changed file names, latest reply excerpt and any optional appended instruction. Absolute workspace paths are omitted from this prompt and token-like values are redacted. Long excerpts are marked as truncated. The response is 201 with the child task. Reusing an accepted idempotency key returns the same child with 200 and `deduplicated: true` without creating another task.

Task reports and briefs expose `handoffSuggested`. It is true only when the task provider is Codex and `observedTurns` is at least 65. The Web detail page shows **交接续跑** for that reminder and for terminal tasks. It first opens a brief preview and optional instruction field. A second **确认交接续跑** click is required before the POST, and a successful response navigates to the child detail page. The 65-turn warning uses the same manual confirmation entry. There is no automatic handoff.

## Task digest and activity

`GET /api/digest` uses the overview's unarchived task set for `counts` and `attention`. `counts` includes every primary status, even when zero. `attention` is an empty array when nothing needs attention. Each entry has `id`, `provider`, `source`, `updatedAt`, `status`, a title capped at 80 Unicode code points and one `reason` from `needs_review`, `failed`, `suspected_stuck` or `interrupted`. The compact `executors` object maps each configured provider to `{enabled, running, suspectedStuck}` from [executor health](#executor-health).

An unpaused `running`, `streaming` or `building` task gets `suspectedStuck: true` after **more than 12 minutes** without an adapter event for that task. Set `stuckThresholdMs` in the config file or `RELAYDOCK_STUCK_THRESHOLD_MS` in the environment to change the threshold. A state, step, log, reply, tool or diff event clears the warning. Host metrics, archiving and the warning itself leave the clock alone. The flag appears in the overview, detail, report, digest entry and live feed. It leaves the primary status, CLI process and execution timeout unchanged.

Cards, details and reports show `observedTurns`, the number of turns RelayDock has started for this task. A batch of queued instructions counts once when it starts. Pausing and resuming the same turn, cancelled drafts and imported CLI history add nothing. The Codex count turns amber at 65 as a reminder to check context. For nonterminal Codex tasks at or above this threshold, choose **查看交接 brief** in task detail to preview the first prompt, latest reply and estimated context size. This preview never starts a new turn. The CLI's internal turn count and limit are unknown.

## Local history

Local history requires `RELAYDOCK_TOKEN`. By default, RelayDock reads supported sessions from the server account's home directory. Point the sources below at test data before enabling the token. Sign in and open **本机历史** (local history) on the overview.

| Source | Server variable | Default location |
| --- | --- | --- |
| Codex JSONL | `RELAYDOCK_CODEX_SESSIONS` | `~/.codex/sessions` |
| Antigravity SQLite or JSON | `RELAYDOCK_ANTIGRAVITY_CONVERSATIONS` | `~/.gemini/antigravity/conversations` |
| OpenCode SQLite | `RELAYDOCK_OPENCODE_DB` | `~/.local/share/opencode/opencode.db` |

**Import and browsing are read-only.** RelayDock leaves the original session files untouched and reads SQLite data from temporary copies.

**Resuming runs the CLI.** Enable the matching executor and send a follow-up with **续聊** (resume). RelayDock creates a task using the original session ID and working directory. If the directory is missing, supply an existing absolute path. The CLI must still recognize the session and can write to its history and project files. RelayDock skips automatic Git patches for tasks resumed from imported history.

## Executor health

`GET /api/executors/health` returns an array with one entry per configured provider, including disabled switches. It reads only the hub's stored state and never launches a CLI or calls a model. Archived tasks still contribute to executor activity.

| Field | Meaning |
| --- | --- |
| `provider`, `enabled` | Provider ID and current dispatch switch. |
| `runningTasks`, `queuedTasks`, `suspectedStuckTasks` | Unpaused running, streaming or building tasks, tasks with queued status, and tasks with a stall warning, respectively. |
| `lastEventAt` | Timestamp of the latest adapter task event, or `null`. Host metrics, archive actions and stall warnings leave it unchanged. |
| `lastTerminal` | Latest terminal state as `{status, at}`, including review requests, or `null`. |
| `quota` | Stored `{reported, online, usedTokens}` from `resources.providerQuotas`, or `null` if absent or in Demo. Check `reported` before interpreting a zero. |

In Overview, hover over or tap a provider under **Executor health** to see its latest event in local time. Green means enabled with no stall warnings, amber indicates a suspected stall, and gray means disabled.

## Live updates and recovery

The browser loads `GET /api/overview`, then subscribes to server-sent events (SSE) at `GET /api/events/stream` with the snapshot cursor. On reconnect, the server uses `Last-Event-ID` to replay missed events from a 2,048-event memory buffer. An expired cursor or server restart triggers a fresh snapshot.

If SSE goes quiet, **Polling fallback** requests `GET /api/events?since=<cursor>` and applies the same ordered events to the current view. Start with the overview cursor (`UUID:sequence`). A missing, repeated or malformed `since` returns HTTP 400.

- The response contains `events` strictly after `since`, the latest hub `cursor`, `truncated` and `reset`. A current cursor yields an empty array.
- Each page holds at most 500 events. When `truncated` is true, `latestCursor` also names the hub head. Continue with **the last returned event's `id`** to avoid skipping events.
- An expired, future or previous-process cursor yields `reset: true` and no events. On reset or a failed delta request, the browser reloads the overview and the open task or log window. Live events end polling.

RelayDock writes task and session data to a private temporary file, flushes it to disk and atomically replaces the JSON snapshot. It keeps up to two previous copies (`.bak` and `.bak.1`). On startup it repairs a damaged or missing file from the newest usable copy and logs the filename. Recovery can lose changes newer than that copy. If all copies are invalid, startup stops and preserves the files for recovery.

After a restart, queued tasks stay paused until you choose **Resume**. A previously active turn becomes `stopped` with an `interrupted` record. Its `reason` is `server_shutdown` for an orderly CLI shutdown or `server_restart` for active work discovered during recovery. The `at` timestamp records when the interruption was detected. Operator stops have no interruption record. Keep the same data directory, workspaces, and CLI login to continue sessions. If a session expires, **New task with summary** carries the goal, recent result, and draft into a separate task.
