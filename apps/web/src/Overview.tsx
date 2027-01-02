import { useEffect, useRef, useState } from 'react'
import { ArrowUp, ArrowUpRight, Boxes, ChartColumn, CheckCheck, Cpu, GitBranch, SlidersHorizontal, Terminal, Wallet } from 'lucide-react'
import { Link, useSearchParams, useNavigate } from 'react-router'
import { motion } from 'motion/react'
import { attentionReason, awaitingFollowUp, isDispatchTitle, matchesTitle, providers, reportedTokens, roles, statuses, taskTypes } from '@relaydock/protocol'
import type { AgentProvider, ExecutorHealth, Overview as Snapshot, ResourceSnapshot, TaskCardState, TaskType, TaskRole } from '@relaydock/protocol'
import { api, standalone, taskCommands } from './feed'
import { relativeTime } from './inbox'
import { modelLabel, unspecifiedModel } from './model'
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
  const { tasks, resources: { global, today, host, hostLabel, timeZone } } = overview
  const demo = overview.resources.mode === 'demo'
  const sessions = demo ? tasks.filter(t => t.executor === 'mock') : tasks
  const total = reportedTokens(today)
  const count = (status: TaskCardState['status']) => sessions.filter(t => t.status === status).length
  return <div className={demo ? 'kpis demo-kpis' : 'kpis'}>
    <Panel className="metric">
      <div className="row gap-2 muted"><Boxes size={16} color="var(--green)"/>并发槽位</div>
      <div className="metric-value">{global.activeSlots} / {global.maxSlots}</div>
      <small>排队 {count('queued')}</small>
    </Panel>
    <Panel className="metric">
      <div className="row gap-2 muted" title={timeZone}><ChartColumn size={16} color="var(--sky)"/><span>今日用量{timeZone && ' · ' + timeZone}</span></div>
      {total === undefined ? <p className="unavailable">暂无上报</p> : <>
        <div className="metric-value">{total.toLocaleString()} <span>Token</span></div>
        <small className="row gap-2 flex-wrap"><MetricSummary metrics={today}/></small>
      </>}
    </Panel>
    {demo && <Panel className="metric session-cost">
      <div className="row gap-2 muted"><Wallet size={16} color="var(--violet)"/>会话花费 · 模拟</div>
      <div className="metric-value">${sessions.reduce((sum, task) => sum + (task.metrics.demoCostUsd ?? 0), 0).toFixed(2)} <span>USD</span></div>
      <small>{sessions.length} 个可见会话</small>
    </Panel>}
    <Panel className="metric host">
      <div className="row gap-2 muted"><Cpu size={16} color="var(--amber)"/><span>{demo ? '模拟主机' : '主机'}{hostLabel && ' · ' + hostLabel}</span></div>
      {host ? <div className="readings">
        <span>CPU<b>{host.cpu}%</b></span>
        <span>内存<b>{host.memory}%</b></span>
        <span>磁盘<b>{host.disk}%</b></span>
      </div> : <p className="unavailable">不可用</p>}
    </Panel>
    <Panel className="metric">
      <div className="row gap-2 muted"><CheckCheck size={16} color="var(--violet)"/>任务状态</div>
      <div className="readings">
        <span>待审批<b style={{ color: 'var(--violet)' }}>{count('needs_review')}</b></span>
        <span>失败<b style={{ color: 'var(--red)' }}>{count('failed')}</b></span>
        <span>已完成<b style={{ color: 'var(--green)' }}>{count('completed')}</b></span>
      </div>
    </Panel>
  </div>
}

const compact = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 })

