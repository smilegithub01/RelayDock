import { lazy, Suspense, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { motion } from 'motion/react'
import { ArrowLeft, ArrowUpRight, Activity, Download, FileCode2, PanelRight, X } from 'lucide-react'
import { availableActions, cumulativeDiffs, handoffSuggested, isTerminalStatus, turnIndex } from '@relaydock/protocol'
import type { DiffHunk, HistoryDetail, TaskCardState, TaskDetail } from '@relaydock/protocol'
import { api, connectionLabel } from './feed'
import type { Connection } from './feed'
import { TaskPager, taskPage, taskPageSize } from './TaskPager'
import { WorktreePanel } from './Worktree'
import { Steer } from './Steer'
import { ApprovalCard } from './ApprovalCard'
import { EvidencePanel, HandoffConfirm, TurnWarning } from './TaskEvidence'
import { Conversation } from './Conversation'
import type { Delivery } from './Conversation'
import { modelLabel } from './model'
import { botKey, MetricSummary, ObservedTurns, ProviderIcon, providerNames, Status, elapsed, StepProgress, useCommand, warnAboutTurns } from './shared'

const LogList = lazy(() => import('./Logs').then(module => ({ default: module.LogList })))
const Chart = lazy(() => import('./Chart'))
const tabs = ['Diff', 'Artifacts', '原始日志'] as const
type Tab = typeof tabs[number]

function Diff({ hunk }: { hunk: DiffHunk }) {
  return <div className="diff">
    <div className="row gap-2 file">
      <FileCode2 size={16}/><span className="grow">{hunk.filePath}</span>
      <span className="added">+{hunk.additions}</span><span className="removed">−{hunk.deletions}</span>
    </div>
    <pre>{hunk.patch.trimEnd().split('\n').map((line, i) => {
      const kind = line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : 'context'
      return <code className={kind} key={i}>{line + '\n'}</code>
    })}</pre>
  </div>
}

function Outputs({ detail, tab, select, turn, clear, close }: {
  detail: TaskDetail; tab: Tab; select: (tab: Tab) => void; turn?: number; clear: () => void; close: () => void
}) {
  const diffs = turn && detail.turnDiffs ? detail.turnDiffs.filter(d => d.turnIndex === turn) : cumulativeDiffs(detail.diffs)
  return <aside className="outputs">
    <div className="tabs">
      {tabs.map(name => <button key={name} aria-pressed={tab === name} onClick={() => select(name)}>{name}</button>)}
      <button className="drawer-toggle" aria-label="收起面板" onClick={close}><X size={16}/></button>
    </div>
    {tab === '原始日志' ? <Suspense fallback={<p className="empty">Loading logs…</p>}>
      <LogList logs={detail.logs}/>
    </Suspense> : <>
      {turn && <div className="row justify-between"><small>Turn {turn}</small><button onClick={clear}>全部变更</button></div>}
      {diffs.length === 0 ? <p className="empty">暂无变更</p> :
        diffs.map(hunk => tab === 'Diff' ? <Diff key={hunk.filePath} hunk={hunk}/> :
          <a key={hunk.filePath} href={'data:text/plain;charset=utf-8,' + encodeURIComponent(hunk.patch)}
            download={hunk.filePath.split('/').at(-1) + '.patch'} className="artifact row gap-3">
            <Download size={16}/>{hunk.filePath}.patch
          </a>)}
    </>}
  </aside>
}

function Heading({ task, detail, now, readOnly, open, onHandoff, handoffAvailable }: {
  task: TaskCardState; detail?: TaskDetail; now: string; readOnly?: boolean; open: () => void
  onHandoff: () => void; handoffAvailable: boolean
}) {
  const { run, busy, message } = useCommand()
  const [show, toggle] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const { metrics } = task
  const model = modelLabel(task)
  const actions = !readOnly && task.status !== 'needs_review' && <div className="actions">
      {availableActions(task).map(action =>
        <button key={action} disabled={busy} className={action === 'stop' ? 'stop' : ''} onClick={() => void run(async () => {
          await api.act(task.id, { action })
          return ''
        })}>{action[0]!.toUpperCase() + action.slice(1)}</button>)}
      {message && <span role="status" className="feedback">{message}</span>}
    </div>
  return <motion.header layoutId={task.id} data-bot={botKey(task)} className="detail-heading">
    <div className="detail-bar">
      <Link to="/" aria-label="Overview" className="detail-back"><ArrowLeft size={17}/></Link>
      <span className="detail-executor row gap-2" title={providerNames[task.provider]}><ProviderIcon provider={task.provider}/><span className="provider-name">{providerNames[task.provider]}</span></span>
      <Status task={task}/>
      <div className="detail-bar-actions">
        {handoffAvailable && <button type="button" className="primary handoff-heading" onClick={onHandoff}>交接续跑</button>}
        <button aria-label="任务信息" aria-expanded={show} onClick={() => toggle(!show)}><Activity size={16}/></button>
        <button className="drawer-toggle" aria-label="查看产物" onClick={open}><PanelRight size={16}/></button>
        {actions}
      </div>
    </div>
    <div className="task-heading">
      <h1 className={'detail-title' + (expanded ? ' expanded' : '')}>
        <button type="button" className="title-toggle" aria-expanded={expanded} title={task.title}
          onClick={() => setExpanded(!expanded)}>{task.title}</button>
      </h1>
      <div className="task-meta">
        {task.executor === 'mock' && <small className="demo">Demo · 演示数据</small>}
        <small className="task-model" title={model}>模型 · {model}</small>
        <small className="task-source" title={task.source}>来源 · {task.source}</small>
        <ObservedTurns task={task}/>
        {task.role && <small className="task-role">角色 · {task.role}</small>}
      </div>
    </div>
    {show && <button className="dismiss" aria-label="关闭任务信息" onClick={() => toggle(false)}/>}
    <aside className="panel info-panel" hidden={!show}>
      <h2>{task.title}</h2>
      {task.suspectedStuck && <p className="session-warning">长时间没有任务事件。任务仍在运行，请检查日志。</p>}
      {task.status === 'stopped' && task.interrupted && <p className="session-warning">
        {task.interrupted.reason === 'server_shutdown' ? '服务关闭时中断' : '服务重启时检测到中断'}
        {' · '}<time dateTime={task.interrupted.at}>{new Date(task.interrupted.at).toLocaleString()}</time>
      </p>}
      {task.jobCardPath && <p className="job-card-path"><small>任务书路径</small><br/>{task.jobCardPath}</p>}
      {task.archived && <p>已归档，可在 Settings 恢复</p>}
      <div className="row flex-wrap gap-2"><small>Turn {turnIndex(task)}</small>
        {task.createdAt && <small>Elapsed {elapsed(task, now)}</small>}<MetricSummary metrics={metrics}/>
      </div>
      {task.stepTotal > 0 && <StepProgress task={task}/>}
      {(metrics.tok_per_sec !== undefined || metrics.input_tokens !== undefined || metrics.output_tokens !== undefined) && <>
        <h2>Resource usage</h2>
        {metrics.input_tokens !== undefined && <div className="row justify-between"><small>Input tokens</small>{metrics.input_tokens.toLocaleString()}</div>}
        {metrics.output_tokens !== undefined && <div className="row justify-between"><small>Output tokens</small>{metrics.output_tokens.toLocaleString()}</div>}
        {show && detail && detail.history.length > 1 && <Suspense fallback={null}><Chart history={detail.history}/></Suspense>}
      </>}
      {actions}
    </aside>
  </motion.header>
}

function Lineage({ task, tasks }: { task: TaskCardState; tasks: TaskCardState[] }) {
  const { parentTaskId } = task
  const children = tasks.filter(item => item.parentTaskId === task.id)
  if (!parentTaskId && !children.length) return null
  const parent = tasks.find(item => item.id === parentTaskId)
  return <details className="lineage" open>
    <summary>谱系</summary>
    {parentTaskId && <Link to={'/tasks/' + parentTaskId}>
      <small>父任务</small><span className="grow">{parent?.title ?? parentTaskId}</span><ArrowUpRight size={14}/>
    </Link>}
    <ul>
      {children.map(child => <li key={child.id}>
        <Link to={'/tasks/' + child.id}>
          <small>子任务</small><span className="grow">{child.title}</span><Status task={child}/><ArrowUpRight size={14}/>
        </Link>
      </li>)}
    </ul>
  </details>
}

export function Detail({ task, tasks = [], detail, now, readOnly, archive, connection }: {
  task: TaskCardState; tasks?: TaskCardState[]; detail?: TaskDetail; now: string; readOnly?: boolean
  archive?: HistoryDetail; connection?: Connection
}) {
  const [params] = useSearchParams()
  const review = params.get('review')
  const [tab, select] = useState<Tab>(params.get('tab') === 'logs' ? '原始日志' : 'Diff')
  const [drawer, open] = useState(tab === '原始日志' || params.get('tab') === 'diff')
  const [switcherPage, setSwitcherPage] = useState<number>()
  const currentPage = Math.floor(tasks.findIndex(item => item.id === task.id) / taskPageSize) + 1
  const range = taskPage(tasks.length, switcherPage ?? currentPage)
  const [turn, filter] = useState<number>()
  const [delivery, deliver] = useState<Delivery>()
  const [handoffOpen, setHandoffOpen] = useState(false)
  const navigate = useNavigate()
  const composer = useRef<{ send: (text: string) => void }>(null)
  const terminal = isTerminalStatus(task.status)
  const handoffAvailable = !archive && task.worktree?.cleanup !== 'removed' && (terminal || handoffSuggested(task))
  function inspect(index?: number) {
    filter(index)
    select('Diff')
    open(true)
  }
  return <main className="detail-page" onKeyDown={e => { if (e.key === 'Escape') open(false) }}>
    <Heading task={task} detail={detail} now={now} readOnly={readOnly} open={() => open(true)}
      onHandoff={() => setHandoffOpen(true)} handoffAvailable={handoffAvailable}/>
    {detail ? <div className={'detail-grid' + (drawer ? ' drawer-open' : '')}>
      <nav className="task-switcher">
        <Link to="/">RelayDock</Link>
        <h2>Agent tasks</h2>
        <TaskPager range={range} onChange={setSwitcherPage}/>
        {tasks.slice(range.start, range.end).map(t => <Link key={t.id} to={'/tasks/' + t.id} aria-current={t.id === task.id ? 'page' : undefined}>
          <ProviderIcon provider={t.provider}/><span>{t.title}</span>
        </Link>)}
        {archive && <Link aria-current="page" to={'/history/' + task.id}><ProviderIcon provider={task.provider}/><span>{task.title}</span></Link>}
        {connection && <small className="row gap-2"><i className={'dot ' + connection}/>{connectionLabel(connection)}</small>}
      </nav>
      <section className="conversation">
        {!archive && <Lineage task={task} tasks={tasks}/>}
        {handoffOpen && handoffAvailable && <HandoffConfirm id={task.id} title={task.title}
          onCancel={() => setHandoffOpen(false)} onComplete={childId => navigate('/tasks/' + childId)}/>}
        {!archive && !terminal && warnAboutTurns(task) && <TurnWarning key={task.turn.index} id={task.id}
          onHandoff={() => setHandoffOpen(true)}/>}
        <Conversation detail={detail} delivery={delivery} disabled={!!readOnly || !!task.sessionIssue}
          resend={text => composer.current?.send(text)} inspect={inspect}>
          {!archive && terminal && <EvidencePanel key={task.status + task.turn.index} id={task.id} worktree={task.worktree}/>}
          {task.worktree && <WorktreePanel key={task.turn.index} task={task} readOnly={readOnly}/>}
          {!archive && !readOnly && task.status === 'needs_review' &&
            <ApprovalCard key={task.turn.index} task={task} inspect={() => inspect()}
              intent={review === 'approve' ? 'approve' : review === 'deny' ? 'reject' : undefined}/>}
        </Conversation>
        {readOnly ? <p className="muted read-only">CLI disabled · Read only</p> :
          <Steer ref={composer} detail={detail} archive={archive} deliver={deliver}/>}
      </section>
      <Outputs detail={detail} tab={tab} select={select} turn={turn} clear={() => filter(undefined)} close={() => open(false)}/>
    </div> : <p className="empty">Loading task…</p>}
    {drawer && <button className="dismiss drawer-toggle" aria-label="关闭产物" onClick={() => open(false)}/>}
  </main>
}
