import { providers } from '@relaydock/protocol'
import type { AgentEvent, HubSettings, ResourceSnapshot, TaskCardState, TaskVerification } from '@relaydock/protocol'
import { parseVerdict } from './verification.js'
import { AdapterRegistry } from './adapter.js'
import type { CliAdapter } from './CliAdapter.js'
import { AntigravityAdapter } from './AntigravityAdapter.js'
import { OpenCodeAdapter } from './OpenCodeAdapter.js'
import { ClaudeAdapter } from './ClaudeAdapter.js'
import { CodexAdapter } from './CodexAdapter.js'
import type { EventStore } from './store.js'
import { Idempotency } from './idempotency.js'
import { TaskFiles } from './taskFiles.js'
import { MockAdapter } from './MockAdapter.js'

export function createHub(env: NodeJS.ProcessEnv, store: EventStore) {
  const requests = new Idempotency()
  const registry = new AdapterRegistry()
  const files = env.RELAYDOCK_DATA_DIR ? new TaskFiles(env.RELAYDOCK_DATA_DIR) : undefined
  const untouchedSeeds = new Set<string>()
  const dirty = new Set<string>()
  let restoring = true
  const adapters: CliAdapter[] = []
  const cliFor = (provider: string) => adapters.find(adapter => adapter.provider === provider)
  const restoredCwds = new Map<string, string>()
  const activeSlots = () => adapters.reduce((sum, adapter) => sum + adapter.activeSlots, 0)
  if (env.RELAYDOCK_CLAUDE === '1') adapters.push(new ClaudeAdapter(env, refresh))
  if (env.RELAYDOCK_CODEX === '1') adapters.push(new CodexAdapter(env, refresh))
  if (env.RELAYDOCK_ANTIGRAVITY === '1') adapters.push(new AntigravityAdapter(env, refresh))
  if (env.RELAYDOCK_OPENCODE === '1') adapters.push(new OpenCodeAdapter(env, refresh))

  const configured = adapters.length ? adapters.map(adapter => adapter.provider) : providers
  let settings: HubSettings = {
    enabled: Object.fromEntries(configured.map(provider => [provider, true])), maxSlots: 6
  }
  const mock = adapters.length ? undefined : new MockAdapter(settings, ts => store.dashboard(ts, 'demo'))

  function reconcileDependencies(task: TaskCardState) {
    if (task.status !== 'queued' || !task.dependsOn.length) return
    const blockedBy: string[] = []
    const failed: string[] = []
    for (const id of task.dependsOn) {
      const status = store.detail(id)?.task.status
      // An unavailable snapshot must never be treated as a completed prerequisite.
      if (status !== 'completed') blockedBy.push(id)
      if (status === 'failed' || status === 'stopped') failed.push(id)
    }
    if (!failed.length && blockedBy.length === task.blockedBy.length &&
        blockedBy.every((id, index) => id === task.blockedBy[index])) return
    const adapter = registry.resolve(task.executor)
    if (adapter?.provider === task.executor)
      adapter.updateDependencies(task.id, failed.length ? failed : blockedBy, failed.length > 0)
  }

  function refresh() {
    if (mock) return mock.snapshot()
    const { maxSlots, enabled } = settings
    // Recount after each drain so two CLIs cannot claim the same global slot.
    for (const adapter of adapters) adapter.drain(maxSlots - activeSlots())
    const ts = new Date().toISOString()
    const payload: ResourceSnapshot = {
      mode: 'real', ts, ...store.dashboard(ts), enabled, global: { activeSlots: activeSlots(), maxSlots },
      providerQuotas: {}, taskMetrics: {}
    }
    for (const adapter of adapters) adapter.contribute(payload)
    store.append({ type: 'metrics.snapshot', ts, payload })
  }

  function save(id: string) {
    const detail = store.detail(id)!
    const cli = cliFor(detail.task.executor)
    files?.save(detail, cli?.checkpoint(id), requests.forTask(id))
    dirty.delete(id)
  }

  function recordVerification(taskId: string, payload: TaskVerification) {
    store.append({ type: 'task.verification', taskId, ts: new Date().toISOString(), payload })
    untouchedSeeds.delete(taskId)
    if (files) dirty.add(taskId)
  }

  function updateVerifier({ id, parentTaskId, status, turn }: TaskCardState) {
    const detail = store.detail(id)!
    const parent = parentTaskId ? store.detail(parentTaskId) : undefined
    const current = detail.verification
    const { validation, evidencePackage } = current ?? parent?.verification ?? {}
    const next: TaskVerification = { validation, evidencePackage, verifierTaskId: id }
    if (status === 'completed' || status === 'needs_review') {
      if (current?.verdict) return
      const block = detail.blocks?.findLast(b => b.kind === 'reply' && b.turnIndex === turn.index)
      next.verdict = parseVerdict(block?.kind === 'reply' ? block.text : '', !!validation?.passed)
    } else if (current && !current.verdict) return
    recordVerification(id, next)
    // Replacing evidence, starting a new worker turn or dispatching a newer
    // verifier revokes this review's right to publish on the worker.
    if (parent && (!current || parent.verification?.verifierTaskId === id)) {
      recordVerification(parent.task.id, next)
      if (files && !requests.submitting(parent.task.id)) save(parent.task.id)
    }
  }

  function append(event: AgentEvent) {
    const previous = event.type === 'task.state' && store.detail(event.payload.id)?.task.status
    store.append(event)
    if (restoring || event.type !== 'task.state') return
    // Reconcile before the adapter drains its queue. Streaming updates with
    // unchanged eligibility must not rescan the graph or claim another slot.
    const { id, status } = event.payload
    if (previous !== status) {
      reconcileDependencies(event.payload)
      if (previous === 'completed' || status === 'completed' || status === 'failed' || status === 'stopped') {
        for (const task of store.tasks()) {
          if (task.status === 'queued' && task.dependsOn.includes(id)) reconcileDependencies(task)
        }
      }
    }
    if (event.payload.role === 'verifier') updateVerifier(event.payload)
    if (!files) return
    if (untouchedSeeds.has(id)) return
    // Coalesce high-frequency streaming writes. Commands and terminal states
    // are committed before returning to the caller.
    if (requests.submitting(id) || ['running', 'building', 'streaming'].includes(status)) dirty.add(id)
    else save(id)
  }

  function flush() {
    for (const id of dirty) if (!requests.submitting(id)) save(id)
  }

  for (const adapter of adapters) registry.register(adapter, append)

  if (mock) {
    registry.register(mock, append)
    mock.seed()
    for (const task of store.tasks()) untouchedSeeds.add(task.id)
  }
  for (const { detail, cli, receipts } of files?.load() ?? []) {
    if (detail.imported && !env.RELAYDOCK_TOKEN) continue
    const { task } = detail
    if (task.executor === 'mock') {
      if (!mock) continue
      untouchedSeeds.delete(task.id)
      mock.restore(detail)
    } else {
      // Keep disabled CLI history readable without routing actions to a demo adapter.
      if (cli?.cwd) restoredCwds.set(task.id, cli.cwd)
      cliFor(task.executor)?.restore(detail, cli)
    }
    store.restore(detail)
    requests.restore(task.id, receipts)
  }
  restoring = false
  for (const task of store.tasks()) reconcileDependencies(task)
  refresh()
  return {
    registry, configured, cliFor, recordVerification,
    submit(key: string, id: string, operation: (id: string) => Promise<void>) {
      return requests.run(key, id, operation, save)
    },
    cwdFor(task: TaskCardState) {
      // Preserve the original path even if the provider is disabled or its root changed.
      return restoredCwds.get(task.id) ?? cliFor(task.executor)?.checkpoint(task.id).cwd
    },
    track(id: string) { untouchedSeeds.delete(id) },
    flush,
    tick() {
      if (mock) mock.tick()
      else refresh()
      requests.sweep()
      store.checkActivity()
      flush()
    },
    configure(next: HubSettings) {
      settings = next
      for (const adapter of adapters) adapter.configure(settings)
      if (mock) mock.configure(settings)
      else refresh()
    },
    shutdown() {
      for (const adapter of adapters) adapter.shutdown()
      flush()
    }
  }
}