function Card({ task, resources }: { task: TaskCardState; resources: ResourceSnapshot }) {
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
  const summary = message || (retry && task.sessionIssue ? '原会话不可用，请进入详情恢复' : task.recentLogs.at(-1))
  const stats = <>
    <span title={usage?.toLocaleString()}>{usage === undefined ? '—' : compact.format(usage)} Token</span>
    <span>{elapsed(task, resources.ts)}</span>
    {resources.mode === 'demo' && task.executor === 'mock' && metrics.demoCostUsd !== undefined ?
      <span className="grow" title="模拟会话花费">模拟 ${metrics.demoCostUsd.toFixed(2)}</span> :
      <span className="truncate grow" title={task.cwdLabel}>{task.cwdLabel || '—'}</span>}
  </>
  function control() {
    void run(async () => {
      if (retry) {
        await commands.steer(task.id, { instruction: task.turn.prompt })
      } else if (closed) {
        const prompt = task.turn.index === 1 ? task.turn.prompt : (await api.detail(task.id)).turns[0]?.prompt
        if (prompt === undefined) throw new Error('无法获取初始指令')
        await commands.dispatch({
          provider: task.provider, model: task.model, taskType: task.taskType, role: task.role,
          prompt, title: task.explicitTitle && isDispatchTitle(task.title) ? task.title : undefined
        })
        return '已重新派发'
      } else if (awaitingFollowUp(task)) {
        await commands.steer(task.id, { cancel: task.pending.map(item => item.id) })
      } else await api.act(task.id, { action: 'stop' })
      return ''
    })
  }
  return <motion.article layoutId={task.id} data-bot={botKey(task)} className="panel task-card">
    <Link to={path} className="card-link" aria-label={task.title}>
      <div className="row provider">
        <Status task={task}/>
        <ProviderIcon provider={task.provider}/>
        <span className="truncate">{resources.mode === 'demo' && task.executor !== 'mock' && 'CLI · '}{providerNames[task.provider]}</span>
        <time className="ml-auto" dateTime={task.updatedAt} title={task.updatedAt}>{relativeTime(task.updatedAt, resources.ts)}</time>
      </div>
      <div className="task-meta row gap-3">
        <small className="task-model truncate" title={modelLabel(task)}><span>模型 · </span>{modelLabel(task)}</small>
        <small className="task-source truncate" title={'来源 · ' + task.source}><span>来源 · </span>{task.source}</small>
        <ObservedTurns task={task}/>
        {task.role && <small className="task-role truncate" title={'角色 · ' + roleNames[task.role]}><span>角色 · </span>{roleNames[task.role]}</small>}
      </div>
      <h3 className="truncate" title={task.title}>{task.title}</h3>
      {review ? <div className="row card-footer">{stats}</div> :
        <div className="summary line-clamp-2" role={message ? 'status' : undefined} title={summary}>{summary || '—'}</div>}
      <Bot state={botKey(task)}/>
      {!review && resources.mode === 'demo' && task.executor === 'mock' && <StepProgress task={task}/>}
      {task.worktree && <WorktreeSummary tree={task.worktree}/>}
    </Link>
    {task.parentTaskId && <Link className="parent-link" to={'/tasks/' + task.parentTaskId}
      title={'续自 ' + task.parentTaskId} aria-label={'续自 ' + task.parentTaskId}>
      <GitBranch size={13}/>续自
    </Link>}
    {review ? <ApprovalCard key={task.turn.index} task={task} inspect={() => void navigate(path + '?tab=diff')}/> :
      <div className="row card-footer">
        {stats}
        {controllable ? <button disabled={busy || unavailable || (retry && !!task.sessionIssue)}
          title={retry && task.sessionIssue ? '无法继续原会话，请进入详情恢复' : undefined}
          className={retry || closed ? 'accept' : 'stop'} onClick={control}>
          {retry ? '重试' : closed ? '重跑' : status === 'queued' ? '取消' : '停止'}
        </button> : <small>只读</small>}
        <Link className="button" to={path + (closed ? '?tab=logs' : '')} aria-label={closed ? '查看日志' : '查看任务'}>
          <ArrowUpRight size={15}/>
        </Link>
      </div>}
  </motion.article>
}

const healthNames = { disabled: '已停用', stalled: '疑似卡住', enabled: '已启用' }

function Health({ overview }: { overview: Snapshot }) {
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
    <h2>执行器状态</h2>
    <div className="health-list">
      {rows?.map(({ provider, enabled, suspectedStuckTasks }) => {
        const state = !enabled ? 'disabled' : suspectedStuckTasks ? 'stalled' : 'enabled'
        return <button key={provider} data-health={state} aria-pressed={pinned === provider}
          aria-label={providerNames[provider] + ' · ' + healthNames[state]}
          onPointerEnter={event => { if (event.pointerType === 'mouse') setHover(provider) }}
          onPointerLeave={() => setHover(undefined)}
          onClick={() => setPinned(pinned === provider ? undefined : provider)}>
          <i className="dot"/>{providerNames[provider]}
          {state !== 'enabled' && <small>{healthNames[state]}</small>}
        </button>
      })}
    </div>
    <small role="status">{current ? <>最近事件 · {current.lastEventAt
      ? <time dateTime={current.lastEventAt}>{new Date(current.lastEventAt).toLocaleString('zh-CN', { hour12: false })}</time>
      : '暂无记录'}</> : rows?.length === 0 ? '健康信息暂不可用' : '点击查看最近事件'}</small>
  </Panel>
}

