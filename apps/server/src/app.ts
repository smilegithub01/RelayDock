import { randomUUID, timingSafeEqual } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import { streamSSE } from 'hono/streaming'
import { actions, dispatchTitleLimit, isDispatchTitle, isTerminalStatus, historyProviders, availableActions, isEventCursor, providers, roles, statuses, taskTypes } from '@relaydock/protocol'
import type { AgentProvider, HubSettings, TaskCardState, TaskRole, VisibilityInput } from '@relaydock/protocol'
import { planWorktree, WorktreeError } from './gitWorktree.js'
import { childEnvironment } from './cliWorkspace.js'
import { FollowUpUnavailable } from './CliAdapter.js'
import { applyRoleTemplate, withoutRoleTemplate } from './roleTemplates.js'
import { createHub } from './hub.js'
import { validateEvidence } from './verification.js'
import { dashboardConfig } from './config.js'
import { createModelCatalog } from './modelCatalog.js'
import { isModelId } from './modelId.js'
import { redactor } from './redact.js'
import { historyIndex, exists } from './history/index.js'
import { Visibility } from './visibility.js'
import { EventStore } from './store.js'
import { compactTitle, searchTasks, taskBrief, taskDigest, taskReport, waitForTask } from './taskQueries.js'
import { pushService } from './push.js'
import { pushEndpoint, registration } from './webPush.js'
import { buildHandoffPrompt } from './handoff.js'

function invalid(message: string): never {
  throw new HTTPException(400, { message })
}

function record(input: unknown): input is Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input)
}

async function body(c: Context) {
  const input: unknown = await c.req.json().catch(() => null)
  if (!record(input)) invalid('Expected a JSON object')
  return input
}

function choice<T extends string>(list: readonly T[], value: unknown): value is T {
  return list.some(item => item === value)
}

function roleValue(value: unknown): TaskRole | undefined {
  if (value === undefined || value === null) return undefined
  if (!choice(roles, value)) invalid('Invalid role. Allowed values: ' + roles.join(', '))
  return value
}

function command(value: unknown, token?: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2000) invalid('Enter 1–2000 characters')
  if (token && value.includes(token)) invalid('Remove the access token from the instruction')
  return value.trim()
}

async function workingDirectory(value: unknown) {
  if (value === undefined) return
  if (typeof value === 'string' && isAbsolute(value)) {
    const path = await realpath(value).catch(() => undefined)
    if (path && await exists(path)) return path
  }
  invalid('cwd must be an existing absolute directory')
}

function settings(input: Record<string, unknown>, configured: readonly AgentProvider[]): HubSettings {
  const { enabled, maxSlots } = input
  if (!record(enabled) || !configured.every(key => typeof enabled[key] === 'boolean') ||
      Object.keys(enabled).length !== configured.length) invalid('Invalid provider switches')
  if (typeof maxSlots !== 'number' || !Number.isInteger(maxSlots) || maxSlots < 1 || maxSlots > 32)
    invalid('Slots must be between 1 and 32')
  return { enabled: enabled as HubSettings['enabled'], maxSlots }
}

