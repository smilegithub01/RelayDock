import { Visibility } from './visibility.js'
import { hostSampler, todayUsage } from './dashboard.js'
import { randomUUID } from 'node:crypto'
import { logLimit, projectTurns, updateDetail } from '@relaydock/protocol'
import type { AgentEvent, LogEntry, Overview, ResourceSnapshot, TaskDetail, TaskCardState } from '@relaydock/protocol'

type Incoming<T> = T extends AgentEvent ? Omit<T, 'id'> : never

export class EventStore {
  private readonly epoch = randomUUID()
  private sequence = 0
  private readonly ring: AgentEvent[] = []
  private readonly listeners = new Set<(event: AgentEvent) => void>()
  private readonly details = new Map<string, TaskDetail>()
  private readonly sampleHost = hostSampler()
  private resources?: ResourceSnapshot
  private logs: LogEntry[] = []

  constructor(private readonly capacity = 2048, readonly visibility = new Visibility()) {}

  private card(task: TaskCardState) {
    if (this.visibility.hidden(task.id)) return { ...task, archived: true }
    if (!task.archived) return task
    const visible = { ...task }
    delete visible.archived
    return visible
  }

  visibilityChanged(taskIds: string[]) {
    const ts = new Date().toISOString()
    for (const id of taskIds) this.append({ type: 'task.state', ts, payload: this.details.get(id)!.task })
    this.append({ type: 'metrics.snapshot', ts, payload: {
      ...this.resources!, visibilityRevision: this.visibility.revision
    } })
  }

  dashboard(ts: string) {
    const host = this.sampleHost()
    return {
      ...(this.visibility.revision && { visibilityRevision: this.visibility.revision }),
      today: todayUsage(this.details.values(), ts), ...(host && { host })
    }
  }

  get cursor() { return `${this.epoch}:${this.sequence}` }

  // One global ordering across providers. A process restart invalidates all old cursors.
  append(incoming: Incoming<AgentEvent>) {
    this.sequence++
    const event = { ...incoming, id: this.cursor }
    if (event.type === 'task.state') event.payload = this.card(event.payload)
    this.ring[(this.sequence - 1) % this.capacity] = event
    if (event.type === 'metrics.snapshot') {
      this.resources = event.payload
      for (const [id, detail] of this.details) {
        this.details.set(id, updateDetail(detail, event))
      }
    } else if (event.type === 'task.state') {
      const task = event.payload
      const prev = this.details.get(task.id)
      this.details.set(task.id, prev ? updateDetail(prev, event) : {
        cursor: event.id, task, turns: projectTurns([], task), steps: [], logs: [], history: [], tools: [], diffs: [], blocks: [], turnDiffs: []
      })
    } else {
      const prev = this.details.get(event.taskId)
      if (prev) this.details.set(event.taskId, updateDetail(prev, event))
      if (event.type === 'task.log') {
        this.logs.push(event)
        if (this.logs.length > logLimit) this.logs.shift()
      }
    }
    for (const notify of this.listeners) notify(event)
  }

  restore(detail: TaskDetail) {
    this.details.set(detail.task.id, structuredClone({ ...detail, task: this.card(detail.task) }))
    this.logs = this.logs.filter(log => log.taskId !== detail.task.id).concat(detail.logs)
      .sort((a, b) => a.ts.localeCompare(b.ts)).slice(-logLimit)
  }

  subscribe(notify: (event: AgentEvent) => void) {
    this.listeners.add(notify)
    return () => this.listeners.delete(notify)
  }

  // null signals a stale/invalid cursor, undefined means caught up.
  next(cursor: string): AgentEvent | undefined | null {
    const [epoch, suffix] = cursor.split(':')
    const n = Number(suffix)
    if (epoch !== this.epoch || !Number.isSafeInteger(n) || cursor !== `${epoch}:${n}` ||
        n < Math.max(0, this.sequence - this.capacity) || n > this.sequence) return null
    return n === this.sequence ? undefined : this.ring[n % this.capacity]
  }

  detail(id: string) {
    const detail = this.details.get(id)
    return detail && { ...detail, cursor: this.cursor }
  }

  logSnapshot() { return { cursor: this.cursor, logs: this.logs.slice() } }

  tasks() { return Array.from(this.details.values(), detail => detail.task).reverse() }

  overview(): Overview {
    if (!this.resources) throw new Error('Waiting for first resource snapshot')
    return {
      cursor: this.cursor, resources: this.resources,
      tasks: this.tasks().filter(task => !task.archived)
    }
  }
}
