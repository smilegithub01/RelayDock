import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { projectTurns } from '@relaydock/protocol'
import type { TaskDetail } from '@relaydock/protocol'
import { setStatus } from './turns.js'

// Private adapter state never goes into the event ring or an HTTP snapshot.
export interface CliCheckpoint {
  cwd: string
  tree?: string
  initialTree?: string
  session?: string
}
interface SavedTask {
  version: 1
  detail: TaskDetail
  cli?: CliCheckpoint
}

function recover(detail: TaskDetail) {
  const { task } = detail
  delete task.queuePosition
  task.metrics.tok_per_sec = 0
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
      if (saved.version !== 1 || name !== saved.detail.task.id + '.json') throw new Error('Invalid task snapshot')
      recover(saved.detail)
      return saved
    }).sort((a, b) => a.detail.task.createdAt!.localeCompare(b.detail.task.createdAt!))
  }

  save(detail: TaskDetail, cli?: CliCheckpoint) {
    const snapshot: SavedTask = { version: 1, detail: { ...detail, history: [] }, cli }
    const path = join(this.directory, detail.task.id + '.json')
    const tmp = path + '.' + randomUUID() + '.tmp'
    writeFileSync(tmp, JSON.stringify(snapshot), { flag: 'wx', mode: 0o600, flush: true })
    renameSync(tmp, path)
  }
}
