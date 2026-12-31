import { lazy, Suspense, useState } from 'react'
import { Link } from 'react-router'
import { motion } from 'motion/react'
import { ArrowLeft, Check, Circle, CircleDot, Download, FileCode2, Send, Terminal, X } from 'lucide-react'
import { availableActions } from '@relaydock/protocol'
import type { DiffHunk, TaskCardState, TaskDetail, TaskStep } from '@relaydock/protocol'
import { api } from './feed'
import { Bot } from './Bot'
import { LogList } from './Logs'
import { botKey, money, Panel, ProviderIcon, providerNames, Status, time, useCommand } from './shared'

const Chart = lazy(() => import('./Chart'))

function Timeline({ steps }: { steps: TaskStep[] }) {
  return <Panel>
    <h2>Execution timeline</h2>
    <ol className="timeline">{steps.map(step => {
      const Icon = { active: CircleDot, pending: Circle, done: Check, failed: X }[step.status]
      return <li key={step.index} className={step.status}>
        <Icon size={17}/><div>{step.label}
          <small>{step.finishedAt ? time(step.finishedAt) : step.startedAt ? time(step.startedAt) : 'Pending'}</small>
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
  const [tab, setTab] = useState('Diff')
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
  </Panel>
}

function Resources({ detail }: { detail: TaskDetail }) {
  const { metrics } = detail.task
  return <>
    <Panel>
      <div className="row justify-between"><h2>Throughput</h2><span>{metrics.tok_per_sec} t/s</span></div>
      <Suspense fallback={<div className="empty">Loading chart…</div>}><Chart history={detail.history}/></Suspense>
      <div className="row justify-between flex-wrap gap-2 muted text-sm">
        <span>{Math.round(metrics.ctx_pct)}% ctx</span><span>{metrics.ram_mb} MB</span><span>{money(metrics.cost_usd)}</span>
      </div>
    </Panel>
    <Panel>
      <h2>Tool calls <span className="count">{detail.tools.length}</span></h2>
      {detail.tools.length === 0 && <p className="mt-3 muted">No calls yet.</p>}
      {detail.tools.map(tool => <details key={tool.id}>
        <summary>{tool.name} <small>{tool.status} {tool.durationMs !== undefined && '· ' + tool.durationMs + ' ms'}</small></summary>
        <code>{tool.inputPreview}</code>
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
    <form onSubmit={event => {
      event.preventDefault()
      void run(async () => {
        await api.steer(task.id, { instruction })
        setInstruction('')
        return 'Instruction received'
      })
    }}>
      <textarea className="field my-3" value={instruction} aria-label="Steer agent" maxLength={2000} rows={3}
        disabled={busy || closed} placeholder={closed ? 'Task closed' : 'Adjust the current task…'}
        onChange={e => setInstruction(e.target.value)}/>
      <button className="primary w-full" disabled={busy || closed || !instruction.trim()}><Send size={14}/>Send instruction</button>
      {message && <p className="feedback mt-2" role="status">{message}</p>}
    </form>
  </Panel>
}

export function Detail({ task, detail }: { task: TaskCardState; detail?: TaskDetail }) {
  const { run, busy, message } = useCommand()
  return <>
    <Link to="/" className="row gap-2 muted mb-4 w-fit"><ArrowLeft size={15}/>Overview</Link>
    <motion.article layoutId={task.id} data-bot={botKey(task)} className="panel detail-heading">
      <Bot state={botKey(task)}/>
      <div className="grow min-w-0">
        <div className="row gap-2 flex-wrap mb-2">
          <ProviderIcon provider={task.provider}/>{providerNames[task.provider]}<Status task={task}/>
        </div>
        <h1>{task.title}</h1>
      </div>
      <div className="row flex-wrap gap-2">
        {availableActions(task).map(action =>
          <button key={action} disabled={busy} className={action === 'approve' ? 'primary' : ''} onClick={() => void run(async () => {
            await api.act(task.id, { action })
            return ''
          })}>{action[0]!.toUpperCase() + action.slice(1)}</button>)}
        {message && <span role="status" className="feedback">{message}</span>}
      </div>
    </motion.article>
    {detail ? <div className="detail-grid" data-bot={botKey(task)}>
      <Timeline steps={detail.steps}/>
      <Outputs detail={detail}/>
      <aside className="flex flex-col gap-4">
        <Resources detail={detail}/>
        <Steer task={task}/>
      </aside>
    </div> : <p className="empty">Loading task…</p>}
  </>
}
