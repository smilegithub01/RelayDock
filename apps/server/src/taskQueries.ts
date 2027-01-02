import { attentionReason, cumulativeDiffs, handoffSuggested, isRunningTask, isTerminalStatus, reportedTokens, statuses } from '@relaydock/protocol'
import type { ExecutorHealth, SearchField, SearchResponse, SearchExcerpt, TaskBrief, TaskCardState, TaskDetail, TaskDigest, TaskEvidence, TaskReport, TaskSearchResult, TaskWaitResult } from '@relaydock/protocol'
import type { EventStore } from './store.js'

const compactTitleLimit = 80
export function compactTitle(text: string) {
  const chars = Array.from(text.slice(0, compactTitleLimit * 2 + 1))
  return chars.length > compactTitleLimit ? chars.slice(0, compactTitleLimit - 1).join('') + '…' : text
}

export function taskDigest(tasks: TaskCardState[], health: ExecutorHealth[]): TaskDigest {
  const executors: TaskDigest['executors'] = {}
  for (const { provider, enabled, runningTasks, suspectedStuckTasks } of health)
    executors[provider] = { enabled, running: runningTasks, suspectedStuck: suspectedStuckTasks }
  const counts = Object.fromEntries(statuses.map(status => [status, 0])) as TaskDigest['counts']
  const attention: TaskDigest['attention'] = []
  for (const task of tasks) {
    const { id, status, provider, source, updatedAt } = task
    counts[status]++
    const reason = attentionReason(task)
    if (!reason) continue
    const title = compactTitle(task.title)
    attention.push({ id, status, provider, source, updatedAt, title, reason,
      ...(task.suspectedStuck && { suspectedStuck: true }) })
  }
  return { counts, attention, executors }
}

