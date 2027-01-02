import { UiError, asError } from './errors'
import { useI18n } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { ArrowUp, ArrowUpRight, Boxes, ChartColumn, CheckCheck, Cpu, GitBranch, SlidersHorizontal, Terminal, Wallet } from 'lucide-react'
import { Link, useSearchParams, useNavigate } from 'react-router'
import { motion } from 'motion/react'
import { attentionReason, awaitingFollowUp, isDispatchTitle, matchesTitle, providers, reportedTokens, roles, statuses, taskGraphEdges, taskTypes } from '@relaydock/protocol'
import type { AgentProvider, ExecutorHealth, Overview as Snapshot, ResourceSnapshot, TaskCardState, TaskType, TaskRole } from '@relaydock/protocol'
import { api, standalone, taskCommands } from './feed'
import { relativeTime } from './inbox'
import { modelLabel } from './model'
import { useDispatchModel } from './useDispatchModel'
import { Cleanup, ListItem, VisibilityControls } from './Visibility'
import { HistoryList } from './History'
import { Outgoing } from './Outgoing'
import { ApprovalCard } from './ApprovalCard'
import { WorktreeSummary } from './Worktree'
import { Bot } from './Bot'
import { TaskPager, taskPage } from './TaskPager'
import { InstallPrompt } from './InstallPrompt'
import { botKey, canControl, DemoQuota, enabledProviders, MetricSummary, ObservedTurns, elapsed, Panel, ProviderIcon, providerNames, roleNames, Select, Status, StepProgress, statusNames, typeNames, useCommand } from './shared'

function Resources({ overview }: { overview: Snapshot }) {
  const { t, fmt } = useI18n()
  const { tasks, resources: { global, today, host, hostLabel, timeZone } } = overview
  const demo = overview.resources.mode === 'demo'
  const sessions = demo ? tasks.filter(t => t.executor === 'mock') : tasks
  const total = reportedTokens(today)
  const count = (status: TaskCardState['status']) => fmt.number(sessions.filter(task => task.status === status).length)
  return <div className={demo ? 'kpis demo-kpis' : 'kpis'}>
    <Panel className="metric">
      <div className="row gap-2 muted"><Boxes size={16} color="var(--green)"/>{t('slots')}</div>
      <div className="metric-value">{fmt.number(global.activeSlots)} / {fmt.number(global.maxSlots)}</div>
      <small>{t('waiting')} {count('queued')}</small>
    </Panel>
    <Panel className="metric">
      <div className="row gap-2 muted" title={timeZone}><ChartColumn size={16} color="var(--sky)"/><span>{t('todayUsage')}{timeZone && ' · ' + timeZone}</span></div>
      {total === undefined ? <p className="unavailable">{t('noReports')}</p> : <>
        <div className="metric-value">{fmt.number(total)} <span>Token</span></div>
        <small className="row gap-2 flex-wrap"><MetricSummary metrics={today}/></small>
      </>}
    </Panel>
    {demo && <Panel className="metric session-cost">
      <div className="row gap-2 muted"><Wallet size={16} color="var(--violet)"/>{t('demoCost')}</div>
      <div className="metric-value">${fmt.cost(sessions.reduce((sum, task) => sum + (task.metrics.demoCostUsd ?? 0), 0))} <span>USD</span></div>
      <small>{t('visibleSessions', { count: sessions.length })}</small>
    </Panel>}
    <Panel className="metric host">
      <div className="row gap-2 muted"><Cpu size={16} color="var(--amber)"/><span>{demo ? t('demoHost') : t('host')}{hostLabel && ' · ' + hostLabel}</span></div>
      {host ? <div className="readings">
        <span>CPU<b>{fmt.number(host.cpu)}%</b></span>
        <span>{t('memory')}<b>{fmt.number(host.memory)}%</b></span>
        <span>{t('disk')}<b>{fmt.number(host.disk)}%</b></span>
      </div> : <p className="unavailable">{t('unavailable')}</p>}
    </Panel>
    <Panel className="metric">
      <div className="row gap-2 muted"><CheckCheck size={16} color="var(--violet)"/>{t('taskStatus')}</div>
      <div className="readings">
        <span>{t('reviewCount')}<b style={{ color: 'var(--violet)' }}>{count('needs_review')}</b></span>
        <span>{t('failed')}<b style={{ color: 'var(--red)' }}>{count('failed')}</b></span>
        <span>{t('completed')}<b style={{ color: 'var(--green)' }}>{count('completed')}</b></span>
      </div>
    </Panel>
  </div>
}

