# Security Policy

RelayDock is a local, single-user control panel that can run local AI coding CLIs with your OS account's permissions. Read this policy and the [trust model](#trust-model) before enabling an executor or exposing the server outside loopback.

## Supported versions

RelayDock currently publishes no versioned releases. Security fixes target the latest commit on the `main` branch only. There are no maintained release lines or backports. If you run an older checkout or a fork, update to the latest `main` before reporting an issue and to receive fixes.

## Reporting a vulnerability

Report vulnerabilities privately through GitHub Security Advisories:

1. Open the repository **Security** tab and choose **Report a vulnerability**, or go directly to <https://github.com/smilegithub01/RelayDock/security/advisories/new>.
2. Describe the affected commit, component, impact and reproduction steps. Include logs or screenshots only after removing tokens, private paths, prompts, replies and other personal data.
3. Do not open a public issue, pull request or discussion with exploit details. If GitHub private reporting is unavailable, open a minimal issue asking the maintainer to enable a private channel without disclosing the vulnerability.

Do not test against other people's deployments or data. Use your own local instance with test data. There is no bug bounty or payment program.

This is a volunteer-maintained open-source project, so the following are best-effort targets, not a contractual SLA:

| Step | Target |
| --- | --- |
| Acknowledge the report | Within 7 calendar days |
| Initial assessment and next steps | Within 14 calendar days |
| Fix, mitigation or agreed disclosure plan for confirmed issues | Within 90 calendar days of the report |

If a fix takes longer, we will explain why and agree on a disclosure date with you. We aim to disclose within 90 days of the report or when a fix is released, whichever comes first. Credit is given in the advisory unless you ask to stay anonymous.

## Trust model

**The operating system, container and network are the only security boundaries.** RelayDock provides an authenticated control surface, workspace organization, snapshots and best-effort redaction. It is not a sandbox, not multi-tenant and not hardened against a malicious local user or a compromised host.

### Access token gate

- When `RELAYDOCK_TOKEN` is set, every `/api/*` request must present the shared token. REST requests use `Authorization: Bearer <token>`. Because browser `EventSource` cannot set headers, `GET /api/events/stream` also accepts `?token=<token>` when no `Authorization` header is sent. The server compares tokens in constant time and returns `401` for missing or invalid credentials.
- If `RELAYDOCK_TOKEN` is unset, the API is unauthenticated. That mode is intended for local development on loopback only. The server warns at startup, serving the built dashboard refuses to start without a token, and `/api/push/*` returns `403`. Never expose an unauthenticated instance to a network or tunnel.
- There is one shared secret. There are no user accounts, roles, per-user permissions or audit trail. Anyone with the token can dispatch, steer, pause, cancel, approve or reject tasks, enable configured executors, read task history and diffs, read available local CLI history, and manage push subscriptions. Treat the token as full operator access.
- The browser stores the token in `localStorage`. Any script running on the same origin, or anyone with access to that browser profile, can read it. Use a trusted device and browser profile.
- Do not put the token in `VITE_*` variables, fixtures, screenshots or logs. RelayDock redacts configured secrets from CLI output and prompts on a best-effort basis; redaction is not a boundary and can miss unusual formats.
- SSE query strings may appear in reverse-proxy, tunnel and access logs. Redact the `token` parameter or disable full-URL logging.

### Executor permissions and sandboxing

- Real executors run the installed CLI as the same OS user as the RelayDock server. They inherit that account's file permissions, network access, environment and provider credentials (RelayDock strips only its own `RELAYDOCK_*` and `GIT_*` variables from the child environment). There is no per-task OS sandbox, container or privilege drop.
- Workspaces, isolated directories and linked Git worktrees are organizational and review aids, not security boundaries. The CLI edits files in place and can access anything the server account can access. Claude Code keeps its own permission checks, but noninteractive runs require pre-approved tools; Codex is invoked with `--dangerously-bypass-approvals-and-sandbox` and Antigravity with `--dangerously-skip-permissions`; OpenCode uses its configured CLI permissions. Review each CLI's behavior before enabling it.
- Prompts, repository files and agent output can influence an agent to run commands. Prompt injection that only causes an enabled agent to act within the server account's permissions is expected behavior, not a RelayDock vulnerability. It becomes a RelayDock issue when it crosses a boundary this document describes, such as bypassing the token gate when one is configured or making RelayDock itself disclose the token or read files outside paths the operator chose.
- Review happens after execution. Rejecting a task or cleaning up a worktree does not revert workspace edits or undo commands that already ran; only the underlying CLI's own safeguards or OS isolation can do that. Run untrusted tasks on a dedicated low-privilege account, container or VM. Automatic Git patches are review evidence, not a defense.

### Network exposure and tunnels

