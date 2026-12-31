# RelayDock Follow-up Job Card — 继续追问（Turn）MVP

> 康 2026-12-31 23:25 确认按 Gemini 讨论方案实现。设计稿 `docs/followup-design.md`。分支 `feat/followup-turns`，不合并 main、不开 PR，核验与合并归小莲。演示服务（8787/4173/cloudflared）不要动，冒烟用其他端口。

## Done Checks
1. **终态可追问**：completed/failed/stopped 任务的 Steer 输入框解锁；发送后任务回 queued/running，以同一 CLI 会话 resume 新开一轮；needs_review 直发追问视为附意见重跑。运行中追问排队语义不回归。
2. **Turn 数据模型**：protocol 增加 turns（index/prompt/status/startedAt/finishedAt），事件流与 detail 接口带轮次；卡片显示当前轮次（如 Turn 2）；用量按轮累计到任务总用量不重复计。
3. **详情页交互**：手机端追问输入吸底（safe-area），桌面保持原位；placeholder 按状态切换（running: `Steer or queue next turn...` / completed: `Ask a follow-up... (keeps context)` / failed: `Tell agent how to retry or fix...` / stopped: `Resume with new instructions...`）；按钮文案运行中 Queue、终态 Follow up；草稿存 localStorage、发送失败不清空。
4. **Timeline 分组**：Execution Timeline 按 Turn 分组，历史轮默认折叠、最新轮展开；每轮头显示 prompt 摘要+状态。Diff 保持累计（按轮切片后置）。
5. **排队与合并**：槽位满时追问进 queued 并显示位次；未开跑的追问可 Cancel 撤销；连发多条未开跑前合并为一轮（可编辑/删除其一即可，简单实现）。
6. **Session 落盘**：任务列表与 CLI session 映射（thread/conversation/session id、工作区路径、turns）持久化到磁盘（SQLite 或 JSON 文件，选实现最简且可靠的，`RELAYDOCK_DATA_DIR` 可配）；服务重启后任务列表恢复、已完成任务仍可追问 resume；会话失效时输入框不锁死，黄条 `Session expired` + 一键带摘要开新任务。
7. **测试**：新增追问状态流转/turns/排队合并/重启恢复的 fixture 测试；原 33 项不回归；typecheck/lint/test/build 全绿，红线 grep 零命中。
8. **真实冒烟**：任一真实执行器派小任务→completed→追问一轮→completed，证据含两轮 prompt/用量/文件变化；再重启冒烟服务实例验证任务恢复且可再追问。撞 429 立停标未验。
9. **文档与推送**：README 追问与持久化说明；CODEX-REPORT.md 追加；小步 commits 推送 `feat/followup-turns`，远端=本地、工作区干净。

## 非目标
按轮 Diff 切片、智能无关话题检测、多用户、Tauri、license。
