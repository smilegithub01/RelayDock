import { useState } from 'react'
import { ArrowRight, ArrowUp, Boxes, CheckCheck, Clock, Eye, SlidersHorizontal, Terminal } from 'lucide-react'
import { Link, useSearchParams, useNavigate } from 'react-router'
import { motion } from 'motion/react'
import { awaitingFollowUp, providers, reportedTokens, statuses, taskTypes, turnIndex } from '@relaydock/protocol'
import type { AgentProvider, Overview as Snapshot, ResourceSnapshot, TaskCardState, TaskType } from '@relaydock/protocol'
import { api } from './feed'
import { HistoryList } from './History'
import { Outgoing } from './Conversation'
import { Bot } from './Bot'
import { botKey, canControl, enabledProviders, MetricSummary, elapsed, StepProgress, Panel, ProviderIcon, providerNames, Select, Status, statusNames, typeNames, useCommand } from './shared'

function Resources({ overview }: { overview: Snapshot }) {
  const { tasks, resources: { global } } = overview
  const metrics = [
    [Boxes, 'Active slots', 'var(--accent)', global.activeSlots, 'of ' + global.maxSlots],
    [Clock, 'Queued', 'var(--slate)', tasks.filter(t => t.status === 'queued').length],
    [Eye, 'Needs review', 'var(--violet)', tasks.filter(t => t.status === 'needs_review').length],
    [CheckCheck, 'Completed', 'var(--green)', tasks.filter(t => t.status === 'completed').length]
  ] as const
  return <div className="kpis">
    {metrics.map(([Icon, label, color, value, unit]) => <Panel key={label} className="metric">
      <div className="row gap-2 muted"><Icon size={16} color={color}/>{label}</div>
      <div className="metric-value">{value} {unit && <span>{unit}</span>}</div>
    </Panel>)}
  </div>
}

function Card({ task, resources }: { task: TaskCardState; resources: ResourceSnapshot }) {
  const { metrics, status } = task
  const { run, busy, message } = useCommand()
  const review = status === 'needs_review'
  const closed = ['completed', 'failed', 'stopped'].includes(status)
  const path = '/tasks/' + task.id
  return <motion.article layoutId={task.id} data-bot={botKey(task)} className="panel task-card">
    <Link to={path} className="card-link" aria-label={task.title}>
      <span className="row flex-wrap gap-2 provider"><ProviderIcon provider={task.provider}/>{providerNames[task.provider]}
        <small>{task.executor !== 'mock' ? 'CLI' : 'Demo'}</small>
        <small className="ml-auto">Turn {turnIndex(task)}</small></span>
      <div className="card-center">
        <div className="min-w-0">
          <h3>{task.title}</h3>
          <Status task={task}/>
        </div>
        <Bot state={botKey(task)}/>
      </div>
      <StepProgress task={task}/>
      <div className="row flex-wrap gap-2 justify-between card-metrics">
        <MetricSummary metrics={metrics}/>
      </div>
      <div className="summary">
        {task.recentLogs.map((line, index) => <div key={index}><span>› </span>{line}</div>)}
      </div>
    </Link>
    <div className="row justify-between card-footer gap-1 flex-wrap">
      <span>Elapsed {elapsed(task, resources.ts)}</span>
      <div className="row gap-1">
        {canControl(task, resources) ? <button disabled={busy || (closed && !resources.enabled[task.provider])}
          className={review || closed ? 'accept' : 'stop'} onClick={() => void run(async () => {
          if (closed) {
            await api.dispatch({ provider: task.provider, prompt: task.title, taskType: task.taskType })
            return 'Dispatched again'
          }
          if (awaitingFollowUp(task)) await api.steer(task.id, { cancel: task.pending.map(item => item.id) })
          else await api.act(task.id, { action: review ? 'approve' : 'stop' })
          return ''
        })}>{closed ? 'Rerun' : review ? 'Accept' : status === 'queued' ? 'Cancel' : 'Stop'}</button> : <small>Read only</small>}
        <Link className="button" to={path + (closed ? '?tab=logs' : '')}>{closed ? 'View logs' : review ? 'Review' : 'View'}</Link>
      </div>
    </div>
    {message && <p className="feedback" role="status">{message}</p>}
  </motion.article>
}

