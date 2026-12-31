import { lazy, Suspense, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { motion } from 'motion/react'
import { ArrowLeft, Check, Circle, CircleDot, Download, FileCode2, Send, Terminal, X } from 'lucide-react'
import { availableActions } from '@relaydock/protocol'
import type { DiffHunk, TaskCardState, TaskDetail, TaskStep } from '@relaydock/protocol'
import { api } from './feed'
import { Bot } from './Bot'
import { LogList } from './Logs'
import { botKey, MetricSummary, money, Panel, ProviderIcon, providerNames, Status, time, duration, elapsed, StepProgress, Progress, useCommand } from './shared'

const Chart = lazy(() => import('./Chart'))

function Timeline({ steps, current }: { steps: TaskStep[]; current: number }) {
  return <Panel>
    <h2>Execution timeline</h2>
    <small>Step {current} of {steps.length}</small>
    <ol className="timeline">{steps.map(step => {
      const Icon = { active: CircleDot, pending: Circle, done: Check, failed: X }[step.status]
      return <li key={step.index} className={step.status}>
        <Icon size={17}/><div>{step.label}
          <small>{step.finishedAt ? step.status + ' · ' + duration(step.startedAt, step.finishedAt) : step.startedAt ? 'Active · ' + time(step.startedAt) : 'Pending'}</small>
        </div>
      </li>
    })}</ol>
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
  const [tab, setTab] = useState(params.get('tab') === 'logs' ? 'Live logs' : 'Diff')
  return <Panel className="outputs">
    <div className="tabs">
      {['Diff', 'Live logs', 'Artifacts'].map(name =>
        <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}
    </div>
    {tab === 'Live logs' ? <LogList logs={detail.logs}/> :
      detail.diffs.length === 0 ? <p className="empty">No changes yet. Generated patches will appear here.</p> :
        detail.diffs.map(hunk => tab === 'Diff' ? <Diff key={hunk.filePath} hunk={hunk}/> :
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

function Resources({ detail, now }: { detail: TaskDetail; now: string }) {
  const { metrics } = detail.task
  return <>
    <Panel>
      <h2>Resource usage</h2>
      <div className="row justify-between mt-3"><small>Token rate</small><b>{metrics.tok_per_sec} tok/s</b></div>
      <Suspense fallback={<div className="empty">Loading chart…</div>}><Chart history={detail.history}/></Suspense>
      {'input_tokens' in metrics ? <>
        <div className="row justify-between mb-2"><small>Input tokens</small>{metrics.input_tokens.toLocaleString()}</div>
        <div className="row justify-between"><small>Output tokens</small>{metrics.output_tokens.toLocaleString()}</div>
      </> : <>
        <div className="row justify-between mb-2"><small>Context window</small>{Math.round(metrics.ctx_pct)}%</div>
        <Progress percent={metrics.ctx_pct} color="var(--accent)"/>
        <div className="row justify-between mt-3"><small>Session cost</small>{money(metrics.cost_usd)}</div>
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

function Steer({ task }: { task: TaskCardState }) {
  const [instruction, setInstruction] = useState('')
  const { run, busy, message } = useCommand()
  const closed = availableActions(task).length === 0
  return <Panel>
    <h2 className="row gap-2"><Terminal size={17}/>Steer agent</h2>
    {task.status === 'needs_review' && <button className="accept mt-3" disabled={busy} onClick={() => void run(async () => {
      await api.act(task.id, { action: 'approve' })
      return 'Approved'
    })}>Approve changes</button>}
    <form onSubmit={event => {
      event.preventDefault()
      void run(async () => {
        await api.steer(task.id, { instruction })
        setInstruction('')
        return 'Instruction received'
      })
    }}>
      <textarea className="field my-3" value={instruction} aria-label="Steer agent" maxLength={2000} rows={3}
        disabled={busy || closed} placeholder={closed ? 'Task closed' : 'Send a hint to the agent…'}
        onChange={e => setInstruction(e.target.value)}/>
      <button className="primary w-full" disabled={busy || closed || !instruction.trim()}><Send size={14}/>Send instruction</button>
      {message && <p className="feedback mt-2" role="status">{message}</p>}
    </form>
  </Panel>
}

export function Detail({ task, detail, now }: { task: TaskCardState; detail?: TaskDetail; now: string }) {
  const { run, busy, message } = useCommand()
  return <>
    <Link to="/" className="row gap-2 muted mb-4 w-fit"><ArrowLeft size={15}/>Overview</Link>
    <motion.article layoutId={task.id} data-bot={botKey(task)} className="panel detail-heading">
      <Bot state={botKey(task)}/>
      <div className="detail-title min-w-0">
        <div className="row gap-2 flex-wrap mb-2">
          <ProviderIcon provider={task.provider}/>{providerNames[task.provider]} {task.executor === 'codex' ? 'CLI' : '· Demo'}<Status task={task}/>
        </div>
        <h1>{task.title}</h1>
      </div>
      <div className="row flex-wrap gap-2">
        {availableActions(task).map(action =>
          <button key={action} disabled={busy} className={action === 'approve' ? 'primary' : action === 'stop' ? 'danger' : ''} onClick={() => void run(async () => {
            await api.act(task.id, { action })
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
    {detail ? <div className="detail-grid" data-bot={botKey(task)}>
      <Timeline steps={detail.steps} current={task.stepCurrent}/>
      <Outputs detail={detail}/>
      <aside className="flex flex-col gap-4">
        <Resources detail={detail} now={now}/>
        <Steer task={task}/>
      </aside>
    </div> : <p className="empty">Loading task…</p>}
  </>
}