- By default the server listens on `127.0.0.1`. `--container` listens on all interfaces inside the container, and the bundled Compose file publishes only `127.0.0.1:8787`. RelayDock provides no TLS and starts no tunnel or reverse proxy.
- Remote access requires a trusted HTTPS reverse proxy or tunnel plus a strong `RELAYDOCK_TOKEN`. The tunnel, proxy or cloudflared process is outside RelayDock and is the operator's responsibility. A quick-tunnel hostname is public and rotates; it is not an authentication factor. Anyone who obtains the URL and token has full operator access.
- Before exposing a server, verify that an anonymous `GET /api/overview` returns `401`. Never expose `dev:demo` or the in-memory demo server; it ignores tokens by design. There is no built-in rate limiting or brute-force protection, so use a long random token, restrict access at the proxy or network layer, and monitor for abuse.
- A temporary tunnel hostname is a different browser origin. The installed PWA and its cache do not carry over, and users must sign in and reinstall on the new hostname. See [PWA and temporary tunnel domains](docs/configuration.md#pwa-and-temporary-tunnel-domains).

### Stored data and local history

- Task snapshots, logs, diffs, prompts, replies, imported local-history copies and push state are stored as plaintext JSON on the server. RelayDock does not encrypt data at rest. Files are written with owner-only permissions (`0600` for snapshots and `relaydock-push.json`, `0700` for private directories), and OS access control is the only protection.
- Keep `RELAYDOCK_DATA_DIR` private, outside the repository and web root, and written by only one server process. Snapshots can contain file contents, local paths and conversation text. Snapshots keep up to two previous backups (`.bak`, `.bak.1`), so deleted tasks may persist there.
- Local history import and browsing are read-only, but anyone with the token can read the configured history sources. Point history sources at test data before enabling the token. Resuming an imported session runs the CLI and can modify files and CLI session history.
- The service worker caches only same-origin static shell assets. It does not cache `/api/*` responses or token-bearing requests. Browser `localStorage` holds the token and follow-up drafts.

### Mobile approval notifications

- Web Push is opt-in per browser and requires `RELAYDOCK_TOKEN`, HTTPS (or localhost) and a private data directory. Subscriptions and the generated VAPID private key live in `RELAYDOCK_DATA_DIR/relaydock-push.json` (`0600`). Keep that file private.
- Push payloads are encrypted to each browser subscription. Blocking alerts contain the task ID and notification kind. Tests contain only the test key. Completion alerts also include the executor and a short title. They default to on for subscribed browsers. Disable **任务完成通知** in Settings to keep completion details off the lock screen.
- Treat a separately supplied dispatch title as visible to all subscribed devices with completion alerts enabled. The hub checks it for known secrets and path separators before shortening it to 40 Unicode code points. Prompt-derived, legacy and filtered titles fall back to a short task ID. Never put sensitive information in titles. Push services still see delivery metadata such as the subscription endpoint, timing and payload size.
- Outbound requests are restricted to allowlisted push service hosts with redirects disabled. Approval and denial from a notification still require explicit confirmation in the authenticated web UI. A notification, link, timeout or delivery failure never approves a task on its own.

### Process documents and repository hygiene

- Internal process documents, reports, research notes and private working drafts must not enter this public repository. They are kept in a separate private location. As defense in depth, `.gitignore` excludes `docs/` and `CODEX-REPORT.md`.
- Do not commit credentials, `.env` files, `relaydock.config.json`, `relaydock-push.json`, production data or private workspace paths. Report accidental secret exposure through the private advisory channel and rotate the secret immediately.

## Scope

In scope for private reports:

- Bypassing the `RELAYDOCK_TOKEN` check on API or SSE routes, or a code path that discloses the token or other configured secrets in responses or logs.
- Web UI or API issues that let an unauthenticated or lower-trust party read task data, control tasks or reach configured executors, including stored XSS or service-worker caching of API responses.
- Path handling flaws in workspace, worktree or cleanup operations that escape the operator-selected directory or delete files without the documented checks.
- Push subscription validation or outbound request flaws that allow SSRF or sending notifications to non-allowlisted destinations.
- Other concrete vulnerabilities in code in this repository that cross the boundaries described above.

Out of scope:

- An enabled agent running commands, editing files or making network requests with the server account's permissions. This includes prompt injection that stays within those permissions; RelayDock has no sandbox.
- Anything done by someone who already holds the token, unless it demonstrates a bug beyond the documented full-operator access.
- Unauthenticated `dev:demo`, deliberately weak tokens, publicly exposed servers without TLS, leaked tokens from operator logs, or misconfigured tunnels, proxies and OS permissions.
- Vulnerabilities in third-party CLIs, providers, browsers, push services, cloudflared or reverse proxies; report those upstream. Hardening suggestions that do not demonstrate a flaw are welcome as normal issues.
- Denial of service from running expensive agent tasks with a valid token, and findings that require prior OS-level or browser-profile compromise.

## Deployment hardening checklist

- Set a long random `RELAYDOCK_TOKEN`, keep it out of `VITE_*` variables and redact it from logs.
- Keep the server on loopback unless remote access is required. Put HTTPS and access restrictions in front of it, verify anonymous `GET /api/overview` returns `401`, and redact SSE `token` query strings.
- Run RelayDock and CLI executors under a dedicated low-privilege OS account, container or VM. Never run untrusted prompts on a host account you care about.
- Keep the data directory and push file private, outside the repository and web root; back up only if you can protect the backups.
- Enable only the executors you need, configure their permissions deliberately, and review changes before merging.
- Keep the default Demo mode local; it ignores authentication.
