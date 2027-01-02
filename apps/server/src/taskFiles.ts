import { mkdirSync, readdirSync } from 'node:fs'
import { importedTurns } from './dashboard.js'
import { readSnapshot, saveSnapshot } from './snapshots.js'
import { join } from 'node:path'
import { projectTurns, reportedTokens, statuses, providers, cliProviders } from '@relaydock/protocol'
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
  const prefix = importedTurns(detail)
  task.observedTurns ??= detail.turns.filter(turn => turn.index > prefix && turn.startedAt).length
  task.suspectedStuck = false
  task.source ??= 'unknown'
  task.parentTaskId ??= null
  task.dependsOn ??= []
  task.blockedBy ??= []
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
    task.interrupted = { reason: 'server_restart', at: task.updatedAt }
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

function decode(name: string, value: unknown) {
  const saved = value as SavedTask
  const { detail, cli, receipts } = saved
  const { task } = detail
  // The former Claude identifier belonged exclusively to Demo. Keep its executor unchanged.
  const legacyClaude: string = 'claude_code'
  if (task.executor === 'mock' && task.provider === legacyClaude) task.provider = 'claude'
  if (task.routedFrom === legacyClaude) task.routedFrom = 'claude'
  if (![1, 2].includes(saved.version) || name !== task.id + '.json' ||
      !statuses.includes(task.status) || !providers.includes(task.provider) ||
      (task.executor !== 'mock' && !cliProviders.includes(task.executor)) ||
      typeof task.title !== 'string' || typeof task.updatedAt !== 'string' ||
      (task.parentTaskId != null && typeof task.parentTaskId !== 'string') ||
      !Array.isArray(task.dependsOn ?? []) || !Array.isArray(task.blockedBy ?? []) ||
      !(task.dependsOn ?? []).every(id => typeof id === 'string') ||
      !(task.blockedBy ?? []).every(id => typeof id === 'string') ||
      !task.metrics || !Number.isInteger(task.turn.index) || task.turn.index < 1 ||
      ![task.pending, task.recentLogs, detail.turns, detail.logs, detail.steps, detail.diffs, detail.tools,
        detail.history, detail.blocks ?? [], detail.turnDiffs ?? []].every(Array.isArray) ||
      (cli && (typeof cli.cwd !== 'string' || (cli.session !== undefined && typeof cli.session !== 'string') ||
        [cli.tree, cli.initialTree].some(tree => tree !== undefined && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(tree)))) ||
      (receipts && (!Array.isArray(receipts) ||
        receipts.some(r => typeof r.key !== 'string' || !Number.isSafeInteger(r.expiresAt)))))
    throw new Error('Invalid task snapshot')
  const previous = task.status
  recover(saved)
  return { saved, interrupted: previous !== task.status }
}

export class TaskFiles {
  constructor(private readonly directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
  }

  load() {
    const names = new Set(readdirSync(this.directory).filter(name => /^t_[\w-]+\.json(?:\.bak(?:\.1)?)?$/.test(name))
      .map(name => name.split('.bak')[0]!))
    return Array.from(names, name => {
      const path = join(this.directory, name)
      const { saved, interrupted } = readSnapshot(path, value => decode(name, value))
      // Persist the detection time once, even if nobody opens this task.
      if (interrupted) saveSnapshot(path, { ...saved, version: 2 })
      return saved
    }).sort(({ detail: a }, { detail: b }) =>
      (a.task.createdAt ?? a.task.updatedAt).localeCompare(b.task.createdAt ?? b.task.updatedAt))
  }

  save(detail: TaskDetail, cli?: CliCheckpoint, receipts?: Receipt[]) {
    const snapshot: SavedTask = { version: 2, detail: { ...detail, history: [] }, cli, receipts }
    const path = join(this.directory, detail.task.id + '.json')
    saveSnapshot(path, snapshot)
  }
}
