# RelayDock Conversation Job Card — 对话流排版 + 实时体验 + 历史导入

> 康 2027-01-01 01:22 确认三件合并一轮：对话排版（Gemini 方案 docs/conversation-design.md）、发送实时刷新、工具历史对话导入。分支 `feat/conversation-stream`，基于清假数据（feat/real-only-ui）合并后的 main。不合并 main、不开 PR。演示服务（8787/4173/cloudflared）不要动，冒烟用其他端口+独立数据目录。

## Done Checks
1. **对话流主视图**：详情页改对话流——用户消息右对齐气泡（完整展示、超长折叠）、agent 回复无气泡全宽 Markdown 渲染（标题/列表/表格横滚/代码块带复制与语言标签、超长限高展开）；轮次分隔小字（Turn N · 时间），轮尾用量小字（in/out · tok/s · 耗时，真实 usage）。
2. **工具内联**：工具调用按时序内联单行折叠卡（状态点·工具名·关键参数·耗时），连续 ≥2 条非报错自动合并汇总行，报错/运行中默认展开；Diff 摘要卡挂轮尾（文件数、+/-、查看变更）。
3. **模块收纳**：头部压缩为吸顶状态条；Timeline/Tool Calls 栏解散合并；Live Logs/Diff/Artifacts 手机底部抽屉、桌面右栏标签；Resource Usage 明细进头部弹层。
4. **乐观发送**：点发送用户气泡立刻上屏（发送中态），失败标红可重发；agent 侧「思考中…」指示，回复流式渲染（按事件拆流防 Markdown 闪烁，未闭合代码块兜底），智能贴底（上滑停跟随+回到底部胶囊）。SSE 断线重连后补齐不丢消息。
5. **历史导入**：扫描本机三处历史并列入总览（标来源工具与时间，可过滤）：Codex `~/.codex/sessions/**/*.jsonl`、OpenCode `~/.local/share/opencode/opencode.db`、Antigravity `~/.gemini/antigravity/conversations`。点开能看完整对话（用户/agent/工具按对话流渲染），能 resume 追问（用原 session id 与原工作目录；工作目录不存在时明确提示并可选新目录续聊）。导入只读，不改原始历史文件；解析失败的会话跳过并计数报告，不崩。路径可经 env 配置，缺失时静默跳过该来源。
6. **性能与上限**：历史列表分页/懒加载（55+ 会话不卡），单会话长对话虚拟滚动或分段渲染；1280/390 无横向溢出。
7. **测试与冒烟**：fixture 覆盖 Markdown 渲染、乐观发送失败重发、工具合并、历史解析（三种格式各一 fixture，含损坏样本）；原测试不回归；typecheck/lint/test/build 全绿，红线 grep 零命中。真实冒烟：独立端口实例验历史列表出现真实会话、打开一个看对话、派新任务验乐观上屏与流式（可用 OpenCode 免费模型），证据写报告。
8. **文档与推送**：README 对话流与历史导入说明（含隐私：历史仅令牌界面可见）；CODEX-REPORT.md 追加；小步 commits 推送 `feat/conversation-stream`，远端=本地、工作区干净。

## 非目标
代码语法高亮增强、整轮大纲、Claude Code/Ollama 接入、license、Tauri。
