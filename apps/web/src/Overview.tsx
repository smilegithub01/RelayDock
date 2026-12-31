import { useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Activity, ArrowRight, ArrowUp, Boxes, ChevronRight, Coins, Cpu, SlidersHorizontal, Terminal, Zap } from 'lucide-react'
import { Link } from 'react-router'
import { motion } from 'motion/react'
import { providers, statuses, taskTypes } from '@relaydock/protocol'
import type { AgentProvider, Overview as Snapshot, ResourceSnapshot, TaskCardState, TaskStatus, TaskType } from '@relaydock/protocol'
import { api } from './feed'
import { Bot } from './Bot'
import { botKey, compact, money, Panel, Progress, ProviderIcon, providerNames, Select, Status, statusNames, typeNames, useCommand } from './shared'

function Metric({ icon: Icon, label, color, value, unit, percent }: {
  icon: LucideIcon; label: string; color: string; value: string | number; unit: string; percent: number
}) {
  return <Panel className="metric">
    <div className="row gap-2 muted"><Icon size={16} color={color}/>{label}</div>
    <div className="metric-value">{value} <span>{unit}</span></div>
    <Progress percent={percent} color={color}/>
  </Panel>
}

function Resources({ resources }: { resources: ResourceSnapshot }) {
  const { global: g, providerQuotas } = resources
  const quotas = Object.values(providerQuotas)
  const used = quotas.reduce((sum, q) => sum + q.usedTokens, 0)
  const total = quotas.reduce((sum, q) => sum + q.dailyLimitTokens, 0)
  return <div className="kpis">
    <Metric icon={Boxes} label="Active slots" color="var(--accent)" value={g.activeSlots} unit={'/ ' + g.maxSlots}
      percent={100 * g.activeSlots / g.maxSlots}/>
    <Metric icon={Cpu} label="CPU usage" color="var(--sky)" value={g.cpuPct + '%'} unit={`· ${(g.ramMb / 1024).toFixed(1)} GB RAM`}
      percent={g.cpuPct}/>
    <Metric icon={Zap} label="Daily tokens" color="var(--amber)" value={compact(used)} unit={'/ ' + compact(total)}
      percent={100 * used / total}/>
    <Metric icon={Coins} label="Session cost" color={g.sessionCostUsd >= g.sessionBudgetUsd ? 'var(--red)' : 'var(--green)'}
      value={money(g.sessionCostUsd)} unit={'/ ' + money(g.sessionBudgetUsd)} percent={100 * g.sessionCostUsd / g.sessionBudgetUsd}/>
  </div>
}

function Card({ task }: { task: TaskCardState }) {
  const metrics = task.metrics
  return <Link to={'/tasks/' + task.id} className="card-link" aria-label={task.title}>
    <motion.article layoutId={task.id} data-bot={botKey(task)} className="panel task-card">
      <div className="row justify-between gap-2 flex-wrap">
        <span className="row gap-2 provider"><ProviderIcon provider={task.provider}/>{providerNames[task.provider]}</span>
        <Status task={task}/>
      </div>
      <div className="card-center">
        <div className="min-w-0">
          <h3>{task.title}</h3>
          <div className="step">Step {task.stepCurrent} / {task.stepTotal}</div>
          <div className="segments">{Array.from({ length: task.stepTotal }, (_, i) =>
            <i className={i < task.stepCurrent ? 'filled' : ''} key={i}/>)}</div>
        </div>
        <Bot state={botKey(task)}/>
      </div>
      <div className="summary">
        {task.recentLogs.map((line, index) => <div key={index}><span>› </span>{line}</div>)}
      </div>
      <div className="row justify-between card-footer">
        <span className="row gap-1"><Zap size={13}/>{metrics.tok_per_sec} t/s</span>
        <span>{Math.round(metrics.ctx_pct)}% ctx</span>
        <span>{money(metrics.cost_usd)}</span>
        <ChevronRight size={14}/>
      </div>
    </motion.article>
  </Link>
}

