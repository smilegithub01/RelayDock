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
