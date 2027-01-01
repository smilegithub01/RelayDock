# RelayDock Phase 1 交付记录

分支 `feat/phase1-mvp`，基线 `685a401`。本报告随收尾提交。按 AGENTS、任务卡和蓝图顺序核对，以下分阶段追加。

## 1 · 骨架与协议

- Node v26.15.1，用户级安装 pnpm 12.31.0，工作区依赖安装成功。未发现本机 Chromium、Firefox 或 Playwright 浏览器。
- 三包、TS strict、Vite dev/preview 代理、共享类型与事件投影就绪。保持蓝图状态枚举，暂停时使用 queued + paused，恢复时回到原阶段。加上快照游标、日志与历史结构，控制指令同时支持 reject。
- pnpm typecheck / lint / test / build 退出码均 0。协议测试 7/7，包括六行映射与所有类型的 queued/completed 通配。

## 2 · Hub 与 MockAdapter

- Hono 路由、注册表、2048 条事件环、进程隔离的游标与按需快照已落地。REST 追加 GET /api/logs、POST /api/settings。初次连接用 since，重连时 Last-Event-ID 优先，越界或跨进程发 reset。
- MockAdapter 支持六类初始任务、1 秒 tick、步骤、日志、工具、补丁、资源、槽位和预算。所有 provider 当前均走 mock。关闭 provider 或降低槽位会限制新开工，已有工作不被强制停止。
- 首轮 lint 检出未使用导入，删除后四项命令退出码均 0。11/11 测试通过，含 4 项 Hub 契约测试（六类事件、控制与校验、筛选与资源、SSE 补发及失效）。

## 3 · 实时总览

- 四 KPI、任务网格、筛选、配额区、整体进度与 Dispatch 已接通。六套内联 SVG 共享机身，分别配键盘、数据光束、扳手、剪贴板、睡眠符号和盾牌，支持减少动态效果。
- 前端通过 EventSource 接收具名事件，在 160ms 窗口内合并。测试向一个窗口注入 10 个 tick，验证仅新增一次发布。reset 后旧流关闭，重新 GET overview 和详情再建流。
- 首次快照对比发现 JSON 省略了未赋值的工具字段，已让 MockAdapter 仅在有输出时写入可选字段。四项命令退出码均 0，12/12 测试通过。

## 4 · 详情与其他路由

- 三栏详情、Motion layoutId、按需加载 Recharts、Diff、补丁下载、Tool Calls、日志过滤和虚拟滚动、配额倒计时、成本明细、会话设置已接通。
- jsdom 测试修正了排队任务只有一行摘要、长跑任务进入待审后不再产生日志的测试假设，并模拟了动画帧和 clientHeight。按实际运行任务持续注入 steer 后，2000 条记录在模拟 320px 高视口只挂载 15 行。四项命令均退出 0，14/14 测试通过。
- 此时发现工作区新加入小莲的交接稿与设计参考，下一步按交接稿补齐边栏、顶栏、任务卡动作和详情指标，一并提交原始交接文件。

## 4.1 · 交接稿对齐

- 根据开发期间送达的 `docs/handoff-notes.md`、`docs/design/design-reference.md` 和 1206×678 参考图，补了左边栏、顶栏、队列筛选、搜索、待审通知、三列任务卡、卡片动作、堆叠进度、详情头部和虚拟终端。保留原始交接文件。未照搬示例身份、品牌和指标。
- 协议可选字段新增任务创建时间、步骤名、工具开始时间、主机内存上限，MockAdapter 与契约断言已同步。四项命令退出均 0，测试 14/14。
- 实跑 pnpm dev，5173 的 /、/src/main.tsx、/api/overview、/api/events/stream 均 HTTP 200，代理流收到 task.log，验证后手动关闭。
- 设计差异：品牌行用 Phase 1 标识、本地通用身份。预算只做告警。没有可用数据的估算总价与上下文绝对容量不展示。协议没有 skip 动作，审批使用 approve/reject。补丁按增删行着色，未引入 shiki 和大型 Diff 依赖。

## 5 · 收尾和 Done Checks

**结论**　Phase 1 功能已实现，四项工程检查和构建版 curl 冒烟通过。视觉未验，交小莲复核。最终分支 SHA 对照在推送后输出，复查命令见第 12 项。

| # | 结果 | 证据 |
| --- | --- | --- |
| 1 | 通过 | `pnpm -r list --depth=-1` 列出 @relaydock/protocol、server、web。grep 九个协议类型和映射函数在 apps 的 src/test 中 0 命中（退出 1），在 packages/protocol/src/index.ts 中 10 命中。 |
| 2 | 通过 | packages/protocol/test/bots.test.ts 对应 6 行 + 1 项全类型通配，7/7。 |
| 3 | 通过 | 构建版 Hono 8787 和 preview 4173，七个必需接口均实测。dispatch 201，其他成功请求 200。见下方 curl 摘要。 |
| 4 | 通过 | Last-Event-ID 339 从 340 开始回放。无效 ID 返回 reset。服务测试覆盖溢出与进程更换，前端测试确认 reset 后重新请求 /api/overview 和当前详情。 |
| 5 | 通过 | 初始六种状态、六类 SSE 事件均在冒烟中出现。契约测试确认配额随 tick 增加。grep 样例额度、费率、模拟标题、补丁仅在 MockAdapter 命中。 |
| 6 | 功能通过 | 五个路由和生产 JS 经 preview 均为 200，jsdom 挂载页面组件验证四 KPI、六张卡、Dispatch、详情三栏、Diff、时间线、Steer、日志、配额和开关。实际像素布局见第 8 项。 |
| 7 | 通过 | apps/web/src/feed.ts 的 batchMs 为 160。10 次 tick 在同一窗口内只增加一次发布。Logs.tsx 共用 useVirtualizer，jsdom 模拟 320px 高视口，2000 条挂载 15 行。 |
| 8 | 部分验证 | style.css 采用 #0A0A0C、#121216、#27272A，六个 data-bot 状态关联绿、天蓝、琥珀、紫、暗灰、绿。静态核对断点，jsdom 验证六种 SVG。无现成浏览器，未安装。视觉未验，交小莲复核。 |
| 9 | 通过 | grep 源码、测试、包清单及 Vite 配置，显式 any、@ts-ignore、@ts-nocheck、eslint-disable、Monaco、VITE_ 变量和常见凭证模式均 0 命中（退出 1）。 |
| 10 | 通过 | 最终 pnpm typecheck 0、pnpm lint 0、pnpm test 0（14/14，0 跳过）、pnpm build 0。构建产物含独立按需加载的 Chart 模块。 |
| 11 | 通过 | README 含项目定位、三包架构、启动与体验路径、接口、当前完成度与 Phase 1–4 路线图。pnpm install --frozen-lockfile 退出 0，dev 与构建版均启动验证过。 |
| 12 | 推送后核对 | 本报告随末次提交进入 feat/phase1-mvp。提交不能在内容中记录自身哈希，末次推送后的两个完整 SHA 和工作区状态见交付消息。可在本分支根目录执行下方命令复核。 |

### curl 实测摘要

在根目录完成构建，分别用 README 的 start 与 preview 启动服务。用 curl 请求 8787，另经 4173 代理做 SSE、dispatch 和日志验证。冒烟脚本退出 0。SSE 为持续连接，读到目标事件后由脚本主动关闭客户端。验收后本次启动的服务已关闭。

