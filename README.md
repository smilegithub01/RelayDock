# RelayDock

RelayDock 是一个 Web 优先的多 Agent 指挥台。你可以在一个工作区派发任务，观察进度、日志与实际用量，进入任务详情检查工具调用和代码改动，再发送纠偏指令或审批结果。

## 真实模式与 Demo 模式

服务端启动时读取 `RELAYDOCK_CODEX`、`RELAYDOCK_ANTIGRAVITY` 和 `RELAYDOCK_OPENCODE`。任意一个值为 `1` 即进入真实模式。使用真实执行器前请先阅读下方安全边界。

| | 真实模式 | Demo 模式（默认，三个开关均未开启） |
| --- | --- | --- |
| 总览 | 新目录从空任务开始，点 **Dispatch a task** 输入第一条指令。恢复已保存的真实任务，跳过模拟任务及其日志 | 顶栏标注 **Demo**，生成六张示例卡，支持模拟审批、追问和日志 |
| 派发和筛选 | 只列当前开启的 CLI。未接入的 Claude Code、Local Ollama 和 Mock 隐藏。服务端拒绝派发到不可用通道 | 六种通道均通过 MockAdapter 模拟，新派发不启动 CLI |
| Provider usage | 只列开启的执行器，按任务汇总 CLI 已上报的输入和输出。没有用量时显示 **No usage reported** | 不生成配额或模拟消费数据 |

Settings 只能暂停或重新开启本次启动已注册的通道。关闭后，现有任务可以结束，新任务和追问暂停接收。全部关闭仍保持当前模式，可在 Settings 重新开启。输入 `@codex` 等已知通道名前缀时若通道不可用，界面会阻止派发。

## 本地运行

已验证 Node.js 26.15.1 和 pnpm 12.31.0。若尚未安装 pnpm，可在已配置用户级 npm prefix 的终端运行 `npm install -g pnpm`。

在仓库根目录执行

```bash
pnpm install --frozen-lockfile
pnpm dev
```

