import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { TaskCommandResult } from '@relaydock/protocol'
import { createApp } from '../src/app.js'

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'relaydock-state-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const start = () => createApp(undefined, { RELAYDOCK_DATA_DIR: directory })
  let hub = start()
  const post = (path: string, body: unknown) =>
    hub.app.request('/api/tasks/' + path, { method: 'POST', body: JSON.stringify(body) })
  const dispatch = (idempotencyKey?: string) => post('dispatch', {
    taskType: 'coding', provider: 'codex', prompt: 'Test', idempotencyKey, cwd: directory
  })
  return { directory, post, dispatch, get hub() { return hub }, restart() { hub = start() } }
}

test('concurrent dispatch and steer retries share a private persisted result scoped to the route', async t => {
  const f = await fixture(t)
  const size = f.hub.store.tasks().length
  const key = 'client/abc:1#retry'
  const responses = await Promise.all([f.dispatch(key), f.dispatch(key)])
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 201])
  const tasks: TaskCommandResult[] = await Promise.all(responses.map(r => r.json()))
  assert.equal(tasks[0]!.id, tasks[1]!.id)
  assert.equal(tasks.filter(task => task.deduplicated).length, 1)
  assert.equal(f.hub.store.tasks().length, size + 1)
  assert.ok(!JSON.stringify(tasks).includes(key))
  const { id } = tasks[0]!
  const steer = () => f.post(id + '/steer', { instruction: 'Continue', idempotencyKey: key })
  const queued = await Promise.all([steer(), steer()])
  assert.equal((await queued[1]!.json()).deduplicated, true)
  assert.equal(f.hub.store.detail(id)?.task.pending.length, 1)

  f.restart()
  const cursor = f.hub.store.cursor
  for (const response of [await f.dispatch(key), await steer()]) {
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ...f.hub.store.detail(id)!.task, deduplicated: true })
  }
  assert.equal(f.hub.store.cursor, cursor)
  assert.ok(!JSON.stringify(f.hub.store.detail(id)).includes(key))
  assert.notEqual((await (await f.dispatch('other')).json()).id, id)
  assert.equal(f.hub.store.tasks().length, size + 2)
})

test('keys expire 24 hours after acceptance, including across restarts', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const f = await fixture(t)
  const send = async () => (await f.dispatch('same')).json()
  const { id } = await send()
  t.mock.timers.tick(86400000 - 1)
  assert.equal((await send()).id, id)
  t.mock.timers.tick(1)
  const next = await send()
  assert.notEqual(next.id, id)
  f.restart()
  assert.equal((await send()).id, next.id)
  t.mock.timers.tick(86400000)
  f.restart()
  assert.notEqual((await send()).id, next.id)
})

test('invalid keys and rejected operations do not reserve keys or create events', async t => {
  const f = await fixture(t)
  const cursor = f.hub.store.cursor
  for (const idempotencyKey of [1, null, 'space here', '', '-unsafe', 'x'.repeat(65)]) {
    assert.equal((await f.post('dispatch', { taskType: 'coding', provider: 'mock', prompt: 'ok', idempotencyKey })).status, 400)
    assert.equal((await f.post('t_106/steer', { instruction: 'edit', idempotencyKey })).status, 400)
  }
  const idempotencyKey = 'x'.repeat(64)
  assert.equal((await f.post('t_106/steer', { cancel: ['missing'], idempotencyKey })).status, 409)
  assert.equal(f.hub.store.cursor, cursor)
  const result = await f.post('t_106/steer', { instruction: 'edit', idempotencyKey })
  assert.equal((await result.json()).pending.length, 1)
})