- GET /api/overview 返回 6 个任务，依次为 running、streaming、building、needs_review、queued、completed。GET /api/tasks 返回 6 条，provider=codex 且 status=streaming 时为 1 条。GET /api/tasks/t_106 返回 5 个步骤、1 份补丁、2 次工具调用。GET /api/logs 返回 115 行。
- preview 的 /、/tasks/t_106、/quotas、/logs、/settings 均返回 SPA 入口。先连 /api/events/stream，再 POST /api/tasks/dispatch，新建 `t_21ff372d-6f5d-4229-8f9e-297ba7321d32`，状态 queued，SSE 收到同 ID 的 task.state。
- 运行后 POST steer，步骤改为 2，末行含指令。POST action 依次实测 pause → queued + paused、resume → running、stop → stopped。另对待审任务 approve → completed，reject → failed 有契约测试。
- 用完整 Last-Event-ID `33d19b64-148a-40b8-859b-b29eb011fd2b:339` 重连，第一条为同前缀的 340，收到 task.state、task.step、task.log、task.tool、task.diff、metrics.snapshot。传 expired:0 收到 reset，重新请求 overview 返回 200，游标后缀 399。

### 可复查的命令

```bash
grep -rEn '(type|interface) (AgentProvider|TaskStatus|TaskType|TaskCardState|TaskStep|ToolCallRecord|DiffHunk|ResourceSnapshot|AgentEvent)\b|function resolveBotState\b' apps/*/{src,test} packages/protocol/src | head -n 20
grep -rnE '84620|120000|0\.000018|export const options =|Refactor auth middleware|Generate API reference' apps/*/{src,test} packages/protocol/src | head -n 12
grep -rnEi '\bany\b|@ts-ignore|@ts-nocheck|eslint-disable|\bmonaco\b|VITE_[A-Z0-9_]+|api[_-]?key|bearer[[:space:]]|sk-[[:alnum:]]{15,}|BEGIN .*PRIVATE KEY' apps/*/{src,test,package.json} apps/web/vite.config.ts packages/protocol/{src,test} package.json | head -n 20
local_sha=$(git rev-parse HEAD)
remote_sha=$(git ls-remote origin refs/heads/feat/phase1-mvp | cut -f1)
printf 'HEAD %s\norigin %s\n' "$local_sha" "$remote_sha"
test "$local_sha" = "$remote_sha" && test -z "$(git status --porcelain)" && echo 'SHA 一致，工作区干净'
```

### 边界与下一步

- 无真实 CLI、模型、费用或持久化，重启丢失会话。内存有界窗口为 2048 个事件、全局及每任务各 2000 行日志、每任务 60 个资源点。任务清单本身随本次会话派发次数增长。
- 请小莲在浏览器以 1280px、390px 打开总览和任务详情，核对横向溢出、长标题换行、卡片对齐、六种动画、移动边栏及转场。仓库中的 JPG 是设计输入，不能作为运行截图。未合并 main、未创建 PR、未对外部署。

## Phase 2a · Codex 真实执行器与访问令牌

**结论**　Oracle 上真实 Codex 任务已完成，文件、日志、工具、补丁和用量相互吻合。四项工程检查均退出 0，26/26 测试通过。实现已推送到 `feat/phase2-codex-adapter`。未部署、未重启演示、未合并 main、未开 PR、未改仓库设置。视觉未验，交小莲复核。

### Done Checks

