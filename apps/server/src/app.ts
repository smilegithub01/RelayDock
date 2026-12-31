import { randomUUID, timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import { streamSSE } from 'hono/streaming'
import { actions, availableActions, providers, statuses, taskTypes } from '@relaydock/protocol'
import type { AgentProvider, HubSettings } from '@relaydock/protocol'
import { AdapterRegistry } from './adapter.js'
import { CodexAdapter } from './CodexAdapter.js'
import { MockAdapter } from './MockAdapter.js'
import { EventStore } from './store.js'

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

function command(value: unknown, token?: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2000) invalid('Enter 1–2000 characters')
  if (token && value.includes(token)) invalid('Remove the access token from the instruction')
  return value.trim()
}

function settings(input: Record<string, unknown>): HubSettings {
  const { enabled, maxSlots, sessionBudgetUsd } = input
  if (!record(enabled) || !providers.every(key => typeof enabled[key] === 'boolean') ||
      Object.keys(enabled).length !== providers.length) invalid('Invalid provider switches')
  if (typeof maxSlots !== 'number' || !Number.isInteger(maxSlots) || maxSlots < 1 || maxSlots > 32)
    invalid('Slots must be between 1 and 32')
  if (typeof sessionBudgetUsd !== 'number' || !(sessionBudgetUsd > 0 && sessionBudgetUsd <= 100000))
    invalid('Invalid session budget')
  return { enabled: enabled as Record<AgentProvider, boolean>, maxSlots, sessionBudgetUsd }
}

export function createApp(capacity?: number, env: NodeJS.ProcessEnv = process.env) {
  const app = new Hono()
  const store = new EventStore(capacity)
  const registry = new AdapterRegistry()
  const codex = env.RELAYDOCK_CODEX === '1' ? new CodexAdapter(env) : undefined
  if (codex) registry.register(codex, event => store.append(event))
  const mock = new MockAdapter(() => codex?.activeSlots ?? 0)
  registry.register(mock, event => {
    if (codex && event.type === 'metrics.snapshot') codex.updateResources(event.payload)
    else store.append(event)
  })
  mock.seed()

  const token = env.RELAYDOCK_TOKEN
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
  app.onError((err, c) => err instanceof HTTPException ?
    c.json({ error: err.message }, err.status) : c.json({ error: 'Internal error' }, 500))

  app.get('/api/overview', c => c.json(store.overview()))
  app.get('/api/logs', c => c.json(store.logSnapshot()))
  app.get('/api/tasks', c => {
    const { provider, status } = c.req.query()
    if (provider && !choice(providers, provider)) invalid('Unknown provider')
    if (status && !choice(statuses, status)) invalid('Unknown status')
    return c.json(store.overview().tasks.filter(task =>
      (!provider || task.provider === provider) && (!status || task.status === status)))
  })

  function detail(id: string) {
    const detail = store.detail(id)
    if (!detail) throw new HTTPException(404, { message: 'Task not found' })
    return detail
  }

  app.get('/api/tasks/:id', c => c.json(detail(c.req.param('id'))))
  app.post('/api/tasks/dispatch', async c => {
    const { provider, taskType, prompt } = await body(c)
    if (!choice(providers, provider) || !choice(taskTypes, taskType)) invalid('Invalid provider or task type')
    if (!store.overview().resources.providerQuotas[provider].online)
      throw new HTTPException(409, { message: 'Provider is disabled' })
    const taskId = `t_${randomUUID()}`
    await registry.resolve(provider).dispatch({ provider, taskType, prompt: command(prompt, token), taskId })
    return c.json(detail(taskId).task, 201)
  })
  app.post('/api/tasks/:id/action', async c => {
    const { action } = await body(c)
    if (!choice(actions, action)) invalid('Unknown action')
    const { task } = detail(c.req.param('id'))
    if (!availableActions(task).includes(action))
      throw new HTTPException(409, { message: 'Action unavailable in this state' })
    await registry.resolve(task.executor)[action](task.id)
    return c.json(detail(task.id).task)
  })
  app.post('/api/tasks/:id/steer', async c => {
    const instruction = command((await body(c)).instruction, token)
    const { task } = detail(c.req.param('id'))
    if (!availableActions(task).length) throw new HTTPException(409, { message: 'Task already closed' })
    const { global, providerQuotas } = store.overview().resources
    if (task.status === 'needs_review' && (global.activeSlots >= global.maxSlots || !providerQuotas[task.provider].online))
      throw new HTTPException(409, { message: 'No slot available for revision' })
    await registry.resolve(task.executor).steer(task.id, instruction)
    return c.json(detail(task.id).task)
  })
  app.post('/api/settings', async c => {
    const config = settings(await body(c))
    codex?.configure(config)
    mock.configure(config)
    return c.json(store.overview())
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

  return { app, store, tick: () => mock.tick(), shutdown: () => codex?.shutdown() }
}
