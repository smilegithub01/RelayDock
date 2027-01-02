import { dashboardConfig, defaultStuckThresholdMs } from './config.js'
import { Visibility } from './visibility.js'
import { hostSampler, todayUsage } from './dashboard.js'
import { randomUUID } from 'node:crypto'
import { isRunningTask, isTerminalStatus, logLimit, projectTurns, providers, taskGraphEdges, updateDetail } from '@relaydock/protocol'
import type { AgentEvent, AgentProvider, EventPage, ExecutorHealth, LogEntry, Overview, ResourceSnapshot, TaskDetail, TaskCardState, TaskGraph } from '@relaydock/protocol'

type Incoming<T> = T extends AgentEvent ? Omit<T, 'id'> : never

export class EventStore {
  private readonly epoch = randomUUID()
  private sequence = 0
  private readonly ring: AgentEvent[] = []
  private readonly listeners = new Set<(event: AgentEvent) => void>()
  private readonly details = new Map<string, TaskDetail>()
  private readonly lastActivity = new Map<string, number>()
  private readonly lastEventAt = new Map<AgentProvider, string>()
  private readonly lastTerminal = new Map<AgentProvider, NonNullable<ExecutorHealth['lastTerminal']>>()
  private readonly sampleHost = hostSampler()
  private resources?: ResourceSnapshot
  private logs: LogEntry[] = []

  constructor(private readonly capacity = 2048, readonly visibility = new Visibility(),
    private readonly stuckThresholdMs = defaultStuckThresholdMs, private readonly dashboardSettings = dashboardConfig({})) {}

  private card(task: TaskCardState) {
    if (this.visibility.hidden(task.id)) return { ...task, archived: true }
    if (!task.archived) return task
    const visible = { ...task }
    delete visible.archived
    return visible
  }

  visibilityChanged(taskIds: string[]) {
    const ts = new Date().toISOString()
    for (const id of taskIds) this.publish({ type: 'task.state', ts, payload: this.details.get(id)!.task })
    this.append({ type: 'metrics.snapshot', ts, payload: {
      ...this.resources!, visibilityRevision: this.visibility.revision
    } })
  }

  dashboard(ts: string, mode: ResourceSnapshot['mode'] = 'real') {
    const host = mode === 'real' && this.sampleHost()
    const { day, timeZone, hostLabel, hostname } = this.dashboardSettings
    const label = hostLabel ?? (mode === 'real' ? hostname : undefined)
    return {
      timeZone, ...(label && { hostLabel: label }),
      ...(this.visibility.revision && { visibilityRevision: this.visibility.revision }),
      today: todayUsage(this.details.values(), ts, mode, day), ...(host && { host })
    }
  }

  get cursor() { return `${this.epoch}:${this.sequence}` }

  executorHealth(): ExecutorHealth[] {
    const { enabled, providerQuotas, mode } = this.resources!
    const rows = new Map<AgentProvider, ExecutorHealth>()
    for (const provider of providers) {
      if (enabled[provider] === undefined) continue
      // The health endpoint has no mode label. Only expose CLI reports here.
      const quota = mode === 'real' && providerQuotas[provider]
      rows.set(provider, {
        provider, enabled: enabled[provider], runningTasks: 0, queuedTasks: 0, suspectedStuckTasks: 0,
        lastEventAt: this.lastEventAt.get(provider) ?? null, lastTerminal: this.lastTerminal.get(provider) ?? null,
        quota: quota ? { reported: quota.reported, online: quota.online, usedTokens: quota.usedTokens } : null
      })
    }
    // Hiding a card does not free a slot or stop the executor.
    for (const { task } of this.details.values()) {
      const row = rows.get(task.provider)
      if (!row) continue
      if (isRunningTask(task)) row.runningTasks++
      if (task.status === 'queued') row.queuedTasks++
      if (task.suspectedStuck) row.suspectedStuckTasks++
    }
    return [...rows.values()]
  }

