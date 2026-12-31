import { useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { ArrowRight, ArrowUp, Boxes, Coins, Cpu, SlidersHorizontal, Terminal, Zap } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { motion } from 'motion/react'
import { awaitingFollowUp, providers, statuses, taskTypes, turnIndex } from '@relaydock/protocol'
import type { AgentProvider, Overview as Snapshot, ResourceSnapshot, TaskCardState, TaskType } from '@relaydock/protocol'
import { api } from './feed'
import { Bot } from './Bot'
import { botKey, compact, MetricSummary, elapsed, StepProgress, money, Panel, Progress, ProviderIcon, providerNames, Select, Status, statusNames, typeNames, useCommand } from './shared'

function Metric({ icon: Icon, label, color, value, unit, percent, note }: {
  icon: LucideIcon; label: string; color: string; value: string | number; unit: string; percent: number; note: string
}) {
  return <Panel className="metric">
    <div className="row gap-2 muted"><Icon size={16} color={color}/>{label}<small className="ml-auto">{Math.round(percent)}%</small></div>
    <div className="metric-value">{value} <span>{unit}</span></div>
    <Progress percent={percent} color={color}/><small>{note}</small>
  </Panel>
}

function Resources({ resources }: { resources: ResourceSnapshot }) {
  const { global: g, providerQuotas, taskMetrics } = resources
  const quotas = Object.values(providerQuotas).filter(q => q.executor === 'mock')
  const used = quotas.reduce((sum, q) => sum + q.usedTokens, 0)
  const total = quotas.reduce((sum, q) => sum + q.dailyLimitTokens, 0)
  const speed = Object.values(taskMetrics).reduce((sum, metrics) => sum + metrics.tok_per_sec, 0)
  const ram = (g.ramMb / 1024).toFixed(1) + (g.ramTotalMb ? ' / ' + g.ramTotalMb / 1024 : '') + ' GB'
  return <div className="kpis">
    <Metric icon={Boxes} label="Active agents" color="var(--accent)" value={g.activeSlots} unit={'/ ' + g.maxSlots + ' slots'}
      percent={100 * g.activeSlots / g.maxSlots} note={Math.max(0,g.maxSlots - g.activeSlots) + ' idle · ' + g.activeSlots + ' processing'}/>
    <Metric icon={Zap} label="Token rate & quota" color="var(--sky)" value={speed} unit="tok/s"
      percent={100 * used / total} note={compact(used) + ' / ' + compact(total) + ' mock daily tokens'}/>
    <Metric icon={Cpu} label="CPU & memory" color="var(--amber)" value={g.cpuPct + '%'} unit={'· ' + ram}
      percent={g.cpuPct} note="Local host · Mock Hub"/>
    <Metric icon={Coins} label={quotas.length < providers.length ? 'Mock spend' : 'Session spend'} color={g.sessionCostUsd >= g.sessionBudgetUsd ? 'var(--red)' : 'var(--green)'}
      value={money(g.sessionCostUsd)} unit={'/ ' + money(g.sessionBudgetUsd)} percent={100 * g.sessionCostUsd / g.sessionBudgetUsd}
      note={g.sessionCostUsd >= g.sessionBudgetUsd ? 'Budget reached' : money(g.sessionBudgetUsd - g.sessionCostUsd) + ' remaining'}/>
  </div>
}

function Card({ task, now, live }: { task: TaskCardState; now: string; live: boolean }) {
  const { metrics, status } = task
  const { run, busy, message } = useCommand()
  const review = status === 'needs_review'
  const closed = ['completed', 'failed', 'stopped'].includes(status)
  const path = '/tasks/' + task.id
  return <motion.article layoutId={task.id} data-bot={botKey(task)} className="panel task-card">
    <Link to={path} className="card-link" aria-label={task.title}>
      <span className="row flex-wrap gap-2 provider"><ProviderIcon provider={task.provider}/>{providerNames[task.provider]}
        {live && <small>{task.executor !== 'mock' ? 'CLI' : 'Demo'}</small>}
        <small className="ml-auto">Turn {turnIndex(task)}</small></span>
      <div className="card-center">
        <div className="min-w-0">
          <h3>{task.title}</h3>
          <Status task={task}/>
        </div>
        <Bot state={botKey(task)}/>
      </div>
      <StepProgress task={task}/>
      <div className="row justify-between card-metrics">
        <span className="row gap-1"><Zap size={12}/>{metrics.tok_per_sec} tok/s</span>
        <MetricSummary metrics={metrics}/>
      </div>
      <div className="summary">
        {task.recentLogs.map((line, index) => <div key={index}><span>› </span>{line}</div>)}
      </div>
    </Link>
    <div className="row justify-between card-footer gap-1 flex-wrap">
      <span>Elapsed {elapsed(task, now)}</span>
      <div className="row gap-1">
        <button disabled={busy} className={review || closed ? 'accept' : 'stop'} onClick={() => void run(async () => {
          if (closed) {
            await api.dispatch({ provider: task.provider, prompt: task.title, taskType: task.taskType })
            return 'Dispatched again'
          }
          if (awaitingFollowUp(task)) await api.steer(task.id, { cancel: task.pending.map(item => item.id) })
          else await api.act(task.id, { action: review ? 'approve' : 'stop' })
          return ''
        })}>{closed ? live && task.executor === 'mock' ? 'Run via CLI' : 'Rerun' : review ? 'Accept' : status === 'queued' ? 'Cancel' : 'Stop'}</button>
        <Link className="button" to={path + (closed ? '?tab=logs' : '')}>{closed ? 'View logs' : review ? 'Review' : 'View'}</Link>
      </div>
    </div>
    {message && <p className="feedback" role="status">{message}</p>}
  </motion.article>
}

function Sidebar({ overview }: { overview: Snapshot }) {
  const { tasks, resources } = overview
  const done = tasks.filter(t => t.status === 'completed').length
  const running = resources.global.activeSlots
  const queued = tasks.filter(t => t.status === 'queued').length
  const counts = [
    ['Done', done, 'var(--green)'], ['Running', running, 'var(--sky)'],
    ['Queued', queued, 'var(--slate)'], ['Other', tasks.length - done - running - queued, 'var(--violet)']
  ] as const
  const pct = (value: number) => tasks.length ? Math.round(100 * value / tasks.length) : 0
  return <aside className="summary-rail">
    <Panel>
      <div className="row justify-between">
        <h2>Provider quotas</h2>
        <Link className="icon-link" to="/quotas" aria-label="View quotas"><ArrowRight size={16}/></Link>
      </div>
      {providers.map(provider => {
        const q = resources.providerQuotas[provider]
        if (q.executor !== 'mock') return <div key={provider} className="quota row justify-between flex-wrap gap-1">
          <span className="row gap-2"><ProviderIcon provider={provider}/>{providerNames[provider]} CLI</span>
          <span className="muted">{q.online ? compact(q.usedTokens) + ' tokens' : 'Off'}</span>
        </div>
        const percent = Math.round(100 * q.usedTokens / q.dailyLimitTokens)
        return <div key={provider} className="quota">
          <div className="row justify-between">
            <span className="row gap-2"><ProviderIcon provider={provider}/>{providerNames[provider]}</span>
            <span className="muted">{q.online ? percent + '%' : 'Off'}</span>
          </div>
          <Progress percent={percent} color={percent >= 90 ? 'var(--amber)' : 'var(--accent)'}/>
        </div>
      })}
    </Panel>
    <Panel>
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
    </Panel>
  </aside>
}

function Dispatch({ resources, onSent }: { resources: ResourceSnapshot; onSent: () => void }) {
  const [prompt, setPrompt] = useState('')
  const [provider, setProvider] = useState<AgentProvider>(providers.find(p => resources.providerQuotas[p].online) ?? 'mock')
  const [taskType, setTaskType] = useState<TaskType>('coding')
  const { run, busy, message } = useCommand()
  return <form className="dispatch panel" onSubmit={e => {
    e.preventDefault()
    void run(async () => {
      const mention = providers.find(key => prompt.toLowerCase().startsWith('@' + key + ' '))
      await api.dispatch({ provider: mention ?? provider, taskType, prompt: mention ? prompt.slice(mention.length + 2) : prompt })
      setPrompt('')
      onSent()
      return 'Task dispatched'
    })
  }}>
    <div className="row gap-3 grow">
      <Terminal size={19} color="var(--accent)"/>
      <input id="dispatch" value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="Describe a task or mention @codex…" aria-label="Task prompt"
        required maxLength={2000} disabled={busy}/>
    </div>
    <div className="row gap-2 flex-wrap">
      <Select label="Dispatch provider" value={provider} options={providers} onChange={setProvider}>
        {key => providerNames[key] + (resources.providerQuotas[key].executor !== 'mock' ? ' CLI' : '') + (resources.providerQuotas[key].online ? '' : ' (off)')}
      </Select>
      <Select label="Task type" value={taskType} options={taskTypes} onChange={setTaskType}>{key => typeNames[key]}</Select>
      <button className="primary ml-auto" disabled={busy || !prompt.trim() || !resources.providerQuotas[provider].online}>
        Dispatch <kbd>↵</kbd><ArrowUp size={15}/>
      </button>
    </div>
    {message && <span className="feedback" role="status">{message}</span>}
  </form>
}

export function Overview({ overview }: { overview: Snapshot }) {
  const [params, setParams] = useSearchParams()
  const provider = providers.find(p => p === params.get('provider')) ?? 'all'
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
    <Resources resources={overview.resources}/>
    <div className="overview-body">
      <section>
        <div className="toolbar">
          <h2>Agent tasks <span className="count">{tasks.length}</span></h2>
          <div className="row gap-2 flex-wrap">
            <SlidersHorizontal size={14} className="muted"/>
            <Select label="Filter by provider" value={provider} options={['all', ...providers]} onChange={key => filter('provider', key)}>
              {key => key === 'all' ? 'All providers' : providerNames[key]}
            </Select>
            <Select label="Filter by status" value={status} options={['all', ...statuses]} onChange={key => filter('status', key)}>
              {key => key === 'all' ? 'All statuses' : statusNames[key]}
            </Select>
          </div>
        </div>
        <div className="task-grid">
          {tasks.map(task => <Card key={task.id} task={task} now={overview.resources.ts}
            live={overview.resources.providerQuotas[task.provider].executor !== 'mock'}/>)}
        </div>
        {!tasks.length && <p className="empty">No tasks match these filters.</p>}
      </section>
      <Sidebar overview={overview}/>
    </div>
    <Dispatch resources={overview.resources} onSent={() => {
      setParams({})
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }}/>
  </>
}
