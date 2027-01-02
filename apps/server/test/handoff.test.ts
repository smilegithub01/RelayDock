import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TaskBrief, TaskCardState, TaskReport } from '@relaydock/protocol'
import { createApp } from '../src/app.js'

function setup(env: NodeJS.ProcessEnv = {}) {
  const hub = createApp(undefined, env)
  const request = (path: string, data?: unknown) => hub.app.request('/api/' + path,
    data === undefined ? {} : { method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } })
  return { hub, request }
}

test('handoff creates one child from a bounded brief and retries idempotently', async () => {
  const { hub, request } = setup()
  const parent = hub.store.tasks().find(task => task.provider === 'codex')!
  const before = hub.store.tasks().length
  hub.store.append({ type: 'task.reply', ts: parent.updatedAt, taskId: parent.id,
    payload: { kind: 'reply', turnIndex: parent.turn.index, id: 'handoff-long', text: 'reply '.repeat(400) } })
  const input = { prompt: '先运行剩余检查', idempotencyKey: 'handoff/test-1' }
  const response = await request(`tasks/${parent.id}/handoff`, input)
  assert.equal(response.status, 201)
  const child: TaskCardState = await response.json()
  assert.equal(child.parentTaskId, parent.id)
  assert.equal(child.source, 'handoff')
  assert.equal(child.provider, parent.provider)
  assert.match(child.title, /父任务 brief 摘录/)
  assert.match(child.title, /Generate API reference/)
  assert.match(child.title, /docs\/api\.md/)
  assert.match(child.title, /追加指令：先运行剩余检查/)
  assert.match(child.title, /已截断/)
  assert.ok(child.title.length <= 2000)
  assert.equal(hub.store.tasks().length, before + 1)

  const retry = await request(`tasks/${parent.id}/handoff`, { ...input, provider: 'opencode' })
  assert.equal(retry.status, 200)
  const duplicate: TaskCardState & { deduplicated?: true } = await retry.json()
  assert.equal(duplicate.id, child.id)
  assert.equal(duplicate.deduplicated, true)
  assert.equal(hub.store.tasks().length, before + 1)
})

test('handoff rejects an unknown parent and disabled providers without creating a task', async () => {
  const { hub, request } = setup()
  const before = hub.store.tasks().length
  assert.equal((await request('tasks/missing/handoff', {})).status, 404)

  const parent = hub.store.tasks().find(task => task.provider === 'codex')!
  const enabled = Object.fromEntries(Object.keys(hub.store.overview().resources.enabled)
    .map(provider => [provider, provider !== 'codex' && provider !== 'opencode']))
  assert.equal((await request('settings', { enabled, maxSlots: 6 })).status, 200)
  const disabled = await request(`tasks/${parent.id}/handoff`, { idempotencyKey: 'handoff/disabled' })
  assert.equal(disabled.status, 409)
  assert.equal(hub.store.tasks().length, before)
})

test('handoff follows the dispatch fallback route once', async () => {
  const { hub, request } = setup()
  const parent = hub.store.tasks().find(task => task.provider === 'codex')!
  const enabled = Object.fromEntries(Object.keys(hub.store.overview().resources.enabled)
    .map(provider => [provider, provider !== 'codex']))
  assert.equal((await request('settings', { enabled, maxSlots: 6 })).status, 200)
  const response = await request(`tasks/${parent.id}/handoff`, {
    fallbackProvider: 'opencode', idempotencyKey: 'handoff/fallback'
  })
  assert.equal(response.status, 201)
  const child: TaskCardState = await response.json()
  assert.equal(child.provider, 'opencode')
  assert.equal(child.routedFrom, 'codex')
  assert.equal(child.parentTaskId, parent.id)
})

test('handoff prompt redacts private paths and token-like values', async () => {
  const { hub, request } = setup({ RELAYDOCK_API_KEY: 'handoff-secret' })
  const dispatched = await request('tasks/dispatch', {
    provider: 'mock', taskType: 'coding', prompt: '/home/john/private.txt api_key=handoff-secret'
  })
  const parent: TaskCardState = await dispatched.json()
  const response = await request(`tasks/${parent.id}/handoff`, { idempotencyKey: 'handoff/redact' })
  const child: TaskCardState = await response.json()
  assert.doesNotMatch(child.title, /\/home\/john\/private\.txt/)
  assert.doesNotMatch(child.title, /handoff-secret/)
  assert.match(child.title, /\[private path\]/)
  assert.ok(hub.store.detail(child.id))
})

test('handoffSuggested is true only for Codex at 65 observed turns', async () => {
  const { hub } = setup()
  const codex = hub.store.tasks().find(task => task.provider === 'codex')!
  const other = hub.store.tasks().find(task => task.provider === 'opencode')!
  const setTurns = (task: TaskCardState, observedTurns: number) => {
    hub.store.append({ type: 'task.state', ts: task.updatedAt,
      payload: { ...hub.store.detail(task.id)!.task, observedTurns } })
  }
  const read = async (id: string) => {
    const report: TaskReport = await (await hub.app.request(`/api/tasks/${id}/report`)).json()
    const brief: TaskBrief = await (await hub.app.request(`/api/tasks/${id}/brief`)).json()
    return { report, brief }
  }
  setTurns(codex, 64)
  assert.equal((await read(codex.id)).report.handoffSuggested, false)
  assert.equal((await read(codex.id)).brief.handoffSuggested, false)
  setTurns(codex, 65)
  assert.equal((await read(codex.id)).report.handoffSuggested, true)
  assert.equal((await read(codex.id)).brief.handoffSuggested, true)
  setTurns(other, 65)
  assert.equal((await read(other.id)).report.handoffSuggested, false)
  assert.equal((await read(other.id)).brief.handoffSuggested, false)
})