打开 [http://localhost:5173](http://localhost:5173)。Vite 将 `/api` 转发到本机 Hono 服务 `http://127.0.0.1:8787`。按 Ctrl+C 停止两个服务。需要分别运行时，在两个终端执行 `pnpm --filter @relaydock/server dev` 和 `pnpm --filter @relaydock/web dev`。

构建版先在根目录执行 `pnpm build`，再用两个终端分别运行

```bash
pnpm --filter @relaydock/server start
```

```bash
pnpm --filter @relaydock/web preview
```

访问 [http://localhost:4173](http://localhost:4173)。preview 使用同一代理。未配置访问令牌时只限本机演示。

## 仪表盘与列表整理

总览把待审和失败任务放入 **待处理**，没有这两种任务时自动收起。点卡片进入详情，或在待审卡上点 **Accept** 通过审批。失败卡上的 **重试** 会把失败轮的指令交给同一任务的 Steer，沿用会话和工作区。会话丢失或过期时，进入详情检查恢复提示。点运行中卡片的 **Stop** 可直接停止任务。

顶栏搜索框（Ctrl/⌘+K）同时匹配任务和历史标题，忽略大小写。任务的通道与状态筛选只作用于任务。历史可选全部来源、Codex、OpenCode 或 Antigravity，先按标题和来源筛选，再分页。没有匹配结果时，两处列表分别提示。手机顶栏显示并发槽位，待处理和运行中任务优先显示，向下可看指标、其他任务与本机历史，底部保留 Dispatch。

### 指标口径

- **并发槽位** 显示当前占用和 Settings 全局上限。排队不占槽。各执行器还受各自并发上限约束。**任务状态** 统计未归档的待审、失败和已完成任务。筛选和搜索不改变这两项统计。
- **今日用量** 按轮次开始时刻归入上海自然日（Asia/Shanghai），逐轮累加 CLI 上报的输入和输出 token。跨午夜的轮次归开始日。归档保留用量。未上报的方向不显示，明确上报的零值保留。导入前的历史只供查看，续聊仅计 RelayDock 新执行的轮次。右栏 **Provider usage** 按已启用的执行器列出累计上报量和活跃数，含已归档任务。
- **Oracle 主机** 读取服务端所在 Linux 主机的 /proc/stat、/proc/meminfo 和根分区 statfs。CPU 取相邻采样的忙时占比，内存按总量减可用量计算，磁盘按已用量除以已用量与普通用户可用量之和计算。约每秒采一次。首次采样或采集失败时整卡显示「不可用」。Demo 的主机读数也来自本机，任务和槽位则由 MockAdapter 驱动。

### 归档、隐藏和恢复

1. 点任务卡或历史行右上角 **…**，手机也可从距左右边缘至少 24px 的位置向左滑。**归档** 将任务移出列表，保留快照、工作区和详情直达链接。运行中任务归档后仍执行，需要终止执行时先点 Stop。历史的 **从列表隐藏** 只更新 RelayDock 本地记录，不影响本地工具文件。
2. 单条操作无需确认，底部提示保留 **撤销** 5 秒。过期可在 **Settings → 已归档任务 / 已隐藏的历史** 逐条恢复。隐藏期间，历史详情接口返回 404。查看或恢复历史需要令牌，且原会话仍须在可扫描目录内。续聊后产生的 RelayDock 任务副本和原会话分别管理。
3. **清理** 提供「归档已完成任务」，启用本机历史后还可选「隐藏 30 天前的导入历史」。范围为全列表，忽略当前筛选和分页。历史按最后更新时间早于服务端当前时刻 30 × 24 小时判断。确认框先显示数量，名单变化会要求重新预览。批量执行也能撤销。
4. 服务端将标记写入数据目录的 `visibility.json`，在同目录原子替换。任务按本地 ID 记录，历史按来源与原生会话 ID（`source`、`external_id`）匹配。沿用同一数据目录重启或重扫后，归档与隐藏仍然生效。文件含私有标识，不要上传。归档和隐藏只整理列表，不能用作访问控制，已有全局日志仍保留。

## 对话流与本机历史

派发成功后自动打开对话。每轮由 Turn 编号和可用的开始时间分隔。右侧气泡保留完整输入，超过六行点 **展开全部**。Agent 回复以全宽 Markdown 显示，支持标题、列表和可横滚的表格。代码块显示语言和复制按钮，超过 25 行可展开。未闭合的代码块也能阅读，点 **原始文本** 可查看原文。

工具按调用顺序插入回复之间，单行显示状态、工具名、主要参数和可用的耗时。连续两次及以上成功调用合并为一组，运行中和失败的调用默认展开。轮尾有补丁时显示文件数和增删行数，点 **查看变更** 查看该轮补丁，**全部变更** 回到任务累计补丁。Artifacts 下载范围跟随补丁选择。

桌面左侧切任务，右侧切换 Diff、Artifacts 和原始日志。手机点吸顶状态条上的面板按钮打开底部抽屉，输入区固定在底部。两端都可点波形按钮查看任务用量、当前步骤和操作。

发送新任务或追问时，气泡立即显示 **发送中**，请求失败时标红并可 **重发**。运行中等待回复时显示 **思考中…**，收到正文后随 CLI 事件更新。上滑暂停跟随，点 **回到底部** 或向下滚回距底部 80px 内恢复。长会话初次显示末尾 60 个内容项，点 **加载更早消息** 每次再显示 60 项。每组工具展开后先展示 20 条。

### 只读导入

只有服务端设置 `RELAYDOCK_TOKEN` 并通过鉴权，才能在总览 **本机历史** 看见会话。未设置令牌时历史接口返回 404，设置后未授权访问返回 401。列表显示来源、首条提问摘要和更新时间，按时间倒序排列，每页 15 条，可按来源过滤。点开后按轮查看用户消息、回复和工具记录。首次请求建立索引，缓存一分钟，过期后在下次请求时重新扫描。路径均为服务账号可读的本机路径，可在后端设置绝对路径覆盖。缺失的来源会被跳过，无法解析的会话按来源计数。

| 来源 | 服务端环境变量 | 默认位置 | 支持的格式 |
| --- | --- | --- | --- |
| Codex | `RELAYDOCK_CODEX_SESSIONS` | `~/.codex/sessions` | 递归读取 JSONL rollout 的用户、回复、函数及自定义工具事件 |
| OpenCode | `RELAYDOCK_OPENCODE_DB` | `~/.local/share/opencode/opencode.db` | SQLite 的 session/message/part 和 session_v2/session_message/session_part |
| Antigravity | `RELAYDOCK_ANTIGRAVITY_CONVERSATIONS` | `~/.gemini/antigravity/conversations` | CLI 的单会话 SQLite 数据库、Protobuf 步骤和 JSON messages/steps 导出。部分 CLI 使用 `~/.gemini/antigravity-cli/conversations`，请按实际目录覆盖 |

SQLite 读取使用临时私有目录中的数据库和 WAL 副本，结束后删除。Antigravity 在 conversations 的父目录查找 `conversation_summaries.db` 来还原工作目录。未支持的二进制格式（包括独立 .pb）不展示。仅浏览时不会启动 CLI、修改原始会话、写入任务目录或累计用量。打开详情时才返回对话正文和可用的工作目录。会话 ID、源文件位置和 CLI 凭证由后端管理。

**隐私与执行权限**　持有访问令牌的人可以阅读本机历史，包括用户指令、代码、工具输入输出和项目路径。服务端会遮盖已知环境密钥和常见凭证模式，但任意自由文本仍可能含有敏感信息。请仅在受信任的私有环境和设备上启用。Markdown 不加载外部图片。

启用对应的真实 CLI 后，点 **续聊** 才会新建 RelayDock 任务并以原生会话 ID、原工作目录执行追问。目录丢失或无记录时，需要填写一个已存在的绝对路径。扫描路径只改变读取来源，原生 CLI 仍需能在自身登录环境中找到该会话。CLI 可能按自身规则写入新对话和项目文件。RelayDock 不会在外部项目新建 Git 仓库或暂存文件，因此这些任务没有自动生成的 Git 补丁。续聊后的对话副本按普通任务持久化，关闭令牌后不会加载这类快照。

**验证范围**　Codex、OpenCode 和 Antigravity 均已用本机真实历史验证列表、筛选和打开对话。三家的原会话续聊均由本地 CLI 夹具验证，未向已有真实会话发送追问。另用 OpenCode 派发了一个真实新任务，观察到发送中、思考中和一次完整回复。多次增量显示在 Demo 中验证。详见[对话流验收记录](CODEX-REPORT.md#conversation-stream)。

## 在同一个任务中继续追问

打开任务详情，在 **Steer agent** 输入下一条指令。桌面端保留三栏，手机端输入区固定在底部。每次输入都会按任务 ID 在浏览器 localStorage 暂存草稿，提交成功才删除。请只在可信设备使用，避免输入敏感数据。

- 已完成、失败或停止后，点 **Follow up** 在原工作区用同一 CLI 会话开始下一轮。待审时直接发送意见可继续修订。没有可用会话时见下方恢复说明。总览中已完成和已停止任务的 **Rerun** 会独立派发新任务，失败任务的 **重试** 留在原任务中。
- 正在运行时点 **Queue**，本轮成功后自动申请下一轮。满槽时按对应执行器的 FIFO 排队，`Queued · #2` 表示第 2 位。尚未开跑的多条追问以换行合并为一轮，合计最多 2,000 字符。可逐条移除或点 **Cancel** 撤销全部。运行失败或手动停止时不自动执行后续指令。
- 轮尾按可用数据展示本轮输入和输出 token、平均输出速率（tok/s）及耗时。头部弹层显示当前任务累计上报的用量。导入前的历史用量只在对应轮次显示。旧任务快照只能从保留的日志和工具时间恢复部分上下文。

### 持久化和恢复

服务端默认写入 `~/.local/share/relaydock/`，通过 `RELAYDOCK_DATA_DIR` 改为独立目录。每个任务一个私有 JSON 文件，先写临时文件再同目录原子替换，保存卡片、轮次、步骤、受限日志、工具、补丁和用量。CLI 的 thread / conversation / session ID 和 Git 树只存后端。文件是明文，目录应放在仓库和 Web 根目录之外，只让一个服务实例写入。不要提交或分享文件。

重启时保持同一数据目录、`RELAYDOCK_WORKSPACE_ROOT`、执行器开关和 CLI 登录环境。已完成任务可继续追问，待审任务仍可审批。排队工作暂停，需手动 Resume。中断的执行标为 stopped，不自动重放命令。高频运行状态每秒合并写入，提交操作及终态及时写入。只有 Demo 模式重新生成未交互的演示种子。资源曲线和 SSE 游标随进程重置，旧游标触发全量刷新。若启动时未启用原 CLI，其已保存的真实任务仍可只读查看，操作返回 409。

新写入的任务文件使用 v2。读取 v1 时保留真实的正数计数，省略旧版无法区分的零值和模拟指标。读取本身不改写文件。旧版服务无法加载 v2 文件，升级前如需支持回退，请备份数据目录并同时保留对应工作区。

会话丢失或 CLI 报告会话过期时显示 **Session expired**。工作区被清理或路径不符时显示 **Workspace missing**，阻止写入空目录。输入框仍可编辑，点 **New task with summary** 将原目标、最近结果和草稿带入新任务。该操作创建独立会话和工作区。清理时请停用对应实例，按任务 ID 一并处理 JSON 和工作区，CLI 自身的会话数据由各工具管理。

## 本机执行器和访问令牌

启动日志会列出已开启的 CLI，或标明 Demo 模式。真实模式下任何执行器缺失或执行失败都会报告错误，不会回退到模拟执行。

| 执行器 | 服务端开关和模型 | 安装与鉴权 | 续跑和权限 |
| --- | --- | --- | --- |
| Codex | `RELAYDOCK_CODEX=1`，模型由 CLI 配置 | 用户级 `npm install -g @openai/codex`，使用服务账号执行 `codex login` 或沿用已有登录 | `codex exec resume` 按线程续跑，跳过审批与沙箱 |
| Antigravity | `RELAYDOCK_ANTIGRAVITY=1`，可选 `RELAYDOCK_ANTIGRAVITY_MODEL` | 从 Antigravity 官方安装 CLI，确认 `agy --version`，用 `agy login` 登录 Google。Oracle 实测 1.6.6 | `--conversation` 续跑，`--no-server` 独立运行，`--dangerously-skip-permissions` 自动批准工具请求 |
| OpenCode | `RELAYDOCK_OPENCODE=1`，可选 `RELAYDOCK_OPENCODE_MODEL=opencode/deepseek-v4.1-flash-free` | 先查 `command -v opencode` 和 `~/.opencode/bin/opencode`。未安装时用用户级 `npm install -g opencode-ai`。Oracle 实测 v2.6.7 | `--session` 续跑，`--standalone` 独立运行，保留 OpenCode 默认工具权限 |

OpenCode 可用 `opencode auth list --standalone` 和 `opencode models --standalone` 检查登录和模型。上表的免费模型实测免登录，模型目录可能变化。若选择需要鉴权的模型，由服务账号执行 `opencode auth login`。未指定模型时由各 CLI 使用自己的默认配置。服务端需保留登录用户的 HOME、系统钥匙串和会话环境。不要借用其他项目的凭证。

**安全边界**　所有真实 CLI 都可以使用服务账号的权限。Codex 使用 `--dangerously-bypass-approvals-and-sandbox`。持有令牌的人可以让服务账号执行本机命令。独立 Git 工作区只隔离任务文件，无法限制进程访问其他目录、网络或凭证。审批发生在命令执行之后，拒绝不会回滚文件。只在可信环境使用，建议使用专门的低权限账号。Pirten 只允许测试和练习数据，切勿输入生产代码、密钥或个人数据。

**对外访问必须先开启令牌**，并使用 HTTPS、限制访问来源。先验证未授权的 `GET /api/overview` 返回 401，再开放隧道。单个令牌共享全部权限。原生 EventSource 通过查询参数发送令牌，代理和隧道需关闭完整 URL 日志或脱敏 `token` 参数。请勿把含令牌的链接放进聊天、截图或历史记录。

| 环境变量 | 默认值 | 作用 |
| --- | --- | --- |
| `RELAYDOCK_TOKEN` | 未设置 | 服务端访问令牌，全模拟模式也可独立开启。未设置时启动日志警告仅限本机 |
| `RELAYDOCK_DATA_DIR` | `~/.local/share/relaydock` | 服务端私有任务和会话快照目录 |
| `RELAYDOCK_WORKSPACE_ROOT` | `~/work/relaydock-workspaces` | 新派发的 CLI 任务各占一个以任务 ID 命名的子目录。历史续聊使用原目录或指定的替代目录 |
| `RELAYDOCK_<CLI>_MAX` | `2` | 各执行器独立的并发上限。所有已开启的 CLI 共享 Settings 全局槽位 |
| `RELAYDOCK_<CLI>_TIMEOUT_MS` | `1800000` | 每轮 30 分钟执行预算，暂停期间仍计时，排队和等待审批不计时 |
| `RELAYDOCK_PORT` | `8787` | 后端监听本机端口。自定义端口时，在 Vite 的终端设置相同值 |

将 `<CLI>` 替换为 `CODEX`、`ANTIGRAVITY` 或 `OPENCODE`。例如 `RELAYDOCK_ANTIGRAVITY_MAX=1` 只限制 Antigravity。各队列按派发顺序启动未暂停的任务。已开启的 CLI 缺失或执行失败时，任务会标记为 failed。

### 启动

Oracle 使用 Linux。确认 Git 和所选 CLI 在 PATH 中。若已有演示服务在读取 dist，请先使用独立检出目录。下例使用独立端口并同时开启三个执行器，可按需省略对应的开关。请在密码管理器生成高强度、无空格的可打印 ASCII 令牌，在服务端终端用 Bash 隐藏输入。只给后端进程传递令牌。

```bash
export PATH="$HOME/.local/node/bin:$HOME/.local/bin:$HOME/.opencode/bin:$PATH"
pnpm install --frozen-lockfile
pnpm build
read -rsp 'RelayDock access token > ' RELAYDOCK_TOKEN
printf '\n'
RELAYDOCK_TOKEN="${RELAYDOCK_TOKEN:?Missing access token}" RELAYDOCK_PORT=8799 \
  RELAYDOCK_DATA_DIR="$HOME/.local/share/relaydock-8799" \
  RELAYDOCK_CODEX=1 RELAYDOCK_ANTIGRAVITY=1 RELAYDOCK_OPENCODE=1 \
  RELAYDOCK_OPENCODE_MODEL=opencode/deepseek-v4.1-flash-free \
  node apps/server/dist/index.js
unset RELAYDOCK_TOKEN
```

在另一个终端，从同一构建目录启动前端。

```bash
RELAYDOCK_PORT=8799 pnpm --filter @relaydock/web preview --port 4199
```

打开 [http://127.0.0.1:4199](http://127.0.0.1:4199)，首次收到 401 后在登录框输入令牌。浏览器保存在该来源的 localStorage，后续 REST 自动发送 `Authorization: Bearer <token>`，只有 `GET /api/events/stream` 也接受 `?token=`。令牌失效时重新登录，已被拒绝的写请求需要重新提交。只使用可信浏览器，离开时清除站点数据。轮换令牌需更换后端环境变量并重启。不要将令牌放入源码、Vite 变量或前端构建环境。

### 执行与验收

1. 选择标有 CLI 的通道，派发一个无害的 Coding 任务，例如用一条 shell 命令在当前目录写入 `hello.txt` 并读回。查看对话内的工具调用、原始日志、Diff 和实际文件。新派发的 `@codex`、`@antigravity`、`@opencode` 指令同样会执行本机命令。
2. 超过上限的任务排队。Pause 和 Resume 使用 SIGSTOP 和 SIGCONT，运行中暂停保留槽位。Stop 和超时会终止进程树。Steer 合并待执行的追问，在当前轮成功后以同一会话续跑。执行失败、遇到 429 或上游过载时不自动重试。
3. 选择 Review 类型的 CLI 任务会在执行成功后等待审批。Approve 完成，Reject 标记 stopped，Steer 可继续修订。其他类型正常退出后自动完成。新派发任务在独立工作区内提取每轮及累计 Git 补丁。工作区在进程退出后仍保留，按需清理。
4. 每个真实通道各自累计已保存任务的输入和输出 token，重启时从任务总量恢复一次。Codex 读 `turn.completed.usage`，Antigravity 读 `result.usage`，OpenCode 汇总各次 `step_finish.part.tokens`。不另加缓存、推理或思考字段。总量覆盖当前数据目录中已恢复的任务和本次新建的任务，未上报的字段不显示。CLI 明确上报的 0 有效。
5. 总览统计实际占用槽位、排队、待审、失败和完成数量。真实任务只列已发现的步骤。卡片和详情中的 tok/s 是最近一轮的平均输出速率，以本轮已上报的输出 token 除以从启动 CLI 到该次上报的经过时间，含启动和工具耗时。新一轮开始后等待新的用量报告。界面不估算费用、预算、上下文占比或每日限额。

## 三分钟体验全模拟模式

1. 打开总览。初始六个任务展示六种机器人状态。用左侧 provider 或 Queues 筛选，Ctrl/⌘+K 搜索任务。
2. 在底部选择通道和类型，输入任务后按回车。可以在提示开头用 `@codex ` 或其他 provider 标识指定通道。新任务在有空槽时开工，约 12 秒后等待审批。
3. 点任务卡查看对话、Diff、原始日志和 Artifacts。Artifacts 可下载本次模拟的 `.patch`。尝试 Pause、Resume，再用 Steer agent 发送指令，观察新日志和步骤变化。
4. 待审时可 Approve 完成、Reject 标记失败，或发送纠偏指令重新执行。Stop 终止任务。Rerun 会派发新任务。
5. 在 Logs 按任务、输出流和文本筛选。Settings 中的开关与并发上限控制新开工。如需全新演示，使用新的空数据目录。

## 架构与边界

| 工作区 | 职责 |
| --- | --- |
| `packages/protocol` | 统一任务、资源、事件和 API 载荷类型，机器人纯函数映射，详情事件投影 |
| `apps/server` | Node + Hono，访问令牌、AgentAdapter 注册表、MockAdapter、三个共享进程控制和 Git 工作区的 CLI 适配器、私有 JSON 任务快照和 2,048 条内存事件环 |
| `apps/web` | React 19 + Vite + TypeScript strict + Tailwind v4，Motion 共享元素转场、内联 SVG/CSS、Recharts、TanStack Virtual |

页面为 `/`、`/tasks/:id`、`/history/:id`、`/quotas`、`/logs`、`/settings`。队列是总览筛选 `/?status=queued`。

| API | 用途 |
| --- | --- |
| GET `/api/overview` | 卡片、资源和当前游标。资源包含 `mode`（`real` 或 `demo`）、`enabled`、全局槽位、`today`、可选 `host`、`providerQuotas`、`taskMetrics` 和可选 `visibilityRevision` |
| GET `/api/tasks?provider=codex&status=streaming` | 任务列表，筛选参数可省略。加 `archived=1` 只列已归档任务 |
| GET `/api/tasks/:id`、`/api/logs` | 按需获取含 `turns[]` 的单任务详情或全局日志 |
| GET `/api/history?provider=codex&offset=0&limit=15` | 令牌保护的历史列表，来源可省略。可选 `q` 搜索标题，`hidden=1` 只列已隐藏历史。返回 items、total 和 skipped，limit 最大 50 |
| GET `/api/history/:id` | 指定历史对话的 detail、directory 与 workspaceMissing |
| POST `/api/history/:id/resume` | `{"instruction":"继续检查"}` 在原目录续聊，原目录不可用时另传绝对路径 cwd |
| GET `/api/events/stream` | SSE 具名事件，首次可传 `?since=<cursor>` |
| POST `/api/tasks/dispatch` | `{"provider":"codex","taskType":"coding","prompt":"检查缓存逻辑"}` |
| POST `/api/tasks/:id/steer` | `{"instruction":"优先覆盖失效场景"}` 追加追问，`{"cancel":["待撤销的 task.pending 项 ID"]}` |
| POST `/api/tasks/:id/action` | `{"action":"pause"}`，动作支持 pause、resume、stop、approve、reject |
| POST `/api/visibility` | `{"scope":"tasks","action":"hide","id":"任务 ID"}` 归档。历史使用 `scope=history` 和列表返回的 ID。恢复用 `restore`。批量先 `preview` 取得 `count` 和 `fingerprint`，确认后用 `confirm` 带回指纹。撤销用 `undo` 带回原操作的 `operation`。各请求均需指定 scope |
| POST `/api/settings` | `enabled` 使用 `resources.enabled` 中全部且仅有的键，值为布尔型，`maxSlots` 为 1–32 的整数。例如只启动 Codex 时提交 `{"enabled":{"codex":true},"maxSlots":2}` |

浏览器先取快照，再从快照游标接入 SSE。重连时服务优先读取 `Last-Event-ID`，仅重放它之后的事件。游标超出环形缓冲或服务重启时，服务发送 `reset`，前端重拉总览和当前页面快照。前端用 160ms 窗口合并事件。`task.reply` 是单个回复块的最新文本快照，和 `task.tool` 按首次出现的顺序内联。Antigravity 转发增量，Codex 和 OpenCode 随 CLI 的消息事件更新，单次完整返回时不会模拟逐字输出。卡片保留最近两行摘要，全局和单任务各保留最多 2,000 行虚拟日志，资源历史最多 60 个采样点。

## 检查和路线图

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

- **Phase 1 · 已实现** — 单机 MockAdapter 演示、五路由、任务控制、实时资源、虚拟日志与断线恢复。验收证据和视觉复核项见 [CODEX-REPORT.md](CODEX-REPORT.md)。
- **Phase 2a · 已实现** — 可选 Codex CLI 与单令牌门禁，参见[验收卡](docs/phase2-job-card.md)。
- **Phase 2b · 已实现** — 可选 Antigravity 和 OpenCode、分通道排队和用量统计，参见[验收卡](docs/phase2b-job-card.md)。
- **继续追问 · 已实现** — 同任务多轮、合并与撤销、JSON 任务及会话恢复，参见[验收卡](docs/followup-job-card.md)。
- **Real-Only UI · 已实现** — 真实执行器、任务、配额与演示隔离，参见[验收卡](docs/real-only-job-card.md)。
- **Conversation Stream · 已实现** — 对话、工具和轮次补丁、实时发送及本机历史，参见[验收卡](docs/conversation-job-card.md)。
- **仪表盘 MVP · 已实现** — 主机与任务指标、待处理、搜索、可撤销归档与隐藏，参见[验收卡](docs/dashboard-job-card.md)。
- **Phase 3 · 计划** — SQLite 事件持久化与回放、真实成本核算、配额与真实纠偏。
- **Phase 4 · 可选** — Tauri 桌面版，支持托盘、通知、全局快捷键和本地进程管理。

更多说明见 [工程护栏](AGENTS.md)、[验收卡](docs/mvp-job-card.md)、[设计参考](docs/design/design-reference.md)和[技术蓝图](docs/blueprint.html)。