function taskSummary(task: TaskCardState, cwd: string | null) {
  const { id, parentTaskId, provider, source, status, observedTurns, model, jobCardPath, metrics } = task
  const { input_tokens, output_tokens } = metrics
  return {
    id, title: task.title, parentTaskId, provider, routedFrom: task.routedFrom ?? null, source, status, observedTurns,
    model: model ?? null, ...(task.actualModel && { actualModel: task.actualModel }),
    jobCardPath: jobCardPath ?? null, cwd,
    usage: task.executor === 'mock' || reportedTokens(metrics) === undefined ? null : { input_tokens, output_tokens },
    role: task.role ?? null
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
    handoffSuggested: handoffSuggested(task),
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

const searchExcerptLimit = 240

function excerptAround(text: string, terms: string[], limit = searchExcerptLimit): Pick<SearchExcerpt, 'text' | 'truncated'> {
  const chars = Array.from(text)
  if (chars.length <= limit) return { text, truncated: false }
  const lower = text.toLowerCase()
  const first = terms.map(term => lower.indexOf(term)).find(index => index >= 0) ?? 0
  const matchPosition = Array.from(text.slice(0, first)).length
  const budget = Math.max(1, limit - 2)
  const start = Math.max(0, Math.min(matchPosition - Math.floor(budget / 3), chars.length - budget))
  const snippet = chars.slice(start, start + budget).join('')
  return { text: (start ? '…' : '') + snippet + (start + budget < chars.length ? '…' : ''), truncated: true }
}

function lastReply(detail: TaskDetail) {
  const block = detail.blocks?.findLast(item => item.kind === 'reply' && item.text)
  if (block?.kind === 'reply') return block.text
  return detail.logs.findLast(log => log.stream === 'stdout' && log.line)?.line ?? ''
}

interface SearchValue {
  field: SearchField
  value: string
}

function searchValues(detail: TaskDetail): SearchValue[] {
  const { task } = detail
  return [
    { field: 'title', value: task.title },
    { field: 'reply', value: lastReply(detail) },
    { field: 'filePath', value: detail.diffs.map(diff => diff.filePath).join('\n') },
    { field: 'executor', value: task.executor },
    { field: 'model', value: [...new Set([task.actualModel, task.model].filter(Boolean))].join(' ') },
    { field: 'source', value: task.source },
    { field: 'status', value: task.status }
  ]
}

function searchResult(detail: TaskDetail, terms: string[]): TaskSearchResult | undefined {
  const values = searchValues(detail)
  const lower = values.map(({ field, value }) => ({ field, value: value.toLowerCase() }))
  if (!terms.every(term => lower.some(item => item.value.includes(term)))) return
  const matchedFields = lower.filter(item => terms.some(term => item.value.includes(term))).map(item => item.field)
  const excerpts = matchedFields.map(field => {
    const value = values.find(item => item.field === field)!.value
    const excerpt = excerptAround(value, terms)
    return { field, ...excerpt }
  })
  return {
    id: detail.task.id,
    title: detail.task.title,
    executor: detail.task.executor,
    status: detail.task.status,
    updatedAt: detail.task.updatedAt,
    matchedFields,
    excerpts
  }
}

export function searchTasks(details: TaskDetail[], query: string, limit: number): SearchResponse {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const all = details.map(detail => searchResult(detail, terms)).filter((result): result is TaskSearchResult => Boolean(result))
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
  return {
    query: query.trim(), limit, total: all.length, searchedTasks: details.length,
    archivedIncluded: details.some(detail => detail.task.archived === true), results: all.slice(0, limit)
  }
}

const finalReplyLimit = 2000
const evidenceFileLimit = 50

function taskEvidence(detail: TaskDetail): TaskEvidence {
  const diffs = cumulativeDiffs(detail.diffs)
  const totals = { files: diffs.length, additions: 0, deletions: 0 }
  for (const diff of diffs) {
    totals.additions += diff.additions
    totals.deletions += diff.deletions
  }
  const tools = { total: detail.tools.length, ok: 0, error: 0, running: 0 }
  const steps = { total: detail.steps.length, done: 0, failed: 0, active: 0, pending: 0 }
  for (const tool of detail.tools) tools[tool.status]++
  for (const step of detail.steps) steps[step.status]++
  return {
    files: diffs.slice(0, evidenceFileLimit).map(({ filePath, additions, deletions }) => ({ path: filePath, additions, deletions })),
    filesTruncated: diffs.length > evidenceFileLimit, totals, tools, steps
  }
}

export function taskReport(detail: TaskDetail, cwd: string | null): TaskReport {
  const { task, blocks } = detail
  const { status, updatedAt, createdAt } = task
  const metadata = taskSummary(task, cwd)
  const evidence = taskEvidence(detail)
  const terminal = isTerminalStatus(status)
  const end = terminal ? Date.parse(updatedAt) : Date.now()
  const duration = createdAt ? end - Date.parse(createdAt) : NaN
  const reply = terminal && blocks?.findLast(block => block.kind === 'reply' && block.turnIndex === task.turn.index)
  const text = reply && reply.kind === 'reply' ? reply.text : ''
  const result = excerpt(text, finalReplyLimit)
  return {
    ...(task.worktree && { worktree: task.worktree }),
    ...metadata, handoffSuggested: handoffSuggested(task), suspectedStuck: task.suspectedStuck, interrupted: task.interrupted,
    createdAt: createdAt ?? null, updatedAt, durationMs: duration >= 0 ? duration : null,
    changedFiles: evidence.totals.files,
    finalReply: result.text, finalReplyLimit, finalReplyTruncated: result.truncated,
    evidence,
    checks: [
      { id: 'terminal', label: '已到终态', passed: terminal },
      { id: 'reply_present', label: '有最终回复', passed: terminal ? /\S/.test(text) : null },
      { id: 'usage_reported', label: '已上报用量', passed: metadata.usage ? true : null },
      { id: 'no_tool_errors', label: '无工具错误', passed: evidence.tools.total ? evidence.tools.error === 0 : null },
      { id: 'diff_captured', label: '已捕获净变更', passed: cwd ? evidence.totals.files > 0 : null },
      { id: 'not_interrupted', label: '未被服务中断', passed: !task.interrupted },
      { id: 'not_stuck', label: '未检测到卡住', passed: isRunningTask(task) ? !task.suspectedStuck : null },
      ...(task.worktree ? [{
        id: 'merge_tree' as const, label: '未发现文本冲突', passed: terminal ? task.worktree.mergeTree : null
      }] : [])
    ]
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
