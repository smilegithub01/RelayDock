# RelayDock Real-Only UI Job Card — 清除 Mock 假数据

> 康 2027-01-01 01:14 确认：界面只留真实 agent 与真实数字。分支 `feat/real-only-ui`，不合并 main、不开 PR。演示服务（8787/4173/cloudflared）不要动，冒烟用其他端口。红线：能展示的数字必须真实，否则不展示。

## Done Checks
1. **真实模式无种子任务**：任一真实执行器开启时（RELAYDOCK_CODEX/ANTIGRAVITY/OPENCODE 任一 =1），不再生成 Mock 种子任务（Refactor auth middleware 等 6 张）；总览只显示真实任务与落盘恢复的任务。全部执行器关闭的纯演示模式可保留种子（本地开发用），但界面须明确标 Demo。
2. **配额只显真实**：Provider Quotas 只显示真实执行器（codex/antigravity/opencode 中已开启的），usedTokens 为 CLI usage 真实累计；删除/隐藏写死的 Mock 配额种子数与假 dailyLimit 进度条。真实执行器无已知上限时只显已用数字，不编上限、不画假进度。
3. **Dispatch 只给真实选项**：真实模式下派发选择器只列已开启的真实执行器；claude_code/ollama/mock 不出现在选择器与侧栏过滤中（或明确标「未接入」且不可选——二选一，选实现更干净的并在报告说明）。
4. **假指标清除**：真实任务详情不显示 cost_usd/ctx_pct/ram_mb 等 Mock 指标；无真实来源的指标一律不渲染，不留 0 占位误导。tok/s、input/output tokens 为真实 usage 保留。
5. **空状态**：无任务时总览有干净空状态（引导 Dispatch），不靠种子任务撑场面；1280/390 无溢出。
6. **测试与冒烟**：新增/更新测试覆盖真实模式无种子、配额只含真实、选择器过滤；原 44 项不回归（演示模式相关测试按新语义调整并说明）；typecheck/lint/test/build 全绿，红线 grep 零命中。真实冒烟：开一个真实执行器起独立端口实例，验 /api/tasks 无种子、/api/overview 配额只含真实且数字与任务用量对账一致。
7. **文档与推送**：README 说明真实/演示模式差异；CODEX-REPORT.md 追加；小步 commits 推送 `feat/real-only-ui`，远端=本地、工作区干净。

## 非目标
接 Claude Code/Ollama 真实执行器、真实计费、license、Tauri。
