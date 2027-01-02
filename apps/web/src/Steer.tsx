import { useState, useImperativeHandle } from 'react'
import type { Ref } from 'react'
import { Link, useNavigate } from 'react-router'
import { Send, Terminal, X } from 'lucide-react'
import type { Delivery } from './Conversation'
import type { HistoryDetail, TaskDetail, TaskStatus } from '@relaydock/protocol'
import { taskCommands } from './feed'
import { useCommand } from './shared'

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
  // A role template alone can consume the entire goal excerpt.
  const goal = task.role ? task.title : turns[0]?.prompt ?? task.turn.prompt
  return 'Original goal: ' + goal.slice(0, Math.floor(room / 2)) +
    '\nLast result: ' + summary.slice(0, Math.floor(room / 2)) + followUp
}

export function Steer({ detail, archive, deliver, ref }: {
  detail: TaskDetail; archive?: HistoryDetail; deliver: (value: Delivery | undefined) => void
  ref: Ref<{ send: (text: string) => void }>
}) {
  const { task } = detail
  const navigate = useNavigate()
  const key = 'relaydock.draft.' + task.id
  const [instruction, setInstruction] = useState(() => readDraft(key))
  const { run, busy, message } = useCommand()
  const [commands] = useState(taskCommands)
  const [cwd, setCwd] = useState('')
  const [missing, setMissing] = useState(archive?.workspaceMissing)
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
      await commands.steer(task.id, { cancel: ids })
      deliver(undefined)
      return 'Removed from queue'
    })
  }

  function startFresh() {
    void run(async () => {
      const next = await commands.dispatch({
        provider: task.provider, model: task.model, taskType: task.taskType,
        parentTaskId: task.id, prompt: summaryPrompt(detail, instruction)
      })
      change('')
      void navigate('/tasks/' + next.id)
      return ''
    })
  }

  function send(text: string) {
    const prompt = text.trim()
    if (!prompt || busy) return
    const delivery = { prompt, turn: task.turn.index, pending: task.pending.length }
    deliver(delivery)
    void run(async () => {
      try {
        if (archive) {
          const next = await commands.resume(task.id, { instruction: prompt, cwd: missing ? cwd : undefined })
          void navigate('/tasks/' + next.id)
        } else await commands.steer(task.id, { instruction: prompt })
        if (instruction.trim() === prompt) change('')
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Send failed'
        if (archive && message.includes('Workspace missing')) setMissing(true)
        deliver({ ...delivery, error: message })
      }
      return ''
    })
  }
  useImperativeHandle(ref, () => ({ send }))

  return <section className="steer">
    <div className="row justify-between gap-2 flex-wrap">
      <h2 className="row gap-2"><Terminal size={17}/>Steer agent</h2>
      <Link className="muted text-xs" to="/#dispatch">New topic? Dispatch</Link>
    </div>
    {archive && <div className={missing ? 'session-warning' : 'resume-path'}>
      {missing ? <label>原工作目录不存在或未记录，请指定已有的绝对路径
        <input className="field" value={cwd} onChange={e => setCwd(e.target.value)} placeholder="/path/to/project"/>
      </label> : <>将在原目录续聊 · {archive.directory}</>}
    </div>}
    {task.sessionIssue && <div className="session-warning" role="alert">
      <b>{task.worktree?.cleanup === 'removed' ? '工作树已清理，分支仍保留' : task.sessionIssue === 'expired' ? 'Session expired' : 'Workspace missing'}</b>
      <p>Start fresh with the goal, last result and your draft.</p>
    </div>}
    {task.pending.length > 0 && <div className="pending-turn">
      <div className="row justify-between gap-2">
        <small>{task.queuePosition ? 'Queued · #' + task.queuePosition : 'Queued for next turn'}</small>
        <button disabled={busy} onClick={() => cancel(task.pending.map(item => item.id))}>Cancel</button>
      </div>
      {task.pending.map((item, i) => <div className="row gap-2" key={item.id}>
        {task.pending.length > 1 && <p className="grow">{item.instruction}</p>}
        {task.pending.length > 1 && <button aria-label={'Remove instruction ' + (i + 1)}
          disabled={busy} onClick={() => cancel([item.id])}><X size={14}/></button>}
      </div>)}
    </div>}
    <form onSubmit={event => {
      event.preventDefault()
      if (task.sessionIssue) return startFresh()
      send(instruction)
    }}>
      <textarea className="field" value={instruction} aria-label="Steer agent" maxLength={2000} rows={2}
        disabled={busy} placeholder={archive ? '追问或修正方向...' : placeholders[task.status] ?? 'Steer or queue next turn...'}
        onChange={e => change(e.target.value)}/>
      <button className="primary" disabled={busy || (missing && !cwd.trim()) || (!task.sessionIssue && !instruction.trim())}><Send size={14}/>
        {task.sessionIssue ? 'New task with summary' : archive ? '续聊' : queue ? 'Queue' : 'Follow up'}
      </button>
      {message && <p className="feedback mt-2" role="status">{message}</p>}
    </form>
  </section>
}
