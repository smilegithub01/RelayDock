import { attentionReason, cumulativeDiffs, isTerminalStatus, reportedTokens, statuses } from '@relaydock/protocol'
import type { TaskBrief, TaskCardState, TaskDetail, TaskDigest, TaskReport, TaskWaitResult } from '@relaydock/protocol'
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

function taskSummary(task: TaskCardState, cwd: string | null) {
  const { id, provider, source, status, observedTurns, model, jobCardPath, metrics } = task
  const { input_tokens, output_tokens } = metrics
  return {
    id, provider, source, status, observedTurns, model: model ?? null, jobCardPath: jobCardPath ?? null, cwd,
    usage: task.executor === 'mock' || reportedTokens(metrics) === undefined ? null : { input_tokens, output_tokens }
  }
}

function excerpt(text: string, limit: number) {
  // A code point takes at most two UTF-16 units. Avoid copying an entire long reply.
  const chars = Array.from(text.slice(0, limit * 2 + 1))
  return { text: chars.slice(0, limit).join('') || null, truncated: chars.length > limit }
}

const changedFileLimit = 20

export function taskBrief({ task, turns, blocks, diffs }: TaskDetail, cwd: string | null): TaskBrief {
  // Count the full stored text once, including earlier turns, without joining the transcript.
  let units = 0
  function count(text: string) {
    for (const char of text) units += char.charCodeAt(0) < 128 ? 1 : 4
  }
  for (const turn of turns) count(turn.prompt)
  let lastReply = ''
  for (const block of blocks ?? []) {
    if (block.kind !== 'reply' || !block.text) continue
    count(block.text)
    lastReply = block.text
  }
  const prompt = excerpt(turns[0]?.prompt ?? '', 500)
  const reply = excerpt(lastReply, 1000)
  const files = cumulativeDiffs(diffs)
  return {
    ...taskSummary(task, cwd),
    changedFilePaths: files.slice(0, changedFileLimit).map(file => file.filePath),
    changedFilePathsTruncated: files.length > changedFileLimit,
    firstPromptExcerpt: prompt.text, firstPromptExcerptTruncated: prompt.truncated,
    lastReplyExcerpt: reply.text, lastReplyExcerptTruncated: reply.truncated,
    contextEstimate: {
      estimatedTokens: units ? Math.ceil(units / 4) : null,
      basis: 'Stored prompts and replies: ceil(ASCII code points / 4 + non-ASCII code points). Not billing usage.',
      estimated: true
    }
  }
}

const finalReplyLimit = 2000

export function taskReport({ task, blocks, diffs }: TaskDetail, cwd: string | null): TaskReport {
  const { status, updatedAt, createdAt } = task
  const terminal = isTerminalStatus(status)
  const end = terminal ? Date.parse(updatedAt) : Date.now()
  const duration = createdAt ? end - Date.parse(createdAt) : NaN
  const reply = terminal && blocks?.findLast(block => block.kind === 'reply' && block.turnIndex === task.turn.index)
  const result = excerpt(reply && reply.kind === 'reply' ? reply.text : '', finalReplyLimit)
  return {
    ...taskSummary(task, cwd), suspectedStuck: task.suspectedStuck, interrupted: task.interrupted,
    createdAt: createdAt ?? null, updatedAt, durationMs: duration >= 0 ? duration : null,
    changedFiles: cumulativeDiffs(diffs).length,
    finalReply: result.text, finalReplyLimit, finalReplyTruncated: result.truncated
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
