# RelayDock Phase 2a Job Card — Codex 真实执行器 + 访问令牌

> 康 2026-12-31 22:35「下一步继续吧」。范围钉死 Phase 2a：只接 Codex 一个真实执行器（Oracle 上已装，Claude Code/OpenCode/Ollama 未装，留后续），外加访问令牌门禁。分支 `feat/phase2-codex-adapter`，不合并 main、不改仓库设置，PR 与视觉复核归小莲。

## 背景事实（已核实）
- Phase 1 已合并 main `0ac4d97`；`AgentAdapter` 接口在 `apps/server/src/adapter.ts`，registry 按 provider 解析、缺省回退 mock；dispatch/action/steer 路由已通。
- Oracle：codex 在 `~/.local/node/bin/codex`，sandbox/bwrap 不可用，`codex exec` 需 `--dangerously-bypass-approvals-and-sandbox`；Pirten 只许测试/练习数据，冒烟任务用无害小任务。
- 当前演示隧道无鉴权：Phase 2 服务一旦重启上线，公开链接即远程执行入口，所以令牌门禁是本期硬要求，不是可选项。

## Done Checks（可失败断言）
1. **CodexAdapter 实接**：`apps/server/src/CodexAdapter.ts` 实现 `AgentAdapter`；`RELAYDOCK_CODEX=1` 时注册为 provider `codex`（未设则保持 Phase 1 全 Mock 行为，启动日志明说当前模式）。其余 provider 与 seed 仍走 MockAdapter，UI 品牌/数字规则不变。
2. **隔离工作区**：每任务独立目录 `$RELAYDOCK_WORKSPACE_ROOT/<taskId>`（默认 `~/work/relaydock-workspaces/`），`git init` 后在其中 spawn `codex exec --json --dangerously-bypass-approvals-and-sandbox`；prompt 走 argv 数组或 stdin，禁止 shell 拼接（注入测试覆盖含引号/分号的 prompt）。
3. **事件映射**：JSONL 逐行解析——`thread.started` 存 thread_id；agent_message → task.log（状态 streaming/running）；command_execution → ToolCallRecord（running→ok/error、input/output 预览截断）；file_change 或 turn 结束时 `git diff` → DiffHunk；`turn.completed` usage → metrics 与 codex 配额 usedTokens 累加；进程非零退出 → status failed + stderr 尾部进日志。未知事件类型忽略不崩。
4. **控制动作真实生效**：stop 杀进程树 → stopped；pause/resume 用 SIGSTOP/SIGCONT 且状态 paused 反映到卡片；steer 在运行中排队、turn 结束后以 `codex exec resume <thread_id>` 续跑并回 running；needs_review 时 approve → completed，reject → stopped（或 failed，二选一在报告说明）；动作不可用时沿用现有 409 语义。
5. **并发与超时**：同时运行上限 `RELAYDOCK_CODEX_MAX`（默认 2），超出排队 queued、空位自动启动；单任务超时 `RELAYDOCK_CODEX_TIMEOUT_MS`（默认 30 分钟）到时杀进程 → failed 并注明 timeout。
6. **令牌门禁**：`RELAYDOCK_TOKEN` 设置后，全部 `/api/*` 需 `Authorization: Bearer <token>`，SSE 额外接受 `?token=`；无/错令牌 401。Web 端：401 时弹令牌输入、存 localStorage、请求与 EventSource 自动带上。未设置令牌时行为同 Phase 1，但启动日志警告仅限本机。令牌不进仓库、不进前端构建产物、不打日志。
7. **测试**：新增假 codex 脚本 fixture（输出录制式 JSONL）覆盖映射/stop/steer-resume/失败路径，令牌门禁 401/200 测试；原 14 项不回归。`pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm build` 全绿，红线 grep（any/@ts-ignore/前端密钥/monaco）零命中。
8. **真实冒烟（Oracle）**：`RELAYDOCK_CODEX=1` + 令牌启动服务，API dispatch 一个无害任务（如在工作区创建 hello.txt 写一行字），证据链：任务 completed、工作区文件真实存在、detail 含日志/Tool Calls/Diff、overview 配额 usedTokens 增加。撞 Pirten 429 立停上报不重试，冒烟可标未验但代码与假 fixture 测试必须过。
9. **文档**：README 增 Phase 2a 章节（环境变量表、启动方式、安全边界：工作区隔离非强沙箱、令牌必开才可对外、Pirten 测试数据限制）；`CODEX-REPORT.md` 追加本期结论与证据。
10. **推送**：小步 conventional commits，`feat/phase2-codex-adapter` 推送，远端 SHA=本地 HEAD、工作区干净；报告结论先行、Done Checks 逐条、未验明说。

## 非目标
Claude Code/OpenCode/Ollama 实接、SQLite 持久化、真实成本核算、Tauri、license、多用户权限体系（单令牌即可）。
