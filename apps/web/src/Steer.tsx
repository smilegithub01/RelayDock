import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Send, Terminal, X } from 'lucide-react'
import type { TaskDetail, TaskStatus } from '@relaydock/protocol'
import { api } from './feed'
import { Panel, useCommand } from './shared'

const placeholders: Partial<Record<TaskStatus, string>> = {
  completed: 'Ask a follow-up... (keeps context)',
  failed: 'Tell agent how to retry or fix...',
  stopped: 'Resume with new instructions...',
  needs_review: 'Send feedback to run another turn...',
  queued: 'Add instructions to the queue...'
}

function readDraft(key: string) {
  try { return window.localStorage.getItem(key) ?? '' }
  catch { return '' }
}

function summaryPrompt({ task, logs, turns }: TaskDetail, draft: string) {
  const result = logs.filter(log => log.stream === 'stdout').slice(-2).map(log => log.line).join('\n')
  const summary = result || task.recentLogs.join('\n') || task.status
  const last = turns.at(-1)
  const request = draft.trim() || (last?.status === 'failed' ? last.prompt : '')
  const followUp = request ? '\nFollow-up: ' + request : ''
  const room = 1960 - followUp.length
  if (room < 100) throw new Error('Shorten the draft to leave space for the summary.')
  return 'Original goal: ' + task.title.slice(0, Math.floor(room / 2)) +
    '\nLast result: ' + summary.slice(0, Math.floor(room / 2)) + followUp
}

export function Steer({ detail }: { detail: TaskDetail }) {
  const { task } = detail
  const navigate = useNavigate()
  const key = 'relaydock.draft.' + task.id
  const [instruction, setInstruction] = useState(() => readDraft(key))
  const { run, busy, message } = useCommand()
  const queue = ['running', 'streaming', 'building', 'queued'].includes(task.status)

  function change(value: string) {
    setInstruction(value)
    try {
      if (value) window.localStorage.setItem(key, value)
      else window.localStorage.removeItem(key)
    } catch { /* Keep the in-memory draft when browser storage is unavailable. */ }
  }

  function cancel(ids: string[]) {
    void run(async () => {
      await api.steer(task.id, { cancel: ids })
      return 'Removed from queue'
    })
  }

  function startFresh() {
    void run(async () => {
      const next = await api.dispatch({
        provider: task.provider, taskType: task.taskType, prompt: summaryPrompt(detail, instruction)
      })
      change('')
      void navigate('/tasks/' + next.id)
      return ''
    })
  }

  return <Panel className="steer">
    <div className="row justify-between gap-2 flex-wrap">
      <h2 className="row gap-2"><Terminal size={17}/>Steer agent</h2>
      <Link className="muted text-xs" to="/#dispatch">New topic? Dispatch</Link>
    </div>
    {task.sessionIssue && <div className="session-warning" role="alert">
      <b>{task.sessionIssue === 'expired' ? 'Session expired' : 'Workspace missing'}</b>
      <p>Start fresh with the goal, last result and your draft.</p>
    </div>}
    {task.pending.length > 0 && <div className="pending-turn">
      <div className="row justify-between gap-2">
        <small>{task.queuePosition ? 'Queued · #' + task.queuePosition : 'Queued for next turn'}</small>
        <button disabled={busy} onClick={() => cancel(task.pending.map(item => item.id))}>Cancel</button>
      </div>
      {task.pending.map((item, i) => <div className="row gap-2" key={item.id}>
        <p className="grow">{item.instruction}</p>
        {task.pending.length > 1 && <button aria-label={'Remove instruction ' + (i + 1)}
          disabled={busy} onClick={() => cancel([item.id])}><X size={14}/></button>}
      </div>)}
    </div>}
    <form onSubmit={event => {
      event.preventDefault()
      if (task.sessionIssue) return startFresh()
      void run(async () => {
        await api.steer(task.id, { instruction })
        change('')
        return 'Instruction received'
      })
    }}>
      <textarea className="field my-3" value={instruction} aria-label="Steer agent" maxLength={2000} rows={3}
        disabled={busy} placeholder={placeholders[task.status] ?? 'Steer or queue next turn...'}
        onChange={e => change(e.target.value)}/>
      <button className="primary w-full" disabled={busy || (!task.sessionIssue && !instruction.trim())}><Send size={14}/>
        {task.sessionIssue ? 'New task with summary' : queue ? 'Queue' : 'Follow up'}
      </button>
      {message && <p className="feedback mt-2" role="status">{message}</p>}
    </form>
  </Panel>
}
