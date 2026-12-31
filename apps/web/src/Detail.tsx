import { lazy, Suspense, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { motion } from 'motion/react'
import { ArrowLeft, Check, Circle, CircleDot, Download, FileCode2, Terminal, X } from 'lucide-react'
import { availableActions, cumulativeDiffs, turnIndex } from '@relaydock/protocol'
import type { DiffHunk, TaskCardState, TaskDetail, TaskStep, TaskTurn } from '@relaydock/protocol'
import { api } from './feed'
import { Bot } from './Bot'
import { Steer } from './Steer'
import { LogList } from './Logs'
import { botKey, MetricSummary, money, Panel, ProviderIcon, providerNames, Status, statusNames, time, duration, elapsed, StepProgress, Progress, useCommand } from './shared'

const Chart = lazy(() => import('./Chart'))

function Steps({ steps }: { steps: TaskStep[] }) {
  return (
    <ol className="timeline">{steps.map(step => {
      const Icon = { active: CircleDot, pending: Circle, done: Check, failed: X }[step.status]
      return <li key={step.index} className={step.status}>
        <Icon size={17}/><div>{step.label}
          <small>{step.finishedAt ? step.status + ' · ' + duration(step.startedAt, step.finishedAt) : step.startedAt ? 'Active · ' + time(step.startedAt) : 'Pending'}</small>
        </div>
      </li>
    })}</ol>
  )
}

type Selection = number | 'all'

function Timeline({ detail, selected, select }: {
  detail: TaskDetail; selected: Selection; select: (index: Selection) => void
}) {
  const { turns, steps } = detail
  const latest = turns.at(-1)?.index
  return <Panel>
    <h2>Execution timeline</h2>
    {turns.length > 1 && <div className="turn-picker row gap-1 flex-wrap mt-3" aria-label="Log and tool filters">
      <button aria-pressed={selected === 'all'} onClick={() => select('all')}>All</button>
      {turns.map(({ index }) => <button key={index} aria-pressed={selected === index}
        onClick={() => select(index)}>T{index}</button>)}
    </div>}
    {turns.length > 5 && <small>Consider a new task</small>}
    {turns.map(turn => <details className="turn" key={turn.index} open={turn.index === latest}>
      <summary>
        <b>Turn {turn.index}</b>
        <small className={turn.status}>{statusNames[turn.status]}</small>
        <p>{turn.prompt.length > 100 ? turn.prompt.slice(0, 100) + '…' : turn.prompt}</p>
      </summary>
      {turn.prompt.length > 100 && <p className="turn-prompt">{turn.prompt}</p>}
      <div className="row flex-wrap gap-2 mt-2">
        {turn.finishedAt && <small>{duration(turn.startedAt, turn.finishedAt)}</small>}
        {turn.usage && <small>{turn.usage.input_tokens} in · {turn.usage.output_tokens} out</small>}
      </div>
      <Steps steps={steps.filter(step => step.turnIndex === turn.index)}/>
    </details>)}
  </Panel>
}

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

function Outputs({ detail }: { detail: TaskDetail }) {
  const [params] = useSearchParams()
  const diffs = cumulativeDiffs(detail.diffs)
  const [tab, setTab] = useState(params.get('tab') === 'logs' ? 'Live logs' : 'Diff')
  return <Panel className="outputs">
    <div className="tabs">
      {['Diff', 'Live logs', 'Artifacts'].map(name =>
        <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}
    </div>
    {tab === 'Live logs' ? <LogList logs={detail.logs}/> :
      diffs.length === 0 ? <p className="empty">No changes yet. Generated patches will appear here.</p> :
        diffs.map(hunk => tab === 'Diff' ? <Diff key={hunk.filePath} hunk={hunk}/> :
          <a key={hunk.filePath} href={'data:text/plain;charset=utf-8,' + encodeURIComponent(hunk.patch)}
            download={hunk.filePath.split('/').at(-1) + '.patch'} className="artifact row gap-3">
            <Download size={16}/>{hunk.filePath}.patch
          </a>)}
    {tab === 'Diff' && <div className="terminal">
      <h2 className="row gap-2 mb-3"><Terminal size={15}/>Terminal output</h2>
      <LogList logs={detail.logs}/>
    </div>}
  </Panel>
}

function Resources({ detail, now, turn }: { detail: TaskDetail; now: string; turn?: TaskTurn }) {
  const { metrics } = detail.task
  const usage = turn?.usage ?? metrics
  return <>
    <Panel>
      <h2>Resource usage</h2>
      <div className="row justify-between mt-3"><small>Token rate</small><b>{metrics.tok_per_sec} tok/s</b></div>
      <Suspense fallback={<div className="empty">Loading chart…</div>}><Chart history={detail.history}/></Suspense>
      {'input_tokens' in usage ? <>
        <small>{turn?.usage ? 'Turn ' + turn.index : 'Task total'}</small>
        <div className="row justify-between mb-2"><small>Input tokens</small>{usage.input_tokens.toLocaleString()}</div>
        <div className="row justify-between"><small>Output tokens</small>{usage.output_tokens.toLocaleString()}</div>
      </> : <>
        <div className="row justify-between mb-2"><small>Context window</small>{Math.round(usage.ctx_pct)}%</div>
        <Progress percent={usage.ctx_pct} color="var(--accent)"/>
        <div className="row justify-between mt-3"><small>Session cost</small>{money(usage.cost_usd)}</div>
      </>}
    </Panel>
    <Panel>
      <h2>Tool calls <span className="count">{detail.tools.length}</span></h2>
      {detail.tools.length === 0 && <p className="mt-3 muted">No calls yet.</p>}
      {detail.tools.map(tool => <details key={tool.id}>
        <summary>{tool.name} <small>{tool.status === 'running' ? 'Running' : duration(tool.startedAt, now) + ' ago'}</small>
          <code>{tool.inputPreview}</code>
        </summary>
        {tool.durationMs !== undefined && <span>{tool.durationMs} ms</span>}
        {tool.outputPreview && <p>{tool.outputPreview}</p>}
      </details>)}
    </Panel>
  </>
}

export function Detail({ task, detail, now }: { task: TaskCardState; detail?: TaskDetail; now: string }) {
  const { run, busy, message } = useCommand()
  const [filter, select] = useState<Selection>()
  const selected = filter === 'all' || (filter !== undefined && detail?.turns.some(turn => turn.index === filter))
    ? filter : task.turn.index
  const turn = detail?.turns.find(item => item.index === selected)
  const visible = detail && turn ? {
    ...detail,
    logs: detail.logs.filter(log => log.turnIndex === turn.index),
    tools: detail.tools.filter(tool => tool.turnIndex === turn.index)
  } : detail
  return <>
    <Link to="/" className="row gap-2 muted mb-4 w-fit"><ArrowLeft size={15}/>Overview</Link>
    <motion.article layoutId={task.id} data-bot={botKey(task)} className="panel detail-heading">
      <Bot state={botKey(task)}/>
      <div className="detail-title min-w-0">
        <div className="row gap-2 flex-wrap mb-2">
          <ProviderIcon provider={task.provider}/>{providerNames[task.provider]} {task.executor !== 'mock' ? 'CLI' : '· Demo'}<Status task={task}/><small>Turn {turnIndex(task)}</small>
        </div>
        <h1>{task.title}</h1>
      </div>
      <div className="row flex-wrap gap-2">
        {availableActions(task).map(action =>
          <button key={action} disabled={busy} className={action === 'approve' ? 'primary' : action === 'stop' ? 'danger' : ''} onClick={() => void run(async () => {
            await api.act(task.id, { action })
            if (action === 'reject') document.querySelector<HTMLTextAreaElement>('.steer textarea')?.focus()
            return ''
          })}>{action[0]!.toUpperCase() + action.slice(1)}</button>)}
        {message && <span role="status" className="feedback">{message}</span>}
      </div>
      <div className="detail-progress">
        <StepProgress task={task}/>
        <div className="row flex-wrap gap-2 mt-3">
          <span>{task.metrics.tok_per_sec} tok/s</span>
          <MetricSummary metrics={task.metrics}/>
          <span>Elapsed {elapsed(task, now)}</span>
        </div>
      </div>
    </motion.article>
    {detail && visible ? <div className="detail-grid" data-bot={botKey(task)}>
      <Timeline detail={detail} selected={selected} select={select}/>
      <Outputs detail={visible}/>
      <aside className="flex flex-col gap-4">
        <Resources detail={visible} now={now} turn={turn}/>
        <Steer detail={detail}/>
      </aside>
    </div> : <p className="empty">Loading task…</p>}
  </>
}