function Card({ task, resources }: { task: TaskCardState; resources: ResourceSnapshot }) {
  const { t, fmt, titleOf, summaryOf } = useI18n()
  const { metrics, status } = task
  const navigate = useNavigate()
  const { run, busy, message } = useCommand()
  const [commands] = useState(taskCommands)
  const controllable = canControl(task, resources)
  const review = status === 'needs_review' && controllable
  const retry = status === 'failed'
  const closed = status === 'completed' || status === 'stopped'
  const unavailable = (closed || retry) && !resources.enabled[task.provider]
  const path = '/tasks/' + task.id
  const usage = reportedTokens(metrics)
  const summary = message || (retry && task.sessionIssue ? t('recoverSession') : summaryOf(task))
  const stats = <>
    <span title={usage === undefined ? undefined : fmt.number(usage)}>{usage === undefined ? '—' : fmt.compact(usage)} Token</span>
    <span>{elapsed(task, resources.ts)}</span>
    {resources.mode === 'demo' && task.executor === 'mock' && metrics.demoCostUsd !== undefined ?
      <span className="grow demo-price" title={t('demoSessionCost')}>{t('priceLabel')} ${fmt.cost(metrics.demoCostUsd)}</span> :
      <span className="truncate grow" title={task.cwdLabel}>{task.cwdLabel || '—'}</span>}
  </>
  function control() {
    void run(async () => {
      if (retry) {
        await commands.steer(task.id, { instruction: task.turn.prompt })
      } else if (closed) {
        const prompt = task.turn.index === 1 ? task.turn.prompt : (await api.detail(task.id)).turns[0]?.prompt
        if (prompt === undefined) throw new UiError('noPrompt')
        await commands.dispatch({
          provider: task.provider, model: task.model, taskType: task.taskType, role: task.role,
          dependsOn: task.dependsOn?.length ? task.dependsOn : undefined,
          parentTaskId: task.role === 'verifier' ? task.parentTaskId ?? undefined : undefined,
          prompt, title: task.explicitTitle && isDispatchTitle(task.title) ? task.title : undefined
        })
        return 'dispatchedAgain'
      } else if (awaitingFollowUp(task)) {
        await commands.steer(task.id, { cancel: task.pending.map(item => item.id) })
      } else await api.act(task.id, { action: 'stop' })
      return ''
    })
  }
  return <motion.article layoutId={task.id} data-bot={botKey(task)} className="panel task-card">
    <Link to={path} className="card-link" aria-label={titleOf(task)}>
      <div className="row provider">
        <Status task={task}/>
        <ProviderIcon provider={task.provider}/>
        <span className="truncate">{resources.mode === 'demo' && task.executor !== 'mock' && 'CLI · '}{providerNames[task.provider]}</span>
        <time className="ml-auto" dateTime={task.updatedAt} title={fmt.dateTime(task.updatedAt)}>{relativeTime(task.updatedAt, resources.ts)}</time>
      </div>
      <div className="task-meta row gap-3">
        <small className="task-model truncate" title={modelLabel(task, t)}><span>{t('model')} · </span>{modelLabel(task, t)}</small>
        <small className="task-source truncate" title={t('source') + ' · ' + task.source}><span>{t('source')} · </span>{task.source}</small>
        <ObservedTurns task={task}/>
        {task.role && <small className="task-role truncate" title={t('role') + ' · ' + t(roleNames[task.role])}><span>{t('role')} · </span>{t(roleNames[task.role])}</small>}
      </div>
      <h3 className="truncate" title={titleOf(task)}>{titleOf(task)}</h3>
      {review ? <div className="row card-footer">{stats}</div> :
        <div className="summary line-clamp-2" role={message ? 'status' : undefined} title={summary}>{summary || '—'}</div>}
      <Bot state={botKey(task)}/>
      {!review && resources.mode === 'demo' && task.executor === 'mock' && <StepProgress task={task}/>}
      {task.worktree && <WorktreeSummary tree={task.worktree}/>}
    </Link>
    {task.parentTaskId && <Link className="parent-link" to={'/tasks/' + task.parentTaskId}
      title={t('continuedFrom') + ' ' + task.parentTaskId} aria-label={t('continuedFrom') + ' ' + task.parentTaskId}>
      <GitBranch size={13}/>{t('continuedFrom')}
    </Link>}
    {review ? <ApprovalCard key={task.turn.index} task={task} inspect={() => void navigate(path + '?tab=diff')}/> :
      <div className="row card-footer">
        {stats}
        {controllable ? <button disabled={busy || unavailable || (retry && !!task.sessionIssue)}
          title={retry && task.sessionIssue ? t('cannotResume') : undefined}
          className={retry || closed ? 'accept' : 'stop'} onClick={control}>
          {retry ? t('retry') : closed ? t('rerun') : status === 'queued' ? t('cancel') : t('stop')}
        </button> : <small>{t('readOnly')}</small>}
        <Link className="button" to={path + (closed ? '?tab=logs' : '')} aria-label={closed ? t('viewLogs') : t('viewTask')}>
          <ArrowUpRight size={15}/>
        </Link>
      </div>}
  </motion.article>
}

