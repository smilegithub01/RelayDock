# RelayDock 页面效果图 — 设计对齐说明

康 2026-12-31 补充两张效果图：`overview.jpg`（总览）、`task-detail.jpg`（任务详情）。UI 必须按这两张图的布局、密度与视觉层级实现；图中的品牌名 AgentHub、版本号、人名/头像、Cluster 名与全部数字都是占位示例，**不要照抄**——品牌用 RelayDock，数据一律来自 MockAdapter 事件流（假数据只许在 MockAdapter 内，见 AGENTS.md）。

## 全局框架（两页共用）
- 左侧窄边栏（约 180–200px，深色与主画布同色、右侧 1px 边框）：顶部 Logo + RelayDock + 小字版本号；靛蓝实心 `+ Dispatch Task` 按钮；分组 `AGENT AGGREGATION`：All Agents (n) 高亮行、Claude Code / OpenCode / Codex / Local Ollama 各带状态圆点与计数；分组 `WORKSPACE`：Overview / Queues / Quotas / Logs / Settings 图标导航（当前页高亮底）；底部 `Local Node: Online` 状态与用户卡。
- 顶栏：面包屑（RelayDock / Overview / Active Dispatch，详情页带 ← Back 与任务名）；右侧搜索框 `Search agents or tasks…` 带 ⌘K 键帽；蓝色胶囊 `● n Running · x tok/s`；集群/节点胶囊；通知铃；头像。
- 视觉：近黑画布、卡片略亮一档、1px 极细边框、约 12px 圆角、克制微光；状态色按 AGENTS.md 六色。信息密度高但留白均匀，字号小而清晰，数字等宽感。

## 总览页（overview.jpg）
- 第一行 4 张 KPI 卡：Active Agents（x / y slots + 进度条 + idle/processing 说明）、Token Rate & Quota（tok/s 大字 + 日配额百分比条）、CPU & Memory（CPU% · RAM x/y GB + host 说明）、Session Spend（$x / $budget + 百分比条）。每卡右上有百分比或箭头。
- 主区：左 3 列任务卡网格（2 行）+ 右侧窄栏。
- 任务卡结构：顶部 provider 彩色小标签；标题两行（右侧是对应状态的机器人插画，约占卡宽 1/3）；状态胶囊（● Running 68% / Streaming / Building / Needs Review / Queued / Completed，颜色对应状态）；`Step x/y: 当前步骤名` + 右侧百分比；状态色进度条；指标行 `tok/s · ctx % · $cost`；内嵌深色日志框保留最近 2 行等宽日志；底部 `Elapsed: …` 左、动作按钮右（Stop 红字描边 / View；Needs Review 为 Accept/Review；Queued 为 Cancel/View；Completed 为 Rerun/View Logs）。
- 右侧栏两张卡：`PROVIDER QUOTAS`（Anthropic/OpenAI/Google/Local GPU 等逐行名称+百分比+细进度条）；`OVERALL PROGRESS`（Done/Running/Queued/Total 计数、彩色堆叠条、百分比图例、最近动态两行小字）。
- 底部通栏 Dispatch 输入条：占位文案提示 @ 提及 agent、快捷键提示，右侧 Dispatch 按钮。

## 任务详情页（task-detail.jpg）
- 头部大卡：左侧大号机器人插画（状态色光晕克制）；provider 标签 + 任务标题大字 + 状态胶囊；右上 Pause（描边）/ Stop（红色实心）按钮；`Step x/y: 步骤名` + 右侧百分比；通栏渐变进度条（状态色）；指标小胶囊行（tok/s、ctx %、$cost、Elapsed）。
- 三栏：左 `Execution Timeline`（Step x of y，竖向时间线：已完成绿勾、当前步高亮圆圈、待办灰圈，每步名称+状态/耗时小字）；中栏页签 `Diff | Live Logs | Artifacts`，Diff 区文件头（路径 + `+24 -12` 增删计数）+ 红绿 diff 代码块，下方终端式测试/日志输出框（等宽、通过项绿勾、进度条文案）；右栏 `Resource Usage`（Token rate 大字 + 绿色 sparkline、Context window 百分比条 + x/y ctx、Session Cost + 预估总价）、`Tool Calls`（工具名+参数等宽小字、右侧相对时间，运行中标 Running）、`Steer Agent` 卡（Approve / Skip 小按钮 + 输入框 `Send a hint or approve next step…` + 发送按钮）。
- 三栏宽度约 左 1fr / 中 2fr / 右 1fr，卡片间距与总览一致。

## 对齐要求
- 1280px 下布局与效果图同构（边栏+顶栏+KPI 行+3 列卡+右栏 / 详情三栏）；390px 移动端边栏收起、卡片单列、右栏下移，无横向溢出。
- 机器人插画用内联 SVG/CSS 占位实现 6 状态（coder_typing 绿、courier_beam 天蓝、engineer_wrench 琥珀、analyst_clip 紫、idle_sleep 暗灰、guardian_ok 绿盾），姿态/道具呼应效果图，不要求像素级复刻。
- 效果图与蓝图/AGENTS 冲突时以蓝图与 AGENTS 为准（协议、SSE、虚拟滚动、批处理等不变）。
