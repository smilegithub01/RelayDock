# RelayDock Phase 1 MVP — Job Card

> 依据：`docs/blueprint.html`（技术规范与 MVP 开发蓝图）+ 根目录 `AGENTS.md`。
> 康 2026-12-31 授权：把两份文档交给 Codex 操刀完成本项目。本卡把「完成」钉死为蓝图 Phase 1，避免范围漂移。

## 1. 真目标与非目标

- 真目标：一个能本地跑起来的多 Agent 指挥工作台 MVP——总览网格实时看多任务状态/日志/配额，点进三栏详情看时间线、Diff、Tool Calls，并能 dispatch / steer / pause / resume / stop / approve，全部由 MockAdapter 的真实节奏事件流驱动（零外部 Key）。
- 非目标（本期不做，留接口与路线图）：Phase 2 真实 Claude Code / OpenCode / Codex CLI 与 Ollama 适配器实接；Phase 3 SQLite 持久化回放与真实成本核算；Phase 4 Tauri 桌面壳；鉴权、多用户、部署上线；Rive `.riv` 资产（先用内联 SVG/CSS 占位，状态键不变）。
- 授权边界：Codex 在 `feat/phase1-mvp` 分支开发并推送；合并 main、对外发布由小莲核验后处理。花钱/绑卡/注册/删除不在授权内。

## 2. 基线

- 仓库：`smilegithub01/RelayDock`（公开），main 仅有 README + 本卡 + AGENTS.md + docs/blueprint.html。
- 技术选型（蓝图允许项内定版）：pnpm workspace monorepo；`apps/web` React 19 + TS strict + Vite + Tailwind CSS v4；`apps/server` Node + Hono；`packages/protocol` 唯一协议源。通信 SSE + REST POST，不用 WebSocket。
- 已知事实：Oracle 上 Node v26、Codex CLI 0.180.0；无 pnpm（corepack 不可用时用户级安装，不用 sudo）。Pirten 会话约 100 轮 / ~250K context 上限，一会话一主题，结论落文件。
- 假设：npm registry 可达、依赖可装；若某重型依赖装不上，降级为同职责轻量实现并在报告中明说，不许静默换栈。

## 3. Done Checks（可失败断言）

| # | 断言 | 验证方法 | 证据落点 |
|---|---|---|---|
| 1 | monorepo 三包齐全且协议类型只在 `packages/protocol` 定义，web/server 无重复定义 | 目录清单 + grep 类型名 | 报告 |
| 2 | `resolveBotState(taskType,status)` 为纯函数，6 种状态键映射与蓝图表一致 | protocol 单测覆盖 6 行 + queued/completed 通配 | 测试输出 |
| 3 | 服务端 API 齐全：`GET /api/events/stream`(SSE)、`/api/overview`、`/api/tasks`、`/api/tasks/:id`，`POST /api/tasks/dispatch`、`/api/tasks/:id/steer`、`/api/tasks/:id/action` | 启动 server 后逐个 curl，dispatch 后 SSE 能收到新任务事件，steer/action 改变任务状态 | curl 记录 |
| 4 | SSE 支持 `Last-Event-ID` 补发；游标过期时前端回退 `GET /api/overview` 全量刷新 | 带旧 ID 重连收到增量；代码路径 + 单测/手动记录 | 报告 |
| 5 | MockAdapter 按真实节奏推送 6 类状态、流式日志、Diff、Tool Calls、配额波动；假数据只存在于 MockAdapter | grep 指标常量位置；运行观察事件流 | 报告 |
| 6 | 前端路由 `/`、`/tasks/:id`、`/quotas`、`/logs`、`/settings` 均可达；总览含 4 KPI、任务网格、配额区、Dispatch 输入；详情为三栏（时间线｜Diff/日志/产物｜资源曲线+Tool Calls+Steer） | 构建后 preview + 浏览器/截图核查 | 截图或说明未验 |
| 7 | SSE 事件前端 100–250ms 批量合并；日志列表虚拟滚动（@tanstack/react-virtual 或等价） | 代码核查 + 高频日志下 DOM 节点数有界 | 报告 |
| 8 | 暗黑令牌 `#0A0A0C/#121216/#27272A` 与 6 状态语义色正确；1280px 与 390px 无横向溢出/截断/错位 | 截图核查（做不到就明说未验，交小莲复核） | 截图或说明 |
| 9 | 无 `any`、无 `@ts-ignore`、前端无真实 Key/`VITE_*` 密钥、无 Monaco | grep | 报告 |
| 10 | `pnpm typecheck && pnpm lint && pnpm test && pnpm build` 全绿 | 逐条跑，记录退出码 | 日志摘要 |
| 11 | README 写清定位、架构、本地启动（server+web 端口）、Phase 1–4 路线图与当前完成度 | 读 README 按步骤能启动 | README |
| 12 | 分支 `feat/phase1-mvp` 已推送，远端 SHA 与本地 HEAD 一致，工作区干净 | `git ls-remote` 对照 | 报告 |

## 4. Inner Loop

执行 → 对照 Done Checks 自证 → 失败定位断点修复 → 跑同一验证。自修默认最多 3 轮；超限或撞 Pirten 429/轮次上限：停手、保留半成品与报告、报小莲，不硬重试、不整包重跑。
命令输出限长（grep/head 截断），不要整文件 cat 大文件进上下文；阶段结论追加到 `CODEX-REPORT.md`（不提交或提交均可，报告里说明）。

## 5. Outer Loop

- Owner：Codex（Oracle）开发推送；小莲核验、开 PR、合并与视觉复核；康定方向与最终价值判断。
- 状态三分：已发送 ≠ 已接受 ≠ 已完成，以远端 SHA + 验证证据为准。

## 6. 交付报告格式

结论先行 → Done Checks 逐条结果与证据 → 未验证/降级明说 → 依赖与风险 → 下一步最小动作。
