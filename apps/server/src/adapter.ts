import type { AgentEvent, AgentProvider, DispatchInput, EvidencePackage, HubSettings, SteerInput, TaskCardState, TaskWorktree, WorktreeInput } from '@relaydock/protocol'

type Outgoing<T> = T extends AgentEvent ? Omit<T, 'id' | 'ts'> : never

export class AdapterEvents {
  private readonly listeners = new Set<(event: AgentEvent) => void>()
  private sequence = 0

  subscribe(listener: (event: AgentEvent) => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  protected emit(event: Outgoing<AgentEvent>) {
    const message = { ...event, id: String(++this.sequence), ts: new Date().toISOString() }
    for (const listener of this.listeners) listener(message)
  }
}

export type AdapterDispatch = Omit<DispatchInput, 'fallbackProvider' | 'idempotencyKey' | 'worktree'> & Pick<TaskCardState, 'explicitTitle'> & {
  worktree?: TaskWorktree
  taskId: string
  blockedBy?: string[]
  evidencePackage?: EvidencePackage
  routedFrom?: AgentProvider
}

// Apply changes without draining the queue during an adapter event. The
// scheduler must see all newly eligible jobs before it allocates free slots.
export function updateBlockers<T extends { card: TaskCardState }>(queue: T[], job: T, blockedBy: string[], failed: boolean) {
  const { card } = job
  card.blockedBy = blockedBy
  delete card.queuePosition
  if (!failed) return
  const index = queue.indexOf(job)
  if (index >= 0) queue.splice(index, 1)
  card.paused = false
  // A dependency review did not start a turn. setStatus would count one.
  card.status = 'needs_review'
  card.turn = { ...card.turn, status: 'needs_review' }
}

export interface AgentAdapter {
  id: string
  provider: AgentProvider
  dispatch(input: AdapterDispatch): Promise<void>
  worktree(taskId: string, input: WorktreeInput): Promise<void>
  pause(taskId: string): Promise<void>
  resume(taskId: string): Promise<void>
  stop(taskId: string): Promise<void>
  approve(taskId: string): Promise<void>
  reject(taskId: string): Promise<void>
  steer(taskId: string, input: SteerInput): Promise<void>
  updateDependencies(taskId: string, blockedBy: string[], failed: boolean): void
  subscribe(onEvent: (event: AgentEvent) => void): () => void
  configure(settings: HubSettings): void
}

export class AdapterRegistry {
  private readonly adapters = new Map<AgentProvider, AgentAdapter>()

  register(adapter: AgentAdapter, onEvent: (event: AgentEvent) => void) {
    this.adapters.set(adapter.provider, adapter)
    return adapter.subscribe(onEvent)
  }

  resolve(provider: AgentProvider) {
    return this.adapters.get(provider) ?? this.adapters.get('mock')
  }
}
