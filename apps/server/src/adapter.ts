import type { AgentEvent, AgentProvider, DispatchInput, HubSettings } from '@relaydock/protocol'

export interface AgentAdapter {
  id: string
  provider: AgentProvider
  dispatch(input: DispatchInput & { taskId: string; cwd?: string }): Promise<void>
  pause(taskId: string): Promise<void>
  resume(taskId: string): Promise<void>
  stop(taskId: string): Promise<void>
  approve(taskId: string): Promise<void>
  reject(taskId: string): Promise<void>
  steer(taskId: string, instruction: string): Promise<void>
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
    const adapter = this.adapters.get(provider) ?? this.adapters.get('mock')
    if (!adapter) throw new Error('No adapter registered')
    return adapter
  }
}