function Sidebar({ overview }: { overview: Snapshot }) {
  const { tasks, resources } = overview
  const done = tasks.filter(t => t.status === 'completed').length
  const running = tasks.filter(t => ['running', 'building', 'streaming'].includes(t.status)).length
  const quotas = Object.values(resources.providerQuotas)
  const queued = tasks.filter(t => t.status === 'queued').length
  const counts = [
    ['Done', done, 'var(--green)'], ['Running', running, 'var(--sky)'],
    ['Queued', queued, 'var(--slate)'], ['Other', tasks.length - done - running - queued, 'var(--violet)']
  ] as const
  const pct = (value: number) => tasks.length ? Math.round(100 * value / tasks.length) : 0
  return <aside className="summary-rail">
    {quotas.length > 0 && <Panel>
      <div className="row justify-between">
        <h2>Provider quotas</h2>
        <Link className="icon-link" to="/quotas" aria-label="View quotas"><ArrowRight size={16}/></Link>
      </div>
      {quotas.map(({ executor, usedTokens }) => <div key={executor} className="quota row justify-between flex-wrap gap-1">
        <span className="row gap-2"><ProviderIcon provider={executor}/>{providerNames[executor]} CLI</span>
        <span className="muted">{tasks.some(t => t.executor === executor && reportedTokens(t.metrics) !== undefined)
          ? usedTokens.toLocaleString() + ' tokens' : 'No usage reported'}</span>
      </div>)}
    </Panel>}
    {tasks.length > 0 && <Panel>
      <h2>Overall progress</h2>
      <div className="row justify-between my-3"><b>{done} done</b><span className="muted">{tasks.length} total</span></div>
      <div className="stack">{counts.map(([key, value, color]) =>
        <i key={key} style={{ flex: value, background: color }}/>)}</div>
      {counts.map(([key, value, color]) => <div className="row gap-2 mt-2" key={key}>
        <i className="dot" style={{ color }}/>{key}<span className="ml-auto muted">{value} · {pct(value)}%</span>
      </div>)}
      <h2 className="mt-5 mb-2">Latest activity</h2>
      {tasks.toSorted((a,b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0,2).map(task =>
        <Link key={task.id} to={'/tasks/' + task.id} className="activity">{task.recentLogs.at(-1)}</Link>)}
    </Panel>}
  </aside>
}

function Dispatch({ resources }: { resources: ResourceSnapshot }) {
  const navigate = useNavigate()
  const [sending, setSending] = useState('')
  const [error, setError] = useState('')
  const [prompt, setPrompt] = useState('')
  const choices = enabledProviders(resources)
  const [selected, setProvider] = useState<AgentProvider>()
  const provider = selected && choices.includes(selected) ? selected : choices[0]
  const [taskType, setTaskType] = useState<TaskType>('coding')
  const { run, busy, message } = useCommand()
  if (!provider) return <p className="panel muted text-center" id="dispatch" tabIndex={-1}>
    Dispatch is paused. <Link to="/settings" className="underline">Enable a provider in Settings</Link>
  </p>
  function submit() {
    if (!provider) return
    void run(async () => {
      const prefix = prompt.trimStart().split(/\s+/, 1)[0]!.toLowerCase()
      const mention = providers.find(key => prefix === '@' + key)
      if (mention && !choices.includes(mention)) return 'That provider is unavailable. Choose an enabled provider.'
      const text = mention ? prompt.trimStart().slice(prefix.length).trim() : prompt
      if (!text.trim()) return 'Describe a task after the provider name.'
      setSending(text)
      setError('')
      try {
        const task = await api.dispatch({ provider: mention ?? provider, taskType, prompt: text })
        void navigate('/tasks/' + task.id)
      } catch (error) {
        setError(error instanceof Error ? error.message : 'Dispatch failed')
      }
      return ''
    })
  }
  return <div className="dispatch-wrap">
    {sending && <Outgoing prompt={sending} error={error} retry={submit}/>}
    <form className="dispatch panel" onSubmit={e => { e.preventDefault(); submit() }}>
      <div className="row gap-3 grow">
        <Terminal size={19} color="var(--accent)"/>
        <input id="dispatch" value={prompt} onChange={e => { setSending(''); setPrompt(e.target.value) }} placeholder="Describe a task…" aria-label="Task prompt"
          required maxLength={2000} disabled={busy}/>
      </div>
      <div className="row gap-2 flex-wrap">
        <Select label="Dispatch provider" value={provider} options={choices} onChange={setProvider}>
          {key => providerNames[key] + (resources.mode === 'real' ? ' CLI' : ' · Demo')}
        </Select>
        <Select label="Task type" value={taskType} options={taskTypes} onChange={setTaskType}>{key => typeNames[key]}</Select>
        <button className="primary ml-auto" disabled={busy || !prompt.trim()}>
          Dispatch <kbd>↵</kbd><ArrowUp size={15}/>
        </button>
      </div>
      {message && <span className="feedback" role="status">{message}</span>}
    </form>
  </div>
}

export function Overview({ overview }: { overview: Snapshot }) {
  const [params, setParams] = useSearchParams()
  const choices = enabledProviders(overview.resources)
  const provider = choices.find(p => p === params.get('provider')) ?? 'all'
  const status = statuses.find(s => s === params.get('status')) ?? 'all'
  const query = params.get('q')?.toLowerCase() ?? ''
  function filter(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value === 'all') next.delete(key)
    else next.set(key, value)
    setParams(next)
  }
  const tasks = overview.tasks.filter(t => (provider === 'all' || t.provider === provider) &&
    (status === 'all' || t.status === status) && (t.title + ' ' + providerNames[t.provider] + ' ' + t.provider).toLowerCase().includes(query))
  return <>
    {overview.tasks.length > 0 && <Resources overview={overview}/>}
    <div className="overview-body">
      {!overview.tasks.length ? <Panel className="first-task">
        <Terminal size={26}/>
        <h2>No tasks yet</h2>
        {choices.length ? <>
          <p>Choose a provider and describe your first task in Dispatch.</p>
          <button className="primary" onClick={() => document.getElementById('dispatch')?.focus()}>Dispatch a task</button>
        </> : <p>Enable a provider to start dispatching tasks.</p>}
      </Panel> : <section>
        <div className="toolbar">
          <h2>Agent tasks <span className="count">{tasks.length}</span></h2>
          <div className="row gap-2 flex-wrap">
            <SlidersHorizontal size={14} className="muted"/>
            <Select label="Filter by provider" value={provider} options={['all', ...choices]} onChange={key => filter('provider', key)}>
              {key => key === 'all' ? 'All providers' : providerNames[key]}
            </Select>
            <Select label="Filter by status" value={status} options={['all', ...statuses]} onChange={key => filter('status', key)}>
              {key => key === 'all' ? 'All statuses' : statusNames[key]}
            </Select>
          </div>
        </div>
        <div className="task-grid">
          {tasks.map(task => <Card key={task.id} task={task} resources={overview.resources}/>)}
        </div>
        {!tasks.length && <p className="empty">No tasks match these filters.</p>}
      </section>}
      <Sidebar overview={overview}/>
    </div>
    {api.historyEnabled() && <HistoryList/>}
    <Dispatch resources={overview.resources}/>
  </>
}
