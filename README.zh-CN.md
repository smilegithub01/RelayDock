# RelayDock

[English](README.md) | [简体中文](README.zh-CN.md)

> 本文是 [README.md](README.md) 的简体中文翻译，可能滞后于英文版。英文版是规范来源；如有冲突，以英文版为准。

RelayDock 是一个可自托管的多智能体工作台。用电脑或手机浏览器将任务派发给 **Claude Code、Codex、Antigravity 和 OpenCode**，跟进进度并审查改动。

[![License MIT](https://img.shields.io/badge/license-MIT-417E38)](LICENSE)
[![Run tests with pnpm test](https://img.shields.io/badge/tests-pnpm%20test-3769A2)](#development)
[![Node.js 22.13+ on 22.x or 24+](https://img.shields.io/badge/Node.js-22.13%2B%20on%2022.x%20or%2024%2B-417E38)](#one-click-installer)

[快速开始](#quick-start) · [第一个任务](#first-task) · [常见问题与对比（英文）](docs/FAQ.md) · [执行器](#executors) · [自检](#first-run-doctor) · [架构](#architecture) · [更新日志（英文）](CHANGELOG.md) · [参与贡献](CONTRIBUTING.md) · [供 Agent 使用的 API](llms.txt)

**演示（模拟数据）** · 在线演示链接待发布 · [本地运行](#manual-development) · [构建纯前端演示站](#static-demo)

![RelayDock 演示：六种机器人状态、流式回复与实时日志](docs/assets/demo.gif)

录自运行中的 MockAdapter。任务、主机读数、用量、配额和花费均为模拟数据。

<details>
<summary>查看桌面和手机截图</summary>

| 页面 | 桌面端（1280px） | 移动端（390px） |
| --- | --- | --- |
| 总览 | ![演示总览](docs/assets/overview.png) | ![手机演示总览](docs/assets/overview-mobile.png) |
| 任务详情 | ![演示对话与文件变更](docs/assets/detail.png) | ![手机演示对话](docs/assets/detail-mobile.png) |
| 用量 | ![模拟配额与负载](docs/assets/quotas.png) | ![手机模拟配额](docs/assets/quotas-mobile.png) |

</details>

<a name="quick-start"></a>
## 快速开始

在 Bash 中选择一种方式。**Demo 会模拟任务。**

```bash
git clone https://github.com/smilegithub01/RelayDock.git
cd RelayDock
```

**[Docker Compose v2](#docker)** — 输入一个强令牌。

```bash
read -rsp 'RelayDock token: ' RELAYDOCK_TOKEN && echo
export RELAYDOCK_TOKEN
docker compose up --build -d --wait
```

**[一键安装脚本](#one-click-installer)** — Node 24 LTS、pnpm 12.31.0。

```bash
scripts/install.sh
```

运行它打印的命令。打开 `http://127.0.0.1:8787`。

<a name="first-task"></a>
## 第一个任务

1. 输入你的 Docker 令牌，或在可信设备上复制安装脚本令牌（位于 `~/.config/relaydock/.env`）。
2. 在 **派发任务 → 示例任务** 中，选择 **只读检查** 查看 Git 状态，或选择 **新建文件** 在 `hi.txt` 不存在时创建它。两者都能在全新的 Git 工作区中运行。发送前可以编辑提示词。
3. 检查模式和执行器，然后按 **派发**。在 **演示数据** 中，MockAdapter 模拟对话和差异。使用[真实执行器](#executors)时，所选 CLI 会接收提示词并可以运行本地命令。

这些按钮会保留你的执行器和模型，设置任务类型并清空角色指令。选择示例前请清除自定义草稿。只读提示词只是对 Agent 的请求，并不会限制文件权限。

> [!WARNING]
> 仅使用测试或练习数据。令牌同时授予访问支持的[本地历史](#local-history)的权限。启用 CLI 或共享访问前请阅读[安全](#security)。

<a name="features"></a>
## 功能

| 当你想要… | RelayDock 提供 |
| --- | --- |
| 并行运行任务 | 在**派发任务**中选择执行器和[模型](#model-selection)。每个 CLI 任务默认从独立的 Git 工作区开始。选择[独立工作树](#linked-git-worktrees)可从现有仓库开始。 |
| 跟进长任务 | 观看回复和工具调用实时流式输出。在同一会话中排队后续指令，或[恢复本地历史](#local-history)。 |
| 审查改动 | 打开**待处理**查看待审批、失败和卡住的任务。检查单个轮次的补丁或累计差异，并下载单个补丁文件。 |
| 查找过去的工作 | 按 **Ctrl/⌘ + K** [搜索](#global-task-search)标题、回复、路径和元数据。在**设置**中恢复已归档任务。 |
| 查看用量 | 检查并发数、已上报的 token 和可用的主机指标。[执行器健康](#executor-health)显示近期活动和疑似卡住。 |

<a name="executors"></a>
## 执行器

所有 CLI 开关默认**关闭**。安装 Git 和你选择的 CLI，以服务用户身份登录，然后在启动 RelayDock 前设置对应的[服务端开关](#configuration)。先运行[离线检查](#first-run-doctor)。

| 执行器 | 派发前缀 | 服务端开关 | 支持情况 |
| --- | --- | --- | --- |
| [Claude Code](#claude-code) | `@claude` | `RELAYDOCK_CLAUDE=1` | 真实 CLI，**默认关闭**。为非交互运行配置权限。 |
| Codex | `@codex` | `RELAYDOCK_CODEX=1` | 通过 `codex exec` 调用真实 CLI。 |
| Antigravity | `@antigravity` | `RELAYDOCK_ANTIGRAVITY=1` | 通过 `agy` 调用真实 CLI。 |
| OpenCode | `@opencode` | `RELAYDOCK_OPENCODE=1` | 通过 `opencode run` 调用真实 CLI。 |
| Local Ollama | `@ollama` | 无 | **仅模拟（Mock-only）**，真实 Ollama 执行器已列入计划。 |

当任一开关开启时，新任务只会运行在已启用的 CLI 上。失败不会切换到模拟模式。两种安装方式都不会安装或登录任何提供方。

<a name="installation-details"></a>
## 安装详情

<a name="docker"></a>
### Docker

保持[快速开始](#quick-start)的 shell 打开，以便继续执行 Compose 命令。Compose 在运行时要求提供令牌，并且只发布到回环地址。容器以 `node` 用户运行，状态和工作区保存在 `/data` 下的 `relaydock-data` 卷中。使用 `docker compose down` 停止会保留该卷。Docker 管理员可以检查容器环境变量。

容器内无法使用宿主机 CLI 和登录状态。要运行真实任务，请扩展镜像以加入 Git 和 CLI，在运行时提供其登录凭据，并在 Compose 中设置执行器开关。不要把凭据放进镜像层。

<a name="one-click-installer"></a>
### 一键安装脚本

使用 Node.js 22.13+（22.x 系列）或 Node.js 24+，以及 [pnpm 12.31.0](package.json)（`npm install -g pnpm@12.31.0`）。使用专用账户，或先把[本地历史](#local-history)指向测试数据。

[安装脚本](scripts/install.sh)检查版本、安装锁定依赖、构建各工作区，并创建或复用 `~/.config/relaydock/.env`。使用 `scripts/install.sh --dry-run` 预览。安装后，检查配置并使用打印的启动命令。

```bash
scripts/doctor.sh --installed
node --env-file="$HOME/.config/relaydock/.env" apps/server/dist/index.js --serve-web
```

仪表盘和 API 在回环地址上共享 `RELAYDOCK_PORT`。打开打印的 URL，输入 `RELAYDOCK_TOKEN=` 后面的值。环境变量优先于文件中的值。按 **Ctrl+C** 停止。要启用已登录的 CLI，请在私有文件中设置其开关并重新启动服务器。

<a name="first-run-doctor"></a>
### 首次运行自检

安装依赖后，在启动前运行 [`scripts/doctor.sh`](scripts/doctor.sh) 或 `pnpm run doctor`。较短的 `pnpm doctor` 运行的是 pnpm 自带的诊断。给脚本加上 `--installed` 可加载安装脚本的私有文件。[手动开发](#manual-development)的默认检查使用 shell 和 `relaydock.config.json`。

该检查保持离线且不修改配置。它检查 Node 和 pnpm 版本、API 和预览端口是否在回环地址、令牌是否存在、可执行文件路径，以及数据目录和工作区目录（或最近的已存在父目录）的写权限。它会显示已配置的模型和手动登录检查项。它从不启动执行器，也不验证提供方会话。

| 退出码 | 处理方式 |
| --- | --- |
| `0` | 检查通过。禁用的执行器（`OFF`）是可选项。 |
| `2` | 本地开发没有令牌。共享访问前请设置 `RELAYDOCK_TOKEN`。 |
| `1` | 按每条 `FAIL` 建议处理后重跑。已安装模式要求令牌。运行中的服务器可能已占用端口。 |

<a name="manual-development"></a>
### 手动开发

使用与安装脚本相同的 Node.js 和 pnpm 版本。要使用模拟任务进行本地试用，请运行

```bash
pnpm install --frozen-lockfile
pnpm dev:demo
```

打开 `http://127.0.0.1:5173`，在页头中查找**演示**。此命令忽略执行器设置和令牌，状态保存在内存中，API 端口为 8790。按 **Ctrl+C** 停止两个进程。

要进行带配置的开发，请在 shell 中设置[服务端变量](#configuration)，运行 `pnpm run doctor` 并解决所有失败项。运行 `pnpm dev` 可在 `http://localhost:5173` 获得热重载，或运行 `pnpm start` 在 `http://127.0.0.1:4173` 构建并预览。两者默认都代理到 8787 端口的本地 API。

> [!IMPORTANT]
> **远程访问**需要可信的 HTTPS 隧道或反向代理，以及强 `RELAYDOCK_TOKEN`。将其指向已认证的仪表盘，验证匿名 `GET /api/overview` 返回 `401`，并在日志中隐去 SSE 查询字符串。保持 `dev:demo` 仅本地使用。RelayDock 不启动隧道。临时主机名变化后需要重新登录并[安装 PWA](#pwa-and-temporary-tunnel-domains)。参见[安全](#security)。

<details>
<summary>在 Demo 模式中尝试一次审查</summary>

1. 在**派发任务**中输入 `@codex Add a cache option` 并按 **Enter**。任务会在对话视图中打开。
2. 当出现 **待审批** 时，在**待处理**或任务详情中选择 **查看变更**，检查对 `src/options.ts` 的模拟改动。任务详情还会显示 **验收证据**，其中包含检查、净变更、工具调用和步骤。
3. 在 **追加指令** 下，使用 **追问** 发送 `Check the cache setting.`。观察同一对话中的 **第 2 轮**，然后选择 **接受** 一键批准。要拒绝，选择 **拒绝**，然后选择 **确认拒绝**。拒绝会将任务设为 `stopped` 并保留工作区中的改动。

</details>

<a name="static-demo"></a>
### 纯前端演示站

安装依赖后，在仓库根目录运行 `pnpm build:demo`。将 `apps/web/demo/dist/` 下的全部文件放在静态 HTTPS 站点的根目录或子目录即可。也可在本地运行 `python3 -m http.server 8080 --bind 127.0.0.1 --directory apps/web/demo/dist`，打开 `http://127.0.0.1:8080/`。

页头会显示**模拟数据**。浏览器中的 MockAdapter 驱动总览、任务派发、追问、审批、日志和用量。页面使用哈希路由，无需 API 服务、CLI、令牌或路由重写。刷新会重置模拟任务。请使用练习内容，草稿可能保存在浏览器中。

仅发布纯前端演示站的构建产物。请将无鉴权的 `pnpm dev:demo` 服务限制在本机回环地址。详见[网络访问与隧道（英文）](SECURITY.md#network-exposure-and-tunnels)。

<a name="release-from-a-checkout"></a>
## 从检出目录发布

在带有 Bash、`ss`、`flock`、`nohup` 和 curl 的 Linux 上，先安装锁定依赖。在干净的仓库根目录中，选择你打算运行的 branch 和 commit。**请匹配正在运行实例的端口和数据目录。** 发布会中断进行中的工作。

```bash
scripts/release.sh --dry-run
scripts/release.sh
```

试运行会打印计划。发布会检查两个监听端口是否对应本检出目录的 Node 入口，发送 SIGTERM 并等待退出，然后运行 `pnpm build`。未知监听器或停止超时会取消构建。脚本会在回环地址上启动构建后的服务器和 Vite 预览，并记录它们的 PID。它会检查 Web 根路径是否返回 HTTP 200，以及 API 的 `/api/overview` 是否返回 200 或 401（不发送凭据）。健康检查失败时会以非零状态退出并指向日志。构建失败会让服务保持停止状态。

使用[服务端配置](#configuration)设置 `RELAYDOCK_PORT`（8787）、`RELAYDOCK_WEB_PORT`（4173）和 `RELAYDOCK_DATA_DIR`（默认 `~/.local/share/relaydock`）。通过环境变量提供密钥，或将 `RELAYDOCK_ENV_FILE` 指向仓库外受信任的私有 Bash 文件。两个命令都会 source 该文件，因此只能写赋值语句。其中的值会覆盖继承的环境变量。

| 发布变量 | 默认值或行为 |
| --- | --- |
| `RELAYDOCK_TIMEOUT` | 关闭和健康检查各 30 秒。 |
| `RELAYDOCK_STATE_DIR` | `~/.local/state/relaydock`，用于保存 `server.pid`、`web.pid` 和日志。 |
| `RELAYDOCK_SERVER_LOG`、`RELAYDOCK_WEB_LOG` | 追加到状态目录中的 `server.log` 和 `web.log`。 |
| `RELAYDOCK_VITE_CONFIG` | 可选，指向现有私有 Vite 预览配置的绝对路径。保持其 API 代理与服务端端口一致。 |
| `RELAYDOCK_TUNNEL_LOG` | 从 `/tmp/relaydock-tunnel.log` 读取当前快速隧道。脚本从不管理 cloudflared。 |
| `RELAYDOCK_TUNNEL_URL_FILE` | 将已确认的 HTTPS URL 保存到 `~/.config/relaydock/tunnel-url` 并打印。未确认的隧道会发出警告，不改动先前文件。 |
| `RELAYDOCK_WEBHOOK_URL` | 可选的可信端点。确认 URL 后，POST JSON，包含 `domain`（主机名）、`commit`（Git SHA）和 `time`（UTC）。投递失败会警告，发布仍算成功。 |

<a name="configuration"></a>
## 配置

[Adapter Hub](apps/server/src/hub.ts) 在启动时选择其[执行模式](#executors)。真实任务需要配置 CLI 自身的认证，并让 `RELAYDOCK_TOKEN` 远离 Vite（不要使用 `VITE_*`）。

仓库根目录中可选的 `relaydock.config.json` 接受 `workspaceRoot`、`dataDir`、`port`、`webPort`、`timeZone`、`hostLabel`、`stuckThresholdMs` 和 `executors`。每个执行器（`claude`、`codex`、`antigravity`、`opencode`）接受 `enabled`、`bin`（绝对路径）、`defaultModel`、`models` 和 `discoverModels`。环境变量优先于单个配置字段。所有字段都是可选的。

<details>
<summary>环境变量</summary>

| 服务端变量 | 默认值 | 用途 |
| --- | --- | --- |
| `RELAYDOCK_CLAUDE` | 关闭 | 设为 `1` 以使用 `claude --print` 运行 [Claude Code](apps/server/src/ClaudeAdapter.ts)。 |
| `RELAYDOCK_CODEX` | 关闭 | 设为 `1` 以运行 [`codex exec`](apps/server/src/CodexAdapter.ts)。 |
| `RELAYDOCK_ANTIGRAVITY` | 关闭 | 设为 `1` 以运行 [`agy`](apps/server/src/AntigravityAdapter.ts)。 |
| `RELAYDOCK_OPENCODE` | 关闭 | 设为 `1` 以运行 [`opencode run`](apps/server/src/OpenCodeAdapter.ts)。 |
| `RELAYDOCK_TOKEN` | 未设置 | 要求所有 API 请求携带共享访问令牌，并启用本地历史。 |
| `RELAYDOCK_VAPID_SUBJECT` | 项目 URL | 发送给推送服务的公开 `mailto:` 或 HTTPS 联系 URI。请设为运营者的联系 URI。 |
| `RELAYDOCK_PORT` | `8787` | 回环地址上的 API 端口。配合 `--serve-web` 也提供仪表盘。只有 `--container` 会监听所有容器接口。 |
| `RELAYDOCK_WEB_PORT` | `4173` | `pnpm start` 使用的 Vite 预览端口。 |
| `RELAYDOCK_DATA_DIR` | `~/.local/share/relaydock` | 任务快照、标记和私有推送数据。每个实例使用单独目录。 |
| `RELAYDOCK_WORKSPACE_ROOT` | `~/work/relaydock-workspaces` | 隔离 CLI 工作区的父目录。 |
| `RELAYDOCK_<CLI>_MAX` | `2` | 每个执行器的并发任务数（`<CLI>` = `CLAUDE`/`CODEX`/`ANTIGRAVITY`/`OPENCODE`）。 |
| `RELAYDOCK_<CLI>_TIMEOUT_MS` | `1800000` | 每轮超时毫秒数。 |
| `RELAYDOCK_TIME_ZONE` | `Asia/Shanghai` | 总览中**今日用量**的统计时区，例如 `America/New_York` 或 `UTC`。 |
| `RELAYDOCK_HOST_LABEL` | 真实模式下为服务端主机名 | 主机指标旁的公开名称。可以使用不含敏感信息的别名隐藏系统主机名。 |
| `RELAYDOCK_STUCK_THRESHOLD_MS` | `720000` | 任务事件静默 12 分钟后发出警告。接受正整数的毫秒值。 |
| `RELAYDOCK_<CLI>_BIN` | PATH 上的 CLI 命令 | 可执行文件的绝对路径。 |
| `RELAYDOCK_<CLI>_MODEL` | CLI 默认值 | 新任务的默认模型。 |
| `RELAYDOCK_<CLI>_MODELS` | 未设置 | 逗号分隔的模型 ID 列表，不含空格。 |
| `RELAYDOCK_<CLI>_DISCOVER_MODELS` | 除非提供了列表，否则开启 | 设为 `1` 尝试支持的 CLI 发现，或设为 `0` 跳过发现。Claude Code 仅使用已配置的选项。 |

修改 `relaydock.config.json` 中的 `timeZone`、`hostLabel` 或对应环境变量后，重启服务即可生效。例如，`{"timeZone":"UTC","hostLabel":"构建机"}` 会更新总览标签，并按 UTC 零点划分每日用量。演示模式会标记模拟主机指标，默认隐藏系统主机名。`pnpm dev:demo` 只读取上述两个环境变量，纯前端演示站使用默认值。

在**设置**中可以停用执行器或更改共享并发上限，重启后重置。真实模式下，**今日用量**按所选时区的每轮开始日期统计 CLI 上报的 Token，包含已归档任务，排除模拟任务和导入前的轮次。**用量**页的趋势按浏览器本地时间和可见任务的创建日期汇总。

</details>

<a name="claude-code"></a>
### Claude Code

安装 `claude` 并以服务用户身份登录。设置 `RELAYDOCK_CLAUDE=1`，或在配置中启用 `executors.claude`。如果命令不在 PATH 中，请使用 `RELAYDOCK_CLAUDE_BIN`。运行 `pnpm run doctor` 检查可执行文件。在**派发任务**中选择 **Claude Code CLI**，或输入 `@claude`。API 客户端可将 `claude` 用作 `provider` 或 `fallbackProvider`。

RelayDock 通过 stdin 将提示词发送给 `claude --print --verbose --output-format stream-json`，并保留 Claude 的权限检查。为非交互使用配置允许的工具。后续指令会传入 `--resume` 以及为该任务保存的私有会话 ID。本地历史导入仅覆盖[列出的来源](#local-history)。旧的 `claude_code` Demo 任务仍为模拟任务。

对于模型选择器，将 `RELAYDOCK_CLAUDE_MODELS` 设为账户可用的逗号分隔 ID 或别名列表。`GET /api/models?provider=claude` 读取此配置，不会启动对话。

<a name="model-selection"></a>
### 模型选择

在**派发任务**中，选择一个执行器，然后选择模型。诸如 `@codex` 的提示词前缀也会切换选择器。浏览器会在本地存储中记住每个执行器上次的选择。选择第一项可清除选择并使用执行器默认值。选择器显示已配置的默认值或 **默认（未指定）**。已保存但不在列表中的选择会回退到该选项。

使用 `RELAYDOCK_CLAUDE_MODEL`、`RELAYDOCK_OPENCODE_MODEL`、`RELAYDOCK_CODEX_MODEL` 或 `RELAYDOCK_ANTIGRAVITY_MODEL` 为新任务设置默认值。任务的 `model` 保留显式 ID、已配置的默认值，或者当两者都不存在时，保留 CLI 报告的第一个模型 ID。后续指令会在重启后保留该选择和会话。

卡片、详情和用量页 偏好 `actualModel`，即 CLI 报告的最新有效模型 ID。它可能与所选别名不同。UI 会回退到 `model`，再回退到 **默认（未指定）**。当 CLI 不提供 ID 时，报告和 brief 会省略 `actualModel`。这些响应中缺失的 `model` 保持为 `null`。

**用量** 显示选定执行器和时间窗口内的输入 token 占比。它用总输入除以总输入加输出，仅使用两项计数都存在的任务。分母为零时显示 **暂不可用**。Claude 的轮次结果分别报告新输入、缓存写入和缓存读取。RelayDock 将它们各加一次。较高的占比可能表明重复读取上下文。在得出成本结论前请审查提示词。真实模式不估算费用。Demo 的配额条包含模拟历史用量，会话花费仅汇总可见的模拟会话。

RelayDock 按需查询已启用的 CLI：`opencode models --standalone`、`codex debug models` 或 `agy models`。每次查询超时五秒，并缓存五分钟。总览加载独立进行。[自检](#first-run-doctor)只报告已配置的默认值和模型数量。选择器显示实时发现结果。

要固定选择器选项，请在 `relaydock.config.json` 中设置 `models`。请将这些示例 ID 替换为你账户可用的 ID。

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

为该执行器添加 `"discoverModels": true`，仅当 CLI 发现失败、超时或未返回有效 ID 时使用该列表。没有可用 ID 时，选择器只提供默认选项。编辑配置后重启 RelayDock。

<a name="dispatch-api"></a>
### Dispatch API

`GET /api/models?provider=opencode` 返回 `provider`、可选的 `defaultModel`、`models`（ID 数组）和 `source`（`cli`、`configured` 或 `default`）。其他已启用的提供方使用相同端点。

`POST /api/tasks/dispatch` 接受可选的字符串 `model`。显式 ID 会覆盖服务端默认值。省略它则使用已配置的默认值，或让 CLI 自行选择。该列表仅提供建议，因此 API 调用方可以在发现列表列出之前提供新 ID。RelayDock 会在首次及恢复的 CLI 运行中把该 ID 作为单个 `--model` 参数传入。

ID 必须以 ASCII 字母或数字开头，长度不超过 256 个字符。后续字符可以包含字母、数字、`.`、`_`、`/`、`@`、`:`、`+` 和 `-`。支持 OpenCode 的 `#variant` 后缀。空值、非字符串或格式错误的值（包括空白或分号）会返回 HTTP 400，且不创建任务。

**岗位角色。** `POST /api/tasks/dispatch` 接受可选的 `role` 字段，取值为：`research`、`formalizer`、`executor`、`perf`、`lander`、`verifier`。未知值或非字符串值会返回 HTTP 400，且不创建任务。角色会保存在任务上，并出现在任务卡片、任务详情、报告和 brief 中。未指定角色的任务保存 `null`，没有该字段的旧快照读取为 `null`。

| 角色 | 专属约束 |
| --- | --- |
| `research` | 仅研究：调查并验证，不修改代码；对于开源愿景，在线调研相关需求和产品想法；产出带来源和拒绝理由的候选列表；由所有者决定是否采纳。 |
| `formalizer` | 仅形式化：将模糊请求转化为具有可证伪完成检查的明确任务；不修改代码。 |
| `executor` | 实现并自测；推送分支并开启 PR；不合并。 |
| `perf` | 先测量以定位瓶颈；优化必须在同一基准下报告前后数据；绝不编造数字。 |
| `lander` | 审查分支和 PR，给出通过或退回；不写入 main，也绝不合并；合并属于所有者。 |
| `verifier` | 只读核对任务卡、差异和证据包，逐条裁决验收项。绝不改代码或合并。 |

每个角色模板都共享同一骨架：真实目标、范围与明确的非范围项、可证伪的完成检查、证据要求、停止条件和红线（绝不编造数字，绝不把模拟或演示数据当作真实数据，过程文档不得进入公开仓库）。服务端从骨架加上角色约束组装角色的提示词前缀。提供的提示词接在前缀之后。如果提示词为空或缺失，则以前缀作为提示词占位符。

每个角色都要求 Agent 默认将交接限制在三个往返以内，另起一轮前先停止并报告，将日常和定时任务隔离到独立会话中，并为可复用能力复用技能。这些是提示词指令。服务端不会自动交接任务，也不会强制执行轮次上限。

Web 派发表单有角色选择器（可选，默认无角色）。有角色的任务卡片和任务详情会显示角色。

向 `POST /api/tasks/dispatch` 发送 JSON 请求体。省略 `cwd` 可创建隔离的 Git 工作区。要在现有项目中运行 Claude Code、Codex、Antigravity 或 OpenCode，请在**服务器上**提供其绝对路径。

```json
{
  "provider": "opencode",
  "model": "opencode/deepseek-v4.1-flash-free",
  "taskType": "coding",
  "prompt": "Add a test for the cache option.",
  "cwd": "/srv/projects/example"
}
```

服务器会解析符号链接，并检查 `cwd` 是否为指向现有目录的字符串。无效值（包括相对路径、缺失路径和文件）会返回 HTTP 400，且不创建任务。普通派发时，Demo 模式会验证目录，然后忽略它。

当 `worktree` 省略或为 false 时，RelayDock 使用提供的目录，不会运行 `git init` 或删除该目录。后续指令会在服务器重启后复用解析后的路径。如果目录消失，任务报告 `workspace_missing`。

要在派发时允许第二个提供方，请发送不同的 `fallbackProvider`。

```json
{
  "provider": "codex",
  "fallbackProvider": "opencode",
  "taskType": "coding",
  "prompt": "Run the unit tests.",
  "idempotencyKey": "tests-42"
}
```

已启用的主提供方始终优先。如果 Codex 被禁用而 OpenCode 已启用，任务具有 `provider: "opencode"` 和 `routedFrom: "codex"`。对于直接派发，报告和 brief 都返回 `routedFrom: null`。省略 `model` 使用所选提供方的默认值。显式模型 ID 原样传递。

未知的回退提供方或与主提供方相同的回退会返回 HTTP 400。禁用的主提供方没有启用的回退时返回 HTTP 409。两种错误都不会创建任务。[重试](#retrying-commands)会返回已接受的任务，即使开关已经变化。路由只在派发时决定一次。卡住、速率限制和运行时失败绝不会切换执行器。

在 Git 工作树中，`GET /api/tasks/:id` 返回 `diffs`，文件路径相对于 `cwd`，并包含新增和删除行数。RelayDock 在第一轮之前捕获工作文件，并将自己的 Git 索引和对象保存在 `RELAYDOCK_DATA_DIR/snapshots` 下。不在 Git 工作树中时，`diffs` 保持为空。

**CLI 会就地编辑文件。** 路径验证有助于避免错误。它不提供沙箱。任何拥有服务器令牌的人已经可以通过提示词以服务器账户的权限运行命令。请保持数据目录私有并位于项目之外，因为快照可能包含文件内容。

<a name="linked-git-worktrees"></a>
### 关联 Git Worktree

在**派发任务**中打开 **独立工作树**，并输入仓库在服务器上的绝对路径。等价于向 `POST /api/tasks/dispatch` 发送：

```json
{
  "provider": "codex",
  "taskType": "coding",
  "prompt": "Update the parser tests on a separate branch.",
  "cwd": "/srv/projects/example",
  "worktree": true
}
```

该选项默认为 false。非布尔值、目录缺失、非 Git 目录或没有提交的仓库都会返回 HTTP 400。创建失败返回 409。这两种情况都不会在源目录中启动任务。Demo 会验证 Git 目录、模拟生命周期，并保持仓库不变。

每个 CLI 任务都从源 `HEAD` 的关联检出根目录开始，位于分支 `relaydock/<short-task-id>`。路径为 `<git-common-dir>/relaydock-<short-task-id>`，因此源工作树和索引保持不变。不会复制本地改动、被忽略的文件和未跟踪文件。后续指令会复用该检出目录。Git 对象和引用共享，CLI 仍拥有服务账户的权限。RelayDock 会在 Git 锁竞争后分别等待 200、400、800 毫秒并重试，最多三次。

卡片、详情和报告会暴露 `worktree.path`、`branch`、`baseRef`、`cleanup` 和 `mergeTree`。请将这些响应和事件流视为私有数据。旧任务省略 `worktree`。清理状态包括 `unchecked`、`clean`、`dirty` 和 `removed`。任务结束时 RelayDock 会保留检出目录。合并前请审查最新结果并运行项目测试。

- **重新检查** 会向 `POST /api/tasks/:id/worktree` 发送 `{"action":"check"}`。在任一分支发生改动后使用。报告会记录上次检查结果。在干净检出目录上，`git merge-tree --write-tree` 会比较原始分支的最新提交与任务提交。`merge_tree` 检查和 `worktree.mergeTree` 在未检测到文本冲突时为 `true`，有冲突时为 `false`，无法验证时为 `null`，包括有未提交改动、源 HEAD 分离、目标不可用或 Git 不支持的情况。通过检查并不保证合并安全。
- **清理工作树 → 确认清理** 会向同一端点发送 `{"action":"cleanup","confirm":true}`。只有已完成且干净的任务才符合条件。RelayDock 会再次检查路径、分支和 `git status --porcelain`，包括已暂存、未跟踪和被忽略的文件。请在显示的路径手动处理剩余文件后重新检查。缺少确认返回 400。清理被阻止返回 409。删除使用 Git 且不带强制参数，保留分支和提交，并结束该目录中的后续指令。

<a name="global-task-search"></a>
### 全局任务搜索

页头搜索会打开全局搜索页面，快捷键为 **Ctrl/⌘ + K**。输入会做防抖处理，每条结果链接到任务详情页。页面显示标题、执行器、状态、更新时间以及带匹配字段标签的有界摘录。API 响应直接获取，不由 Service Worker 缓存。

`GET /api/search?q=<keywords>&limit=<n>` 搜索当前内存中的任务详情。匹配为不区分大小写的子串匹配，范围包括任务标题、最新回复块、改动文件路径、执行器、模型、来源和状态。空格分隔的关键词采用 AND 语义，包括关键词匹配不同字段的情况。`limit` 默认为 20，超过 50 的值会被截为 50。空或仅空白的 `q`，以及非正或非数字的 `limit` 返回 HTTP 400。

响应结构如下。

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

结果按 `updatedAt` 降序排列。每条摘录最多 240 个 Unicode 码点，包含第一个匹配词附近的短上下文窗口。`searchedTasks` 记录当前内存数据范围。当该范围包含已归档任务时，`archivedIncluded` 为 true。搜索从不返回完整对话内容。

<a name="retrying-commands"></a>
#### 重试命令

在 `POST /api/tasks/dispatch`、`POST /api/tasks/:id/steer` 或 `POST /api/history/:id/resume` 的 JSON 请求体中提供可选的 `idempotencyKey`。它遵循与 `source` 相同的规则（1–64 个字符）。无效键返回 HTTP 400。例如，向任务的 steer 端点发送 `{"instruction":"Run the checks","idempotencyKey":"client-7/checks-42"}`。

为每个操作生成唯一键，并在响应丢失时复用它。第一个成功请求会开启一个 **24 小时**窗口。并发或更晚的重试会返回 HTTP 200 和原始任务的当前状态，并带上 `deduplicated: true`，不会安排更多工作。重试不会延长窗口。所有调用方共享 dispatch 命名空间。Steer 和 history resume 各自将键限定到目标任务 ID。不同指令（包括取消）请使用新键。

浏览器会自动生成键，并在快速重复点击派发或重试未变化的草稿时复用。服务端将已接受的键保存在 `RELAYDOCK_DATA_DIR` 下的私有任务快照中。内存 Demo 在重启后会丢失这些键。

<a name="dispatch-wait-and-collect-a-report"></a>
#### 派发、等待并收集报告

这些可选的派发字段会在后续指令和重启后保留在任务上。它们会出现在任务快照中，包括总览和详情响应。无效值会在创建任务前返回 HTTP 400。

| 字段 | 含义 |
| --- | --- |
| `title` | 非空单行标题，最多 120 个 Unicode 码点。省略时跳过岗位模板，取提示词的首个非空行，最多保留 80 个码点（含省略号）。只提供岗位时使用岗位名。旧任务标题保持不变。 |
| `source` | 调用方标签，使用上述模型 ID 语法，限制为 64 个字符。Web UI 发送 `window`。省略或旧值显示为 `unknown`。该标签由调用方自行声明。 |
| `jobCardPath` | 服务器路径语法中的绝对路径，最多 4,096 个 UTF-16 代码单元，不含控制字符。文件可以位于另一台机器上。RelayDock 原样保存路径，从不打开文件或检查其是否存在。在任务详情中打开 **任务信息** 可查看路径。 |
| `parentTaskId` | 现有 RelayDock 任务的 ID，包括已归档任务。根任务请省略此字段。根任务和旧快照返回 `null`。 |
| `role` | 六种岗位角色之一：`research`、`formalizer`、`executor`、`perf`、`lander`、`verifier`。省略或 `null` 会保存为 `null`。无效值返回 400。 |

交接时，请将前一任务的 `id` 作为 `parentTaskId`，并使用新的 dispatch 键。新任务拥有自己的提示词、会话和工作区选择。**New task with summary** 会自动设置父任务。[重试](#retrying-commands)会保留原始父任务。

点击卡片上的 **续自** 可打开其父任务。在任务详情中，**谱系** 会链接到父任务，并列出总览中的直接子任务及其标题和状态。已归档的父任务仍可通过 ID 访问。没有父任务或可见子任务时，该部分隐藏。

在[内存 Demo 服务器](#manual-development)、curl 和 jq 上试用。对于需要认证的服务器，更改 base URL 并使用私有 curl 配置进行认证。

```bash
api=http://127.0.0.1:8790/api
id=$(curl -fsS --json '{
  "provider": "opencode", "taskType": "coding", "prompt": "Check the cache option.",
  "source": "xiaolian", "jobCardPath": "/srv/cards/cache.md"
}' "$api/tasks/dispatch" | jq -er .id)
curl -fsS "$api/tasks/$id/wait?timeoutMs=30000" | jq
curl -fsS "$api/tasks/$id/report" | jq
```

`GET /api/tasks/:id/wait` 返回 `id`、`status`、`updatedAt` 和 `timedOut`。对于 `completed`、`failed`、`stopped` 或 `needs_review` 会立即返回。否则等待这些状态之一或截止时间。提供一个 1 到 600,000 的整数 `timeoutMs`（默认 30,000）。无效值返回 HTTP 400。超时返回 HTTP 200、最新状态和 `timedOut: true`。再次调用可继续等待。等待不占用执行器槽位，断开连接不会停止任务。

`GET /api/tasks/:id/report` 在任意状态下都可用。两种读取对未知任务都返回 HTTP 404。报告包含 `id`、`title`、`parentTaskId`、`provider`、`routedFrom`、`model`、可选的 `actualModel`、`source`、`jobCardPath`、`role`、绝对 `cwd`、`status`、`createdAt` 和 `updatedAt`。缺失的父任务、模型、任务卡、工作区或创建时间为 `null`；缺失的角色为 `null`。报告可能包含本地路径和回复文本，请视为私有数据。

| 报告字段 | 解释 |
| --- | --- |
| `durationMs` | 自创建以来的实际耗时，包含排队时间。在四个终止状态下停在 `updatedAt`。不可用时为 null。 |
| `usage` | 累计的 CLI 上报 `input_tokens` 和/或 `output_tokens`。显式零值会保留。未上报的计数器会省略。没有计数器或处于 Demo 模式时值为 `null`。 |
| `changedFiles` | 各轮次中已保存净差异里的文件数。已回退的文件不计入。零也涵盖没有捕获差异的任务。 |
| `finalReply` | 在终止状态下，当前轮次最后一条回复的前 2,000 个 Unicode 码点。否则为 `null`。`finalReplyLimit` 和 `finalReplyTruncated` 给出限制和是否省略了文本。 |
| `evidence.files` | 前 50 个净变更，格式为 `{path, additions, deletions}`。文件更多时 `evidence.filesTruncated` 为 true。 |
| `evidence.totals` | 整个净差异的 `{files, additions, deletions}`。`files` 等于 `changedFiles`。 |
| `evidence.tools` | 各轮次的工具调用计数，格式为 `{total, ok, error, running}`。 |
| `evidence.steps` | 各轮次的步骤计数，格式为 `{total, done, failed, active, pending}`。 |
| `checks` | 由 `{id, label, passed}` 组成的数组。只有 `true` 表示检查通过。`false` 表示失败，`null` 表示未知或不适用。 |

RelayDock 从已保存的任务快照派生证据和检查，不运行工具或调用模型。这些检查描述已记录的活动，不能证明工作满足原始请求。

| 检查 ID | 何时通过 | 何时返回 `null` |
| --- | --- | --- |
| `terminal` | 任务到达四个结束等待的状态之一，包括 `needs_review`。 | 从不 |
| `reply_present` | 当前轮次有非空最终回复。 | 任务非终止状态 |
| `usage_reported` | 至少上报了一个 CLI token 计数器，包括显式零值。 | Demo 或缺少计数器 |
| `no_tool_errors` | 没有已记录的工具调用状态为 `error`。 | 没有工具调用 |
| `diff_captured` | 净差异包含至少一个文件。 | 没有记录 `cwd` |
| `not_interrupted` | 没有记录服务器中断。 | 从不 |
| `not_stuck` | 活动监视器没有卡住警告。 | 已暂停或不在 `running`、`streaming`、`building` 状态 |
| `merge_tree`（仅关联 Worktree） | Git 在已检查提交之间未发现文本冲突。 | 待检查、有未提交改动或无法验证的检出目录 |

<a name="handoff-brief"></a>
#### 独立验收

1. 对已结束或等待审批的执行任务，向 `POST /api/tasks/:id/evidence` 提交证据包。`commit` 为 Git 提交哈希，`tests` 包含非空的 `command` 和相等的正整数 `passed`、`total`。`changedFiles` 为非空的文件路径数组，`screenshots` 为截图引用数组。`tunnelCheck` 包含数字型 HTTP 2xx 状态码 `status` 和带时区的 ISO 时间戳 `checkedAt`。
2. 如省略隧道检查，或纯后端、文档任务使用空截图数组，须在顶层 `skipReason` 说明原因。界面变更必须有截图。响应包含总结果 `passed` 及逐字段判定和原因。HTTP 422 会记录未通过的清单。HTTP 200 表示字段完整，仍需核对引用的原始证据。
3. 派发 `role: "verifier"`，用 `parentTaskId` 指向执行任务，在提示词中提供任务卡与差异或可读取的引用。系统自动传入校验通过的证据包。请求和实际路由的执行器都必须与父任务不同，否则返回 HTTP 400 且不创建任务。无父任务时不限制执行器。
4. 任务详情与 `GET /api/tasks/:id/report` 的 `verification` 显示验收结果。只读验收者返回 JSON，包含总裁决 `verdict`（`pass` 或 `fail`）与 `checks` 数组。每项给出 `check`、`result` 和证据引用 `evidence`，失败时用 `missing` 说明缺失或未通过的内容。证据包缺失或校验失败时不能通过。替换证据或开始新一轮执行会清除旧裁决。验收不会触发合并。

### 交接 Brief

在更换执行器或继续长对话前，使用 `GET /api/tasks/:id/brief`。它读取任意状态的已保存快照，不调用模型，对未知任务返回 HTTP 404。请将响应视为私有数据。它包含报告的 `id`、`title`、`parentTaskId`、`provider`、`routedFrom`、`model`、可选的 `actualModel`、`status`、`source`、`jobCardPath`、`role`、脱敏的 `cwd`、`observedTurns` 和 `usage`，不可用值的 null 规则相同。

| 字段 | 内容 | 省略标记 |
| --- | --- | --- |
| `changedFilePaths` | 各轮次净差异中的前 20 个路径，不含已回退文件。 | `changedFilePathsTruncated` |
| `firstPromptExcerpt` | 第一条提示词的前 500 个 Unicode 码点，或 `null`。 | `firstPromptExcerptTruncated` |
| `lastReplyExcerpt` | 最新非空回复（包括实时文本）的前 1,000 个 Unicode 码点，或 `null`。 | `lastReplyExcerptTruncated` |

`contextEstimate` 包含 `estimated: true`、可读的 `basis` 和 `estimatedTokens`。它统计省略限制之前存储的所有轮次提示词和回复块，不含工具、日志和补丁。每个 ASCII 码点计为 ¼ token，每个其他码点（包括中文）计为 1 token。总和只向上取整一次。没有文本时估算为 `null`。该粗略估算不能确定计费或剩余上下文。只有 `usage` 包含 CLI 上报的计数。

<a name="handoff-continuation"></a>
### 交接续跑

`POST /api/tasks/:id/handoff` 根据已保存的交接 brief 创建新的子任务。该端点从不自行开始交接。必须由人或其他明确授权的客户端在审查 brief 后请求。父任务必须存在，否则返回 404。

可选 JSON 字段为 `provider`、`fallbackProvider`、`prompt` 和 `idempotencyKey`。提供方默认为父任务的提供方。提供方选择遵循派发规则，因此禁用的提供方可以路由一次到已启用的回退方。如果两者都未启用，端点返回 409 且不创建任务。子任务使用 `source: "handoff"`、`parentTaskId` 设为父任务 ID，并在有工作区时使用父任务的工作区。它拥有自己的任务 ID 和会话。

子任务提示词由服务端从有界、确定性的摘录组装，包含父任务标题、状态、已观察轮次、改动文件名、最新回复摘录和可选附加指令。绝对工作区路径会从此提示词中移除，类令牌值会被脱敏。长摘录标记为已截断。响应为 201 并包含子任务。复用已接受的幂等键会返回 200 和同一子任务，带 `deduplicated: true`，且不再创建任务。

任务报告和 brief 会暴露 `handoffSuggested`。仅当任务提供方为 Codex 且 `observedTurns` 至少为 65 时为 true。Web 详情页会为该提醒和终止任务显示 **交接续跑**。它会先打开 brief 预览和可选指令字段。需要第二次点击 **确认交接续跑** 才发送 POST，成功后跳转到子任务详情页。65 轮警告使用相同的手动确认入口。不存在自动交接。

<a name="task-digest-and-activity"></a>
### 任务摘要与活动

`GET /api/digest` 使用总览的未归档任务集作为 `counts` 和 `attention`。`counts` 包含每个主要状态，即使为零。无事需关注时 `attention` 为空数组。每条包含 `id`、`provider`、`source`、`updatedAt`、`status`、最多 80 个 Unicode 码点的标题，以及一个 `reason`：`needs_review`、`failed`、`suspected_stuck` 或 `interrupted`。紧凑的 `executors` 对象将每个已配置提供方映射到 `{enabled, running, suspectedStuck}`，数据来自[执行器健康](#executor-health)。

未暂停的 `running`、`streaming` 或 `building` 任务在**超过 12 分钟**没有适配器事件后获得 `suspectedStuck: true`。可在配置文件中设置 `stuckThresholdMs`，或在环境中设置 `RELAYDOCK_STUCK_THRESHOLD_MS` 来更改阈值。状态、步骤、日志、回复、工具或差异事件会清除警告。主机指标、归档和警告本身不会重置计时。该标记会出现在总览、详情、报告、摘要条目和实时流中。它不改变主要状态、CLI 进程或执行超时。

卡片、详情和报告会显示 `observedTurns`，即 RelayDock 为此任务启动的轮次数。一批排队的指令在开始时计为一次。暂停并恢复同一轮次、取消的草稿和导入的 CLI 历史不增加计数。Codex 计数达到 65 时变为琥珀色，提醒检查上下文。对于处于或超过该阈值的非终止 Codex 任务，在任务详情中选择 **查看交接 brief** 可预览首条提示词、最新回复和估算上下文大小。该预览从不启动新轮次。CLI 内部轮次数和限制未知。

<a name="local-history"></a>
### 本地历史

本地历史需要 `RELAYDOCK_TOKEN`。默认情况下，RelayDock 从服务账户的主目录读取支持的会话。启用令牌前，请将下列来源指向测试数据。登录后在总览中打开 **本机历史**（local history）。

| 来源 | 服务端变量 | 默认位置 |
| --- | --- | --- |
| Codex JSONL | `RELAYDOCK_CODEX_SESSIONS` | `~/.codex/sessions` |
| Antigravity SQLite 或 JSON | `RELAYDOCK_ANTIGRAVITY_CONVERSATIONS` | `~/.gemini/antigravity/conversations` |
| OpenCode SQLite | `RELAYDOCK_OPENCODE_DB` | `~/.local/share/opencode/opencode.db` |

**导入和浏览是只读的。** RelayDock 不改动原始会话文件，并从临时副本读取 SQLite 数据。

**恢复会话会运行 CLI。** 启用对应执行器并使用 **续聊**（resume）发送后续指令。RelayDock 使用原始会话 ID 和工作目录创建任务。如果目录缺失，请提供已存在的绝对路径。CLI 仍须识别该会话，并且可以写入其历史记录和项目文件。RelayDock 会跳过从导入历史恢复的任务的自动 Git 补丁。

<a name="security"></a>
## 安全

参见 [SECURITY.md](SECURITY.md)，了解支持版本、私密漏洞报告渠道和完整信任模型。

- **仅使用测试或练习数据。** 让生产代码、个人数据和密钥远离任务与历史来源。[历史导入](#local-history)是只读的，但任何持有共享令牌的人都可以读取可用会话并控制已启用的执行器。
- **工作区隔离不是强沙箱。** Agent 继承服务账户的权限。请使用专用的低权限账户。Codex 会绕过审批和沙箱，Antigravity 会跳过权限提示。审查发生在执行之后。拒绝结果不会撤销文件改动。
- **公开暴露同时需要 `RELAYDOCK_TOKEN` 和 HTTPS。** 限制为可信用户访问，并验证未认证的 `GET /api/overview` 返回 `401`。REST 使用 bearer 认证。浏览器在 SSE 查询字符串中发送令牌，因此请在代理日志中隐去 `token` 或禁用完整 URL 日志。
- **保护存储的数据。** 浏览器在本地存储中保存令牌和后续草稿。请使用可信设备。服务端快照是明文 JSON。保持数据目录私有，位于仓库和 Web 根目录之外，并且只由一个服务器写入。

<a name="pwa-and-temporary-tunnel-domains"></a>
### PWA 与临时隧道域名

RelayDock 包含可安装的 PWA 外壳和位于 `/inbox` 的待处理收件箱。Service Worker 只缓存同源的静态外壳资源。总览、收件箱、SSE 和所有 `/api/*` 请求都走网络，以保持任务数据最新。临时隧道主机名是另一个浏览器源，因此主机名变化时，已安装的 PWA 及其缓存不会保留。隧道轮换后请从新的 HTTPS 主机名重新安装。

<a name="mobile-approval-notifications"></a>
### 手机审批通知

Web Push 按浏览器选择启用。使用可信的 HTTPS 源（开发时为 localhost），设置 `RELAYDOCK_TOKEN` 并登录。未认证的 `dev:demo` 模式无法订阅。在 iOS 或 iPadOS 16.4+ 上，请先在 Safari 中选择 **Share → Add to Home Screen**，再从该图标打开 RelayDock。

1. 在 **设置 → 手机任务推送** 中，选择 **开启推送** 并允许通知。如果被阻止，请在浏览器或系统设置中允许此站点或已安装应用的通知并重新加载。
2. 选择 **测试推送**。成功表示推送服务接受了请求。请在设备上检查实际送达。选择 **关闭推送** 可取消该浏览器订阅。
3. 点击通知可打开任务。在支持的平台上，**接受** 和 **拒绝** 会在已认证的任务视图中打开对应确认。检查当前轮次并选择 **确认接受** 或 **确认拒绝**。拒绝会停止任务并保留工作区改动。链接、忽略、超时或投递失败绝不会批准任何任务。没有通知时 `/inbox` 收件箱仍可用。

新旧订阅默认开启 **任务完成通知**。可在当前浏览器单独关闭。完成通知会在锁屏显示执行器及派发时单独设置的 `title`（最多 40 个字符），请勿在标题中写入敏感信息。若标题来自指令、旧任务或被过滤，通知只显示执行器和简短任务编号。点击可进入任务详情。

每个任务每轮最多提醒完成一次。Hub 对每个订阅在任意连续 60 秒内最多尝试发送 3 条完成通知，超出时直接跳过，重启后重新计数。此开关和上限均不影响待审批、失败、疑似卡住或交接提醒。

阻塞提醒按收件箱优先级处理，每个任务、轮次和原因提醒一次，Codex 交接建议每个任务只提醒一次。这些提醒的加密载荷只包含任务 ID 和固定消息键。演示提醒会带有标记。测试消息只携带测试键。投递尽力而为，推送服务 TTL 为五分钟。

Hub 使用 Node crypto 实现 VAPID 和加密 Web Push（RFC 8292、8291 和 8188）。它在首次使用时生成 P-256 密钥，并将其与订阅一起保存在 `RELAYDOCK_DATA_DIR/relaydock-push.json`（0600）。请保持该文件私有并放在 Web 根目录和仓库之外。更改密钥或源需要重新订阅。出站 HTTPS 仅限 Apple、Google FCM、Mozilla 和 Windows 推送服务主机。重定向已禁用，过期订阅（404 或 410）会被移除。

| Bearer 认证端点 | 请求与结果 |
| --- | --- |
| `GET /api/push/config` | 仅返回 base64url 编码的 VAPID `publicKey`。 |
| `POST /api/push/subscribe` | 发送 `endpoint`、`keys`（`p256dh`、`auth`）和可选布尔值 `notifyCompleted`。更新同一端点时省略该字段可保留原设置。 |
| `POST /api/push/status`、`/api/push/unsubscribe`、`/api/push/test` | 在 JSON 请求体中发送 `endpoint`。返回 `subscribed`。查询已订阅浏览器的状态时还返回 `notifyCompleted`。测试只针对该订阅。绝不记录订阅 URL 或密钥。 |
| `POST /api/tasks/:id/action` | 发送 `action`（`approve` 或 `reject`）和 `reviewTurn`（显示的轮次索引）。同一轮次相同决策的成功重试在 24 小时内去重。过期轮次或冲突决策返回 409。任务日志会记录该决策。 |

<a name="architecture"></a>
## 架构

```mermaid
flowchart LR
    Web[React web UI] -->|REST| API[Hono server]
    API -->|SSE| Web
    API <--> Hub[Adapter Hub]
    Hub <--> CLI["Enabled CLIs (real mode)"]
    Hub <--> Mock["MockAdapter (Demo only)"]
    Hub <--> Store["Task events and snapshots"]
```

| 工作区 | 职责 |
| --- | --- |
| [`apps/web`](apps/web) | React 19 和 Vite 仪表盘、对话视图、差异检查器和虚拟滚动日志。 |
| [`apps/server`](apps/server) | Node.js 和 Hono API、访问控制、适配器注册表、CLI 进程、历史读取器和持久化。 |
| [`packages/protocol`](packages/protocol) | 任务类型、事件和 API 载荷以及 `resolveBotState` 映射的唯一事实来源。 |

<a name="executor-health"></a>
### 执行器健康

`GET /api/executors/health` 返回数组，每个已配置提供方一条，包括已禁用的开关。它只读取 Hub 的已保存状态，从不启动 CLI 或调用模型。已归档任务仍会计入执行器活动。

| 字段 | 含义 |
| --- | --- |
| `provider`、`enabled` | 提供方 ID 和当前派发开关。 |
| `runningTasks`、`queuedTasks`、`suspectedStuckTasks` | 未暂停的 running、streaming 或 building 任务，状态为 queued 的任务，以及带卡住警告的任务数量。 |
| `lastEventAt` | 最新适配器任务事件的时间戳，或 `null`。主机指标、归档操作和卡住警告不会改变它。 |
| `lastTerminal` | 最新终止状态，格式为 `{status, at}`，包括审查请求，或 `null`。 |
| `quota` | 来自 `resources.providerQuotas` 的已保存 `{reported, online, usedTokens}`，或 `null`。Demo 始终返回 `null`。解释零值前请检查 `reported`。 |

在总览中，将鼠标悬停或点按 **Executor health** 下的提供方可查看其最新事件（本地时间）。绿色表示已启用且无卡住警告，琥珀色表示疑似卡住，灰色表示已禁用。

<a name="live-updates-and-recovery"></a>
### 实时更新与恢复

浏览器加载 `GET /api/overview`，然后使用快照游标订阅服务器发送事件（SSE）：`GET /api/events/stream`。重连时，服务器使用 `Last-Event-ID` 从 2,048 个事件的内存缓冲区重放遗漏事件。游标过期或服务器重启会触发重新加载快照。

如果 SSE 静默，**Polling fallback** 会请求 `GET /api/events?since=<cursor>`，并将相同的有序事件应用到当前视图。从总览游标（`UUID:sequence`）开始。缺失、重复或格式错误的 `since` 返回 HTTP 400。

- 响应包含严格晚于 `since` 的 `events`、最新 Hub `cursor`、`truncated` 和 `reset`。当前游标产生空数组。
- 每页最多包含 500 个事件。当 `truncated` 为 true 时，`latestCursor` 也指向 Hub 头部。使用 **最后一个返回事件的 `id`** 继续，以避免跳过事件。
- 过期、未来或上一进程的游标会产生 `reset: true` 且无事件。重置或增量请求失败时，浏览器重新加载总览以及打开的任务或日志窗口。实时事件会结束轮询。

RelayDock 将任务和会话数据写入私有临时文件，刷盘后原子替换 JSON 快照。它最多保留两份旧副本（`.bak` 和 `.bak.1`）。启动时，它会用最新可用副本修复损坏或缺失的文件并记录文件名。恢复可能丢失比该副本更新的改动。如果所有副本都无效，启动会停止并保留文件以便恢复。

重启后，排队中的任务保持暂停，直到你选择 **Resume**。先前运行中的轮次变为 `stopped` 并带有 `interrupted` 记录。其 `reason` 在 CLI 有序关闭时为 `server_shutdown`，在恢复时发现仍有活动工作时为 `server_restart`。`at` 时间戳记录检测到中断的时间。操作者主动停止没有中断记录。保留相同的数据目录、工作区和 CLI 登录以继续会话。如果会话过期，**New task with summary** 会将目标、最近结果和草稿带入单独的新任务。

<a name="roadmap"></a>
## 路线图

- [x] 通过一个 Hub 运行 Claude Code、Codex、Antigravity 和 OpenCode。
- [x] 使用 Docker 或安装脚本启动，检查本地环境并尝试可编辑的示例。
- [ ] 添加真实的 Local Ollama 执行器。目前其任务为模拟任务。
- [ ] 使用 Tauri 将 Web 仪表盘打包为桌面端。

<a name="development"></a>
## 开发

从仓库根目录运行工作区检查。

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

CLI 测试使用[本地 fixture](apps/server/test/fixtures)，不需要提供方凭据。

<a name="contributing"></a>
## 贡献

参见 [CONTRIBUTING.md](CONTRIBUTING.md)，了解本地设置、测试要求和 Pull Request 流程。[工程指南](AGENTS.md)涵盖实现约定。请遵守[行为准则（英文）](CODE_OF_CONDUCT.md)。

<a name="automatic-pull-requests"></a>
### 自动 Pull Request

推送到 `feat/**` 时，[GitHub Actions](.github/workflows/auto-pr.yml) 会检查同一 branch 是否已有打开的 PR。如果没有，它会使用最新 commit 标题和固定审查提示向 `main` 打开一个 PR。推送到 `main` 不会触发。该工作流从不批准或合并 PR。必须由人批准合并。

该工作流使用内置 `GITHUB_TOKEN`，权限为 `contents: read` 和 `pull-requests: write`。仓库和组织策略必须允许 GitHub Actions 创建 Pull Request。如果 GitHub 拒绝创建，请检查 **Settings → Actions → General → Workflow permissions**。

<a name="license"></a>
## 许可证

RelayDock 基于 [MIT License](LICENSE) 授权。
