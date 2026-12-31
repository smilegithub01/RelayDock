import type { AgentEvent, HubSettings } from '@relaydock/protocol'
import { AdapterRegistry } from './adapter.js'
import type { CliAdapter } from './CliAdapter.js'
import { AntigravityAdapter } from './AntigravityAdapter.js'
import { OpenCodeAdapter } from './OpenCodeAdapter.js'
import { CodexAdapter } from './CodexAdapter.js'
import type { EventStore } from './store.js'
import { TaskFiles } from './taskFiles.js'
import { MockAdapter } from './MockAdapter.js'

export function createHub(env: NodeJS.ProcessEnv, store: EventStore) {
  const registry = new AdapterRegistry()
  const files = env.RELAYDOCK_DATA_DIR ? new TaskFiles(env.RELAYDOCK_DATA_DIR) : undefined
  const untouchedSeeds = new Set<string>()
  const dirty = new Set<string>()
  let restoring = true
  const adapters: CliAdapter[] = []
  const activeSlots = () => adapters.reduce((sum, adapter) => sum + adapter.activeSlots, 0)
  const mock = new MockAdapter(activeSlots)
  const refresh = () => mock.snapshot()
  if (env.RELAYDOCK_CODEX === '1') adapters.push(new CodexAdapter(env, refresh))
  if (env.RELAYDOCK_ANTIGRAVITY === '1') adapters.push(new AntigravityAdapter(env, refresh))
  if (env.RELAYDOCK_OPENCODE === '1') adapters.push(new OpenCodeAdapter(env, refresh))
  function save(id: string) {
    const detail = store.detail(id)!
    const cli = adapters.find(adapter => adapter.provider === detail.task.executor)
    files?.save(detail, cli?.checkpoint(id))
    dirty.delete(id)
  }

  function append(event: AgentEvent) {
    store.append(event)
    if (!files || restoring || event.type !== 'task.state') return
    const { id, status } = event.payload
    if (untouchedSeeds.has(id)) return
    // Coalesce high-frequency streaming writes. Commands and terminal states
    // are committed before returning to the caller.
    if (['running', 'building', 'streaming'].includes(status)) dirty.add(id)
    else save(id)
  }

  function flush() {
    for (const id of dirty) save(id)
  }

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
  for (const task of store.overview().tasks) untouchedSeeds.add(task.id)
  const saved = files?.load() ?? []
  for (const { detail, cli } of saved) {
    const { task } = detail
    untouchedSeeds.delete(task.id)
    if (task.executor === 'mock') mock.restore(detail)
    else adapters.find(adapter => adapter.provider === task.executor)?.restore(detail, cli)
    store.restore(detail)
  }
  if (saved.length) refresh()
  restoring = false
  return {
    registry,
    track(id: string) { untouchedSeeds.delete(id) },
    flush,
    tick() { mock.tick(); flush() },
    configure(settings: HubSettings) {
      for (const adapter of adapters) adapter.configure(settings)
      mock.configure(settings)
    },
    shutdown() {
      for (const adapter of adapters) adapter.shutdown()
      flush()
    }
  }
}