  private recordActivity(provider: AgentProvider, ts: string, status?: TaskCardState['status']) {
    if (ts > (this.lastEventAt.get(provider) ?? '')) this.lastEventAt.set(provider, ts)
    if (status && isTerminalStatus(status) && ts >= (this.lastTerminal.get(provider)?.at ?? ''))
      this.lastTerminal.set(provider, { status, at: ts })
  }

  // Only adapter events count as activity. Derived state, archive changes and
  // host metrics must never reset the clock or change the task's updatedAt.
  append(incoming: Incoming<AgentEvent>) {
    if (incoming.type === 'metrics.snapshot' || incoming.type === 'task.verification') return this.publish(incoming)
    if (incoming.type === 'task.state') {
      const task = incoming.payload
      this.recordActivity(task.provider, incoming.ts, task.status)
      if (isRunningTask(task))
        this.lastActivity.set(task.id, Date.now())
      else this.lastActivity.delete(task.id)
      return this.publish({ ...incoming, payload: { ...task, suspectedStuck: false } })
    }
    const id = incoming.taskId
    const task = this.details.get(id)?.task
    if (task) this.recordActivity(task.provider, incoming.ts)
    if (this.lastActivity.has(id)) this.lastActivity.set(id, Date.now())
    this.publish(incoming)
    if (task?.suspectedStuck)
      this.publish({ type: 'task.state', ts: incoming.ts, payload: { ...task, suspectedStuck: false } })
  }

  checkActivity() {
    const now = Date.now()
    for (const [id, last] of this.lastActivity) {
      if (now - last <= this.stuckThresholdMs) continue
      const { task } = this.details.get(id)!
      if (!task.suspectedStuck) this.publish({
        type: 'task.state', ts: new Date(now).toISOString(), payload: { ...task, suspectedStuck: true }
      })
    }
  }

  // One global ordering across providers. A process restart invalidates all old cursors.
  private publish(incoming: Incoming<AgentEvent>) {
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
    const { task } = detail
    this.recordActivity(task.provider, task.updatedAt, task.status)
    for (const turn of detail.turns) {
      if (turn.finishedAt) this.recordActivity(task.provider, turn.finishedAt, turn.status)
    }
    const lastLog = detail.logs.at(-1)
    if (lastLog) this.recordActivity(task.provider, lastLog.ts)
    this.lastActivity.delete(detail.task.id)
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

  eventsSince(since: string): EventPage {
    const cursor = this.cursor
    const events: AgentEvent[] = []
    let next = this.next(since)
    if (next === null) return { events, cursor, reset: true, truncated: false }
    while (next && events.length < 500) {
      events.push(next)
      next = this.next(next.id)
    }
    return { events, cursor, reset: false, truncated: !!next, ...(next && { latestCursor: cursor }) }
  }

  detail(id: string) {
    const detail = this.details.get(id)
    return detail && { ...detail, cursor: this.cursor }
  }

  searchDetails() { return [...this.details.values()].map(detail => ({ ...detail, cursor: this.cursor })) }

  logSnapshot() { return { cursor: this.cursor, logs: this.logs.slice() } }

  tasks() { return Array.from(this.details.values(), detail => detail.task).reverse() }

  graph(): TaskGraph {
    const tasks = this.tasks().filter(task => !task.archived)
    const nodes = tasks.map(({ id, title, status, provider, role, parentTaskId, dependsOn, blockedBy }) => ({
      id, title, status, provider, role: role ?? null, parentTaskId, dependsOn: [...dependsOn], blockedBy: [...blockedBy]
    }))
    return { nodes, edges: taskGraphEdges(tasks) }
  }

  overview(): Overview {
    if (!this.resources) throw new Error('Waiting for first resource snapshot')
    return {
      cursor: this.cursor, resources: this.resources,
      tasks: this.tasks().filter(task => !task.archived)
    }
  }
}
