import { UiError, asError } from './errors'
import type { MessageKey } from './messages'
import { useI18n, type Translate } from './i18n'
import { useState, useImperativeHandle } from 'react'
import type { Ref } from 'react'
import { Link, useNavigate } from 'react-router'
import { Send, Terminal, X } from 'lucide-react'
import type { Delivery } from './Conversation'
import type { HistoryDetail, TaskDetail, TaskStatus } from '@relaydock/protocol'
import { ApiError, taskCommands } from './feed'
import { statusNames, useCommand } from './shared'

const placeholders: Partial<Record<TaskStatus, MessageKey>> = {
  completed: 'continuePrompt',
  failed: 'retryPrompt',
  stopped: 'resumePrompt',
  needs_review: 'reviewPrompt',
  queued: 'queuePrompt'
}

function readDraft(key: string) {
  try { return window.localStorage.getItem(key) ?? '' }
  catch { return '' }
}

function summaryPrompt({ task, logs, turns }: TaskDetail, draft: string, t: Translate) {
  const result = logs.filter(log => log.stream === 'stdout').slice(-2).map(log => log.line).join('\n')
  const summary = result || task.recentLogs.join('\n') || t(statusNames[task.status])
  const last = turns.at(-1)
  const request = draft.trim() || (last?.status === 'failed' ? last.prompt : '')
  const followUp = request ? '\n' + t('followUpLabel') + request : ''
  const room = 1960 - followUp.length
  if (room < 100) throw new UiError('shortenDraft')
  // A role template alone can consume the entire goal excerpt.
  const goal = task.role ? task.title : turns[0]?.prompt ?? task.turn.prompt
  return t('originalGoal') + goal.slice(0, Math.floor(room / 2)) +
    '\n' + t('lastResult') + summary.slice(0, Math.floor(room / 2)) + followUp
}

export function Steer({ detail, archive, deliver, ref }: {
  detail: TaskDetail; archive?: HistoryDetail; deliver: (value: Delivery | undefined) => void
  ref: Ref<{ send: (text: string) => void }>
}) {
  const { t, fmt } = useI18n()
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
      return 'removedInstruction'
    })
  }

  function startFresh() {
    void run(async () => {
      const next = await commands.dispatch({
        provider: task.provider, model: task.model, taskType: task.taskType,
        parentTaskId: task.id, prompt: summaryPrompt(detail, instruction, t)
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
        const message = asError(error, 'sendError')
        if (archive && error instanceof ApiError && error.reason.startsWith('Workspace missing')) setMissing(true)
        deliver({ ...delivery, error: message })
      }
      return ''
    })
  }
  useImperativeHandle(ref, () => ({ send }))

  return <section className="steer">
    <div className="row justify-between gap-2 flex-wrap">
      <h2 className="row gap-2"><Terminal size={17}/>{t('instruct')}</h2>
      <Link className="muted text-xs" to="/#dispatch">{t('newTask')}</Link>
    </div>
    {archive && <div className={missing ? 'session-warning' : 'resume-path'}>
      {missing ? <label>{t('chooseDirectory')}
        <input className="field" value={cwd} onChange={e => setCwd(e.target.value)} placeholder="/path/to/project"/>
      </label> : <>{t('resumeIn')} {archive.directory}</>}
    </div>}
    {task.sessionIssue && <div className="session-warning" role="alert">
      <b>{task.worktree?.cleanup === 'removed' ? t('treeRemoved') : task.sessionIssue === 'expired' ? t('expired') : t('missingDirectory')}</b>
      <p>{t('freshTaskHint')}</p>
    </div>}
    {task.pending.length > 0 && <div className="pending-turn">
      <div className="row justify-between gap-2">
        <small>{task.queuePosition ? t('queuedPosition', { position: task.queuePosition }) : t('nextTurn')}</small>
        <button disabled={busy} onClick={() => cancel(task.pending.map(item => item.id))}>{t('cancel')}</button>
      </div>
      {task.pending.map((item, i) => <div className="row gap-2" key={item.id}>
        {task.pending.length > 1 && <p className="grow">{item.instruction}</p>}
        {task.pending.length > 1 && <button aria-label={t('removeInstruction') + ' ' + fmt.number(i + 1)}
          disabled={busy} onClick={() => cancel([item.id])}><X size={14}/></button>}
      </div>)}
    </div>}
    <form onSubmit={event => {
      event.preventDefault()
      if (task.sessionIssue) return startFresh()
      send(instruction)
    }}>
      <textarea className="field" value={instruction} aria-label={t('instruct')} maxLength={2000} rows={2}
        disabled={busy} placeholder={archive ? t('archivePrompt') : t(placeholders[task.status] ?? 'followUpPrompt')}
        onChange={e => change(e.target.value)}/>
      <button className="primary" disabled={busy || (missing && !cwd.trim()) || (!task.sessionIssue && !instruction.trim())}><Send size={14}/>
        {task.sessionIssue ? t('startFresh') : archive ? t('resumeChat') : queue ? t('enqueue') : t('followUp')}
      </button>
      {message && <p className="feedback mt-2" role="status">{message}</p>}
    </form>
  </section>
}