function Sidebar({ overview, tasks }: { overview: Snapshot; tasks: TaskCardState[] }) {
  const { resources } = overview
  const quotas = Object.values(resources.providerQuotas)
  const recent = tasks.filter(t => t.recentLogs.length)
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 3)
  return <aside className="summary-rail">
    <Health key={overview.cursor.split(':')[0]} overview={overview}/>
    {resources.mode === 'demo' && quotas.length > 0 ? <Panel className="demo-budgets">
      <div className="row justify-between">
        <h2>模拟配额</h2>
        <Link className="icon-link" to="/quotas">用量详情 →</Link>
      </div>
      <small>含模拟历史用量（Token）</small>
      {quotas.map(({ executor, usedTokens, demoLimitTokens, activeSlots, online }) => demoLimitTokens && <div key={executor} className="quota">
        <div className="row justify-between">
          <span className="row gap-2"><ProviderIcon provider={executor}/>{providerNames[executor]}</span>
          <small>{online ? '槽位 ' + activeSlots + '/' + resources.global.maxSlots : '已停用'}</small>
        </div>
        <DemoQuota used={usedTokens} limit={demoLimitTokens}/>
      </div>)}
    </Panel> : quotas.length > 0 && <Panel>
      <div className="row justify-between">
        <h2>用量摘要</h2>
        <Link className="icon-link" to="/quotas">用量详情 →</Link>
      </div>
      {quotas.map(({ executor, usedTokens, activeSlots, reported, online }) => <div key={executor} className="quota row justify-between flex-wrap gap-1">
        <span className="row gap-2"><ProviderIcon provider={executor}/>{providerNames[executor]}</span>
        <small>{online ? '在线' : '离线'} · 槽位 {activeSlots}/{overview.resources.global.maxSlots}</small>
        <span className="muted">{reported ? usedTokens.toLocaleString() + ' Token' : '未上报'}</span>
      </div>)}
      <small className="quota-footnote">累计已上报（不含剩余额度/费用）</small>
    </Panel>}
    {recent.length > 0 && <Panel className="recent">
      <h2 className="mb-2">最近动态</h2>
      {recent.map(task =>
        <Link key={task.id} to={'/tasks/' + task.id} className="activity">{task.recentLogs.at(-1)}</Link>)}
    </Panel>}
  </aside>
}

const examples = [
  { label: '只读检查', taskType: 'general', prompt: '只读检查 Git 状态并总结改动。' },
  { label: '新建文件', taskType: 'coding', prompt: '新建 hi.txt 写入 Hi，已有则跳过。' }
] as const

