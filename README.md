# RelayDock

RelayDock 是一个 Web 优先的多 Agent 指挥台。你可以在一个工作区派发任务，观察进度、日志与配额，进入任务详情检查工具调用和代码改动，再发送纠偏指令或审批结果。

**默认全模拟。** 未设置 CLI 开关时，Claude Code、OpenCode、Codex、Antigravity、Local Ollama 和 Mock 都是模拟通道，不会启动 CLI、修改工作文件或产生账单。任务、配额、开关和预算保存在本次服务进程内。启用真实执行器前请先阅读下方安全边界。

## 本地运行

已验证 Node.js 26.15.1 和 pnpm 12.31.0。若尚未安装 pnpm，可在已配置用户级 npm prefix 的终端运行 `npm install -g pnpm`。

在仓库根目录执行

```bash
pnpm install --frozen-lockfile
pnpm dev
```

打开 [http://localhost:5173](http://localhost:5173)。Vite 将 `/api` 转发到本机 Hono 服务 `http://127.0.0.1:8787`。按 Ctrl+C 停止两个服务。需要分别运行时，在两个终端执行 `pnpm --filter @relaydock/server dev` 和 `pnpm --filter @relaydock/web dev`。

构建版先在根目录执行 `pnpm build`，再用两个终端分别运行

```bash
pnpm --filter @relaydock/server start
```

```bash
pnpm --filter @relaydock/web preview
```

访问 [http://localhost:4173](http://localhost:4173)。preview 使用同一代理。未配置访问令牌时只限本机演示。

## Phase 2b · 本机执行器和访问令牌

每个开关只在服务端启动时读取，值为 `1` 才会使用真实执行器。启动日志逐项显示 CLI 或 MockAdapter。未开启的通道、六个演示任务、Claude Code 和 Local Ollama 继续走 MockAdapter。Settings 中的开关控制是否接收新工作，无法将模拟通道切换为真实 CLI。

| 执行器 | 服务端开关和模型 | 安装与鉴权 | 续跑和权限 |
| --- | --- | --- | --- |
| Codex | `RELAYDOCK_CODEX=1`，模型由 CLI 配置 | 用户级 `npm install -g @openai/codex`，使用服务账号执行 `codex login` 或沿用已有登录 | `codex exec resume` 按线程续跑，跳过审批与沙箱 |
| Antigravity | `RELAYDOCK_ANTIGRAVITY=1`，可选 `RELAYDOCK_ANTIGRAVITY_MODEL` | 从 Antigravity 官方安装 CLI，确认 `agy --version`，用 `agy login` 登录 Google。Oracle 实测 1.6.6 | `--conversation` 续跑，`--no-server` 独立运行，`--dangerously-skip-permissions` 自动批准工具请求 |
| OpenCode | `RELAYDOCK_OPENCODE=1`，可选 `RELAYDOCK_OPENCODE_MODEL=opencode/deepseek-v4.1-flash-free` | 先查 `command -v opencode` 和 `~/.opencode/bin/opencode`。未安装时用用户级 `npm install -g opencode-ai`。Oracle 实测 v2.6.7 | `--session` 续跑，`--standalone` 独立运行，保留 OpenCode 默认工具权限 |

OpenCode 可用 `opencode auth list --standalone` 和 `opencode models --standalone` 检查登录和模型。上表的免费模型实测免登录，模型目录可能变化。若选择需要鉴权的模型，由服务账号执行 `opencode auth login`。未指定模型时由各 CLI 使用自己的默认配置。服务端需保留登录用户的 HOME、系统钥匙串和会话环境。不要借用其他项目的凭证。

**安全边界**　所有真实 CLI 都可以使用服务账号的权限。Codex 使用 `--dangerously-bypass-approvals-and-sandbox`。持有令牌的人可以让服务账号执行本机命令。独立 Git 工作区只隔离任务文件，无法限制进程访问其他目录、网络或凭证。审批发生在命令执行之后，拒绝不会回滚文件。只在可信环境使用，建议使用专门的低权限账号。Pirten 只允许测试和练习数据，切勿输入生产代码、密钥或个人数据。

**对外访问必须先开启令牌**，并使用 HTTPS、限制访问来源。先验证未授权的 `GET /api/overview` 返回 401，再开放隧道。单个令牌共享全部权限。原生 EventSource 通过查询参数发送令牌，代理和隧道需关闭完整 URL 日志或脱敏 `token` 参数。请勿把含令牌的链接放进聊天、截图或历史记录。

| 环境变量 | 默认值 | 作用 |
| --- | --- | --- |
| `RELAYDOCK_TOKEN` | 未设置 | 服务端访问令牌，全模拟模式也可独立开启。未设置时启动日志警告仅限本机 |
| `RELAYDOCK_WORKSPACE_ROOT` | `~/work/relaydock-workspaces` | 工作区父目录，每个任务独占一个以任务 ID 命名的子目录 |
| `RELAYDOCK_<CLI>_MAX` | `2` | 各执行器独立的并发上限。所有执行器和演示任务共享 Settings 全局槽位 |
| `RELAYDOCK_<CLI>_TIMEOUT_MS` | `1800000` | 每任务 30 分钟执行预算，跨轮累计，暂停期间仍计时，排队和等待审批不计时 |
| `RELAYDOCK_PORT` | `8787` | 后端监听本机端口。自定义端口时，在 Vite 的终端设置相同值 |

将 `<CLI>` 替换为 `CODEX`、`ANTIGRAVITY` 或 `OPENCODE`。例如 `RELAYDOCK_ANTIGRAVITY_MAX=1` 只限制 Antigravity。各队列按派发顺序启动未暂停的任务。已开启的 CLI 缺失或执行失败时，任务会标记为 failed。

### 启动

Oracle 使用 Linux。确认 Git 和所选 CLI 在 PATH 中。若已有演示服务在读取 dist，请先使用独立检出目录。下例使用独立端口并同时开启三个执行器，可按需省略对应的开关。请在密码管理器生成高强度、无空格的可打印 ASCII 令牌，在服务端终端用 Bash 隐藏输入。只给后端进程传递令牌。

```bash
export PATH="$HOME/.local/node/bin:$HOME/.local/bin:$HOME/.opencode/bin:$PATH"
pnpm install --frozen-lockfile
pnpm build
read -rsp 'RelayDock access token > ' RELAYDOCK_TOKEN
printf '\n'
RELAYDOCK_TOKEN="${RELAYDOCK_TOKEN:?Missing access token}" RELAYDOCK_PORT=8799 \
  RELAYDOCK_CODEX=1 RELAYDOCK_ANTIGRAVITY=1 RELAYDOCK_OPENCODE=1 \
  RELAYDOCK_OPENCODE_MODEL=opencode/deepseek-v4.1-flash-free \
  node apps/server/dist/index.js
unset RELAYDOCK_TOKEN
```

在另一个终端，从同一构建目录启动前端。

```bash
RELAYDOCK_PORT=8799 pnpm --filter @relaydock/web preview --port 4199
```

打开 [http://127.0.0.1:4199](http://127.0.0.1:4199)，首次收到 401 后在登录框输入令牌。浏览器保存在该来源的 localStorage，后续 REST 自动发送 `Authorization: Bearer <token>`，只有 `GET /api/events/stream` 也接受 `?token=`。令牌失效时重新登录，已被拒绝的写请求需要重新提交。只使用可信浏览器，离开时清除站点数据。轮换令牌需更换后端环境变量并重启。不要将令牌放入源码、Vite 变量或前端构建环境。

### 执行与验收

1. 选择标有 CLI 的通道，派发一个无害的 Coding 任务，例如用一条 shell 命令在当前目录写入 `hello.txt` 并读回。查看详情中的日志、Tool Calls、Diff 和实际文件。新派发的 `@codex`、`@antigravity`、`@opencode` 指令同样会执行本机命令。
2. 超过上限的任务排队。Pause 和 Resume 使用 SIGSTOP 和 SIGCONT，运行中暂停保留槽位。Stop 和超时会终止进程树。Steer 按提交顺序在当前轮结束后以同一线程续跑。执行失败或遇到 429 时不自动重试。
3. 选择 Review 类型的 CLI 任务会在执行成功后等待审批。Approve 完成，Reject 标记 stopped，Steer 可继续修订。其他类型正常退出后自动完成。每轮按独立索引提取 Git 补丁，详情按文件保留最近一次变更。同一任务的工作区在进程退出后仍保留，按需清理。
4. 每个真实通道各自累计本次服务的输入和输出 token。Codex 读 `turn.completed.usage`，Antigravity 读 `result.usage`，OpenCode 汇总各次 `step_finish.part.tokens`。不另加缓存、推理或思考字段。缺失的计数按 0 展示，演示任务不增加真实计数。主机资源、日限额和费用演示数据均来自 MockAdapter。暂无真实账单或持久化。

## 三分钟体验全模拟模式

1. 打开总览。初始六个任务展示六种机器人状态。用左侧 provider 或 Queues 筛选，Ctrl/⌘+K 搜索任务。
2. 在底部选择通道和类型，输入任务后按回车。可以在提示开头用 `@codex ` 或其他 provider 标识指定通道。新任务在有空槽时开工，约 12 秒后等待审批。
3. 点任务卡查看时间线、Diff、Live logs 和 Artifacts。Artifacts 可下载本次模拟的 `.patch`。尝试 Pause、Resume，再用 Steer agent 发送指令，观察新日志和步骤变化。
4. 待审时可 Approve 完成、Reject 标记失败，或发送纠偏指令重新执行。Stop 终止任务。Rerun 会派发新任务。
5. 打开 Quotas 查看 UTC 零点重置倒计时与模拟开销，在 Logs 按任务、输出流和文本筛选。Settings 中的开关与并发上限控制新开工，预算只提示超限。重启服务可恢复初始演示。

## 架构与边界

| 工作区 | 职责 |
| --- | --- |
| `packages/protocol` | 统一任务、资源、事件和 API 载荷类型，机器人纯函数映射，详情事件投影 |
| `apps/server` | Node + Hono，访问令牌、AgentAdapter 注册表、MockAdapter、三个共享进程控制和 Git 工作区的 CLI 适配器、内存快照和 2,048 条事件环 |
| `apps/web` | React 19 + Vite + TypeScript strict + Tailwind v4，Motion 共享元素转场、内联 SVG/CSS、Recharts、TanStack Virtual |

页面为 `/`、`/tasks/:id`、`/quotas`、`/logs`、`/settings`。队列是总览筛选 `/?status=queued`。

| API | 用途 |
| --- | --- |
| GET `/api/overview` | 卡片、资源和当前游标 |
| GET `/api/tasks?provider=codex&status=streaming` | 任务列表，筛选参数可省略 |
| GET `/api/tasks/:id`、`/api/logs` | 按需获取单任务详情或全局日志 |
| GET `/api/events/stream` | SSE 具名事件，首次可传 `?since=<cursor>` |
| POST `/api/tasks/dispatch` | `{"provider":"codex","taskType":"coding","prompt":"检查缓存逻辑"}` |
| POST `/api/tasks/:id/steer` | `{"instruction":"优先覆盖失效场景"}` |
| POST `/api/tasks/:id/action` | `{"action":"pause"}`，动作支持 pause、resume、stop、approve、reject |
| POST `/api/settings` | `enabled` 六个通道的完整布尔开关表（含 `antigravity`）、`maxSlots`、`sessionBudgetUsd` |

浏览器先取快照，再从快照游标接入 SSE。重连时服务优先读取 `Last-Event-ID`，仅重放它之后的事件。游标超出环形缓冲或服务重启时，服务发送 `reset`，前端重拉总览和当前页面快照。前端用 160ms 窗口合并事件。卡片保留最近两行摘要，全局和单任务各保留最多 2,000 行虚拟日志，资源历史最多 60 个采样点。

## 检查和路线图

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

- **Phase 1 · 已实现** — 单机 MockAdapter 演示、五路由、任务控制、实时资源、虚拟日志与断线恢复。验收证据和视觉复核项见 [CODEX-REPORT.md](CODEX-REPORT.md)。
- **Phase 2a · 已实现** — 可选 Codex CLI 与单令牌门禁，参见[验收卡](docs/phase2-job-card.md)。
- **Phase 2b · 已实现** — 可选 Antigravity 和 OpenCode、分通道排队和用量统计，参见[验收卡](docs/phase2b-job-card.md)。
- **Phase 3 · 计划** — SQLite 事件持久化与回放、真实成本核算、配额与真实纠偏。
- **Phase 4 · 可选** — Tauri 桌面版，支持托盘、通知、全局快捷键和本地进程管理。

更多说明见 [工程护栏](AGENTS.md)、[验收卡](docs/mvp-job-card.md)、[设计参考](docs/design/design-reference.md)和[技术蓝图](docs/blueprint.html)。
