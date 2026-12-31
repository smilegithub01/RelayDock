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
