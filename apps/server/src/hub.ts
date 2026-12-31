import type { AgentEvent, HubSettings } from '@relaydock/protocol'
import { AdapterRegistry } from './adapter.js'
import type { CliAdapter } from './CliAdapter.js'
import { AntigravityAdapter } from './AntigravityAdapter.js'
import { OpenCodeAdapter } from './OpenCodeAdapter.js'
import { CodexAdapter } from './CodexAdapter.js'
import { MockAdapter } from './MockAdapter.js'

export function createHub(env: NodeJS.ProcessEnv, append: (event: AgentEvent) => void) {
  const registry = new AdapterRegistry()
  const adapters: CliAdapter[] = []
  const activeSlots = () => adapters.reduce((sum, adapter) => sum + adapter.activeSlots, 0)
  const mock = new MockAdapter(activeSlots)
  const refresh = () => mock.snapshot()
  if (env.RELAYDOCK_CODEX === '1') adapters.push(new CodexAdapter(env, refresh))
  if (env.RELAYDOCK_ANTIGRAVITY === '1') adapters.push(new AntigravityAdapter(env, refresh))
  if (env.RELAYDOCK_OPENCODE === '1') adapters.push(new OpenCodeAdapter(env, refresh))
  for (const adapter of adapters) registry.register(adapter, append)

  // Merge once per update. Capacity is global, each CLI owns its own FIFO and limit.
  registry.register(mock, event => {
    if (event.type === 'metrics.snapshot') {
      const { global } = event.payload
      for (const adapter of adapters) {
        adapter.drain(global.maxSlots - global.activeSlots - activeSlots())
      }
      for (const adapter of adapters) adapter.contribute(event.payload)
    }
    append(event)
  })
  mock.seed()
  return {
    registry,
    tick: () => mock.tick(),
    configure(settings: HubSettings) {
      for (const adapter of adapters) adapter.configure(settings)
      mock.configure(settings)
    },
    shutdown() {
      for (const adapter of adapters) adapter.shutdown()
    }
  }
}