function Sidebar({ overview }: { overview: Snapshot }) {
  const { tasks, resources } = overview
  const done = tasks.filter(t => t.status === 'completed').length
  const percent = tasks.length ? Math.round(100 * done / tasks.length) : 0
  return <aside className="summary-rail">
    <Panel>
      <div className="row justify-between">
        <h2>Provider quotas</h2>
        <Link className="icon-link" to="/quotas" aria-label="View quotas"><ArrowRight size={16}/></Link>
      </div>
      {providers.map(provider => {
        const q = resources.providerQuotas[provider]
        const pct = Math.round(100 * q.usedTokens / q.dailyLimitTokens)
        return <div key={provider} className="quota">
          <div className="row justify-between">
            <span className="row gap-2"><ProviderIcon provider={provider}/>{providerNames[provider]}</span>
            <span className="muted">{q.online ? pct + '%' : 'Off'}</span>
          </div>
          <Progress percent={pct} color={pct >= 90 ? 'var(--amber)' : 'var(--accent)'}/>
          <small>{compact(q.usedTokens)} / {compact(q.dailyLimitTokens)} tokens</small>
        </div>
      })}
    </Panel>
    <Panel>
      <h2>Task progress</h2>
      <div className="row gap-4 mt-4">
        <div className="ring" style={{ background: `conic-gradient(var(--green) ${percent}%, var(--line) 0)` }}>
          <b>{percent}%</b>
        </div>
        <div className="grow">
          <div className="row gap-2"><i className="dot text-emerald-400"/>Completed <b className="ml-auto">{done}</b></div>
          <div className="row gap-2 mt-2"><Activity size={12}/>Total <b className="ml-auto">{tasks.length}</b></div>
        </div>
      </div>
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
      await api.dispatch({ provider, taskType, prompt })
      setPrompt('')
      onSent()
      return 'Task dispatched'
    })
  }}>
    <div className="row gap-3 grow">
      <Terminal size={19} color="var(--accent)"/>
      <input value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="Describe a task to dispatch…" aria-label="Task prompt"
        required maxLength={2000} disabled={busy}/>
    </div>
    <div className="row gap-2 flex-wrap">
      <Select label="Dispatch provider" value={provider} options={providers} onChange={setProvider}>
        {key => providerNames[key] + (resources.providerQuotas[key].online ? '' : ' (off)')}
      </Select>
      <Select label="Task type" value={taskType} options={taskTypes} onChange={setTaskType}>{key => typeNames[key]}</Select>
      <button className="primary ml-auto" disabled={busy || !prompt.trim() || !resources.providerQuotas[provider].online}>
        Dispatch <ArrowUp size={15}/>
      </button>
    </div>
    {message && <span className="feedback" role="status">{message}</span>}
  </form>
}

export function Overview({ overview }: { overview: Snapshot }) {
  const [provider, setProvider] = useState<AgentProvider | 'all'>('all')
  const [status, setStatus] = useState<TaskStatus | 'all'>('all')
  const tasks = overview.tasks.filter(t => (provider === 'all' || t.provider === provider) && (status === 'all' || t.status === status))
  return <>
    <Resources resources={overview.resources}/>
    <div className="overview-body">
      <section>
        <div className="toolbar">
          <h2>Agent tasks <span className="count">{tasks.length}</span></h2>
          <div className="row gap-2 flex-wrap">
            <SlidersHorizontal size={14} className="muted"/>
            <Select label="Filter by provider" value={provider} options={['all', ...providers]} onChange={setProvider}>
              {key => key === 'all' ? 'All providers' : providerNames[key]}
            </Select>
            <Select label="Filter by status" value={status} options={['all', ...statuses]} onChange={setStatus}>
              {key => key === 'all' ? 'All statuses' : statusNames[key]}
            </Select>
          </div>
        </div>
        <div className="task-grid">
          {tasks.map(task => <Card key={task.id} task={task}/>)}
        </div>
        {!tasks.length && <p className="empty">No tasks match these filters.</p>}
      </section>
      <Sidebar overview={overview}/>
    </div>
    <Dispatch resources={overview.resources} onSent={() => {
      setProvider('all')
      setStatus('all')
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }}/>
  </>
}
