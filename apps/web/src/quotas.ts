import { locales, type Translate } from './i18n'
import { providers as quotaExecutors } from '@relaydock/protocol'
import type { AgentProvider, TaskCardState } from '@relaydock/protocol'
import { modelLabel } from './model'

export { quotaExecutors }
export type QuotaExecutor = typeof quotaExecutors[number]
export type QuotaExecutorFilter = QuotaExecutor | 'all'
export type QuotaWindow = 7 | 14 | 30
export type QuotaMetric = 'total' | 'output'

export type QuotaTask = Pick<TaskCardState, 'id' | 'parentTaskId' | 'provider' | 'executor' | 'source' | 'model' | 'actualModel' | 'status' | 'observedTurns' | 'createdAt' | 'metrics'>

export interface DailyUsage {
  date: string
  tasks: number
  input: number
  output: number
  inputReported: boolean
  outputReported: boolean
  unreportedCount: number
  partialCount: number
  byExecutor: Partial<Record<AgentProvider, { input: number; output: number; tasks: number; unreported: number }>>
}

export interface CompositionBucket {
  label: string
  input: number
  output: number
  total: number
  tasks: number
}

function validToken(value: number | undefined) {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? value : undefined
}

export function localDateKey(value: string | undefined) {
  if (!value) return undefined
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return undefined
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function keyFromDate(date: Date) {
  return localDateKey(date.toISOString())!
}

export function windowDates(window: QuotaWindow, now: string) {
  const end = new Date(now)
  if (!Number.isFinite(end.getTime())) return [] as string[]
  end.setHours(0, 0, 0, 0)
  const dates: string[] = []
  for (let offset = window - 1; offset >= 0; offset--) {
    const date = new Date(end)
    date.setDate(end.getDate() - offset)
    dates.push(keyFromDate(date))
  }
  return dates
}

export function quotaProvider(task: QuotaTask) {
  return task.executor === 'mock' ? task.provider : task.executor
}

function matchesExecutor(task: QuotaTask, executor: QuotaExecutorFilter) {
  return executor === 'all' || quotaProvider(task) === executor
}

/** Current overview tasks in a local-date window. Undated tasks can be retained for the anonymous ranking. */
export function tasksInWindow(tasks: readonly QuotaTask[], window: QuotaWindow, now: string,
  executor: QuotaExecutorFilter = 'all', includeUndated = false) {
  const dates = windowDates(window, now)
  const allowed = new Set(dates)
  return tasks.filter(task => {
    if (!matchesExecutor(task, executor)) return false
    const date = localDateKey(task.createdAt)
    return date ? allowed.has(date) : includeUndated
  })
}

// A missing counter is unknown, even if the other side reported a positive value.
export function inputShare(tasks: readonly QuotaTask[], window: QuotaWindow, now: string, executor: QuotaExecutorFilter) {
  let input = 0
  let output = 0
  for (const { metrics } of tasksInWindow(tasks, window, now, executor)) {
    const incoming = validToken(metrics.input_tokens)
    const outgoing = validToken(metrics.output_tokens)
    if (incoming === undefined || outgoing === undefined) continue
    input += incoming
    output += outgoing
  }
  const total = input + output
  return total ? { input, output, ratio: input / total } : undefined
}

export function aggregateDailyUsage(tasks: readonly QuotaTask[], window: QuotaWindow, now: string,
  executor: QuotaExecutorFilter = 'all'): DailyUsage[] {
  const dates = windowDates(window, now)
  const byDay = new Map<string, DailyUsage>(dates.map(date => [date, {
    date, tasks: 0, input: 0, output: 0, inputReported: false, outputReported: false,
    unreportedCount: 0, partialCount: 0, byExecutor: {}
  } as DailyUsage]))
  for (const task of tasks) {
    if (!matchesExecutor(task, executor)) continue
    const date = localDateKey(task.createdAt)
    if (!date || !byDay.has(date)) continue
    const day = byDay.get(date)!
    const input = validToken(task.metrics.input_tokens)
    const output = validToken(task.metrics.output_tokens)
    day.tasks++
    if (input === undefined && output === undefined) day.unreportedCount++
    else {
      if (input !== undefined) { day.input += input; day.inputReported = true }
      if (output !== undefined) { day.output += output; day.outputReported = true }
      if (input === undefined || output === undefined) day.partialCount++
    }
    const provider = quotaProvider(task)
    const current = day.byExecutor[provider] ?? { input: 0, output: 0, tasks: 0, unreported: 0 }
    current.tasks++
    if (input !== undefined) current.input += input
    if (output !== undefined) current.output += output
    if (input === undefined && output === undefined) current.unreported++
    day.byExecutor[provider] = current
  }
  return dates.map(date => byDay.get(date)!)
}

export function compositionBuckets(tasks: readonly QuotaTask[], window: QuotaWindow, now: string,
  executor: QuotaExecutorFilter, mode: 'source' | 'model', t: Translate = locales.zh.t): CompositionBucket[] {
  const buckets = new Map<string, CompositionBucket>()
  for (const task of tasksInWindow(tasks, window, now, executor)) {
    const input = validToken(task.metrics.input_tokens)
    const output = validToken(task.metrics.output_tokens)
    if (input === undefined && output === undefined) continue
    const label = mode === 'source' ? (task.source || t('unknownSource')) : modelLabel(task, t)
    const bucket = buckets.get(label) ?? { label, input: 0, output: 0, total: 0, tasks: 0 }
    bucket.input += input ?? 0
    bucket.output += output ?? 0
    bucket.total += (input ?? 0) + (output ?? 0)
    bucket.tasks++
    buckets.set(label, bucket)
  }
  return [...buckets.values()].sort((a, b) => b.total - a.total || a.label.localeCompare(b.label))
}

export function rankedQuotaTasks(tasks: readonly QuotaTask[], window: QuotaWindow, now: string,
  executor: QuotaExecutorFilter, metric: QuotaMetric) {
  const ranked = tasksInWindow(tasks, window, now, executor, true).filter(task =>
    validToken(task.metrics.input_tokens) !== undefined || validToken(task.metrics.output_tokens) !== undefined)
  return ranked.toSorted((a, b) => {
    const aInput = validToken(a.metrics.input_tokens) ?? 0
    const bInput = validToken(b.metrics.input_tokens) ?? 0
    const aOutput = validToken(a.metrics.output_tokens) ?? 0
    const bOutput = validToken(b.metrics.output_tokens) ?? 0
    const aValue = metric === 'output' ? aOutput : aInput + aOutput
    const bValue = metric === 'output' ? bOutput : bInput + bOutput
    return bValue - aValue || b.id.localeCompare(a.id)
  })
}

export function unreportedTaskCount(tasks: readonly QuotaTask[], window: QuotaWindow, now: string,
  executor: QuotaExecutorFilter) {
  return tasksInWindow(tasks, window, now, executor, true).filter(task =>
    validToken(task.metrics.input_tokens) === undefined && validToken(task.metrics.output_tokens) === undefined).length
}

export function tokenTotal(task: Pick<QuotaTask, 'metrics'>) {
  const input = validToken(task.metrics.input_tokens)
  const output = validToken(task.metrics.output_tokens)
  if (input === undefined && output === undefined) return undefined
  return (input ?? 0) + (output ?? 0)
}

export function shortTaskId(id: string) {
  return '#' + id.slice(-6)
}
