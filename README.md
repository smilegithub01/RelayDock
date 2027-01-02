# RelayDock

[English](README.md) | [简体中文](README.zh-CN.md)

**Your personal command deck for coding agents.**

You own the machines. Your agents do the work. RelayDock is where you dispatch,
supervise and verify them — from your phone, without babysitting terminals.

[![License MIT](https://img.shields.io/badge/license-MIT-417E38)](LICENSE)
[![Node.js 22.13+ on 22.x or 24+](https://img.shields.io/badge/Node.js-22.13%2B%20on%2022.x%20or%2024%2B-417E38)](#quick-start)

![RelayDock demo: six animated task states, streaming reply, live logs](docs/assets/demo.gif)

*MockAdapter simulates the tasks, host metrics, usage, quotas and costs in this demo.*

<details>
<summary>View desktop and mobile screenshots</summary>

| View | Desktop (1280px) | Mobile (390px) |
| --- | --- | --- |
| Overview | ![Demo dashboard](docs/assets/overview.png) | ![Mobile demo dashboard](docs/assets/overview-mobile.png) |
| Task detail | ![Demo conversation and patch](docs/assets/detail.png) | ![Mobile demo conversation](docs/assets/detail-mobile.png) |
| Quotas | ![Simulated provider budgets and usage](docs/assets/quotas.png) | ![Mobile simulated quotas](docs/assets/quotas-mobile.png) |

</details>

## Why RelayDock

Running one coding agent is easy. Running five across projects, models and
machines turns you into a full-time supervisor, checking terminals and asking
“Are you done yet?”

You set the goal and acceptance criteria. Agents do the work. You can ask an
independent verifier to check the evidence and get a push notification when a task finishes.

- **Dispatch** — queue tasks for Claude Code, Codex, Antigravity or OpenCode and follow streaming replies and tool calls live.
- **Evidence** — RelayDock checks submitted evidence for completeness. A [verifier](docs/api.md#independent-verification) reviewing a task must use a different provider from the worker.
- **Task graph** — see [dependencies](docs/api.md#task-dependencies), blocked tasks and parent tasks. Retry a failed task on its own.
- **Release gates** — check deployments before and after startup, including the configured tunnel. A failed post-release check triggers rollback.
- **Phone-first** — install the PWA and opt in to completion and approval alerts. The UI defaults to English or Chinese based on your browser language.
- **Built for agents too** — your orchestrator can dispatch tasks, wait for results and read a digest or report without loading full conversations.

## Quick start

Clone in Bash, then choose Docker or the installer.

```bash
git clone https://github.com/smilegithub01/RelayDock.git
cd RelayDock
```

**[Docker Compose v2](docs/configuration.md#docker)** — enter a strong token.

```bash
read -rsp 'RelayDock token: ' RELAYDOCK_TOKEN && echo
export RELAYDOCK_TOKEN
docker compose up --build -d --wait
```

**[One-click installer](docs/configuration.md#one-click-installer)** — use Node 24 LTS and pnpm 12.31.0.

```bash
scripts/install.sh
```

Run the start command the installer prints. Find your token in `~/.config/relaydock/.env`.

Open `http://127.0.0.1:8787`, enter your token and dispatch your [first task](docs/configuration.md#first-task).
Demo mode simulates agents until you enable a real executor.

> [!WARNING]
> RelayDock can run local commands through your agent CLIs. Use a strong token and
> test data only. Read [Security](SECURITY.md) before enabling a CLI or sharing access.

## Executors

| Executor | Notes |
| --- | --- |
| Claude Code | model selection, session resume |
| Codex | model selection, history import |
| Antigravity | history import |
| OpenCode | model selection, including DeepSeek when available |
| MockAdapter | simulated tasks and results, labeled Demo |

All real executors default to **off**. [Enable each explicitly](docs/configuration.md#executors).

## How it works

```
You (phone/desktop) ── RelayDock ──► agent CLIs on your machine
Your orchestrator agent ── API ──► dispatch · wait · digest · report
```

The quick start runs one self-hosted server with token authentication.
RelayDock needs no cloud account and sends no telemetry. CLI tasks get separate
Git workspaces by default. You can also use an existing directory or a linked
worktree. Task state persists across server restarts.

## Roadmap

![RelayDock evolution roadmap: Show HN launch, personal fleet, mobile approval, smart orchestration](docs/assets/roadmap.jpg)

- **Personal fleet** — connect your other computers and servers with one command.
  Plans include outbound-only node agents, capability labels and a cross-machine task graph.
- Generic CLI adapter config for any agent with a command line.
- Windows node support.

## Documentation

- [FAQ and comparison](docs/FAQ.md)
- [Configuration](docs/configuration.md) · [Dispatch API](docs/api.md)
- [Release gates](docs/release.md) · [Security](SECURITY.md)
- [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)
- [API for agents](llms.txt)

## License

[MIT](LICENSE)