export function createApp(capacity?: number, env: NodeJS.ProcessEnv = process.env) {
  const app = new Hono()
  const visibility = new Visibility(env.RELAYDOCK_DATA_DIR)
  const store = new EventStore(capacity, visibility,
    env.RELAYDOCK_STUCK_THRESHOLD_MS ? Number(env.RELAYDOCK_STUCK_THRESHOLD_MS) : undefined, dashboardConfig(env))
  const { registry, cliFor, cwdFor, configured, configure, tick, shutdown, track, flush, submit, recordVerification } = createHub(env, store)

  const token = env.RELAYDOCK_TOKEN
  const redact = redactor(env)
  const catalog = createModelCatalog(env)
  if (token) {
    const expected = Buffer.from(token)
    app.use('/api/*', async (c, next) => {
      const auth = c.req.header('Authorization')
      const value = auth === undefined && c.req.path === '/api/events/stream'
        ? c.req.query('token') : auth?.match(/^Bearer (.+)$/i)?.[1]
      const provided = Buffer.from(value ?? '')
      c.header('Cache-Control', 'no-store')
      if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
        c.header('WWW-Authenticate', 'Bearer')
        return c.json({ error: 'Access token required' }, 401)
      }
      await next()
    })
  }
  app.use('/api/*', bodyLimit({ maxSize: 16384 }))
  app.onError((err, c) => {
    if (err instanceof HTTPException) return c.json({ error: err.message }, err.status)
    if (err instanceof WorktreeError) return c.json({ error: err.message }, err.status)
    if (err instanceof FollowUpUnavailable) return c.json({ error: err.message }, 409)
    return c.json({ error: 'Internal error' }, 500)
  })

  function identifier(value: unknown, field: string) {
    if (value === undefined) return
    if (!isModelId(value, redact) || value.length > 64) invalid('Invalid ' + field + ' identifier (1–64 characters)')
    return value
  }

  function dispatchTitle(value: unknown) {
    if (value === undefined) return
    if (!isDispatchTitle(value) || redact(value) !== value)
      invalid('title must be a single line of 1–' + dispatchTitleLimit + ' characters without secrets')
    return value.trim()
  }

  function dependencies(value: unknown, taskId: string): string[] {
    if (value === undefined) return []
    if (!Array.isArray(value) || !value.every(id => typeof id === 'string' && id.length > 0 && id.length <= 128))
      invalid('dependsOn must be an array of existing task IDs')
    const ids = value as string[]
    if (new Set(ids).size !== ids.length) invalid('dependsOn must not contain duplicate task IDs')
    if (ids.includes(taskId)) invalid('A task cannot depend on itself')
    const visiting = new Set([taskId])
    const visited = new Set<string>()
    function visit(id: string): boolean {
      if (visiting.has(id)) return true
      if (visited.has(id)) return false
      visiting.add(id)
      const task = store.detail(id)?.task
      if (!task) invalid('dependsOn must identify existing tasks')
      const cycle = task.dependsOn.some(visit)
      visiting.delete(id)
      visited.add(id)
      return cycle
    }
    if (ids.some(visit)) invalid('dependsOn cannot create a cycle')
    return ids
  }

  function deriveTitle(prompt: string, role?: TaskRole) {
    const content = withoutRoleTemplate(prompt.replace(/\r\n?/g, '\n'))
    // Redact before shortening so a secret crossing the cutoff cannot leak a fragment.
    const firstLine = redact(content).split(/[\n\u2028\u2029]/, 1)[0]!.replace(/\s+/g, ' ').trim()
    return compactTitle(firstLine || role || 'Task')
  }

  async function once(c: Context, value: unknown, kind: 'dispatch' | 'steer' | 'resume' | 'handoff',
    operation: (id: string) => Promise<void>) {
    const key = identifier(value, 'idempotencyKey')
    const target = c.req.param('id') ?? ''
    const id = kind === 'steer' ? target : 't_' + randomUUID()
    const result = key ? await submit(kind + ':' + target + '|' + key, id, operation) : await operation(id)
    flush()
    const { task } = detail(result?.id ?? id)
    return result?.deduplicated ? c.json({ ...task, deduplicated: true }) : c.json(task, kind === 'steer' ? 200 : 201)
  }

  // A handoff or another task can share a checkout. Reserve it across the
  // asynchronous checks so no new executor can start there during removal.
  const reserved = new Set<string>()
  function assertWorkspaceAvailable(cwd?: string) {
    if (cwd && Array.from(reserved).some(path => cwd === path || cwd.startsWith(path + '/')))
      throw new WorktreeError('Worktree operation in progress')
  }

  const openPush = pushService(store, env)
  app.use('/api/push/*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    if (!token) return c.json({ error: 'Push requires token authentication' }, 403)
    await next()
  })
  function push() {
    const service = openPush?.()
    if (!service) throw new HTTPException(503, { message: 'Push storage unavailable' })
    return service
  }
  app.get('/api/push/config', c => c.json({ publicKey: push().publicKey }))
  app.post('/api/push/subscribe', async c => {
    const device = registration(await body(c))
    if (!device) invalid('Invalid push subscription')
    push().set(device)
    return c.json({ subscribed: true })
  })
  async function deviceEndpoint(c: Context) {
    const { endpoint } = await body(c)
    if (!pushEndpoint(endpoint)) invalid('Invalid push endpoint')
    return endpoint
  }
  app.post('/api/push/status', async c => c.json(push().status(await deviceEndpoint(c))))
  app.post('/api/push/unsubscribe', async c => {
    push().remove(await deviceEndpoint(c))
    return c.json({ subscribed: false })
  })
  app.post('/api/push/test', async c => {
    const result = push().test(await deviceEndpoint(c))
    if (!result) return c.json({ error: 'Subscription not found' }, 404)
    if (!await result) return c.json({ error: 'Push service did not accept the test' }, 502)
    return c.json({ subscribed: true })
  })

  const history = token ? historyIndex(env, visibility) : undefined
  app.post('/api/visibility', async c => {
    const { scope, action, id, operation, fingerprint } = await body(c)
    if (scope !== 'tasks' && scope !== 'history') invalid('Unknown scope')
    if (scope === 'history' && !history) return c.notFound()
    let input: VisibilityInput
    if ((action === 'hide' || action === 'restore') && typeof id === 'string') input = { scope, action, id }
    else if (action === 'undo' && typeof operation === 'string') input = { scope, action, operation }
    else if (action === 'preview') input = { scope, action }
    else if (action === 'confirm' && typeof fingerprint === 'string') input = { scope, action, fingerprint }
    else invalid('Invalid visibility operation')
    const candidates = scope === 'history' ? await history!.candidates() : store.tasks().map(task => ({
      source: 'task' as const, external_id: task.id, eligible: task.status === 'completed'
    }))
    const { ids, result } = visibility.change(input, candidates)
    if (ids.length) store.visibilityChanged(scope === 'tasks' ? ids : [])
    return c.json(result)
  })

  if (history) {
    app.get('/api/history', async c => {
      const { provider, offset = '0', limit = '15', q = '', hidden = '0' } = c.req.query()
      if (provider !== undefined && !choice(historyProviders, provider)) invalid('Invalid history source')
      if (![offset, limit].every(n => /^\d{1,8}$/.test(n)) || Number(limit) < 1 || Number(limit) > 50)
        invalid('Invalid page')
      if (!['0', '1'].includes(hidden)) invalid('Invalid visibility')
      return c.json(await history.page(provider, Number(offset), Number(limit), q, hidden === '1'))
    })
    async function load(id: string) {
      const value = await history!.load(id).catch(() => undefined)
      if (!value) throw new HTTPException(404, { message: 'Conversation unavailable' })
      return value
    }
    app.get('/api/history/:id', async c => {
      const id = c.req.param('id')
      const { doc, directory, workspaceMissing } = await load(id)
      return c.json({ detail: doc.detail(id), directory, workspaceMissing })
    })
    app.post('/api/history/:id/resume', async c => {
      const input = await body(c)
      return once(c, input.idempotencyKey, 'resume', async id => {
        const instruction = command(input.instruction, token)
        const { doc, workspaceMissing } = await load(c.req.param('id'))
        const cli = cliFor(doc.provider)
        if (!cli || !store.overview().resources.enabled[doc.provider])
          throw new HTTPException(409, { message: 'CLI is disabled' })
        const cwd = workspaceMissing ? input.cwd : doc.directory
        if (typeof cwd !== 'string' || !await exists(cwd))
          throw new HTTPException(409, { message: 'Workspace missing. Choose an existing absolute directory.' })
        const directory = await realpath(cwd)
        assertWorkspaceAvailable(directory)
        const detail = doc.detail(id)
        if (cli.defaultModel) detail.task.model = cli.defaultModel
        cli.restore(detail, { cwd: directory, session: doc.session })
        store.restore(detail)
        await cli.steer(id, { instruction })
      })
    })
  }

  app.use('/api/*', async (c, next) => {
    if (c.req.method === 'GET') store.checkActivity()
    await next()
  })
  app.get('/api/overview', c => c.json(store.overview()))
  app.get('/api/graph', c => c.json(store.graph()))
  app.get('/api/executors/health', c => {
    c.header('Cache-Control', 'no-store')
    return c.json(store.executorHealth())
  })
  app.get('/api/digest', c => c.json(taskDigest(store.overview().tasks, store.executorHealth())))
  app.get('/api/search', c => {
    const query = c.req.query('q')?.trim() ?? ''
    if (!query) invalid('q is required')
    const rawLimit = c.req.query('limit') ?? '20'
    if (!/^\d{1,8}$/.test(rawLimit) || Number(rawLimit) < 1) invalid('limit must be a positive integer')
    const limit = Math.min(50, Number(rawLimit))
    return c.json(searchTasks(store.searchDetails(), query, limit))
  })
  app.get('/api/models', async c => {
    const provider = c.req.query('provider')
    if (!choice(providers, provider)) invalid('Invalid provider')
    if (!store.overview().resources.enabled[provider])
      throw new HTTPException(409, { message: 'Provider is disabled' })
    return c.json(await catalog(provider))
  })
  app.get('/api/logs', c => c.json(store.logSnapshot()))
  app.get('/api/tasks', c => {
    const { provider, status, archived = '0' } = c.req.query()
    if (!['0', '1'].includes(archived)) invalid('Invalid visibility')
    if (provider && !choice(providers, provider)) invalid('Unknown provider')
    if (status && !choice(statuses, status)) invalid('Unknown status')
    return c.json(store.tasks().filter(task => Boolean(task.archived) === (archived === '1') &&
      (!provider || task.provider === provider) && (!status || task.status === status)))
  })

  function detail(id: string) {
    const detail = store.detail(id)
    if (!detail) throw new HTTPException(404, { message: 'Task not found' })
    return detail
  }

  function executor(id: string) {
    const { task } = detail(id)
    const adapter = registry.resolve(task.executor)
    if (adapter?.provider !== task.executor) throw new HTTPException(409, { message: 'CLI is disabled' })
    track(id)
    return adapter
  }

  function workspace(task: TaskCardState) {
    const cwd = cwdFor(task)
    return cwd ? redact(cwd) : null
  }

  app.get('/api/tasks/:id', c => c.json(detail(c.req.param('id'))))
  app.get('/api/tasks/:id/report', c => {
    const snapshot = detail(c.req.param('id'))
    return c.json(taskReport(snapshot, workspace(snapshot.task)))
  })
  app.post('/api/tasks/:id/evidence', async c => {
    const input: unknown = await c.req.json().catch(() => null)
    const { task, diffs } = detail(c.req.param('id'))
    if (task.role === 'verifier' || !isTerminalStatus(task.status))
      throw new HTTPException(409, { message: 'Submit evidence on a finished worker task' })
    const result = validateEvidence(input, diffs.map(diff => diff.filePath), redact)
    recordVerification(task.id, result)
    flush()
    return c.json(result.validation, result.validation.passed ? 200 : 422)
  })
  app.get('/api/tasks/:id/brief', c => {
    const snapshot = detail(c.req.param('id'))
    return c.json(taskBrief(snapshot, workspace(snapshot.task)))
  })
  app.post('/api/tasks/:id/handoff', async c => {
    const input = await body(c)
    const parent = detail(c.req.param('id'))
    const requestedProvider = input.provider === undefined ? parent.task.provider : input.provider
    const fallbackProvider = input.fallbackProvider
    if (!choice(providers, requestedProvider)) invalid('Invalid provider')
    if (fallbackProvider !== undefined &&
        (!choice(providers, fallbackProvider) || fallbackProvider === requestedProvider))
      invalid('fallbackProvider must be a different known provider')
    const prompt = input.prompt === undefined ? undefined : command(input.prompt, token)
    return once(c, input.idempotencyKey, 'handoff', async taskId => {
      const { enabled } = store.overview().resources
      const target = enabled[requestedProvider] ? requestedProvider : fallbackProvider
      const adapter = target && enabled[target] && registry.resolve(target)
      if (!target || !adapter) throw new HTTPException(409, {
        message: fallbackProvider ? 'Provider and fallbackProvider are disabled' : 'Provider is disabled'
      })
      if (parent.task.worktree?.cleanup === 'removed') throw new WorktreeError('Worktree removed')
      const directory = await workingDirectory(cwdFor(parent.task))
      assertWorkspaceAvailable(directory)
      const brief = taskBrief(parent, workspace(parent.task))
      await adapter.dispatch({
        provider: target,
        routedFrom: target === requestedProvider ? undefined : requestedProvider,
        taskType: parent.task.taskType,
        prompt: buildHandoffPrompt(parent, brief, prompt, redact),
        taskId,
        parentTaskId: parent.task.id,
        cwd: directory,
        source: 'handoff'
      })
    })
  })
  app.get('/api/tasks/:id/wait', async c => {
    const values = c.req.queries('timeoutMs') ?? ['30000']
    const timeout = values[0]!
    if (values.length !== 1 || !/^\d+$/.test(timeout) || Number(timeout) < 1 || Number(timeout) > 600000)
      invalid('timeoutMs must be an integer between 1 and 600000')
    const { task } = detail(c.req.param('id'))
    const result = await waitForTask(store, task, Number(timeout), c.req.raw.signal)
    return result ? c.json(result) : c.body(null, 204)
  })
  app.post('/api/tasks/dispatch', async c => {
    const input = await body(c)
    const { provider, fallbackProvider, taskType, prompt, cwd, model, jobCardPath, parentTaskId, role, worktree } = input
    if (worktree !== undefined && typeof worktree !== 'boolean') invalid('worktree must be a boolean')
    if (!choice(providers, provider) || !choice(taskTypes, taskType)) invalid('Invalid provider or task type')
    const taskRole = roleValue(role)
    const title = dispatchTitle(input.title)
    if (fallbackProvider !== undefined && (!choice(providers, fallbackProvider) || fallbackProvider === provider))
      invalid('fallbackProvider must be a different known provider')
    if (parentTaskId !== undefined && (typeof parentTaskId !== 'string' || !store.detail(parentTaskId)))
      invalid('parentTaskId must identify an existing task')
    const worker = taskRole === 'verifier' && parentTaskId ? detail(parentTaskId).task : undefined
    if (worker?.provider === provider) invalid('Verifier must use a different provider from its parent')
    if (taskRole === 'verifier' && worktree) invalid('A read-only verifier cannot create a worktree')
    if (model !== undefined && !isModelId(model, redact)) invalid('Invalid model identifier')
    const source = identifier(input.source, 'source')
    // The job card may be on the dispatcher's machine. Never resolve or open it here.
    if (jobCardPath !== undefined && (typeof jobCardPath !== 'string' || jobCardPath.length > 4096 ||
        !isAbsolute(jobCardPath) || /\p{Cc}/u.test(jobCardPath) || redact(jobCardPath) !== jobCardPath))
      invalid('jobCardPath must be an absolute path of at most 4096 characters')
    return once(c, input.idempotencyKey, 'dispatch', async taskId => {
      const dependsOn = dependencies(input.dependsOn, taskId)
      if (worktree && cwd === undefined) invalid('worktree requires cwd')
      const directory = await workingDirectory(cwd)
      const { enabled } = store.overview().resources
      const target = enabled[provider] ? provider : fallbackProvider
      if (worker && target === worker.provider) invalid('Verifier must use a different provider from its parent')
      const adapter = target && enabled[target] && registry.resolve(target)
      if (!target || !adapter) throw new HTTPException(409, {
        message: fallbackProvider ? 'Provider and fallbackProvider are disabled' : 'Provider is disabled'
      })
      const selected = model ?? (adapter.provider === 'mock' ? (await catalog(target)).defaultModel : undefined)
      let text: string
      const instruction = taskRole && typeof prompt === 'string' ? withoutRoleTemplate(prompt, taskRole) : prompt
      if (instruction === undefined || instruction === null || (typeof instruction === 'string' && !instruction.trim())) {
        if (taskRole === undefined) invalid('Enter 1–2000 characters')
        text = ''
      } else {
        text = command(instruction, token)
      }
      assertWorkspaceAvailable(directory)
      const tree = worktree ? await planWorktree(directory!, taskId, childEnvironment(env), redact) : undefined
      const blockedBy = dependsOn.filter(id => store.detail(id)?.task.status !== 'completed')
      await adapter.dispatch({
        provider: target, routedFrom: target === provider ? undefined : provider,
        taskType, model: selected, title: title ?? deriveTitle(text, taskRole), explicitTitle: title ? true : undefined,
        prompt: applyRoleTemplate(text, taskRole),
        evidencePackage: worker && detail(worker.id).verification?.evidencePackage,
        taskId, parentTaskId, dependsOn, blockedBy, cwd: directory, source, jobCardPath,
        role: taskRole ?? null, worktree: tree
      })
    })
  })
  app.post('/api/tasks/:id/worktree', async c => {
    const { action, confirm } = await body(c)
    if (action !== 'check' && action !== 'cleanup') invalid('Unknown worktree action')
    if (action === 'cleanup' && confirm !== true) invalid('Confirm worktree cleanup')
    const { task } = detail(c.req.param('id'))
    const tree = task.worktree
    if (!tree || tree.cleanup === 'removed' || !isTerminalStatus(task.status) || task.pending.length ||
        (action === 'cleanup' && (task.status !== 'completed' || tree.cleanup !== 'clean')))
      throw new WorktreeError('Worktree action unavailable. Check the completed worktree first.')
    assertWorkspaceAvailable(tree.path)
    if (action === 'cleanup' && store.tasks().some(other => {
      if (other.id === task.id || ['completed', 'failed', 'stopped'].includes(other.status)) return false
      const cwd = cwdFor(other)
      return cwd === tree.path || cwd?.startsWith(tree.path + '/')
    })) throw new WorktreeError('Another task is using this worktree')
    reserved.add(tree.path)
    try {
      await executor(task.id).worktree(task.id, action === 'check' ? { action } : { action, confirm: true })
      return c.json(detail(task.id).task)
    } finally {
      reserved.delete(tree.path)
    }
  })
  app.post('/api/tasks/:id/action', async c => {
    const { action, reviewTurn } = await body(c)
    if (!choice(actions, action)) invalid('Unknown action')
    const id = c.req.param('id')
    if (reviewTurn !== undefined && ((action !== 'approve' && action !== 'reject') ||
        typeof reviewTurn !== 'number' || !Number.isSafeInteger(reviewTurn) || reviewTurn < 1))
      invalid('Invalid review turn')
    const perform = async () => {
      const { task } = detail(id)
      if ((reviewTurn !== undefined && task.turn.index !== reviewTurn) || !availableActions(task).includes(action))
        throw new HTTPException(409, { message: 'Action unavailable in this state' })
      assertWorkspaceAvailable(task.worktree?.path ?? cwdFor(task))
      await executor(id)[action](id)
    }
    if (reviewTurn === undefined) await perform()
    else {
      if (detail(id).task.turn.index !== reviewTurn)
        throw new HTTPException(409, { message: 'Review has changed' })
      const result = await submit(`review:${id}|${reviewTurn}:${action}`, id, perform)
      if (result.deduplicated) return c.json({ ...detail(id).task, deduplicated: true })
    }
    flush()
    return c.json(detail(id).task)
  })
  app.post('/api/tasks/:id/steer', async c => {
    const input = await body(c)
    return once(c, input.idempotencyKey, 'steer', async id => {
      const { instruction, cancel } = input
      const { task } = detail(id)
      assertWorkspaceAvailable(task.worktree?.path ?? cwdFor(task))
      if (task.worktree?.cleanup === 'removed') throw new WorktreeError('Worktree removed')
      const adapter = executor(task.id)
      if (cancel !== undefined) {
        if (instruction !== undefined || !Array.isArray(cancel) || !cancel.length ||
            !cancel.every(id => typeof id === 'string')) invalid('Expected pending instruction IDs')
        if (!cancel.every(id => task.pending.some(item => item.id === id)))
          throw new HTTPException(409, { message: 'Instruction is no longer queued' })
        await adapter.steer(task.id, { cancel })
      } else {
        const text = command(instruction, token)
        if (task.pending.reduce((n, item) => n + item.instruction.length + 1, text.length) > 2000)
          invalid('Merged prompt exceeds 2000 characters')
        if (!store.overview().resources.enabled[task.provider])
          throw new HTTPException(409, { message: 'Provider is disabled' })
        await adapter.steer(task.id, { instruction: text })
      }
    })
  })
  app.post('/api/settings', async c => {
    const config = settings(await body(c), configured)
    configure(config)
    return c.json(store.overview())
  })

  app.get('/api/events', c => {
    const values = c.req.queries('since')
    const since = values?.[0]
    if (!since || values.length !== 1 || !isEventCursor(since)) invalid('Expected one since cursor (UUID:sequence)')
    c.header('Cache-Control', 'no-store')
    return c.json(store.eventsSince(since))
  })

  app.get('/api/events/stream', c => {
    // EventSource uses the query only at bootstrap. Its native reconnect header wins.
    let cursor = c.req.header('Last-Event-ID') || c.req.query('since') || store.cursor
    c.header('X-Accel-Buffering', 'no')
    return streamSSE(c, async stream => {
      let wake: (() => void) | undefined
      const unsubscribe = store.subscribe(() => wake?.())
      stream.onAbort(() => wake?.())
      try {
        await stream.write(': connected\n\n')
        while (!stream.aborted) {
          const event = store.next(cursor)
          if (event === null) {
            await stream.writeSSE({ event: 'reset', data: '{}' })
            break
          }
          if (!event) {
            await new Promise<void>(resolve => { wake = resolve })
            wake = undefined
            continue
          }
          await stream.writeSSE({ id: event.id, event: event.type, data: JSON.stringify(event) })
          cursor = event.id
        }
      } finally {
        unsubscribe()
      }
    })
  })

  return { app, store, tick, shutdown }
}
