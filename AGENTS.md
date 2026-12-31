# AGENTS.md — RelayDock Engineering Guide

> 适用于 **OpenCode / Codex / Claude Code / Cursor** 等编码代理。
> 若工具仅读取特定文件名，可在仓库根目录创建软链：
> `ln -s AGENTS.md CLAUDE.md && ln -s AGENTS.md agent.md`

## 1. Project Overview & Single Source of Truth

**RelayDock** 是一个 Web 优先的暗黑 SaaS 多 Agent 聚合指挥台，用于统一调度、监控与纠偏 Claude Code、OpenCode、Codex 与 Local Ollama 任务。后期可无痛封装 Tauri 桌面端（托盘、通知、全局快捷键、本地进程管理）。

- **Monorepo 结构**：`apps/web` (`@relaydock/web`)、`apps/server` (`@relaydock/server`)、`packages/protocol` (`@relaydock/protocol`)。
- **单一数据源（Single Source of Truth）**：
  - `packages/protocol` 唯一拥有所有 `AgentProvider`、`TaskStatus`、`TaskType`、`TaskCardState`、`TaskStep`、`ToolCallRecord`、`DiffHunk`、`ResourceSnapshot`、`AgentEvent` 类型与 `resolveBotState(taskType, status)` 映射函数。
  - **严禁**在 `apps/web` 或 `apps/server` 中重复定义协议类型或私自修改事件字段。
  - **严禁**前端绕过 Adapter Hub 直接调用外部 CLI 或 LLM Provider API。

## 2. Visual Design System Tokens

延续 Vercel / Linear 克制暗黑风格，保持信息密度与呼吸感平衡，**禁止廉价科幻/霓虹堆砌**。

- **基础色板**：
  - Canvas（主画布）：`#0A0A0C`
  - Card（卡片表面）：`#121216`
  - Border（极细边框）：`#27272A`
- **状态语义色（对齐 6 类机器人视觉状态）**：
  - `running` / `completed` → Emerald（翡翠绿）
  - `streaming` → Sky-blue（天蓝）
  - `building` → Amber（琥珀黄）
  - `needs_review` → Violet（紫罗兰）
  - `queued` → Dim Slate（暗灰）
- **交互约束**：只使用克制的 1px 细边框、微光边缘（Magic UI）与 Motion `layoutId` 共享元素转场，禁止夸张辉光、高饱和渐变背景与干扰阅读的粒子特效。

## 3. Tech Stack & Hard Boundaries

- **Frontend (`@relaydock/web`)**：React 19 + TypeScript (strict) + Vite + Tailwind CSS v4 + shadcn/ui + Lucide Icons + Motion + Recharts + `shiki` + `@git-diff-view/react`（或 `react-diff-viewer-continued`）+ `@tanstack/react-virtual`（或 `xterm.js`）+ Rive（`@rive-app/react-canvas`）或 Lottie。
- **Backend (`@relaydock/server`)**：Node.js（Hono / Fastify）或 Python（FastAPI），职责为 Adapter Hub + 内存/SQLite 事件存储。
- **Communication**：**SSE (`GET /api/events/stream`) + REST POST**（`dispatch` / `steer` / `action`）。未经明确讨论，不得把 MVP 改为双向 WebSocket。
- **Security**：所有 API Key、Token 与本地凭证严格存放在后端 `.env` 或系统钥匙串，**严禁**暴露到浏览器、`VITE_*` 环境变量或日志输出中。

## 4. Core Architectural Invariants

1. **MockAdapter 优先与契约对齐**：所有新 UI 能力、状态机切换与三栏详情页必须先在 `MockAdapter` 上跑通真实节奏的事件流；真实 CLI / Ollama 适配器必须遵守完全相同的 `AgentAdapter` 接口与事件语义。
2. **SSE 批处理节流**：前端收到高频 SSE 事件（尤其 `task.log` 与 `metrics.snapshot`）时，必须以 **100–250ms** 窗口批量合并更新 React 状态树，防止 Token 级重渲染抖动。
3. **日志虚拟滚动**：所有实时日志列表与全局 `/logs` 视图必须使用 `@tanstack/react-virtual`（或 `xterm.js`），严禁无上限累积 DOM 节点。
4. **优雅断线重连**：后端维护环形缓冲或 SQLite 游标，支持 `Last-Event-ID` 补发增量；游标过期时前端自动回退全量刷新 `GET /api/overview`。
5. **纯函数机器人状态机**：机器人动画状态必须由 `packages/protocol` 中的 `resolveBotState(taskType, status)` 决定，UI 层只消费状态键（`coder_typing` / `courier_beam` / `engineer_wrench` / `analyst_clip` / `idle_sleep` / `guardian_ok`）。

## 5. Code Conventions & Forbidden Shortcuts

- 统一使用 TypeScript `strict: true`，组件与函数保持职责单一、类型显式。
- 卡片 `recentLogs` 仅保留最近 2 行摘要，完整日志只在 `/tasks/:id` 或 `/logs` 按需展开。
- **严禁以下捷径**：
  - 在生产代码路径中硬编码假指标、假配额或假 Diff（模拟数据只允许存在于 `MockAdapter`）。
  - 未经批准引入超重型依赖（例如 **Monaco Editor**），优先使用 `shiki` + `@git-diff-view/react`。
  - 使用 `@ts-ignore`、`any` 或关闭 ESLint/TS 规则跳过类型检查。
  - 在前端代码或测试提交中写入任何真实 API Key。

## 6. Definition of Done (DoD)

每次提交或 PR 合并前，必须通过以下检查：

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

- **视觉验收**：在桌面端 **`1280px`** 宽度与移动端（约 `390px`）下检查 `/` 总览网格与 `/tasks/:id` 三栏详情页无横向溢出、文字截断或卡片错位，且 6 种机器人状态色系与占位动画均正确映射。
- **协议验收**：若修改了事件字段或 API 载荷，必须同步更新 `packages/protocol`、`MockAdapter` 及对应契约测试。
