# RelayDock 继续追问交互方案（Gemini Helium 讨论稿，2026-12-31）

### 1. 推荐方案（一句话定版）
**把「继续追问」定义为同一任务的新一轮（Turn）**，不新建子任务或克隆任务。  
理由：与单 CLI 会话、单隔离工作区严格 1:1；总览页列表不膨胀；匹配用户对「展开第二条」「换方法重试」的原对话续写心智。

---

### 2. 详情页布局
- **入口**：**复用现有 Steer 输入框**，不加弹窗或头部按钮。手机端改为底部固定（吸底 + `safe-area`），拇指直达；桌面端保持三栏原位（主栏/右栏底部），保留肌肉记忆。
- **轮次与现有模块共存**：
  - `Execution Timeline` 顶部加轻量化切换条：`All | T1 | T2`（默认选中最新轮）。
  - Timeline 按 Turn 分组折叠；每轮卡片头展示 `Prompt + 状态 + 耗时/摘要`。
  - `Live Logs / Artifacts` 随选中 Turn 过滤；`Diff` 增加 `This turn / Total` 小切换；`Resource Usage / Tool Calls` 默认看当前轮（可切累计）。

---

### 3. 状态机
不新增核心状态枚举，沿用现有状态，仅新增 `turn_index`：

| 当前状态 | 输入框 | 发送后流转 | 与审批/排队关系 |
|---|---|---|---|
| `running / streaming / building` | 可用 | 保持当前态，追问进待跑队列 | 显示 `Queued for next turn`，本轮完自动 resume |
| `completed` | 可用（解除禁用） | `queued`（满槽）或 `running` | 保留历史终态，新开 `Turn N+1` |
| `failed / stopped` | 可用（解除禁用） | `queued` 或 `running` | 自动携带报错上下文续跑 |
| `needs_review` | 可用 | `queued` 或 `running` | **Approve** 置 `completed`（仍可追问）；**Reject** 标红本轮并聚焦输入框；**直接发追问**视作「附意见重跑」，免点按钮自动入队 |

排队时：状态卡显示 `Queued · #2`，输入区旁常驻 `Cancel` 可撤销未开跑的追问。

---

### 4. 关键文案
- **Placeholder**：
  - 运行中：`Steer or queue next turn...`
  - completed：`Ask a follow-up... (keeps context)`
  - failed：`Tell agent how to retry or fix...`
  - stopped：`Resume with new instructions...`
- **按钮**：运行中 `Queue` / 终态 `Follow up` / 撤销 `Cancel` / 分流 `New task`
- **标签**：`Turn 2 · Resumed`、`Queued #2`、`Session expired`、`Context injected`

---

### 5. 边界与降级
- **重启致会话失效**：输入框不锁死，上方黄条提示 `Session expired`，提供一键 `New task with summary`（自动带上原目标与结果摘要）。
- **工作区被清**：提交前预检；失败则阻断续跑并弹窗引导 `Start fresh in new task`，不静默建空目录。
- **执行器不支持 resume**：自动降级为新会话，注入「原 Prompt + 上轮摘要」，轮次打标 `Context injected`。
- **槽位满**：正常接单进入 `queued`，展示排队位次；总览卡片同步显示 `Queued` 角标。
- **连发多条**：未开跑前合并进待执行 Turn（显示可编辑/删除的小气泡），防止空跑多轮浪费槽位。
- **内容与原任务无关**：不拦截发送；输入框上方放极简常驻弱提示 `New topic? Dispatch`。

---

### 6. 最小实现切分（按性价比）
- **MVP（必做）**：
  1. 解锁 `completed / failed / stopped` 输入框 + 手机吸底。
  2. 数据模型加 `turns[]`（prompt/status/timestamps/logs），复用 resume 续跑。
  3. Timeline 按 Turn 分组默认折叠历史 + `queued` 状态与 `Cancel`。
  4. `needs_review` 直发追问视为重跑。
- **后置**：
  1. 持久化任务与 session 映射（根治重启丢失）。
  2. 按 Turn 切片的独立 `Diff`（MVP 先只看累计 Diff）。
  3. 连发合并队列与智能无关话题检测。

---

### 7. 反对意见自检
1. **单任务无限追问会导致页面臃肿、Token 失控**：  
   应对：历史轮次默认折叠、仅展开最新轮；头部显示累计耗时/Token，超过 5 轮轻提示 `Consider a new task`。
2. **未做持久化时，手机切后台遇重启直接丢记录，用户白打字**：  
   应对：草稿实时存 `localStorage`，发送失败绝不清空输入框；紧接着排期最小 SQLite 持久化。
