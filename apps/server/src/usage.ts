import type { ResourceSnapshot, TaskDetail, TaskTurn } from '@relaydock/protocol'

export const defaultTimeZone = 'Asia/Shanghai'
export function usageDay(timeZone = defaultTimeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone })
}
const defaultDay = usageDay()

export function importedTurns(detail: TaskDetail) {
  if (!detail.imported) return 0
  // Old resumed snapshots only have steps for turns run by this hub.
  return detail.importedTurnCount ?? (detail.steps[0]?.turnIndex ?? detail.turns.length + 1) - 1
}

export function todayUsage(details: Iterable<TaskDetail>, ts: string, mode: ResourceSnapshot['mode'] = 'real', day = defaultDay) {
  const today = day.format(Date.parse(ts))
  const totals: NonNullable<TaskTurn['usage']> = mode === 'demo' ? { input_tokens: 0, output_tokens: 0 } : {}
  for (const detail of details) {
    if ((detail.task.executor === 'mock') !== (mode === 'demo')) continue
    const prefix = importedTurns(detail)
    for (const turn of detail.turns) {
      if (turn.index <= prefix || !turn.usage || !turn.startedAt) continue
      const start = Date.parse(turn.startedAt)
      if (!Number.isFinite(start) || day.format(start) !== today) continue
      for (const key of ['input_tokens', 'output_tokens'] as const) {
        const value = turn.usage[key]
        if (value !== undefined) totals[key] = (totals[key] ?? 0) + value
      }
    }
  }
  return totals
}