const healthNames = { disabled: 'disabled', stalled: 'stuck', enabled: 'enabled' } as const

function Health({ overview }: { overview: Snapshot }) {
  const { t, fmt } = useI18n()
  const [rows, setRows] = useState<ExecutorHealth[]>()
  const [hover, setHover] = useState<AgentProvider>()
  const [pinned, setPinned] = useState<AgentProvider>()
  const selected = hover ?? pinned
  const { resources, tasks } = overview
  // Changes to hidden tasks don't appear in the grid. Recheck on the feed's
  // clock as well, more often while someone is inspecting a timestamp.
  const sample = Math.floor(Date.parse(resources.ts) / (selected ? 5000 : 60000))
  const switches = JSON.stringify(resources.enabled)
  const stuck = tasks.filter(task => task.suspectedStuck).map(task => task.id).join(',')
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void api.health(signal).then(data => {
      if (!signal.aborted) setRows(data)
    }).catch(() => {
      if (!signal.aborted) setRows([])
    })
    return () => controller.abort()
  }, [switches, stuck, resources.visibilityRevision, sample, selected])
  const current = rows?.find(row => row.provider === selected)
  return <Panel className="health">
    <h2>{t('executorStatus')}</h2>
    <div className="health-list">
      {rows?.map(({ provider, enabled, suspectedStuckTasks }) => {
        const state = !enabled ? 'disabled' : suspectedStuckTasks ? 'stalled' : 'enabled'
        return <button key={provider} data-health={state} aria-pressed={pinned === provider}
          aria-label={providerNames[provider] + ' · ' + t(healthNames[state])}
          onPointerEnter={event => { if (event.pointerType === 'mouse') setHover(provider) }}
          onPointerLeave={() => setHover(undefined)}
          onClick={() => setPinned(pinned === provider ? undefined : provider)}>
          <i className="dot"/>{providerNames[provider]}
          {state !== 'enabled' && <small>{t(healthNames[state])}</small>}
        </button>
      })}
    </div>
    <small role="status">{current ? <>{t('lastEvent')} {current.lastEventAt
      ? <time dateTime={current.lastEventAt}>{fmt.dateTime(current.lastEventAt)}</time>
      : t('noRecords')}</> : rows?.length === 0 ? t('noHealth') : t('healthHint')}</small>
  </Panel>
}

