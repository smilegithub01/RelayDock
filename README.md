# RelayDock

RelayDock 是一个 Web 优先的多 Agent 指挥台。你可以在一个工作区派发任务，观察进度、日志与配额，进入任务详情检查工具调用和代码改动，再发送纠偏指令或审批结果。

**Phase 1 使用 MockAdapter。** Claude Code、OpenCode、Codex、Local Ollama 和 Mock 都是模拟通道。演示不需要 Key，不会调用外部模型、启动真实 CLI、修改工作文件或产生账单。任务、配额、开关和预算都保存在本次服务进程内。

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

访问 [http://localhost:4173](http://localhost:4173)。preview 使用同一代理。此版本限本机演示，没有登录或多用户隔离，请勿暴露到公网或输入真实凭证。

## 三分钟体验

1. 打开总览。初始六个任务展示六种机器人状态。用左侧 provider 或 Queues 筛选，Ctrl/⌘+K 搜索任务。
2. 在底部选择通道和类型，输入任务后按回车。可以在提示开头用 `@codex ` 或其他 provider 标识指定通道。新任务在有空槽时开工，约 12 秒后等待审批。
3. 点任务卡查看时间线、Diff、Live logs 和 Artifacts。Artifacts 可下载本次模拟的 `.patch`。尝试 Pause、Resume，再用 Steer agent 发送指令，观察新日志和步骤变化。
4. 待审时可 Approve 完成、Reject 标记失败，或发送纠偏指令重新执行。Stop 终止任务。Rerun 会派发新任务。
5. 打开 Quotas 查看 UTC 零点重置倒计时与模拟开销，在 Logs 按任务、输出流和文本筛选。Settings 中的开关与并发上限控制新开工，预算只提示超限。重启服务可恢复初始演示。

## 架构与边界

| 工作区 | 职责 |
| --- | --- |
| `packages/protocol` | 统一任务、资源、事件和 API 载荷类型，机器人纯函数映射，详情事件投影 |
| `apps/server` | Node + Hono，AgentAdapter 注册表、MockAdapter、内存快照和 2,048 条事件环 |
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
| POST `/api/settings` | `enabled` 通道开关表、`maxSlots`、`sessionBudgetUsd` |

浏览器先取快照，再从快照游标接入 SSE。重连时服务优先读取 `Last-Event-ID`，仅重放它之后的事件。游标超出环形缓冲或服务重启时，服务发送 `reset`，前端重拉总览和当前页面快照。前端用 160ms 窗口合并事件。卡片保留最近两行摘要，全局和单任务各保留最多 2,000 行虚拟日志，资源历史最多 60 个采样点。

## 检查和路线图

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

- **Phase 1 · 已实现** — 单机 MockAdapter 演示、五路由、任务控制、实时资源、虚拟日志与断线恢复。验收证据和视觉复核项见 [CODEX-REPORT.md](CODEX-REPORT.md)。
- **Phase 2 · 计划** — 通过 AgentAdapter 接入一至两个真实 CLI 或 Local Ollama，采集执行日志和 Diff。凭证仅放服务端。
- **Phase 3 · 计划** — SQLite 事件持久化与回放、真实成本核算、配额与真实纠偏。
- **Phase 4 · 可选** — Tauri 桌面版，支持托盘、通知、全局快捷键和本地进程管理。

更多说明见 [工程护栏](AGENTS.md)、[验收卡](docs/mvp-job-card.md)、[设计参考](docs/design/design-reference.md)和[技术蓝图](docs/blueprint.html)。