| # | 结果 | 证据 |
| --- | --- | --- |
| 1 | 通过 | `apps/server/src/CodexAdapter.ts` 实现 AgentAdapter。仅 `RELAYDOCK_CODEX=1` 注册。协议的 executor 区分任务归属，种子 t_105 的暂停仍由 MockAdapter 处理。无开关的独立实例实测全 Mock 启动提示和 overview 200。 |
| 2 | 通过 | 每个任务在独占目录 git init，spawn 使用 argv、shell 关闭、prompt 经 stdin。测试逐字核对含单双引号、分号、命令替换的文本，检查未生成注入文件。CLI、Git 子环境剔除 RelayDock 变量。 |
| 3 | 通过 | 先在临时空 Git 仓库用 codex-cli 0.180.0 实跑一次 printf hi。确认 thread.started 的 thread_id、item.completed 的 agent_message.text、同一 item.id 的 command_execution 开始和结束、aggregated_output、exit_code 与 turn.completed.usage。映射对未知事件及无效 JSON 容错。每轮通过独立 Git 索引抓取含新增文件的 Diff，工具输入和输出预览上限分别为 512 和 1024 字符，非零退出保留末尾 4096 字符诊断。 |
| 4 | 通过 | fixture 的独立子进程每 15ms 写心跳。断言 SIGSTOP 后心跳冻结，SIGCONT 后恢复，Stop 后停止写入。运行中 Steer 排队，验证 resume 收到原线程 ID，待审修订仍写同一文件。review 类型进入 needs_review，approve → completed，reject → stopped。非法动作返回 409。 |
| 5 | 通过 | 默认两个槽位及单槽 FIFO、排队取消、暂停保留槽位、空位自动开工均有测试。默认 30 分钟，测试设为 1000ms 后观察到 failed、timeout 日志及心跳停止。跨轮累计，排队与人工待审不计时。 |
| 6 | 通过 | 门禁在解析请求体之前覆盖 /api/*。实测未授权 REST 和 SSE 均 401，普通接口仅传查询令牌仍 401，SSE 查询令牌 200。jsdom 覆盖错令牌、重新登录、localStorage、自动携带 Bearer 和编码后的 SSE 查询参数。代理上游不可用时日志只含脱敏标记。误粘贴访问令牌到任务或 Steer 会在写入事件前被拒绝。 |
| 7 | 通过 | 14 项原测试及 12 项新增测试通过。包含 CLI 缺失、非零退出、模拟 429 立即终止。pnpm typecheck、pnpm lint、pnpm test、pnpm build 均为 0。下方记录红线检查范围。 |
| 8 | 通过 | 在 8799 后端和 4199 preview 上用临时令牌和真实 CLI 通过 curl 完成任务，证据见下。真实请求未遇到 429。 |
| 9 | 通过 | README 新增环境变量、隔离端口启动、令牌配置、安全边界、Pirten 测试数据限制与控制动作说明，本节追加实测结果。 |
| 10 | 通过 | 小步 conventional commits。实现提交 `bf8c5182f4c0094e445268d2971fcdfaae37ca59` 推送后已用 git ls-remote 核对一致。含本报告的末次提交 SHA 和工作区状态见最终交付消息，复核命令见下。 |

### Oracle 实测证据

- Node 26.15.1、pnpm 12.31.0。为保护正在提供预览的 dist，在仓库执行类型检查、lint 和测试，使用相同受版本管理的源码及锁文件在独立目录离线安装依赖并执行 `pnpm build`。真实冒烟使用构建版服务。8787、4173、cloudflared 的原 PID 分别为 1182718、1183233、1182842，未做启停操作。自启的 8799 和 4199 实例均已关闭。
- 真实请求为新建并读回一行练习文本。dispatch 201，任务 `t_e0660200-3cf7-415c-ac66-95dbe20e6121` 从 running 到 completed。工作区 `/tmp/relaydock-checks.IqAOd2wr/workspaces/t_e0660200-3cf7-415c-ac66-95dbe20e6121/` 中的 hello.txt 实读为 `Hello RelayDock` 加换行。此路径为临时验收证据，系统清理临时目录后可能失效。
- detail 含 2 条日志、1 次 Shell 调用且结果 ok、hello.txt 的补丁 +1 / −0。overview 的 Codex usedTokens 从 0 增至 17,329，等于 17,268 输入加 61 输出。未重复计入已缓存输入。CLI 未报告的成本、RAM、上下文比例和每日额度没有用模拟值补齐。
- 通过 preview 代理用 Last-Event-ID 尾号 129 补发，第一条尾号 130，覆盖 task.state、task.step、task.log、task.tool、task.diff、metrics.snapshot 六类事件。过期游标收到 reset。另派发 Mock 任务，pause、steer、resume、stop 均 200。真实 CLI 的暂停、续跑、超时与失败边界由假脚本验证，未额外消耗真实模型调用。
- grep 在 apps 和 packages 的源码、测试及包声明中检查 any、TS 检查绕过、禁用 lint、Monaco，在 apps 检查重复协议定义和 shell 执行，在 Web 源码、测试、构建产物检查 Vite 密钥变量与凭证字面量，均 0 命中。Web 的服务端联调测试仅动态生成随机令牌。前端运行源码及产物无服务端令牌变量，冒烟令牌也未出现在进程输出或前端产物中。

### 风险与交接

- 运行账号有本机执行权限，工作目录无法提供强沙箱隔离。只允许测试数据。公网入口需先开启令牌、HTTPS 及查询参数日志脱敏，未设令牌时严禁将服务接入公开隧道。单令牌持有者具有相同权限。
- 进程退出后内存状态丢失，工作区仍在磁盘上。审阅或拒绝不会回滚已执行命令。Git 补丁采集 stdout 上限为每轮 4 MiB，超出会报告快照失败。暂停的运行任务继续占槽并计入超时。
- 无现成浏览器，未额外安装。jsdom 已验证六种机器人、总览、详情三栏及令牌交互。请小莲在 1280px 和 390px 检查长标题、登录框、卡片对齐、CLI 用量显示与详情横向溢出。

```bash
git rev-parse HEAD
git ls-remote origin refs/heads/feat/phase2-codex-adapter
git status --porcelain
```

## Phase 2b · Antigravity 与 OpenCode（2026-12-31，Oracle）

**结论**　[任务卡](docs/phase2b-job-card.md) 8 项通过。两条真实任务均完成建文件和读回，详情、配额和 SSE 补发一致。没有真实 429、额度阻塞或待补的登录步骤。基线为 Phase 2a 的 `e022597`，沿用 `feat/phase2-codex-adapter`。未合并 main、未开 PR、未变更仓库设置。

### 逐项验收

| 项 | 结果与证据 |
| --- | --- |
| 1 · 协议 | 通过。`packages/protocol` 导出三种 CLI 和包含 Antigravity 的六种 provider，任务和配额通过 executor 区分执行器。MockAdapter 增加配额并将原待审种子分配给 Antigravity，保留六种机器人。设置接口要求六个布尔值，漏项返回 400，禁用后派发返回 409。边栏、筛选、派发、详情、配额和设置同步。 |
| 2 · 进程层 | 通过。`CliAdapter`、`CliProcess` 和 `CliWorkspace` 共用排队、超时、进程树信号、逐轮独立索引 Git Diff 和用量投影。每个任务新建私有 Git 目录。spawn 固定命令和 argv，shell 关闭，Codex 保留 stdin。子进程环境剔除 RELAYDOCK 与 Git 覆盖变量。原 26 项测试继续通过。 |
| 3 · Antigravity | 通过。`RELAYDOCK_ANTIGRAVITY=1`，可选 `RELAYDOCK_ANTIGRAVITY_MODEL`。先在空 Git 目录用 agy 1.6.6 创建 probe.txt。实测 init.conversation_id、step_update 中的 ACTIVE / DONE、tool_info.parameters 和 text_delta，以及 result.status=SUCCESS 和 result.usage。用 step_index 合并工具与文本，最终汇总只记一次。Steer 携带 `--conversation`。 |
| 4 · OpenCode | 通过。`RELAYDOCK_OPENCODE=1`，可选 `RELAYDOCK_OPENCODE_MODEL`。实测 v2.6.7 的 run --help 和极小建文件任务。JSON 流用 sessionID、tool_use.part.state 和 text.part.text。按 step_finish 的 part.id 去重累加，tool-calls 后等待最终 stop。Steer 携带 `--session`。免登录实测见下。 |
| 5 · 并存 | 通过。独立开关、默认每路 2 个槽和 30 分钟执行预算，另受全局槽位控制。启动逐个报告真实或 Mock。单开 Antigravity 与三路全开均实际启动过。三个 fixture 并发，模拟 tick 后 Codex、Antigravity、OpenCode 各保留 20、14、35 tokens。关闭一路只阻止该路新开工，单个剩余全局槽不会被两路同时占用。 |
| 6 · 测试 | 通过。Node 26.15.1、pnpm 12.31.0，typecheck、lint、test、build 退出码均为 0，33/33 通过。两套新 fixture 覆盖字面 argv、会话续跑、审阅、映射、暂停恢复、停止、失败、缺失用量、流中断和模拟 429。另测错误信息脱敏和跨执行器调度。红线 grep 结果见下。 |
| 7 · 真实冒烟 | 通过。两个新执行器均返回 dispatch 201 和 completed。实际文件、日志、工具、补丁、真实用量和六类 SSE 事件均核对，详见下表。 |
| 8 · 交付 | 通过。已提交任务卡，按实测更新旧额度和安装状态。README 包含执行器矩阵、鉴权、安全边界、模型与并发参数。实现分步提交 `e6c3d26`、`76d8c49`、`282c497`、`379b474`。代码推送后 ls-remote 与本地均为 `379b4740f66c0a2fdc3cd3e338ca4f7ad43c0848`。含本报告的最后一次推送 SHA 和工作区状态以交付消息为准。 |

### 真实任务与鉴权

两次均经本机 4199 preview 代理访问 8799，使用临时环境变量令牌。未授权 overview 返回 401。任务仅要求在当前目录写入 `hello.txt`，内容为 `Hello RelayDock` 加换行，读回并简短回复。两个文件均逐字节核对。临时证据路径为 `/tmp/relaydock-2b.RKGUps/workspaces/<任务 ID>/hello.txt`，系统清理临时文件后可能失效。

| 执行器与任务 ID | 状态、日志和工具 | 文件补丁 | 输入 + 输出 = usedTokens 增量 |
| --- | --- | --- | --- |
| Antigravity · `t_46e18a39-15e8-4c7b-8561-e002ecc7cd65` | completed，1 行，write_file、read_file 均 ok | hello.txt +1 / −0 | 24,317 + 441 = 24,758 |
| OpenCode · `t_583f4707-4792-4d80-86f7-d3b798499750` | completed，1 行，write、read、shell 均 ok | hello.txt +1 / −0 | 4,507 + 272 = 4,779 |

- 每个成功任务分别从本次服务的 0 开始累计。未另加 cache、reasoning 或 thinking。CLI 未提供的用量字段保留 0。两次 Last-Event-ID 补发均从游标尾号 108 后的 109 开始，捕获 task.state、task.step、task.log、task.tool、task.diff 和 metrics.snapshot。
- agy 直接探针成功。首次服务脚本精简了登录环境，鉴权失败，未产生工具调用，报告用量为 0。恢复原登录会话环境后同一账号完成任务。未更换凭证，未遇到额度限制。服务运行需保留登录会话和钥匙串访问，未单独验证是哪一个会话变量导致差异。
- 初始 PATH 下 `which opencode` 无结果。检查已有进程的可执行文件发现用户级 `~/.opencode/bin/opencode`，加入 PATH 后版本为 v2.6.7，未重装。仅在独立 XDG 配置、数据、状态与缓存目录中运行探针和 OpenCode 冒烟，`opencode auth list --standalone` 返回 No authenticated integrations。未借用 uqms 或其他项目 Key。
- `opencode models --standalone` 列出 opencode 下的 big-pickle、deepseek-v4.1-flash-free、flint-v1.1-free、hy4-flash-free、iceman-free、mimo-v2.6-flash-free、muse-ember-1.1-free、nemotron-3.5-lightning-free、nemotron-3.5-super-vl-free、subq-savant-1.4-free。只验证了 `opencode/deepseek-v4.1-flash-free`。目录和可用性以运行时为准。

### 回归、视觉与边界

- 在仓库运行 `pnpm typecheck`、`pnpm lint` 和 `pnpm test`。为保护演示 dist，将相同源码、配置及锁文件同步到独立目录，离线冻结安装依赖并运行 `pnpm build`。真实冒烟使用构建版。8799 和 4199 自启实例均已关闭。演示 8787、4173 和 cloudflared 维持原 PID 1182718、1183233、1182842，未启停已有 agy 和 OpenCode 进程。
- grep 检查 apps、packages 源码及测试的 any、TS 检查绕过、禁用 lint、Monaco，包声明中的 Monaco，应用内重复协议类型与状态映射、服务端 shell 拼接，Web 源码、测试、配置及构建产物中的凭证字面量与 VITE 密钥变量。各组均 0 命中。运行版 Web 未含服务端令牌变量，冒烟令牌未出现在服务输出或 API 数据中。
- 使用本机已有的 Chromium 161 和 Playwright，在独立预览上用 Mock 种子和 Antigravity fixture 检查总览、详情、配额和设置。1280px 总览与详情均为三列，390px 均为单列。页面实际滚动宽度分别为 1280 和 390，检测的卡片、标题和主要面板没有横向溢出或卡片重叠。六种 SVG 状态的颜色变量和运行中的动画均验证，筛选和派发可选 Antigravity，设置有六个开关。机器检查不替代小莲的设计复核。
- 使用 agy 的 `--no-server` 和 OpenCode 的 `--standalone` 避免接入共享后台。暂停、停止、超时、Steer 和异常由 fixture 验证，未为这些操作追加真实模型调用。Codex 真实结果沿用 2a，本轮仅做回归。没有真实计费、持久化或强沙箱。启用 CLI 的服务应只处理可信测试任务，设置访问令牌并限制账号权限。下一步由小莲复核两个宽度的视觉效果。

## 继续追问 Turn MVP 与最小落盘（2026-12-31，Oracle）

**结论**　[Follow-up Job Card](docs/followup-job-card.md) 9 项通过。一次真实 OpenCode 派发、两次追问全部 completed。第二次追问前重启独立后端，恢复同一任务、会话、文件和 8,326 tokens，最终 9,002 tokens。真实冒烟没有遇到 429 或上游过载，没有重试。分支 `feat/followup-turns`，基线 `4ce03a6`，未合并 main、未开 PR、未改仓库设置、未添加 license。

### 逐项验收

| Done Check | 结果与证据 |
| --- | --- |
| 1 · 终态可追问 | 通过。三个 CLI 共用按任务保留的会话和独立工作区。真实 completed 续跑见下表。OpenCode fixture 在同一任务依次得到 failed、stopped、completed，最后日志为 Revised。Codex fixture 验证运行中追问等本轮完成再 resume。Mock 和三种 CLI 的待审任务均可直接发送修订意见。 |
| 2 · Turn 模型与用量 | 通过。`packages/protocol` 定义 TaskTurn 和待跑指令。`task.state` 传递当前轮与待跑消息，步骤、工具和日志带 turnIndex，服务端和前端共用投影生成详情 `turns[]`。卡片显示 Turn N。重复的 OpenCode step_finish 和重复的 Antigravity result 都只计一次。真实三轮的详情合计、任务 metrics、配额一致。 |
| 3 · 详情页输入 | 通过。jsdom 覆盖运行、完成、失败、停止四种指定 placeholder、Queue / Follow up、失败保留草稿及成功清除。Chromium 手机端实际输入、刷新后找回草稿。390 × 844 视口下输入区 fixed，底边实测 844px，带 safe-area-inset-bottom。1280px 桌面右栏保留 static 布局。 |
| 4 · Timeline 和累计 Diff | 通过。两种宽度实测两轮 details.open 都是 [false, true]。轮头含指令摘要与状态，可展开查看步骤。All / T1 / T2 可切换日志、工具和已上报的用量。Git 保留初始树和最近树，三种 CLI 的恢复测试均验证覆盖同一文件时单次删除 1 行、累计删除 0 行。真实追加 3 次后累计 +3 / −0。 |
| 5 · 排队、合并和取消 | 通过。单槽 fixture 中两任务分别排 #1 和 #2，撤销第一项后第二项前移为 #1。a、b、c 删掉 b 后实际文件为 `a\nc\n`，只执行一轮，过期取消请求返回 409。两次首轮和一次追问共计 105 tokens。浏览器实测满槽下合并两条、删除一条、Cancel 剩余一条，历史仍为 2 轮。 |
| 6 · 任务和 session 落盘 | 通过。`RELAYDOCK_DATA_DIR` 默认 `~/.local/share/relaydock`。每任务 JSON 同目录临时文件写入、刷新、原子替换。真实快照权限 0600，4,552 字节。Codex thread、Antigravity conversation、OpenCode session 三组 fixture 分别重启两次，合计仍为 40、28、70 tokens。测试覆盖中断任务、队列暂停、Mock 审批恢复、禁用 CLI、工作区删除、会话失效及黄条 Session expired，输入保持可编辑，New task with summary 能带目标和结果另开任务。 |
| 7 · 回归与红线 | 通过。原 33 项保留，按新契约更新两处终态拒绝断言和 Mock 等待节奏。新增 11 项，44/44 通过，0 失败、0 跳过。四项 pnpm 命令退出码和 grep 范围见下。限流与过载测试只用本地 fixture。 |
| 8 · 真实冒烟 | 通过。OpenCode 使用独立 XDG 目录、standalone 模式和免费模型。T1 只写 alpha，T2 从会话记住 cedar，T3 重启后追加 omega。三轮均核对任务 ID、私有 session ID 一致、工作区、磁盘内容、Git、SSE 及 token 合计。 |
| 9 · 文档与推送 | 通过。README 更新了交互、队列、API、持久化、恢复与安全边界。实现及文档分步提交 `af77bf6`、`4b3cdbb`、`f67454f`、`b06eae4`、`043565a`、`da8c9d5`。追加本章前，远端分支和本地 HEAD 均为 `da8c9d56e9aaaa05223695be9f93801259533aae`，工作区干净。含本章的最终 SHA 与状态见交付消息。 |

### 真实 OpenCode 记录

使用 `$HOME/.opencode/bin/opencode` 和 `opencode/deepseek-v4.1-flash-free`。通过 4199 独立 preview 代理访问 8799，启动前后均验证未授权 overview 返回 401。临时访问令牌只给验收进程使用。任务 ID 为 `t_d0434d7a-34f0-4071-b61b-b80a25a27541`。临时文件路径为 `/tmp/relaydock-turns.fBCr7Gze/real/workspaces/t_d0434d7a-34f0-4071-b61b-b80a25a27541/turns.txt`，系统清理临时目录后可能失效。报告省略私有会话标识。

| 轮次与实际 prompt | HTTP 与状态 | 文件读回、工具与耗时 | 本轮输入 + 输出，任务累计 |
| --- | --- | --- | --- |
| T1 · In the current directory only, create turns.txt containing exactly alpha and a newline. Remember the word cedar for later, do not write it yet. Reply OK. | dispatch 201，running → completed | `alpha\n`，6 字节，write ok，5,231 ms | 7,645 + 58 = 7,703，累计 7,703 |
| T2 · Append the word I asked you to remember as line two of the same file, with a newline. Change nothing else. Reply OK. | steer 200，running → completed | `alpha\ncedar\n`，12 字节，edit ok，3,686 ms | 543 + 80 = 623，累计 8,326 |
| T3 · Append omega as line three of the same file, with a newline. Change nothing else. Reply OK. | 重启后 steer 200，running → completed | `alpha\ncedar\nomega\n`，18 字节，edit ok，3,944 ms | 591 + 85 = 676，累计 9,002 |

- 8799 后端 PID 从 1213744 变为 1213916，4199 代理保持 1213743。重启前后共用私有数据目录、工作区和 OpenCode 环境。首次启动有 6 个种子，重启后恢复为 7 个任务，原任务 completed，两轮元数据逐项相同，文件仍为 12 字节。恢复时 8,188 输入 + 138 输出 = 8,326。T3 后 8,779 输入 + 223 输出 = 9,002，与 provider usedTokens 一致。三轮各 1 条日志、1 次成功工具调用，T2、T3 步骤均为 Resume OpenCode。
- 每轮新增 +1 / −0，累计分别 +1、+2、+3。三次 Last-Event-ID 补发的游标尾号分别 108 → 109、163 → 164、109 → 110，均捕获 task.state、task.step、task.log、task.tool、task.diff、metrics.snapshot。重启后旧游标收到 reset。服务输出和接口返回未出现临时令牌，详情及补发事件未出现私有 session ID。
- 独立 curl Mock 冒烟另测任务 `t_5e940ef8-b955-40af-98d4-7d3cbd35b880`。dispatch 入队，pause 后 paused=true，追问 pending=1，resume 恢复 running，stop 后 stopped，再追问排 #1。携带过期 since 和有效 Last-Event-ID，补发 108 → 109。

### 回归、视觉及剩余边界

- Node 26.15.1、pnpm 12.31.0。仓库实跑 `pnpm typecheck`、`pnpm lint`、`pnpm test`，退出码依次为 0、0、0。为保护演示 dist，在独立源码副本使用同一锁文件 `pnpm install --offline --frozen-lockfile`，实跑 `pnpm build` 退出码 0。浏览器和真实冒烟均使用该构建。每次命令的 PATH 均包含 `$HOME/.opencode/bin`。
- 六组 rg 均 0 命中。检查 apps、packages 源码、测试及包声明中的 any、TS 绕过、禁用 ESLint、Monaco，应用内重复协议类型或机器人映射，服务端 shell 拼接，Web 源码、测试、Vite 配置和产物中的密钥字面量及 VITE 密钥变量，Web 运行路径中的后端令牌变量和直连执行器。
- Playwright 与 Chromium 161.0.8219.4 实测总览和两轮详情。1280px 两页均三列、滚动宽度 1280px，390px 两页均单列、滚动宽度 390px。卡片和主面板无重叠，标题、按钮与轮头无横向溢出。六种 SVG 的颜色变量与活动动画均通过检查。以上为浏览器自动测量，未做真机软键盘或人工设计复核。
- 仅启动并关闭临时 8799 / 4199 实例。演示 8787 和 4173 的监听 PID 始终分别为 1202040 和 1200840。未对 cloudflared、Alma 或 sing-box 执行操作。
- 适用单机、单写入进程。JSON 是私有明文，需保护数据目录、工作区和 CLI 自身会话。重启不会自动执行命令，运行中的任务转 stopped，队列暂停等待恢复。高频状态按秒刷盘，异常断电可能丢失最后一个窗口。超时按轮计算。真实冒烟只使用 OpenCode，其他两路由 fixture 验证。本期不含按轮 Diff、多用户、完整事件回放或真实计费。

## Real-Only UI（2026-12-31，Oracle）

**结论**　[Real-Only UI Job Card](docs/real-only-job-card.md) 7 项通过。任一真实 CLI 开启时，Hub 只启动真实执行器。单次真实 OpenCode 任务的轮次、任务、配额与重启恢复结果都是 **3,755 tokens**。基线 `2a24d09`，只向 `feat/real-only-ui` 推送。未合并 main、未开 PR、未改仓库设置，未部署到演示实例。

### 逐项验收

| Done Check | 结果与证据 |
| --- | --- |
| 1 · 无种子 | 通过。`createHub` 仅在三个开关全关时构造和注册 MockAdapter。真实模式恢复时跳过所有 `executor=mock` 快照及其日志，保留原文件。遍历三种 CLI 的 7 种非空开关组合，启动和 tick 后任务与日志均为空。切换同一临时目录的模式验证了模拟审批记录只在 Demo 恢复。桌面和手机顶栏都显示 Demo 标记。 |
| 2 · 真实配额 | 通过。`ResourceSnapshot` 将 `mode` 和通道开关与配额分开。只为开启的 CLI 发布 `providerQuotas`，两处配额视图都没有日上限、重置时间或进度条。Demo 配额为空。累计只计 CLI 上报的输入和输出，缺失用量不显示数字。三路 fixture 的重启、续跑、再次重启分别验证 Codex 40、Antigravity 28、OpenCode 70 tokens，没有重复累加。 |
| 3 · 派发和筛选 | 通过。选择隐藏未接入或已关闭的通道。Dispatch、总览筛选和侧栏共用 `resources.enabled`，Settings 仅列启动时配置的通道。全部临时关闭时引导去 Settings，保持真实模式。浏览器验证单开 OpenCode 时仅有 opencode，输入 `@mock` 被拦截，任务数仍为 0。直接向未开启的 Ollama 派发返回 409。 |
| 4 · 指标 | 通过。删除模拟费用、预算、CPU、内存、上下文和用量生成逻辑。四项统计取实际槽位和任务状态。CLI 步骤没有可预测总数，只显示已执行到的步骤。卡片和详情只展示有来源的计数与本轮平均输出速率，曲线只记录有变化的速率采样。实测三轮 fixture 从无用量到 30 输入、5 输出，再到无用量，末轮没有借用上轮数字，任务头仍正确累计。 |
| 5 · 空状态 | 通过。无任务显示 No tasks yet 和 Dispatch a task，点击聚焦提示输入框。无筛选结果有单独提示。真实空页、总览、详情、Quotas、Settings 在 1280 和 390 两档的页面滚动宽度都等于视口宽度。 |
| 6 · 回归和冒烟 | 通过。原 44 项保留并按新契约调整，新增 4 项，48/48 通过，0 跳过。四项命令退出码均为 0，七组红线检查均为 0 命中。真实冒烟和临时目录重启的 API 对账见下。 |
| 7 · 文档与推送 | 通过。README 补充两种模式、API、用量及兼容性说明。实现分步推送，最后一个代码提交已核对本地和远端同为 `85cccd4bd85462cd894167b36f722d8089f826c4`。本章所在文档提交的最终 SHA 和工作区检查结果见交付消息。 |

### 真实 OpenCode 冒烟

- 使用临时目录 `/tmp/relaydock-real.OXmpcXwH/live` 下独立的 `data`、`work`、HOME 和 XDG 目录。只开启 `RELAYDOCK_OPENCODE=1`，模型为 `opencode/deepseek-v4.1-flash-free`。临时令牌仅用于本轮本机鉴权，未使用线上令牌或数据。服务和 preview 只监听 127.0.0.1，以下 HTTP 验证均经过对应 preview。
- 19484 / 19485 启动后，未授权访问返回 401，授权 `GET /api/tasks` 返回 `[]`。`GET /api/overview` 的 `mode=real`，活跃槽位 0，配额只有 opencode，初始累计 0。curl 派发一次，HTTP 201。无害提示为 `Reply with exactly OK. Do not use tools or access files.`，未遇到 429 或过载，未重试。任务 `t_d72e2e53-7f62-4e89-9b62-abebd1a60c4d` 最终 completed。通过 SSE 看到新卡片，Last-Event-ID 补发从尾号 2 后的 3 开始，含 state、step、log、metrics.snapshot。
- 停止本轮自启实例后，以 19486 / 19487 使用同一临时数据和工作区恢复。仍需鉴权，只有原任务，文件权限 0600，未发起第二次模型调用。

| 核对点 | 任务数 | `turns[0].usage` 输入 + 输出 | `task.metrics` 输入 + 输出 | `providerQuotas.opencode.usedTokens` |
| --- | ---: | ---: | ---: | ---: |
| 首次完成 | 1 | 3,753 + 2 | 3,753 + 2 | 3,755 |
| 重启恢复 | 1 | 3,753 + 2 | 3,753 + 2 | 3,755 |

### 回归、红线与浏览器

- Node 26.15.1、pnpm 12.31.0。仓库执行 `pnpm typecheck`、`pnpm lint`、`pnpm test`，退出码分别为 0、0、0。因 4173 从当前检出的 dist 提供页面，将源码、配置、包声明和同一锁文件同步至独立目录，`pnpm install --offline --frozen-lockfile` 后执行 `pnpm build`，退出码 0。浏览器和服务冒烟均用隔离构建。
- 修改前实跑 44/44。原 Demo 合约由模拟配额、RAM、曲线和重置倒计时改验真实槽位、空配额和无资源数字，保留六种机器人、审批、日志、轮次及令牌门禁。原 Codex、Antigravity、OpenCode 混合模式用例改验未配置通道拒绝派发，CLI 并发基数从 3 个模拟槽位改为 0。原“同进程恢复模拟审批与真实队列”改成同目录分模式重启。用量断言区分缺失、实报零值与真实速率。未删除或跳过原用例。
- 新增两项服务端测试，覆盖七种开关组合与派发保护、旧文件占位和明确上报 0 的恢复。两项 Web 测试覆盖空状态、侧栏、动态切换、Settings、筛选和真实 CLI 协议下的逐轮指标显示。命令行 fixture 仅用于回归验证，限流和过载分支均由本地 fixture 模拟。
- `rg` 七组均零命中。检查 apps、packages 的源码和测试及 Vite 配置中的 `any`、TS 与 ESLint 绕过，另查包声明与代码中的 Monaco，应用内重复协议类型与机器人映射，服务端 shell 执行，前端源码、测试、Vite 配置及构建产物中的密钥字面量和 VITE 密钥，浏览器运行路径的后端令牌变量及直连执行器，生产源码中的旧模拟指标字段和配额常量。
- Playwright + Chromium 161.0.8219.4，1280 × 900 和 390 × 844。真实 OpenCode 与三路 CLI fixture 的空页和有任务页面均通过。任务网格和详情桌面三列、移动单列，页面 scrollWidth 依次为 1280、390，卡片、主面板、标题、选择器和按钮未检测到横向溢出或网格重叠。Demo 六种 SVG 状态均有活动动画，打字与完成为绿、流式天蓝、构建琥珀、待审紫、排队灰。
- 19480 / 19481 临时 Demo 实例另用 curl 核对 dispatch、pause、steer、resume、stop，Last-Event-ID 130 → 131。19482 / 19483 三路 fixture 验证全部六种 SSE 事件。19480–19487 的本轮实例均已关闭。原 8787、4173 监听 PID 前后均为 1226652、1226656。未操作 cloudflared、Alma 或 sing-box。

### 提交、未验与风险

| 提交 | 内容 |
| --- | --- |
| `c0732d2` | refactor(metrics): replace simulated quotas and resource figures with reported CLI usage |
| `761b6f0` | fix(hub): isolate CLI scheduling and restored tasks from demo seeds |
| `85cccd4` | feat(web): filter providers by hub mode and guide the first dispatch |
| 本文档提交 | docs: document real-only behavior and verification |

- 本轮真实模型只调用 OpenCode 一次。Codex、Antigravity 和多轮续跑使用本地 CLI fixture 回归。浏览器验收为自动测量，未做真机软键盘和人工设计复核。
- v1 任务文件没有记录零值来源，读取时保留正数并隐藏无法确认的 0。新写入的 v2 保留明确上报的 0，旧版服务无法读取 v2。升级前如需回退，应保留原数据和对应工作区。未启用的真实 CLI 历史只读，历史模拟文件只在 Demo 恢复，均未删除。
- 配额只累计本 Hub 已收到并保存或正在处理的 CLI 报告，不推断账户上限、费用或外部调用量。tok/s 含 CLI 启动与工具耗时。Web 和 server 需配套升级，设置接口按当前 `resources.enabled` 键集提交。下一步可在独立预览中人工复核后由维护者决定部署。

## Conversation Stream

2026-12-31 · `feat/conversation-stream` · [Conversation Job Card](docs/conversation-job-card.md) · [使用说明](README.md#对话流与本机历史)

**验收范围**　真实历史共列出 68 个会话，三家各打开一个样本，另查一个缺目录的 Antigravity 会话。三家续聊只用本地 CLI 夹具，未向既有真实会话发送指令。真实模型只派发一个 OpenCode 新任务，验证了乐观上屏、SSE 状态和完整回复。同一回复分四次更新的证据来自 Demo。

| Done Check | 实现和验证 |
| --- | --- |
| 1 · 对话排版 | Turn 编号与可用的开始时间、右对齐用户气泡（超过 6 行折叠）、全宽无气泡 GFM。轮尾按实显示 in/out、tok/s 和耗时。[UI 测试](apps/web/test/ui.test.tsx)覆盖标题、列表、加粗、表格横滚容器、未闭合的 26 行代码块、语言与复制按钮、展开和原文切换，并检查不加载 HTML 脚本和远程图片。 |
| 2 · 工具与变更 | `task.reply` 独立于 `task.log`。首次事件决定块位置，完成事件原位更新。单行显示状态、工具名、主要参数和可用耗时。UI 测试核对两个相邻成功调用合并、运行和错误默认展开。[服务端测试](apps/server/test/app.test.ts)验证两轮的工具与回复顺序及独立补丁。轮尾显示文件数和增删行数，点「查看变更」看该轮，「全部变更」恢复累计范围。 |
| 3 · 收纳 | 吸顶状态条与任务用量弹层。步骤进弹层，工具进对话。桌面左侧切任务、中央看对话、右侧切 Diff / Artifacts / 原始日志。手机用底部抽屉和吸底输入。日志仍用虚拟列表。两档视口实测见下。 |
| 4 · 发送与重连 | 新任务和追问先显示发送中，失败标红可重发。UI 测试模拟离线失败，核对草稿、重发后恰好两个气泡及思考提示。回复按块更新，SSE 批处理窗口 160 ms。[前端事件测试](apps/web/test/feed.test.ts)验证快照与重放重叠时不重复，游标过期且缺末段时通过 `reset` 重取总览和详情，结果与服务端一致。 |
| 5 · 导入 | 三家实扫与续聊范围见下表。[历史测试](apps/server/test/history.test.ts)验证无令牌配置时 404、启用后未授权 401、分页、来源筛选、缺路径、损坏跳过及原件逐字节不变。SQLite 在私有 DB/WAL 副本上只读查询。关闭令牌重启后不加载已续聊的导入任务。 |
| 6 · 上限 | 历史默认 15 条、最多 50 条，索引缓存 60 秒。61 会话夹具验证末页，150 轮夹具验证初次 60 项含 20 轮，加载后 40 轮。工具组每次展示 20 条。Markdown 按需加载。 |
| 7 · 工程与冒烟 | 56/56 测试通过，0 失败、0 跳过。四项命令均成功，八组红线均零命中。下文分别记录真实历史、Demo 和真实 OpenCode 派发。 |
| 8 · 文档与推送 | README 说明操作、权限、原生格式、路径、接口和验证范围。自 `632f091` 起的实现提交 `c507a3d`、`f8eb8f5`、`821b456`、`b679f3a` 已在远端本分支。收尾只提交两份文档。推送后以 `git ls-remote` 对照本地 HEAD，并检查 `git status --porcelain`，结果随交付消息提供。未合并 main、未开 PR。 |

### 只读实扫和浏览器证据

原冒烟在 127.0.0.1 的 8799 / 4199 使用隔离目录 `/tmp/rd-conversation.TblhvJkw/history-YTlHPK`，分别设置 HOME、XDG、工作区和 `RELAYDOCK_DATA_DIR`。真实历史只通过三个服务端路径变量指定。临时令牌未写进仓库。通过预览请求 `GET /api/history?limit=15` 返回 200，单次测得 637 ms，首屏 15 / 68，翻页后首项改变。列表标明来源和更新时间。浏览器按来源筛选并打开每家首项，记录 DOM 中的轮次、Markdown 和工具入口。每个折叠工具组计一个入口。浏览结束后 `GET /api/tasks` 仍为空。

| 来源 | 真实历史列表与解析 | 浏览器实际打开的样本 | 本地夹具续聊 |
| --- | --- | --- | --- |
| Codex | `~/.codex/sessions` 中 56 个 JSONL 列出 55 个，跳过 1 个只有环境说明、没有用户提问的记录 | 1 轮、12 个回复块、15 个工具或工具组入口 | `codex exec resume` 使用分叉记录开头的线程 ID 和原目录 |
| OpenCode | `~/.local/share/opencode/opencode.db` 含 WAL，实测 `session_v2/session_message/session_part`，列出 6 个，跳过 0 个 | 2 轮、3 个回复块、1 个工具入口。另用下方真实新任务的独立数据库回读对账 | `opencode run --session` 使用原会话 ID 和原目录 |
| Antigravity | 默认目录为空。用 `RELAYDOCK_ANTIGRAVITY_CONVERSATIONS` 指向 `~/.gemini/antigravity-cli/conversations`，从 7 个 SQLite 文件读取 Protobuf steps，列出 7 个，跳过 0 个 | 1 轮、1 个回复块、1 个工具入口。另打开缺目录的会话，确认警告和路径输入框 | `agy --conversation` 复用原 ID。缺目录时先返回 409，指定已存在的绝对路径后成功 |

夹具各含一条有效会话和一条损坏样本，分别覆盖损坏的 Codex JSONL、OpenCode 消息 JSON 和 Antigravity 数据库。列表返回 3 条有效记录，三家 `skipped` 各为 1。每条详情都核对用户提问、工具结果和回复顺序。三次有效续聊均返回 201，保留第一轮，第二轮完成，输出文件位于预期目录，原先为空的 `.git` 仍为空。

**限制**　记录数反映扫描当时的内容。没有逐条核验全部 68 个会话，未实扫旧版 OpenCode 表结构和 Antigravity JSON 导出。独立二进制 `.pb`、损坏或无用户内容的会话会跳过。外部目录不采集 Git 快照。索引缓存只保留摘要和定位信息，扫描和打开长会话仍需解析正文，分段渲染只限制初始挂载量。

### 隔离 Demo 与布局

- 8798 / 4198，`/tmp/rd-conversation.TblhvJkw/demo-OtR0pu`。Playwright 暂扣 dispatch 请求时先看到用户气泡和发送中，放行后出现思考中。实测同一条回复从未闭合的加粗片段到最终完整句，共 4 个可区分的渲染版本。切换轮次补丁与虚拟原始日志正常。拦截一次追问返回 503，点重发后共 2 轮、2 个气泡。长气泡展开后，上滑并跨过后续事件仍距底部 1362px，回到底部后误差小于 2px。pause / resume / stop 返回 200，Last-Event-ID 尾号 322 后收到 323。
- Playwright + Chromium 161.0.8219.4，1280 × 900 和 390 × 844。总览与三家真实历史、Demo 任务详情的文档宽均等于视口宽。桌面详情三栏约 218 / 742 / 320px，手机单列 390px，状态条均 48px，输入区下沿分别位于 900 / 844px。手机抽屉约 456px 高。六种 SVG 有活动动画，运行及完成为绿，流式天蓝、构建琥珀、待审紫、排队灰。自动测量未覆盖真机键盘。
- 另用 curl 在 8798 / 4198 临时 Demo 核对 overview、dispatch、steer、pause、resume、stop，待处理指令数变为 1、暂停状态 true → false、最后 stopped。Last-Event-ID 123 后补发 124，事件中包含新任务。

### 真实 OpenCode 单次派发

- **原冒烟**　8799 / 4199，独立目录 `/tmp/rd-conversation.TblhvJkw/live-IzoKlC` 下分别设置 HOME、XDG、data 和 work。模型 `opencode/deepseek-v4.1-flash-free`，仅派发一次 `Reply with exactly **OK** in Markdown. Do not use tools or access files.`。没有限流、重试或工具调用。
- **浏览器与 SSE**　Chromium 暂扣 `POST /api/tasks/dispatch`，页面已出现含 `**OK**` 的用户气泡和「发送中」，此时 `GET /api/tasks` 仍为 0 项。放行后 HTTP 201，任务 `t_5768f327-703d-4fba-8e74-667156253cfb`。DOM 观察到「思考中…」。SSE 收到 running → streaming → streaming → running → completed，1 个 `task.reply`，长度 6。最终一个 Markdown 回复块的 `strong` 节点显示 OK。两档视口均通过。
- **落盘核对**　任务快照记录 2026-12-31 17:53:16.736 至 17:53:20.031 UTC，共 1 轮、1 个回复块、0 个工具、0 个补丁，状态 completed，平均 1.27 tok/s。收尾时只读核对该隔离实例的 OpenCode 数据库，唯一会话的原生 ID、工作目录、提问、回复 `**OK**`、3,752 in 和 4 out 均与任务快照一致，原生结束状态为 succeeded。
- **回读核对**　用本次构建的 Hono 应用在进程内读取上述数据库的独立副本。Demo 与真实模式分别用空数据目录。未授权访问返回 401，授权读取列表和详情均为 200。列出 1 条，跳过 0 条。导入后目录、提问、回复、用量和完成状态与原任务一致。浏览前后任务列表不变（Demo 6 条、真实模式 0 条），任务目录仍为空，数据库副本逐字节不变。
- **流式验证范围**　真实 CLI 一次返回完整短句，未观察到逐 token 增量。四次可见更新由 Demo 的 SSE 事件验证，Antigravity 的 ACTIVE/DONE 拼接另有 CLI 夹具覆盖。Codex 和 Antigravity 本轮未请求真实模型。

### 收尾复核

- Node 26.15.1、pnpm 12.31.0。在仓库实跑 `pnpm typecheck`、`pnpm lint`、`pnpm test`，退出码依次为 0、0、0。测试从 48 项增至 56 项，全部通过，0 跳过。为保留 4173 使用的 dist，将相同源码、配置及锁文件复制到私有临时目录，执行 `pnpm install --offline --frozen-lockfile` 和 `pnpm build`，均退出 0。对比保存的隔离构建，protocol、server、web 三个 dist 逐字节一致。
- 八组 `grep` 均为 0 命中（各退出 1）。检查 apps、packages 源码和测试、Vite 配置及包声明中的 `any` 与 TS/ESLint 绕过、Monaco、应用层重复协议定义、服务端 shell 执行、Web 直连与后端令牌变量、VITE 密钥变量、凭证字面量，以及新构建 Web 产物中的直连和凭证模式。限流分支由离线夹具模拟。
- 收尾复核使用原冒烟的 `history.log`、`demo.log`、curl 记录、任务快照及隔离 OpenCode 数据库，没有再次派发真实任务或启动监听服务。原冒烟的临时服务均已退出，8787 / 4173 的监听 PID 在冒烟前后分别保持 1246868 / 1246872，未操作 cloudflared。未提交私有会话、数据库或令牌。

## Dashboard MVP

2026-12-31（纽约） · 2027-01-01（上海） · `feat/dashboard-mvp` · [验收卡](docs/dashboard-job-card.md) · [使用说明](README.md#仪表盘与列表整理)

**结论**　7 项验收通过。64 项测试全部通过，四项工程检查退出码均为 0。真实用量和历史取自上轮 OpenCode 免费模型留下的同一条测试会话。本轮只读原生数据库，在隔离实例操作 RelayDock 副本，没有调用上游模型，没有遇到上游过载或限流。

### 逐项验收

| Done Check | 结果与证据 | 未验项或边界 |
| --- | --- | --- |
| 1 · 真实 KPI | 通过。[采样和日界测试](apps/server/test/dashboard.test.ts)覆盖上海午夜前后、缺失字段、明确的 0、排除导入前轮次、CPU 差分、内存和磁盘解析与无效样本。[三通道夹具](apps/server/test/cli.test.ts)合计 58 in / 11 out。真实 API、页面、原生用量与系统命令对账见下。 | 跨午夜按开始时刻归日，用固定时间测试。未在运行中的主机上破坏 /proc 或挂载点制造故障。首次采样和无效样本整卡无读数。 |
| 2 · 待处理与运行控制 | 通过。[UI 测试](apps/web/test/ui.test.tsx)断言待审卡有 Accept、失败卡有重试和详情、运行中有 Stop、无待处理时整区消失。[待审卡的 Review 链接](apps/web/src/Overview.tsx)指向任务详情。Demo 冒烟通过 API 拒绝审批，再在浏览器点重试。同一 ID 出现两轮且指令相同，随后点 Stop 得到 stopped。 | 同会话续跑由 MockAdapter 和现有 CLI 夹具覆盖。未对真实失败会话重新发指令。会话失效时禁用重试并提示进入详情。 |
| 3 · 归档、隐藏、撤销和批量 | 通过。[历史测试](apps/server/test/history.test.ts)比较三家夹具全体源文件字节，含 SQLite WAL，验证门禁、重扫和恢复。恢复后再次隐藏，旧操作的撤销请求返回 409。[事件测试](apps/web/test/feed.test.ts)验证归档后继续收到状态仍不入列、撤销、批量计数和名单变化返回 409。浏览器单条、批量、两次重启和缓存过期实测见下。 | 真实原件只选用 OpenCode 测试会话。Codex 与 Antigravity 的变更保护用隔离夹具验证。归档不会停止执行，也不清除全局日志。未做彻底删除。 |
| 4 · 搜索和筛选 | 通过。顶栏统一按标题匹配。UI 测试交叉检查大小写、通道、状态与无结果。历史测试检查来源、先过滤再分页、正文不参与。实测输入不匹配词时两处为空，混合大小写命中后把历史来源切至 Codex 时任务仍有 1 条，切回 OpenCode 找回会话。 | 范围为标题子串，历史沿用现有 120 字符标题。未做正文、模糊检索和超大索引压测。 |
| 5 · 手机层级与桌面布局 | 通过。Playwright + Chromium 161.0.8219.4 测量 Demo、真实总览、普通与归档任务详情，文档宽均为 1280 或 390px。复测标题换行、通道选项宽度、吸底输入、左右边缘手势、六种机器人颜色和动画，见下。 | 自动测量及浏览器触摸输入，未做真机软键盘、系统返回手势和人工视觉复核。 |
| 6 · 回归与隔离冒烟 | 通过。Node 26.15.1、pnpm 12.31.0。依次运行 `pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm build` 均退出 0。测试由 56 增至 64，失败、跳过均为 0。六项红线零命中。独立端口、数据目录、主机读数、任务用量和重启记录见下。 | 本轮未新派发付费或免费模型请求。限流路径仅由离线夹具模拟。未更新演示实例。 |
| 7 · 文档与推送 | 通过。README 已说明统计范围、归档与隐藏、撤销、恢复、批量确认、操作接口。实现提交 `9560c7d`、`5749b68`、`f9082dd`、`0147fc8` 已逐步推送，远端分支核对为 `0147fc851c9472e63b3d87075d6b6971ab15cd51`。收尾仅提交 README 与本报告，最终 SHA 对照和工作区状态随交付消息提供。 | 未合并 main、未创建 PR、未改 license。未部署或改动演示服务。 |

### 隔离与真实对账

- 临时根目录 `/tmp/rd-dashboard.0POD2zYk`。仓库运行类型检查、lint 和测试。为保留演示进程的 dist，将同一工作区的源文件、配置、包声明和锁文件同步到临时 build 目录，离线冻结安装依赖后在该目录执行 `pnpm build`。以下冒烟只在 127.0.0.1 使用独立 HOME、XDG、工作区和 `RELAYDOCK_DATA_DIR`。
- 收尾复核对比了 `apps/`、`packages/` 下全部已跟踪文件和根目录的包声明、锁文件、工作区、TypeScript 与 ESLint 配置，共 66 个文件与隔离构建目录逐字节一致。核对四项检查日志、`demo-final.log`、`real-final.log`、`rescan.log`、`mobile.log`、`toast.log` 和对应脚本，复查红线。未重跑全套检查或重启服务。
- 8816 / 4216 使用 Demo，终验数据在 `demo-gBQNIm/data`。8817 / 4217 启用令牌和 OpenCode，终验数据在 `real-CjRvWt/data`。未授权历史请求返回 401。将上轮隔离测试任务 `t_5768f327-703d-4fba-8e74-667156253cfb` 及工作区复制到新目录，只调整副本的工作区路径。原生 OpenCode 数据库通过服务端只读导入，在临时副本上查询。没有向原会话续聊。
- 任务来自 `opencode/deepseek-v4.1-flash-free`，开始于 2026-12-31 17:53:16 UTC，与本轮采样同属上海 2027-01-01。通过 `/api/history/:id` 的原生用量、`/api/tasks/:id` 的 turns、`/api/overview` 的任务 metrics 和 resources.today 均为 3,752 in、4 out。Provider 累计和页面总量均为 3,756。占用 0/6，待审 0、失败 0、已完成 1。归档及重启后用量不变。
- 02:22:04 UTC 终验时主机卡与 API 同为 CPU 4%、内存 15%、磁盘 16%。独立读取 /proc/stat 相隔约 1.04 秒算得 CPU 2%，取样窗口不同。`free -b` 显示已用 3,690,860,544 / 总计 25,137,184,768 字节，约 15%。`df -P /` 为 16%。前一轮 02:18:58 UTC 页面和 API 为 4%、14%、16%，独立采样为 3%、14%、16%。
- 使用浏览器菜单分别归档和隐藏，点底部撤销后两项都可重新查询。再同时归档和隐藏，重启并重新扫描，普通任务和历史各 0 条，设置页各 1 条。隐藏历史直达返回 404，归档任务详情可打开。设置页各恢复 1 条，第二次重启后普通列表各 1 条，visibility.json 为空数组。原生数据库 1,372,160 字节前后逐字节一致，未增加旁文件。
- 另用 `real-FuX98Y/data` 验证同进程缓存过期。隐藏真实 OpenCode 会话后，在临时测试来源新建 3 条 Codex 格式夹具。过期前可见 0 条，61.3 秒后重扫可见 3 条，OpenCode 可见 0 条，隐藏 1 条。批量预告 2 条超过 30 天，确认后剩 1 条。撤销后回到 3 条，先前隐藏的会话仍隐藏，单独撤销后共 4 条。数据库再次比对一致。Demo 批量预告 1 条已完成任务，确认后已完成数降至 0，撤销回到 1。用 DOM 变更时间测得单条操作的撤销提示显示 5,001ms。

### 布局、红线与范围

- 1280 × 900 总览 KPI 顶边 y=82，任务右侧保留摘要栏，运行区 3 列卡片宽各约 270px。390 × 844 顶栏、待处理、运行中、KPI、其余任务顶边分别为 0、67、248、719、1012px，运行卡单列宽 362px，Dispatch 下沿 y=836。真实历史位于任务下方。详情三栏内容宽约 217 / 742 / 319px，手机单列 390px。两档均无文档横向溢出，被测面板、标题和卡片无水平裁切。390px Demo 的通道、状态、派发通道和任务类型四个下拉框中，各选项文字均未超出可用宽度。
- 手机两侧 24px 内起滑不展开，中央左滑展开菜单。六个 SVG 均检测到动画。运行和完成为 #46d7a0，流式 #60c7fc，构建 #f8bb5d，待审 #bb9bff，排队 #99a6b9。
- 对 `apps`、`packages` 的已跟踪源码、测试、配置及包声明逐项执行 `git grep -nE`，模式为 `\bany\b`、`@ts-ignore`、`Monaco`、`cost_usd`、`ctx_pct`、`dailyLimitTokens`，各 0 命中、退出 1。额外检查类型与 lint 绕过和 VITE 密钥变量，均 0 命中。未提交临时数据、令牌、数据库或构建产物。
- 冒烟子进程已退出。演示端口 8787 / 4173 前后监听 PID 始终分别为 1348406 / 1348410。未操作 cloudflared、Alma 或 sing-box。当前实现仍要求同一持久化目录只由一个 RelayDock 服务写入。恢复被隐藏的历史需要原会话仍可扫描。