function Sidebar({ overview, tasks }: { overview: Snapshot; tasks: TaskCardState[] }) {
  const { t, fmt, summaryOf } = useI18n()
  const { resources } = overview
  const quotas = Object.values(resources.providerQuotas)
  const recent = tasks.filter(t => t.recentLogs.length)
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 3)
  return <aside className="summary-rail">
    <Health key={overview.cursor.split(':')[0]} overview={overview}/>
    {resources.mode === 'demo' && quotas.length > 0 ? <Panel className="demo-budgets">
      <div className="row justify-between">
        <h2>{t('demoQuota')}</h2>
        <Link className="icon-link" to="/quotas">{t('usageDetails')}</Link>
      </div>
      <small>{t('demoHistory')}</small>
      {quotas.map(({ executor, usedTokens, demoLimitTokens, activeSlots, online }) => demoLimitTokens && <div key={executor} className="quota">
        <div className="row justify-between">
          <span className="row gap-2"><ProviderIcon provider={executor}/>{providerNames[executor]}</span>
          <small>{online ? t('slotCount') + ' ' + fmt.number(activeSlots) + '/' + fmt.number(resources.global.maxSlots) : t('disabled')}</small>
        </div>
        <DemoQuota used={usedTokens} limit={demoLimitTokens}/>
      </div>)}
    </Panel> : quotas.length > 0 && <Panel>
      <div className="row justify-between">
        <h2>{t('usageSummary')}</h2>
        <Link className="icon-link" to="/quotas">{t('usageDetails')}</Link>
      </div>
      {quotas.map(({ executor, usedTokens, activeSlots, reported, online }) => <div key={executor} className="quota row justify-between flex-wrap gap-1">
        <span className="row gap-2"><ProviderIcon provider={executor}/>{providerNames[executor]}</span>
        <small>{online ? t('online') : t('offline')} · {t('slotCount')} {fmt.number(activeSlots)}/{fmt.number(overview.resources.global.maxSlots)}</small>
        <span className="muted">{reported ? fmt.number(usedTokens) + ' Token' : t('unreported')}</span>
      </div>)}
      <small className="quota-footnote">{t('usageHint')}</small>
    </Panel>}
    {recent.length > 0 && <Panel className="recent">
      <h2 className="mb-2">{t('recent')}</h2>
      {recent.map(task =>
        <Link key={task.id} to={'/tasks/' + task.id} className="activity">{summaryOf(task)}</Link>)}
    </Panel>}
  </aside>
}

const examples = [
  { label: 'inspect', taskType: 'general', prompt: 'inspectPrompt' },
  { label: 'createFile', taskType: 'coding', prompt: 'filePrompt' }
] as const

function Dispatch({ resources }: { resources: ResourceSnapshot }) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const input = useRef<HTMLInputElement>(null)
  const [sending, setSending] = useState('')
  const [error, setError] = useState<Error>()
  const [prompt, setPrompt] = useState('')
  const choices = enabledProviders(resources)
  const [selected, setProvider] = useState<AgentProvider>()
  const prefix = prompt.trimStart().split(/\s+/, 1)[0]!.toLowerCase()
  const mention = providers.find(key => prefix === '@' + key)
  const text = mention ? prompt.trimStart().slice(prefix.length).trim() : prompt
  const hasDraft = !!text.trim() && !examples.some(example => t(example.prompt) === text)
  const preferred = mention ?? selected
  const provider = preferred && choices.includes(preferred) ? preferred : choices[0]
  const { model, models, defaultModel, select, loading, restoring } = useDispatchModel(provider)
  const [worktree, setWorktree] = useState(false)
  const [cwd, setCwd] = useState('')
  const [taskType, setTaskType] = useState<TaskType>('coding')
  const [role, setRole] = useState<TaskRole | undefined>()
  const { run, busy, message } = useCommand()
  const [commands] = useState(taskCommands)
  if (!provider) return <p className="panel muted text-center" id="dispatch" tabIndex={-1}>
    {t('dispatchPaused')} <Link to="/settings" className="underline">{t('enableExecutor')}</Link>
  </p>
  function submit() {
    if (!provider || restoring) return
    void run(async () => {
      if (mention && !choices.includes(mention)) return 'chooseExecutor'
      if (!text.trim()) return 'describeAfterName'
      setSending(text)
      setError(undefined)
      try {
        const task = await commands.dispatch({
          provider, taskType, prompt: text, model: model || undefined, role,
          ...(worktree && { worktree, cwd: cwd.trim() })
        })
        void navigate('/tasks/' + task.id)
      } catch (error) {
        setError(asError(error, 'dispatchFailed'))
      }
      return ''
    })
  }
  return <div className="dispatch-wrap">
    {sending && <Outgoing prompt={sending} error={error} retry={submit}/>}
    <form className="dispatch panel" onSubmit={e => { e.preventDefault(); submit() }}>
      <div className="row gap-3 grow">
        <Terminal size={19} color="var(--accent)"/>
        <input ref={input} id="dispatch" value={prompt} onChange={e => { setSending(''); setPrompt(e.target.value) }} placeholder={t('describeTask')} aria-label={t('description')}
          required maxLength={2000} disabled={busy}/>
      </div>
      <div className="dispatch-examples row" role="group" aria-label={t('examples')}>
        <small>{t('examples')}</small>
        {examples.map(example => <button key={example.label} type="button" disabled={busy || hasDraft}
          title={hasDraft ? t('clearDraft') : t(example.prompt)}
          onClick={() => {
            setSending('')
            setPrompt((mention ? prefix + ' ' : '') + t(example.prompt))
            setTaskType(example.taskType)
            setRole(undefined)
            input.current?.focus()
          }}>{t(example.label)}</button>)}
        <small>{resources.mode === 'demo' ? t('demoData') : t('runCli')}</small>
      </div>
      <div className="dispatch-options row gap-2 flex-wrap">
        <Select label={t('dispatchExecutor')} value={provider} options={choices} onChange={key => {
          setProvider(key)
          if (mention) setPrompt(prompt.replace(/\S+/, '@' + key))
        }}>
          {key => providerNames[key] + (resources.mode === 'real' ? ' CLI' : ' · ' + t('demo'))}
        </Select>
        <Select label={t('taskType')} value={taskType} options={taskTypes} onChange={setTaskType}>{key => t(typeNames[key])}</Select>
        <Select label={t('taskRole')} value={role ?? ''} options={['', ...roles]}
          onChange={key => {
            if (key === 'verifier') setWorktree(false)
            setRole(key === '' ? undefined : key as TaskRole)
          }}>
          {key => key === '' ? t('noRole') : t(roleNames[key])}
        </Select>
        <Select label={t('taskModel')} value={model} options={['', ...models]} onChange={select}>
          {id => id || (loading ? t('loadingModels') : defaultModel ? t('default') + ' ' + defaultModel : t('defaultModel'))}
        </Select>
        {!standalone && role !== 'verifier' && <label className="row gap-2 switch worktree-switch">
          <input type="checkbox" role="switch" checked={worktree} disabled={busy}
            onChange={event => { setSending(''); setWorktree(event.target.checked) }}/>
          {t('separateTree')}
        </label>}
        <button className="primary ml-auto" disabled={busy || restoring || !prompt.trim() || (worktree && !cwd.trim())}>
          {t('dispatch')} <kbd>↵</kbd><ArrowUp size={15}/>
        </button>
      </div>
      {worktree && <label className="worktree-cwd">
        <span>{t('repoPath')}</span>
        <input className="field" value={cwd} onChange={event => { setSending(''); setCwd(event.target.value) }}
          required placeholder="/path/to/repo" disabled={busy} autoComplete="off" spellCheck={false}/>
        <small>{resources.mode === 'demo' ? t('demoTreeHint') : t('branchHint')}</small>
      </label>}
      {message && <span className="feedback" role="status">{message}</span>}
    </form>
  </div>
}

