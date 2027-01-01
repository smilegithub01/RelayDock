import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { projectTurns, reportedTokens } from '@relaydock/protocol'
import type { TaskDetail, TokenMetrics } from '@relaydock/protocol'
import type { Receipt } from './idempotency.js'
import { setStatus } from './turns.js'

// Keep checkpoints private. Only the workspace path is projected into task reports.
export interface CliCheckpoint {
  cwd: string
  external?: boolean
  tree?: string
  initialTree?: string
  session?: string
}
interface SavedTask {
  version: 1 | 2
  detail: TaskDetail
  cli?: CliCheckpoint
  receipts?: Receipt[]
}

// Version 1 filled missing CLI counters with zero and included simulated demo metrics.
// Only positive counters can be attributed to a CLI report in those snapshots.
function legacyUsage(metrics: TokenMetrics): TokenMetrics {
  const result: TokenMetrics = {}
  if (metrics.input_tokens && metrics.input_tokens > 0) result.input_tokens = metrics.input_tokens
  if (metrics.output_tokens && metrics.output_tokens > 0) result.output_tokens = metrics.output_tokens
  return result
}

function recover({ version, detail }: SavedTask) {
  const { task } = detail
  task.source ??= 'unknown'
  // Old CLI snapshots kept agent text only in stdout. Migrate once on read.
  // New snapshots always carry blocks, even before the first model reply.
  if (!detail.blocks) {
    const replies = detail.logs.filter(log => task.executor !== 'mock' && log.stream === 'stdout' &&
      log.line !== 'Paused' && log.line !== 'Resumed').map(log =>
      ({ id: log.id, kind: 'reply' as const, turnIndex: log.turnIndex, text: log.line, ts: log.ts }))
    const calls = detail.tools.map(t =>
      ({ id: t.id, kind: 'tool' as const, turnIndex: t.turnIndex, ts: t.startedAt ?? '' }))
    detail.blocks = [...replies, ...calls].sort((a, b) => a.ts.localeCompare(b.ts))
  }
  delete task.queuePosition
  if (version === 1) {
    task.metrics = legacyUsage(task.metrics)
    for (const turn of [...detail.turns, task.turn]) {
      if (!turn.usage) continue
      turn.usage = legacyUsage(turn.usage)
      if (reportedTokens(turn.usage) === undefined) delete turn.usage
    }
  }
  // Restarting the hub must never launch commands on its own.
  if (task.status === 'queued') task.paused = true
  if (['running', 'building', 'streaming'].includes(task.status)) {
    setStatus(task, 'stopped')
    task.paused = false
    task.pending = []
    task.updatedAt = task.turn.finishedAt!
    for (const step of detail.steps) {
      if (step.status === 'active') {
        step.status = 'failed'
        step.finishedAt = task.updatedAt
      }
    }
    for (const tool of detail.tools) {
      if (tool.status === 'running') tool.status = 'error'
    }
  }
  detail.turns = projectTurns(detail.turns, task)
}

export class TaskFiles {
  constructor(private readonly directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
  }

  load() {
    return readdirSync(this.directory).filter(name => /^t_[\w-]+\.json$/.test(name)).map(name => {
      const saved: SavedTask = JSON.parse(readFileSync(join(this.directory, name), 'utf8'))
      if (![1, 2].includes(saved.version) || name !== saved.detail.task.id + '.json') throw new Error('Invalid task snapshot')
      recover(saved)
      return saved
    }).sort(({ detail: a }, { detail: b }) =>
      (a.task.createdAt ?? a.task.updatedAt).localeCompare(b.task.createdAt ?? b.task.updatedAt))
  }

  save(detail: TaskDetail, cli?: CliCheckpoint, receipts?: Receipt[]) {
    const snapshot: SavedTask = { version: 2, detail: { ...detail, history: [] }, cli, receipts }
    const path = join(this.directory, detail.task.id + '.json')
    const tmp = path + '.' + randomUUID() + '.tmp'
    writeFileSync(tmp, JSON.stringify(snapshot), { flag: 'wx', mode: 0o600, flush: true })
    renameSync(tmp, path)
  }
}
