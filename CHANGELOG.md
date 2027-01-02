# Changelog

## v0.1.0 (unreleased)

First release of RelayDock, a self-hosted workbench for coding agents.

### Added

- Dispatch tasks to Claude Code, Codex, Antigravity and OpenCode from a browser. Follow streaming replies and tool calls, then send follow-ups in the same session.
- Review per-turn patches and cumulative changes, search tasks and resume supported [local history](docs/api.md#local-history).
- Track work on desktop or mobile in English or Simplified Chinese. Use the inbox and opt in to [browser notifications](docs/configuration.md#mobile-approval-notifications) for reviews and completions.
- [Run locally](README.md#quick-start) with Docker Compose or the installer, or try the [static demo](docs/configuration.md#static-demo) with simulated tasks and usage.

### Limits and security

Real executors are opt-in and run with the server account's permissions. Review happens after execution. Read the [trust model](SECURITY.md#trust-model) before enabling a CLI or remote access. Local Ollama is mock-only. Real tasks show reported usage without cost estimates. See the [FAQ and comparison](docs/FAQ.md).

### Breaking changes

None. This is the first versioned release entry.
