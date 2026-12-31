# RelayDock Phase 2b Job Card — Antigravity + OpenCode 适配

> 康 2026-12-31 22:36「让 codex 继续完成下一阶段，适配 codex 和 antigrity 和 opencode」。Codex 适配已在 Phase 2a 进行中；本卡在 2a 完成后于同一分支 `feat/phase2-codex-adapter` 继续（分支名不改），不合并 main、不开 PR，PR 与视觉复核归小莲。本文件最终提交到仓库 `docs/phase2b-job-card.md`。

## 背景事实（已核实）
- Oracle 已装 agy（Antigravity CLI）并已用康的 Google 账号登录（2026-12-28）；支持 `--print` 非交互、`--output-format stream-json`、`--conversation <id>` 续跑、`--dangerously-skip-permissions`、`--sandbox`、`--model`。2026-12-31 实测 agy 1.6.6 可正常建文件，旧的周额度记录已过时。如后续遇到额度限制，拦下就标未验、不重试硬刷。
- 实查 OpenCode v2.6.7 已装在 `~/.opencode/bin/opencode`，需要把该目录加入 PATH。若未安装，使用用户级安装（npm `opencode-ai` 或官方脚本，无 sudo）。`opencode run --format json` 为非交互 JSON 事件流。模型鉴权先实查：免费/免登录模型优先；需要登录或 Key 时不许借用 uqms 的 NVIDIA/AMD/Cloudflare Key、不许把任何 Key 写进仓库，适配代码+假 fixture 测试先行，真实冒烟标阻塞并写明康需做的一步。
- protocol 现有 providers：claude_code/opencode/codex/ollama/mock，无 antigravity，需新增并全链路同步。

## Done Checks
1. **协议扩展**：`packages/protocol` providers 增加 `antigravity`；MockAdapter 配额/seed、Web 边栏与筛选、settings 校验、契约测试同步更新；typecheck 全过证明无遗漏。UI 显示名 Antigravity，图标沿用现有风格。
2. **通用子进程适配层**：抽取 2a CodexAdapter 的共性（隔离 git 工作区、argv spawn 禁 shell 拼接、进程树 kill、SIGSTOP/SIGCONT、并发队列、超时、git diff 采集）为共享基类/工具，Codex/Antigravity/OpenCode 三适配器复用，不复制三份。2a 既有测试不回归。
3. **AntigravityAdapter**：`RELAYDOCK_ANTIGRAVITY=1` 注册；dispatch 在任务工作区跑 `agy --print <prompt> --output-format stream-json --dangerously-skip-permissions`（模型 `RELAYDOCK_ANTIGRAVITY_MODEL` 可选）；stream-json 事件映射日志/Tool Calls/用量（先极小 prompt 实测事件结构，额度拦下则按 --help 与文档字段防御式解析、未知事件忽略）；steer 用 `--conversation <id>` 续跑；stop/pause/resume 同 2a 语义。
4. **OpenCodeAdapter**：`RELAYDOCK_OPENCODE=1` 注册；用户级安装 opencode 并记录版本；dispatch 跑 `opencode run --format json`（模型 `RELAYDOCK_OPENCODE_MODEL` 可选），JSON 事件映射同上；steer 用 opencode session 续跑（`--session`，以实测 --help 为准）；鉴权状态实查并写入报告（可用模型列表/阻塞原因）。
5. **三执行器并存**：codex/antigravity/opencode 各自 env 开关独立启停，未开启的 provider 保持 Mock 回退且启动日志逐个明说真实/Mock；并发上限按 provider 分开计；配额 usedTokens 各自累加真实用量（拿不到用量则标 0 并在报告说明，不编数）。
6. **测试**：三适配器各有假 CLI fixture 测试（事件映射/stop/失败），协议扩展契约测试更新；`pnpm typecheck`/`lint`/`test`/`build` 全绿，红线 grep 零命中。
7. **真实冒烟**：每个新执行器各派一个无害小任务（工作区建文件），证据链同 2a（completed、文件存在、日志/Tool Calls/Diff、用量）。被额度/鉴权拦下的标未验并写明恢复时间或康需做的一步，不硬重试、不换 Key 绕过。
8. **文档与推送**：README 执行器矩阵（开关、安装、鉴权、安全边界）；CODEX-REPORT.md 追加；小步 commits 推送同分支，远端=本地、工作区干净。撞 429 立停；撞轮次上限先提交推送写明停点。

## 非目标
Claude Code/Ollama 实接、SQLite、Tauri、license、多用户。
