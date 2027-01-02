import { RequestError } from './errors'
import { availableActions, isRunningTask, isTerminalStatus, logLimit, providers, updateDetail } from '@relaydock/protocol'
import type {
  ActionInput, AgentProvider, DispatchInput, ExecutorHealth, HandoffInput, HubSettings,
  LogEntry, ModelCatalog, Overview, ResourceSnapshot, SteerInput, TaskDetail
} from '@relaydock/protocol'
import { MockAdapter } from '../../server/src/MockAdapter'
import { AdapterRegistry } from '../../server/src/adapter'
import { buildHandoffPrompt } from '../../server/src/handoff'
import { applyRoleTemplate, withoutRoleTemplate } from '../../server/src/roleTemplates'
import { searchTasks, taskBrief, taskReport } from '../../server/src/taskQueries'
import { defaultTimeZone, todayUsage } from '../../server/src/usage'
import type { Feed } from './feed'

// One in-memory hub per tab. Only the static build imports this module.
export function createStaticDemo() {
  const epoch = crypto.randomUUID()
  const details = new Map<string, TaskDetail>()
  const settings = { enabled: Object.fromEntries(providers.map(key => [key, true])), maxSlots: 6 }
  const adapter = new MockAdapter(settings, ts => ({
    timeZone: defaultTimeZone, today: todayUsage(details.values(), ts, 'demo')
  }))
  const registry = new AdapterRegistry()
  let resources: ResourceSnapshot
  let cursor = ''
  let logs: LogEntry[] = []
  registry.register(adapter, event => {
    cursor = epoch + ':' + event.id
    if (event.type === 'metrics.snapshot') {
      resources = event.payload
      return
    }
    const id = event.type === 'task.state' ? event.payload.id : event.taskId
    const prev = details.get(id)
    if (prev) details.set(id, updateDetail(prev, event))
    else if (event.type === 'task.state') details.set(id, {
      cursor, task: event.payload, turns: [event.payload.turn], steps: [], tools: [], diffs: [], logs: [], history: []
    })
    if (event.type === 'task.log') logs = [...logs, { ...event, id: cursor }].slice(-logLimit)
  })
  adapter.seed()

  function overview(): Overview {
    return { cursor, resources, tasks: Array.from(details.values(), item => item.task).reverse() }
  }
  function detail(id: string) {
    const item = details.get(id)
    if (!item) throw new RequestError('Task not found')
    return { ...item, cursor }
  }
  function connect(scope: string, publish: (feed: Feed) => void, batchMs: number) {
    const id = scope.startsWith('tasks/') ? decodeURIComponent(scope.slice(6)) : undefined
    function refresh() {
      const feed: Feed = { overview: overview() }
      if (scope === 'logs') feed.globalLogs = { cursor, logs }
      if (id && details.has(id)) feed.detail = detail(id)
      else if (id) feed.missing = id
      publish(feed)
    }
    refresh()
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = adapter.subscribe(() => {
      timer ??= setTimeout(() => { timer = undefined; refresh() }, batchMs)
    })
    const clock = setInterval(() => adapter.tick(), 1000)
    return () => { unsubscribe(); clearTimeout(timer); clearInterval(clock) }
  }

  async function dispatch(input: DispatchInput) {
    if (input.role === 'verifier' && input.parentTaskId && detail(input.parentTaskId).task.provider === input.provider)
      throw new RequestError('Verifier must use a different provider from its parent')
    const target = registry.resolve(input.provider)
    if (!target || !resources.enabled[input.provider]) throw new RequestError('Provider is disabled')
    const taskId = 't_' + crypto.randomUUID()
    const text = withoutRoleTemplate(input.prompt, input.role ?? undefined)
    await target.dispatch({
      taskId, provider: input.provider, taskType: input.taskType, parentTaskId: input.parentTaskId,
      source: input.source ?? 'window', title: input.title ?? text, explicitTitle: input.title ? true : undefined, role: input.role,
      prompt: applyRoleTemplate(text, input.role)
    })
    return detail(taskId).task
  }
  const commands = {
    dispatch,
    async steer(id: string, input: SteerInput) {
      detail(id)
      await adapter.steer(id, input)
      return detail(id).task
    },
    async handoff(id: string, input: HandoffInput) {
      const parent = detail(id)
      return dispatch({
        parentTaskId: id, source: 'handoff', provider: parent.task.provider, taskType: parent.task.taskType,
        prompt: buildHandoffPrompt(parent, taskBrief(parent, null), input.prompt, text => text)
      })
    }
  }
  return {
    connect, commands,
    api: {
      detail: async (id: string) => detail(id),
      report: async (id: string) => taskReport(detail(id), null),
      brief: async (id: string) => taskBrief(detail(id), null),
      search: async (query: string) => searchTasks([...details.values()], query, 20),
      models: async (provider: AgentProvider): Promise<ModelCatalog> => ({ provider, source: 'default', models: [] }),
      async configure(next: HubSettings) {
        adapter.configure(next)
        return overview()
      },
      async act(id: string, { action, reviewTurn }: ActionInput) {
        const { task } = detail(id)
        if (!availableActions(task).includes(action) || (reviewTurn !== undefined && reviewTurn !== task.turn.index))
          throw new RequestError('Action unavailable in this state')
        await adapter[action](id)
        return detail(id).task
      },
      async health(): Promise<ExecutorHealth[]> {
        const { tasks } = overview()
        return providers.map(provider => {
          const rows = tasks.filter(task => task.provider === provider).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          const terminal = rows.find(task => isTerminalStatus(task.status))
          return {
            provider, enabled: !!resources.enabled[provider], runningTasks: rows.filter(isRunningTask).length,
            queuedTasks: rows.filter(task => task.status === 'queued').length, suspectedStuckTasks: 0,
            lastEventAt: rows[0]?.updatedAt ?? null, quota: null,
            lastTerminal: terminal ? { status: terminal.status, at: terminal.updatedAt } : null
          }
        })
      }
    }
  }
}
