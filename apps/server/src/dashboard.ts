import { readFileSync, statfsSync } from 'node:fs'
import type { HostUsage, TaskDetail, TaskTurn } from '@relaydock/protocol'

const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' })

export function importedTurns(detail: TaskDetail) {
  if (!detail.imported) return 0
  // Old resumed snapshots only have steps for turns run by this hub.
  return detail.importedTurnCount ?? (detail.steps[0]?.turnIndex ?? detail.turns.length + 1) - 1
}

export function todayUsage(details: Iterable<TaskDetail>, ts: string) {
  const today = day.format(Date.parse(ts))
  const totals: NonNullable<TaskTurn['usage']> = {}
  for (const detail of details) {
    if (detail.task.executor === 'mock') continue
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

// Guest time is already included in user/nice. Treat idle + iowait as idle.
export function cpuTimes(stat: string) {
  const [name, ...fields] = stat.split('\n', 1)[0]!.trim().split(/\s+/)
  const ticks = fields.slice(0, 8).map(Number)
  if (name !== 'cpu' || ticks.length < 4 || !ticks.every(n => Number.isSafeInteger(n) && n >= 0))
    throw new Error('Invalid CPU sample')
  return { total: ticks.reduce((a, b) => a + b, 0), idle: ticks[3]! + (ticks[4] ?? 0) }
}

function percent(used: number, total: number) {
  if (!(total > 0 && used >= 0 && used <= total)) throw new Error('Invalid resource sample')
  return Math.round(100 * used / total)
}

export function hostUsage(previous: ReturnType<typeof cpuTimes>, current: ReturnType<typeof cpuTimes>,
  meminfo: string, disk: Pick<ReturnType<typeof statfsSync>, 'blocks' | 'bfree' | 'bavail'>): HostUsage {
  const elapsed = current.total - previous.total
  const total = Number(/^MemTotal:\s+(\d+) kB/m.exec(meminfo)?.[1])
  const available = Number(/^MemAvailable:\s+(\d+) kB/m.exec(meminfo)?.[1])
  const used = Number(disk.blocks) - Number(disk.bfree)
  return {
    cpu: percent(elapsed - (current.idle - previous.idle), elapsed),
    memory: percent(total - available, total),
    disk: percent(used, used + Number(disk.bavail))
  }
}

export function hostSampler() {
  let previous: ReturnType<typeof cpuTimes> | undefined
  let last = -Infinity
  let sample: HostUsage | undefined
  return () => {
    const now = performance.now()
    if (now - last < 950) return sample
    last = now
    try {
      const current = cpuTimes(readFileSync('/proc/stat', 'utf8'))
      sample = previous && hostUsage(previous, current, readFileSync('/proc/meminfo', 'utf8'), statfsSync('/'))
      previous = current
    } catch {
      previous = sample = undefined
    }
    return sample
  }
}
