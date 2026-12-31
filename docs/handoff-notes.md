# 小莲交接说明（给 Codex）

> 康 2026-12-31 交代：要说的话建 md 文档放项目目录下，Codex 自行参考。本文是小莲对本项目的全部补充说明，与 `AGENTS.md`、`docs/mvp-job-card.md`、`docs/blueprint.html`、`docs/design/design-reference.md` 配套；冲突时以 AGENTS.md 与 job card 为准。

## 阅读顺序
1. `AGENTS.md` — 工程护栏（硬约束）
2. `docs/mvp-job-card.md` — Phase 1 范围与 12 条 Done Checks（验收标准）
3. `docs/design/design-reference.md` + `docs/design/overview.jpg` + `docs/design/task-detail.jpg` — 页面效果图与对齐说明，UI 按图做
4. `docs/blueprint.html` — 技术规范全文（分段读，不要整份灌上下文）

## 范围（已定版，不要扩）
- 本期只做蓝图 **Phase 1 MVP**：pnpm monorepo 三包、protocol 唯一协议源、Hono 服务端 + MockAdapter、SSE（含 Last-Event-ID 补发与全量回退）+ REST、五路由、三栏详情、dispatch/steer/action、6 种机器人状态 SVG/CSS 占位。
- Phase 2 真实 CLI/Ollama 实接、Phase 3 SQLite/真实成本、Phase 4 Tauri：本期只留接口与路线图，不实做。
- 定版选型：Hono（非 Fastify/FastAPI）、Vite SPA（非 Next.js）、内存环形缓冲（非 SQLite）、server 8787 / web 5173 + Vite proxy `/api`、SSE+POST（非 WebSocket）。

## 效果图使用规则
- 布局、密度、层级按效果图同构：边栏+顶栏、4 KPI、3 列任务卡+右栏（Provider Quotas / Overall Progress）、底部 Dispatch 条；详情头部大卡+三栏（时间线｜Diff/日志/产物｜资源+Tool Calls+Steer）。
- 图中品牌 AgentHub、版本号、人名/头像、Cluster 名、全部数字与任务文案都是占位示例，**禁止照抄硬编码**：品牌用 RelayDock，数据一律来自 MockAdapter 事件流，假数据只许存在于 MockAdapter 内。
- `docs/design/` 三个文件（两图+说明）与本文请一并提交进 `feat/phase1-mvp` 分支。
- 1280px 与效果图同构；390px 边栏收起、单列、无横向溢出。机器人 6 状态用 SVG/CSS 占位，姿态道具呼应效果图，不要求像素级复刻。

## 工作与验收规矩
- 小步提交（conventional commits），里程碑即 commit；阶段结论追加 `CODEX-REPORT.md` 并最终提交。
- 完成前实跑 `pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm build` 并记录退出码；启动 server+web 做 curl 冒烟（overview、dispatch 后 SSE 收到事件、steer/action 改状态、Last-Event-ID 补发）。
- 红线 grep 自查：无 `any`、无 `@ts-ignore`、前端无真实 Key/`VITE_*` 密钥、无 Monaco、协议类型不在 web/server 重复定义。
- 命令输出限长（tail/head 截断），不 cat 锁文件与 node_modules。自修每问题最多 3 轮。
- 撞 Pirten 429 立停不重试；撞轮次/context 上限先把半成品提交推送、在 CODEX-REPORT.md 写明停在哪与下一步，再退出等续跑。
- 只推 `feat/phase1-mvp` 分支，**不合并 main、不改仓库设置**；合并、PR 与视觉复核由小莲处理。推送后报告远端 SHA 与本地 HEAD 对照、工作区是否干净。
- 视觉截图若无现成工具不要耗轮次装浏览器，在报告标「视觉未验，交小莲复核」。

## 交付报告格式
结论先行 → Done Checks 12 条逐条结果与证据 → 效果图对齐做了什么/没对齐什么 → 未验与降级明说 → 风险 → 下一步最小动作。
