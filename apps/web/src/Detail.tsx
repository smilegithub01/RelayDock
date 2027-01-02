import { LanguageSelect, useI18n } from './i18n'
import { lazy, Suspense, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { motion } from 'motion/react'
import { ArrowLeft, ArrowUpRight, Activity, Download, FileCode2, PanelRight, X } from 'lucide-react'
import { availableActions, cumulativeDiffs, handoffSuggested, isTerminalStatus, turnIndex } from '@relaydock/protocol'
import type { DiffHunk, HistoryDetail, TaskCardState, TaskDetail } from '@relaydock/protocol'
import { api, connectionLabel, standalone } from './feed'
import type { Connection } from './feed'
import { TaskPager, taskPage, taskPageSize } from './TaskPager'
import { WorktreePanel } from './Worktree'
import { Steer } from './Steer'
import { ApprovalCard } from './ApprovalCard'
import { EvidencePanel, HandoffConfirm, TurnWarning, VerificationPanel } from './TaskEvidence'
import { Conversation } from './Conversation'
import type { Delivery } from './Conversation'
import { modelLabel } from './model'
import { actionNames, botKey, roleNames, MetricSummary, ObservedTurns, ProviderIcon, providerNames, Status, elapsed, StepProgress, useCommand, warnAboutTurns } from './shared'

const LogList = lazy(() => import('./Logs').then(module => ({ default: module.LogList })))
const Chart = lazy(() => import('./Chart'))
const tabs = ['changes', 'patches', 'rawLogs'] as const
type Tab = typeof tabs[number]

function Diff({ hunk }: { hunk: DiffHunk }) {
  const { fmt } = useI18n()
  return <div className="diff">
    <div className="row gap-2 file">
      <FileCode2 size={16}/><span className="grow">{hunk.filePath}</span>
      <span className="added">+{fmt.number(hunk.additions)}</span><span className="removed">−{fmt.number(hunk.deletions)}</span>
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
  const { t } = useI18n()
  const diffs = turn && detail.turnDiffs ? detail.turnDiffs.filter(d => d.turnIndex === turn) : cumulativeDiffs(detail.diffs)
  return <aside className="outputs">
    <div className="tabs">
      {tabs.map(name => <button key={name} aria-pressed={tab === name} onClick={() => select(name)}>{t(name)}</button>)}
      <button className="drawer-toggle" aria-label={t('collapsePanel')} onClick={close}><X size={16}/></button>
    </div>
    {tab === 'rawLogs' ? <Suspense fallback={<p className="empty">{t('loadingLogs')}</p>}>
      <LogList logs={detail.logs}/>
    </Suspense> : <>
      {turn && <div className="row justify-between"><small>{t('turn', { turn })}</small><button onClick={clear}>{t('allChanges')}</button></div>}
      {diffs.length === 0 ? <p className="empty">{t('noChanges')}</p> :
        diffs.map(hunk => tab === 'changes' ? <Diff key={hunk.filePath} hunk={hunk}/> :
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
  const { t, fmt, titleOf } = useI18n()
  const { run, busy, message } = useCommand()
  const [show, toggle] = useState(false)
  const { metrics } = task
  const model = modelLabel(task, t)
  const actions = !readOnly && task.status !== 'needs_review' && <div className="actions">
      {availableActions(task).map(action =>
        <button key={action} disabled={busy} className={action === 'stop' ? 'stop' : ''} onClick={() => void run(async () => {
          await api.act(task.id, { action })
          return ''
        })}>{t(actionNames[action])}</button>)}
      {message && <span role="status" className="feedback">{message}</span>}
    </div>
  return <motion.header layoutId={task.id} data-bot={botKey(task)} className="detail-heading">
    <div className="detail-bar">
      <Link to="/" aria-label={t('overview')} className="detail-back"><ArrowLeft size={17}/></Link>
      <span className="detail-executor row gap-2" title={providerNames[task.provider]}><ProviderIcon provider={task.provider}/><span className="provider-name">{providerNames[task.provider]}</span></span>
      <Status task={task}/>
      <div className="detail-bar-actions">
        <LanguageSelect compact/>
        {handoffAvailable && <button type="button" className="primary handoff-heading" onClick={onHandoff}>{t('handoff')}</button>}
        <button aria-label={t('taskInfo')} aria-expanded={show} onClick={() => toggle(!show)}><Activity size={16}/></button>
        <button className="drawer-toggle" aria-label={t('artifacts')} onClick={open}><PanelRight size={16}/></button>
        {actions}
      </div>
    </div>
    <div className="task-heading">
      <h1 className="detail-title truncate">{titleOf(task)}</h1>
      <div className="task-meta">
        {task.executor === 'mock' && <small className="demo">{t(standalone ? 'mockData' : 'demoData')}</small>}
        {task.executor === 'mock' && metrics.demoCostUsd !== undefined &&
          <small>{t('simulatedCost')} ${fmt.cost(metrics.demoCostUsd)}</small>}
        <small className="task-model" title={model}>{t('model')} · {model}</small>
        <small className="task-source" title={task.source}>{t('source')} · {task.source}</small>
        <ObservedTurns task={task}/>
        {task.role && <small className="task-role">{t('role')} · {t(roleNames[task.role])}</small>}
      </div>
    </div>
    {show && <button className="dismiss" aria-label={t('closeInfo')} onClick={() => toggle(false)}/>}
    <aside className="panel info-panel" hidden={!show}>
      <h2 className="truncate">{titleOf(task)}</h2>
      {task.suspectedStuck && <p className="session-warning">{t('stuckHint')}</p>}
      {task.status === 'stopped' && task.interrupted && <p className="session-warning">
        {task.interrupted.reason === 'server_shutdown' ? t('shutdown') : t('restart')}
        {' · '}<time dateTime={task.interrupted.at}>{fmt.dateTime(task.interrupted.at)}</time>
      </p>}
      {task.jobCardPath && <p className="job-card-path"><small>{t('cardPath')}</small><br/>{task.jobCardPath}</p>}
      {task.archived && <p>{t('archived')}</p>}
      <div className="row flex-wrap gap-2"><small>{t('turn', { turn: turnIndex(task) })}</small>
        {task.createdAt && <small>{t('elapsed')} {elapsed(task, now)}</small>}<MetricSummary metrics={metrics}/>
      </div>
      {task.stepTotal > 0 && <StepProgress task={task}/>}
      {(metrics.tok_per_sec !== undefined || metrics.input_tokens !== undefined || metrics.output_tokens !== undefined) && <>
        <h2>{t('resourceUsage')}</h2>
        {metrics.input_tokens !== undefined && <div className="row justify-between"><small>{t('inputTokens')}</small>{fmt.number(metrics.input_tokens)}</div>}
        {metrics.output_tokens !== undefined && <div className="row justify-between"><small>{t('outputTokens')}</small>{fmt.number(metrics.output_tokens)}</div>}
        {show && detail && detail.history.length > 1 && <Suspense fallback={null}><Chart history={detail.history}/></Suspense>}
      </>}
      {actions}
    </aside>
  </motion.header>
}

function Lineage({ task, tasks }: { task: TaskCardState; tasks: TaskCardState[] }) {
  const { t, titleOf } = useI18n()
  const { parentTaskId } = task
  const children = tasks.filter(item => item.parentTaskId === task.id)
  if (!parentTaskId && !children.length) return null
  const parent = tasks.find(item => item.id === parentTaskId)
  return <details className="lineage" open>
    <summary>{t('lineage')}</summary>
    {parentTaskId && <Link to={'/tasks/' + parentTaskId}>
      <small>{t('parent')}</small><span className="grow">{parent ? titleOf(parent) : parentTaskId}</span><ArrowUpRight size={14}/>
    </Link>}
    <ul>
      {children.map(child => <li key={child.id}>
        <Link to={'/tasks/' + child.id}>
          <small>{t('child')}</small><span className="grow">{titleOf(child)}</span><Status task={child}/><ArrowUpRight size={14}/>
        </Link>
      </li>)}
    </ul>
  </details>
}

export function Detail({ task, tasks = [], detail, now, readOnly, archive, connection }: {
  task: TaskCardState; tasks?: TaskCardState[]; detail?: TaskDetail; now: string; readOnly?: boolean
  archive?: HistoryDetail; connection?: Connection
}) {
  const { t, titleOf } = useI18n()
  const [params] = useSearchParams()
  const review = params.get('review')
  const [tab, select] = useState<Tab>(params.get('tab') === 'logs' ? 'rawLogs' : 'changes')
  const [drawer, open] = useState(tab === 'rawLogs' || params.get('tab') === 'diff')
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
    select('changes')
    open(true)
  }
  return <main className="detail-page" onKeyDown={e => { if (e.key === 'Escape') open(false) }}>
    <Heading task={task} detail={detail} now={now} readOnly={readOnly} open={() => open(true)}
      onHandoff={() => setHandoffOpen(true)} handoffAvailable={handoffAvailable}/>
    {detail ? <div className={'detail-grid' + (drawer ? ' drawer-open' : '')}>
      <nav className="task-switcher">
        <Link to="/">RelayDock</Link>
        <h2>{t('taskList')}</h2>
        <TaskPager range={range} onChange={setSwitcherPage}/>
        {tasks.slice(range.start, range.end).map(t => <Link key={t.id} to={'/tasks/' + t.id} aria-current={t.id === task.id ? 'page' : undefined}>
          <ProviderIcon provider={t.provider}/><span>{titleOf(t)}</span>
        </Link>)}
        {archive && <Link aria-current="page" to={'/history/' + task.id}><ProviderIcon provider={task.provider}/><span>{titleOf(task)}</span></Link>}
        {connection && <small className="row gap-2"><i className={'dot ' + connection}/>{t(connectionLabel(connection))}</small>}
      </nav>
      <section className="conversation">
        {!archive && <Lineage task={task} tasks={tasks}/>}
        {handoffOpen && handoffAvailable && <HandoffConfirm id={task.id} title={titleOf(task)} demo={task.executor === 'mock'}
          onCancel={() => setHandoffOpen(false)} onComplete={childId => navigate('/tasks/' + childId)}/>}
        {!archive && !terminal && warnAboutTurns(task) && <TurnWarning key={task.turn.index} id={task.id} demo={task.executor === 'mock'}
          onHandoff={() => setHandoffOpen(true)}/>}
        <Conversation detail={detail} delivery={delivery} disabled={!!readOnly || !!task.sessionIssue}
          resend={text => composer.current?.send(text)} inspect={inspect}>
          {!archive && terminal && <EvidencePanel key={task.status + task.turn.index} id={task.id} worktree={task.worktree}/>}
          {!archive && (terminal || detail.verification) &&
            <VerificationPanel value={detail.verification}/>}
          {task.worktree && <WorktreePanel key={task.turn.index} task={task} readOnly={readOnly}/>}
          {!archive && !readOnly && task.status === 'needs_review' &&
            <ApprovalCard key={task.turn.index} task={task} inspect={() => inspect()}
              intent={review === 'approve' ? 'approve' : review === 'deny' ? 'reject' : undefined}/>}
        </Conversation>
        {readOnly ? <p className="muted read-only">{t('cliReadOnly')}</p> :
          <Steer ref={composer} detail={detail} archive={archive} deliver={deliver}/>}
      </section>
      <Outputs detail={detail} tab={tab} select={select} turn={turn} clear={() => filter(undefined)} close={() => open(false)}/>
    </div> : <p className="empty">{t('loadingTask')}</p>}
    {drawer && <button className="dismiss drawer-toggle" aria-label={t('closeArtifacts')} onClick={() => open(false)}/>}
  </main>
}
