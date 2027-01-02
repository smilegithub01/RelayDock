# RelayDock FAQ and comparison

RelayDock is a self-hosted, single-user workbench for coding agents. You can try the [browser demo](configuration.md#static-demo) with practice prompts or [set up a server](../README.md#quick-start) to run your own CLIs.

## How does RelayDock compare with a terminal or cloud agent?

Choose based on where you want commands to run. Check your provider’s data policy before sharing prompts or code, even when you run the CLI locally.

| Workflow | Where commands run | How you use it |
| --- | --- | --- |
| Terminal, for example [Codex CLI](https://developers.openai.com/codex/cli/) | In the environment where you launch the CLI | Open a terminal in a project, start a session and review the changes there. |
| Hosted agent, for example [Codex Cloud](https://developers.openai.com/codex/cloud/) | In a cloud workspace for the task | Configure the environment with the repositories and tools the task needs, then send a task remotely. |
| [RelayDock with real executors](configuration.md#executors) | On the host or in the container running the RelayDock server, under its OS account | Use one browser on desktop or mobile to dispatch to different CLIs, follow replies and review diffs. |

Read the [trust model](../SECURITY.md#trust-model) before enabling an executor. Agents can change files before you review a patch. Rejecting a result leaves those edits in place.

## Does a Demo task run the named CLI?

**No.** [MockAdapter](../apps/server/src/MockAdapter.ts) simulates the work, including replies, changes, usage and costs. A card labeled “Codex” in Demo still represents a simulation.

- The [static demo](configuration.md#static-demo) runs in a browser tab without an API, CLI or token. Refreshing resets tasks. The browser can retain drafts.
- [Local Demo](configuration.md#manual-development) runs a development server with in-memory tasks. It ignores executor settings and tokens. Keep it on loopback.
- A configured server with all executor switches off also simulates tasks. Once you [enable a CLI](configuration.md#executors), new tasks use enabled CLIs only. The [hub](../apps/server/src/hub.ts) never retries a failed CLI command as a simulation.

## Should I use Docker, the installer or a source checkout?

All three paths start from a checkout. Choose based on where you want the server and its tools to live.

| Path | Best fit | What you supply |
| --- | --- | --- |
| [Docker Compose](configuration.md#docker) | Keep state and workspaces in a named volume. | A token at startup. For real tasks, add Git and the CLI to the image and provide login credentials at runtime. Host logins are separate. |
| [Installer](configuration.md#one-click-installer) | Run the built dashboard and API together on the host. | Node.js and pnpm. The installer builds the checkout and creates or reuses a private token file. Run the start command it prints. |
| [Manual development](configuration.md#manual-development) | Edit the source with hot reload or try a local Demo. | Node.js, pnpm and the locked dependencies. Use `pnpm dev:demo` for simulation or `pnpm dev` with your server configuration. |

For real work, install and sign in to your chosen CLI as the server user. Run the [offline checks](configuration.md#first-run-doctor) before starting it.

## Can I connect from my phone through a tunnel?

Use a strong `RELAYDOCK_TOKEN` **and** a trusted HTTPS reverse proxy or tunnel. Anyone with the shared token has full operator access. The tunnel address alone provides no authentication.

Point the proxy at the authenticated dashboard. Check that an anonymous `GET /api/overview` returns `401`. Redact the SSE `token` query parameter in access logs and use a trusted browser because the token is saved locally. Never expose `pnpm dev:demo`. See [network exposure and tunnels](../SECURITY.md#network-exposure-and-tunnels).

## Can I connect my Local Ollama instance?

Local Ollama is **mock-only**. The `@ollama` shortcut selects a simulated provider in Demo. There is no real Ollama executor or server switch. See [executor support](configuration.md#executors).

## What happens to my local history?

With a token configured, anyone who has it can browse supported Codex, Antigravity and OpenCode sessions available to the server account. [Point history sources at practice data](api.md#local-history) before enabling access.

Browsing and importing leave the original sessions untouched. The server can store imported text in plaintext snapshots and backups. Keep the data directory private. **Resuming** starts the matching CLI, which can write to session history and project files. See [stored data and local history](../SECURITY.md#stored-data-and-local-history).

## Why is there no cost estimate for real tasks?

The [usage view](configuration.md#model-selection) uses counters that executors report. Some counters can be missing, and a token count alone does not tell RelayDock what your provider billed. Check your provider's billing records for charges. Dollar amounts and quota bars in Demo use [simulated values](../apps/server/src/MockAdapter.ts).