function Dispatch({ resources }: { resources: ResourceSnapshot }) {
  const navigate = useNavigate()
  const input = useRef<HTMLInputElement>(null)
  const [sending, setSending] = useState('')
  const [error, setError] = useState('')
  const [prompt, setPrompt] = useState('')
  const choices = enabledProviders(resources)
  const [selected, setProvider] = useState<AgentProvider>()
  const prefix = prompt.trimStart().split(/\s+/, 1)[0]!.toLowerCase()
  const mention = providers.find(key => prefix === '@' + key)
  const text = mention ? prompt.trimStart().slice(prefix.length).trim() : prompt
  const hasDraft = !!text.trim() && !examples.some(example => example.prompt === text)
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
    任务派发已暂停。<Link to="/settings" className="underline">前往设置启用执行器</Link>
  </p>
  function submit() {
    if (!provider || restoring) return
    void run(async () => {
      if (mention && !choices.includes(mention)) return '该执行器不可用，请选择已启用的执行器。'
      if (!text.trim()) return '请在执行器名称后输入任务描述。'
      setSending(text)
      setError('')
      try {
        const task = await commands.dispatch({
          provider, taskType, prompt: text, model: model || undefined, role,
          ...(worktree && { worktree, cwd: cwd.trim() })
        })
        void navigate('/tasks/' + task.id)
      } catch (error) {
        setError(error instanceof Error ? error.message : '派发失败')
      }
      return ''
    })
  }
  return <div className="dispatch-wrap">
    {sending && <Outgoing prompt={sending} error={error} retry={submit}/>}
    <form className="dispatch panel" onSubmit={e => { e.preventDefault(); submit() }}>
      <div className="row gap-3 grow">
        <Terminal size={19} color="var(--accent)"/>
        <input ref={input} id="dispatch" value={prompt} onChange={e => { setSending(''); setPrompt(e.target.value) }} placeholder="描述任务…" aria-label="任务描述"
          required maxLength={2000} disabled={busy}/>
      </div>
      <div className="dispatch-examples row" role="group" aria-label="示例任务">
        <small>示例任务</small>
        {examples.map(example => <button key={example.label} type="button" disabled={busy || hasDraft}
          title={hasDraft ? '清空草稿后可填入示例' : example.prompt}
          onClick={() => {
            setSending('')
            setPrompt((mention ? prefix + ' ' : '') + example.prompt)
            setTaskType(example.taskType)
            setRole(undefined)
            input.current?.focus()
          }}>{example.label}</button>)}
        <small>{resources.mode === 'demo' ? '演示数据' : '提交后运行 CLI'}</small>
      </div>
      <div className="dispatch-options row gap-2 flex-wrap">
        <Select label="派发执行器" value={provider} options={choices} onChange={key => {
          setProvider(key)
          if (mention) setPrompt(prompt.replace(/\S+/, '@' + key))
        }}>
          {key => providerNames[key] + (resources.mode === 'real' ? ' CLI' : ' · 演示')}
        </Select>
        <Select label="任务类型" value={taskType} options={taskTypes} onChange={setTaskType}>{key => typeNames[key]}</Select>
        <Select label="任务角色" value={role ?? ''} options={['', ...roles]}
          onChange={key => setRole(key === '' ? undefined : key as TaskRole)}>
          {key => key === '' ? '无角色' : roleNames[key]}
        </Select>
        <Select label="任务模型" value={model} options={['', ...models]} onChange={select}>
          {id => id || (loading ? '加载模型…' : defaultModel ? '默认 · ' + defaultModel : unspecifiedModel)}
        </Select>
        {!standalone && <label className="row gap-2 switch worktree-switch">
          <input type="checkbox" role="switch" checked={worktree} disabled={busy}
            onChange={event => { setSending(''); setWorktree(event.target.checked) }}/>
          独立工作树
        </label>}
        <button className="primary ml-auto" disabled={busy || restoring || !prompt.trim() || (worktree && !cwd.trim())}>
          派发 <kbd>↵</kbd><ArrowUp size={15}/>
        </button>
      </div>
      {worktree && <label className="worktree-cwd">
        <span>服务器仓库绝对路径</span>
        <input className="field" value={cwd} onChange={event => { setSending(''); setCwd(event.target.value) }}
          required placeholder="/path/to/repo" disabled={busy} autoComplete="off" spellCheck={false}/>
        <small>{resources.mode === 'demo' ? '演示模式仅模拟工作树' : '从 HEAD 新建分支，不复制未提交的改动'}</small>
      </label>}
      {message && <span className="feedback" role="status">{message}</span>}
    </form>
  </div>
}

export function Overview({ overview }: { overview: Snapshot }) {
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
    (status === 'all' || t.status === status) && matchesTitle(t.title, query))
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
      <h2>{label} <span className="count">{items.length}</span></h2>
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
            <h2>任务列表 <span className="count">{tasks.length}</span></h2>
            <div className="row gap-2 flex-wrap">
              <SlidersHorizontal size={14} className="muted"/>
              <Select label="按执行器筛选" value={provider} options={['all', ...choices]} onChange={key => filter('provider', key)}>
                {key => key === 'all' ? '全部执行器' : providerNames[key]}
              </Select>
              <Select label="按状态筛选" value={status} options={['all', ...statuses]} onChange={key => filter('status', key)}>
                {key => key === 'all' ? '全部状态' : statusNames[key]}
              </Select>
              <Cleanup/>
            </div>
          </div>
          <TaskPager range={range} onChange={changePage}/>
          {group('inbox', '待处理', inbox, 0)}
          {group('running', '运行中', running, inbox.length)}
          {group('remaining', '其他任务', remaining, inbox.length + running.length)}
          <TaskPager range={range} onChange={changePage}/>
          {!tasks.length && (overview.tasks.length || query ? <p className="empty">没有匹配的任务</p> :
            <Panel className="first-task">
              <Terminal size={26}/>
              <h2>暂无任务</h2>
              {choices.length ? <>
                <p>选择执行器，输入第一个任务的描述。</p>
                <button className="primary" onClick={() => document.getElementById('dispatch')?.focus()}>派发任务</button>
              </> : <p>启用执行器后即可派发任务。</p>}
            </Panel>)}
        </div>
        <Sidebar overview={overview} tasks={tasks}/>
      </div>
    </div>
    {api.historyEnabled() && <HistoryList query={query} revision={overview.resources.visibilityRevision}/>}
    <Dispatch resources={overview.resources}/>
  </VisibilityControls>
}
