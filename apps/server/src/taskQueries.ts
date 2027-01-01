import { attentionReason, cumulativeDiffs, isTerminalStatus, reportedTokens, statuses } from '@relaydock/protocol'
import type { TaskCardState, TaskDetail, TaskDigest, TaskReport, TaskWaitResult } from '@relaydock/protocol'
import type { EventStore } from './store.js'

export function taskDigest(tasks: TaskCardState[]): TaskDigest {
  const counts = Object.fromEntries(statuses.map(status => [status, 0])) as TaskDigest['counts']
  const attention: TaskDigest['attention'] = []
  for (const task of tasks) {
    const { id, status, provider, source, updatedAt } = task
    counts[status]++
    const reason = attentionReason(task)
    if (!reason) continue
    const chars = Array.from(task.title.slice(0, 161))
    const title = chars.length > 80 ? chars.slice(0, 79).join('') + '…' : task.title
    attention.push({ id, status, provider, source, updatedAt, title, reason,
      ...(task.suspectedStuck && { suspectedStuck: true }) })
  }
  return { counts, attention }
}

const finalReplyLimit = 2000

export function taskReport({ task, blocks, diffs }: TaskDetail, cwd: string | null): TaskReport {
  const { id, provider, source, status, updatedAt, model, jobCardPath, createdAt, metrics } = task
  const terminal = isTerminalStatus(status)
  const end = terminal ? Date.parse(updatedAt) : Date.now()
  const duration = createdAt ? end - Date.parse(createdAt) : NaN
  const { input_tokens, output_tokens } = metrics
  const reply = terminal && blocks?.findLast(block => block.kind === 'reply' && block.turnIndex === task.turn.index)
  // Bound the allocation even for large replies. A code point takes at most two UTF-16 units.
  const text = reply && reply.kind === 'reply' ? reply.text : ''
  const excerpt = Array.from(text.slice(0, finalReplyLimit * 2 + 1))
  return {
    observedTurns: task.observedTurns, suspectedStuck: task.suspectedStuck, interrupted: task.interrupted,
    id, provider, model: model ?? null, source, jobCardPath: jobCardPath ?? null, cwd, status,
    createdAt: createdAt ?? null, updatedAt, durationMs: duration >= 0 ? duration : null,
    usage: task.executor === 'mock' || reportedTokens(metrics) === undefined ? null : { input_tokens, output_tokens },
    changedFiles: cumulativeDiffs(diffs).length,
    finalReply: excerpt.slice(0, finalReplyLimit).join('') || null,
    finalReplyLimit, finalReplyTruncated: excerpt.length > finalReplyLimit
  }
}

function summary({ id, status, updatedAt }: TaskCardState, timedOut: boolean): TaskWaitResult {
  return { id, status, updatedAt, timedOut }
}

export function waitForTask(store: EventStore, task: TaskCardState, timeoutMs: number, signal: AbortSignal) {
  if (isTerminalStatus(task.status)) return summary(task, false)
  if (signal.aborted) return

  return new Promise<TaskWaitResult | undefined>(resolve => {
    const finish = (result?: TaskWaitResult) => {
      clearTimeout(timer)
      unsubscribe()
      signal.removeEventListener('abort', abort)
      resolve(result)
    }
    const abort = () => finish()
    const timer = setTimeout(() => finish(summary(store.detail(task.id)!.task, true)), timeoutMs)
    const unsubscribe = store.subscribe(event => {
      if (event.type !== 'task.state' || event.payload.id !== task.id) return
      // An intermediate turn can complete just before a pending follow-up is queued.
      if (isTerminalStatus(event.payload.status) && !event.payload.pending.length)
        finish(summary(event.payload, false))
    })
    signal.addEventListener('abort', abort, { once: true })
  })
}