function TaskGraph({ tasks }: { tasks: TaskCardState[] }) {
  const { t, titleOf, fmt } = useI18n()
  const edges = taskGraphEdges(tasks)
  const byId = new Map(tasks.map(task => [task.id, task]))
  const related = new Set(edges.flatMap(edge => [edge.from, edge.to]))
  const groups = statuses.map(status => ({ status, nodes: tasks.filter(task => related.has(task.id) && task.status === status) }))
    .filter(group => group.nodes.length)
  return <section className="panel task-graph" aria-label={t('taskGraph')}>
    <div className="row justify-between"><h2>{t('taskGraph')}</h2><span className="count">{fmt.number(related.size)}</span></div>
    {!edges.some(edge => edge.kind === 'dependency') && <p className="empty">{t('noDependencies')}</p>}
    {groups.length > 0 && <div className="task-graph-groups">
      {groups.map(group => <section key={group.status}>
        <h3>{t(statusNames[group.status])} <span className="count">{fmt.number(group.nodes.length)}</span></h3>
        <ul>{group.nodes.map(task => <li key={task.id} data-status={task.status}>
          <Link to={'/tasks/' + task.id} title={task.id}>{titleOf(task)}</Link>
          <code title={task.id}>{task.id.slice(0, 10)}</code>
        </li>)}</ul>
      </section>)}
    </div>}
    {edges.length > 0 && <div className="task-graph-edges">
      {edges.map(({ from, to, kind }) => {
        const source = byId.get(from)!
        const target = byId.get(to)!
        const blocked = kind === 'dependency' && target.blockedBy.includes(from)
        return <div className="task-graph-edge" key={`${kind}:${from}:${to}`}>
          <span title={from}>{titleOf(source)}</span><b>→</b><span title={to}>{titleOf(target)}</span>
          <small>{blocked ? t(target.status === 'needs_review' ? 'dependencyFailed' : 'blockedBy', { task: titleOf(source) })
            : t(kind === 'dependency' ? 'dependencyEdge' : 'parentEdge')}</small>
        </div>
      })}
    </div>}
  </section>
}

