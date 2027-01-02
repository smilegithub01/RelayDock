# RelayDock

[English](README.md) | [简体中文](README.zh-CN.md)

**你的个人 coding agent 指挥台。**

机器是你的，活是 agent 干的。RelayDock 是你派活、监督、验收的地方——
在手机上完成，不用守着终端当监工。

[![License MIT](https://img.shields.io/badge/license-MIT-417E38)](LICENSE)
[![Node.js 22.13+ on 22.x or 24+](https://img.shields.io/badge/Node.js-22.13%2B%20on%2022.x%20or%2024%2B-417E38)](#快速开始)

![RelayDock 演示：六种任务状态动画、流式回复、实时日志](docs/assets/demo.gif)

*演示中的任务、主机指标、用量、配额和费用均由 MockAdapter 模拟。*

<details>
<summary>查看桌面和手机截图</summary>

| 页面 | 桌面端（1280px） | 移动端（390px） |
| --- | --- | --- |
| 总览 | ![演示总览](docs/assets/overview.png) | ![手机演示总览](docs/assets/overview-mobile.png) |
| 任务详情 | ![演示对话与文件变更](docs/assets/detail.png) | ![手机演示对话](docs/assets/detail-mobile.png) |
| 用量 | ![模拟配额与负载](docs/assets/quotas.png) | ![手机模拟配额](docs/assets/quotas-mobile.png) |

</details>

## 为什么用 RelayDock

跑一个 coding agent 很容易。跑五个——跨项目、跨模型、跨机器——
你就成了全职监工，来回切换终端，追问「完成了吗？」。

你定目标和验收标准，agent 执行。你可以让独立的验收 agent 核查证据，
在任务完成时接收手机推送。

- **派活**——把任务派给 Claude Code、Codex、Antigravity 或 OpenCode，实时看流式回复和工具调用。
- **验收证据**——RelayDock 自动检查已提交的证据包是否完整。[验收 agent](docs/api.md#independent-verification) 必须与执行该任务的 agent 使用不同的模型提供方。
- **任务图**——查看[依赖关系](docs/api.md#task-dependencies)、阻塞状态和父子任务。哪个任务失败，就单独重试哪个。
- **发布门禁**——启动前后检查部署，覆盖已配置的隧道访问路径。发布后检查失败会自动回滚。
- **手机优先**——可安装 PWA，按需开启任务完成与审批推送。中英文界面默认跟随浏览器语言。
- **也为 agent 设计**——调度 agent 可以通过 API 派活、等待结果、读取摘要或报告，无需加载完整对话。

## 快速开始

在 Bash 中克隆仓库，再从下面两种方式中选一种。

```bash
git clone https://github.com/smilegithub01/RelayDock.git
cd RelayDock
```

**[Docker Compose v2](docs/configuration.md#docker)**——输入强令牌。

```bash
read -rsp 'RelayDock token: ' RELAYDOCK_TOKEN && echo
export RELAYDOCK_TOKEN
docker compose up --build -d --wait
```

**[一键安装脚本](docs/configuration.md#one-click-installer)**——使用 Node 24 LTS 和 pnpm 12.31.0。

```bash
scripts/install.sh
```

运行安装脚本打印的启动命令。令牌保存在 `~/.config/relaydock/.env`。

打开 `http://127.0.0.1:8787`，填入令牌，派发[第一个任务](docs/configuration.md#first-task)。
启用真实执行器前，演示模式会模拟 agent 的行为。

> [!WARNING]
> RelayDock 能通过你的 agent CLI 在本机执行命令。请使用强令牌，
> 仅使用测试数据。启用 CLI 或共享访问权限前，请先读[安全说明](SECURITY.md)。

## 执行器

| 执行器 | 说明 |
| --- | --- |
| Claude Code | 选模型、会话续跑 |
| Codex | 选模型、历史导入 |
| Antigravity | 历史导入 |
| OpenCode | 可选模型，包括账号支持的 DeepSeek 模型 |
| MockAdapter | 模拟任务和结果，界面标明演示模式 |

真实执行器默认全部**关闭**，需要[逐个启用](docs/configuration.md#executors)。

## 工作方式

```
你（手机/桌面）── RelayDock ──► 你机器上的 agent CLI
你的调度 agent ── API ──► dispatch · wait · digest · report
```

一台自托管服务器在你的机器上运行 CLI。按快速开始安装后，访问需要令牌。
RelayDock 无需云账号，不发送遥测数据。CLI 任务默认使用各自的 Git 工作区，
也可选用已有目录或关联工作树。服务重启后保留任务状态。

## 路线图

![RelayDock 演进路线图：Show HN 发布、个人舰队、移动审批、智能编排](docs/assets/roadmap.jpg)

*路线图：1 人 · 多机 · 零入站端口。*

- **个人舰队**——用一条命令接入你的其他电脑和服务器。
  节点将仅主动向外连接，支持能力标签和跨机任务图。
- 通用 CLI 适配配置，任何有命令行的 agent 都能接。
- Windows 节点支持。

## 文档

以下详细文档均为英文。

- [FAQ 与对比](docs/FAQ.md)
- [配置](docs/configuration.md) · [Dispatch API](docs/api.md)
- [发布门禁](docs/release.md) · [安全](SECURITY.md)
- [更新日志](CHANGELOG.md) · [参与贡献](CONTRIBUTING.md)
- [给 agent 的 API](llms.txt)

## 许可证

[MIT](LICENSE)