export function Overview({ overview }: { overview: Snapshot }) {
  const { t, fmt, titleOf } = useI18n()
  const [params, setParams] = useSearchParams()
  const choices = enabledProviders(overview.resources)
  const provider = choices.find(p => p === params.get('provider')) ?? 'all'
  const status = statuses.find(s => s === params.get('status')) ?? 'all'
  const query = params.get('q')?.trim() ?? ''
  const dashboard = useRef<HTMLDivElement>(null)
  function changePage(page: number) {
    const next = new URLSearchParams(params)
    if (page === 1) next.delete('page')
    else next.set('page', String(page))
    setParams(next)
    dashboard.current?.scrollIntoView?.({ block: 'start' })
  }
  function filter(key: string, value: string) {
    const next = new URLSearchParams(params)
    next.delete('page')
    if (value === 'all') next.delete(key)
    else next.set(key, value)
    setParams(next)
  }
  const tasks = overview.tasks.filter(t => (provider === 'all' || t.provider === provider) &&
    (status === 'all' || t.status === status) && (matchesTitle(t.title, query) || matchesTitle(titleOf(t), query)))
  const range = taskPage(tasks.length, Number(params.get('page')))
  const inbox: TaskCardState[] = []
  const running: TaskCardState[] = []
  const remaining: TaskCardState[] = []
  for (const task of tasks) {
    if (attentionReason(task)) inbox.push(task)
    else if (['running', 'streaming', 'building'].includes(task.status)) running.push(task)
    else remaining.push(task)
  }
  // The three groups share one page budget, in display order.
  function group(name: string, label: string, items: TaskCardState[], offset: number) {
    const visible = items.slice(Math.max(0, range.start - offset), Math.max(0, range.end - offset))
    if (!visible.length) return null
    return <section className={'task-group ' + name}>
      <h2>{label} <span className="count">{fmt.number(items.length)}</span></h2>
      <div className="task-grid">
        {visible.map(task => <ListItem scope="tasks" id={task.id} key={task.id}>
          <Card task={task} resources={overview.resources}/>
        </ListItem>)}
      </div>
    </section>
  }
  return <VisibilityControls>
    {!standalone && <InstallPrompt/>}
    <div className="dashboard" ref={dashboard}>
      <Resources overview={overview}/>
      <div className={overview.resources.mode === 'demo' ? 'overview-body demo-overview' : 'overview-body'}>
        <div className="task-area">
          <div className="toolbar filters">
            <h2>{t('taskList')} <span className="count">{fmt.number(tasks.length)}</span></h2>
            <div className="row gap-2 flex-wrap">
              <SlidersHorizontal size={14} className="muted"/>
              <Select label={t('filterExecutor')} value={provider} options={['all', ...choices]} onChange={key => filter('provider', key)}>
                {key => key === 'all' ? t('allExecutors') : providerNames[key]}
              </Select>
              <Select label={t('filterStatus')} value={status} options={['all', ...statuses]} onChange={key => filter('status', key)}>
                {key => key === 'all' ? t('allStatuses') : t(statusNames[key])}
              </Select>
              <Cleanup/>
            </div>
          </div>
          <TaskGraph tasks={overview.tasks}/>
          <TaskPager range={range} onChange={changePage}/>
          {group('inbox', t('inbox'), inbox, 0)}
          {group('running', t('running'), running, inbox.length)}
          {group('remaining', t('otherTasks'), remaining, inbox.length + running.length)}
          <TaskPager range={range} onChange={changePage}/>
          {!tasks.length && (overview.tasks.length || query ? <p className="empty">{t('noMatches')}</p> :
            <Panel className="first-task">
              <Terminal size={26}/>
              <h2>{t('noTasks')}</h2>
              {choices.length ? <>
                <p>{t('firstTaskHint')}</p>
                <button className="primary" onClick={() => document.getElementById('dispatch')?.focus()}>{t('dispatchTask')}</button>
              </> : <p>{t('enableHint')}</p>}
            </Panel>)}
        </div>
        <Sidebar overview={overview} tasks={tasks}/>
      </div>
    </div>
    {api.historyEnabled() && <HistoryList query={query} revision={overview.resources.visibilityRevision}/>}
    <Dispatch resources={overview.resources}/>
  </VisibilityControls>
}
