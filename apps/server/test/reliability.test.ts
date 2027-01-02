import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Overview, TaskCommandResult, TaskDigest, TaskReport } from '@relaydock/protocol'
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

test('parentTaskId survives restart and retries cannot create a sibling or change the parent', async t => {
  const f = await fixture(t)
  const parent: TaskCommandResult = await (await f.dispatch()).json()
  assert.equal(parent.parentTaskId, null)
  const input = { provider: 'mock', taskType: 'review', prompt: 'Review', idempotencyKey: 'child' }
  const count = f.hub.store.tasks().length
  const response = await f.post('dispatch', { ...input, parentTaskId: parent.id })
  assert.equal(response.status, 201)
  const child: TaskCommandResult = await response.json()
  assert.equal(child.parentTaskId, parent.id)
  async function check() {
    const { app, store } = f.hub
    const cursor = store.cursor
    const retry = await f.post('dispatch', { ...input, parentTaskId: 't_106' })
    assert.equal(retry.status, 200)
    assert.deepEqual(await retry.json(), { ...store.detail(child.id)!.task, deduplicated: true })
    assert.equal(store.cursor, cursor)
    const overview: Overview = await (await app.request('/api/overview')).json()
    assert.equal(overview.tasks.length, count + 1)
    for (const { id, parentTaskId } of [parent, child]) {
      assert.equal(overview.tasks.find(task => task.id === id)?.parentTaskId, parentTaskId)
      for (const kind of ['report', 'brief']) {
        const result = await app.request('/api/tasks/' + id + '/' + kind)
        assert.equal((await result.json()).parentTaskId, parentTaskId)
      }
    }
  }
  await check()
  f.restart()
  await check()
})

test('legacy snapshots without parentTaskId restore as roots', async t => {
  const f = await fixture(t)
  const { id } = await (await f.dispatch()).json()
  const path = join(f.directory, id + '.json')
  const legacy = JSON.parse(await readFile(path, 'utf8'))
  delete legacy.detail.task.parentTaskId
  await writeFile(path, JSON.stringify(legacy))
  f.restart()
  assert.equal(f.hub.store.overview().tasks.find(task => task.id === id)?.parentTaskId, null)
  for (const kind of ['report', 'brief']) {
    const result = await f.hub.app.request('/api/tasks/' + id + '/' + kind)
    assert.equal((await result.json()).parentTaskId, null)
  }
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

test('private, rotating snapshots recover the newest valid generation and repair the primary', async t => {
  const f = await fixture(t)
  const { id } = await (await f.dispatch('example')).json()
  const path = join(f.directory, id + '.json')
  for (const instruction of ['first', 'second', 'third'])
    await f.post(id + '/steer', { instruction, idempotencyKey: instruction })
  const files = await readdir(f.directory)
  assert.deepEqual(files.sort(), [id + '.json', id + '.json.bak', id + '.json.bak.1'])
  for (const name of files) assert.equal((await stat(join(f.directory, name))).mode & 0o777, 0o600)
  const warnings: string[] = []
  t.mock.method(console, 'warn', (message: string) => warnings.push(message))
  await writeFile(path, '{"private prompt":')
  f.restart()
  assert.equal(f.hub.store.detail(id)?.task.pending.length, 2)
  assert.equal(JSON.parse(await readFile(path, 'utf8')).detail.task.pending.length, 2)
  assert.match(warnings[0]!, /Recovered .*\.json from .*\.json\.bak /)
  assert.doesNotMatch(warnings[0]!, /private prompt/)
  assert.equal((await f.dispatch('example')).status, 200)
  await rm(path)
  await writeFile(path + '.bak', '{"version":2,"detail":{}}')
  f.restart()
  assert.equal(f.hub.store.detail(id)?.task.pending.length, 1)
  assert.match(warnings[1]!, /\.bak\.1 /)
})

test('active work is durably interrupted once, while operator stops remain distinct', async t => {
  const f = await fixture(t)
  const { id } = await (await f.dispatch('crash')).json()
  f.hub.tick()
  assert.equal(f.hub.store.detail(id)?.task.status, 'running')
  f.restart()
  const detail = () => f.hub.store.detail(id)!
  const { task, steps, tools } = detail()
  assert.equal(task.status, 'stopped')
  assert.deepEqual(task.interrupted, { reason: 'server_restart', at: task.updatedAt })
  assert.equal(task.turn.finishedAt, task.updatedAt)
  assert.equal(steps[0]?.status, 'failed')
  assert.equal(tools[0]?.status, 'error')
  f.restart()
  assert.deepEqual(detail().task.interrupted, task.interrupted)
  const report: TaskReport = await (await f.hub.app.request('/api/tasks/' + id + '/report')).json()
  assert.deepEqual(report.interrupted, task.interrupted)
  assert.equal(report.checks.find(check => check.id === 'not_interrupted')?.passed, false)
  await f.post(id + '/steer', { instruction: 'resume' })
  f.hub.tick()
  assert.equal(detail().task.status, 'running')
  assert.equal(detail().task.interrupted, undefined)
  await f.post(id + '/action', { action: 'stop' })
  f.restart()
  assert.equal(detail().task.status, 'stopped')
  assert.equal(detail().task.interrupted, undefined)
})

test('digest counts visible tasks once and returns compact Unicode-safe attention items', async t => {
  const f = await fixture(t)
  const digest = async (): Promise<TaskDigest> => (await f.hub.app.request('/api/digest')).json()
  const initial = await digest()
  assert.deepEqual(initial.counts, {
    queued: 1, running: 1, streaming: 1, building: 1, needs_review: 1, completed: 1, stopped: 0, failed: 0
  })
  assert.deepEqual(initial.attention.map(item => item.reason), ['needs_review'])
  const review = initial.attention[0]!
  await f.post(review.id + '/action', { action: 'reject' })
  const { id } = await (await f.post('dispatch', {
    prompt: '📋'.repeat(100), source: 'fixture', provider: 'opencode', taskType: 'general'
  })).json()
  f.hub.tick()
  f.restart()
  const failed = f.hub.store.tasks().find(task => task.status === 'completed')!
  f.hub.store.append({ type: 'task.state', ts: failed.updatedAt,
    payload: { ...failed, status: 'failed', turn: { ...failed.turn, status: 'failed' } } })
  const { counts, attention } = await digest()
  assert.equal(counts.failed, 1)
  assert.equal(counts.stopped, 2)
  assert.equal(attention.length, 2)
  assert.equal(attention.find(item => item.id === failed.id)?.reason, 'failed')
  assert.ok(!attention.some(item => item.id === review.id))
  assert.deepEqual(attention.find(item => item.id === id), {
    id, status: 'stopped', provider: 'opencode', source: 'fixture', title: '📋'.repeat(79) + '…',
    updatedAt: f.hub.store.detail(id)!.task.updatedAt, reason: 'interrupted'
  })
  for (const item of attention) {
    await f.hub.app.request('/api/visibility', {
      method: 'POST', body: JSON.stringify({ scope: 'tasks', action: 'hide', id: item.id })
    })
  }
  assert.deepEqual((await digest()).attention, [])
  assert.equal((await digest()).counts.failed, 0)
})

test('only task activity clears silence warnings, with edge-triggered SSE and consistent reads', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { app, store } = createApp(undefined, { RELAYDOCK_STUCK_THRESHOLD_MS: '500' })
  const task = store.tasks().find(item => item.status === 'running')!
  const { id, updatedAt } = task
  const get = async (path: string) => (await app.request('/api/' + path)).json()
  const state = () => store.detail(id)!.task
  t.mock.timers.tick(500)
  store.checkActivity()
  assert.equal(state().suspectedStuck, false)
  const ts = new Date().toISOString()
  store.append({ type: 'metrics.snapshot', ts, payload: store.overview().resources })
  store.visibilityChanged([id])
  t.mock.timers.tick(1)
  const events: boolean[] = []
  store.subscribe(event => {
    if (event.type === 'task.state' && event.payload.id === id) events.push(event.payload.suspectedStuck)
  })
  const digest: TaskDigest = await get('digest')
  const warnings = digest.attention.filter(item => item.reason === 'suspected_stuck')
  assert.deepEqual(warnings.map(item => item.status).sort(), ['building', 'running', 'streaming'])
  assert.ok(warnings.every(item => item.suspectedStuck))
  const notStuck = async () => {
    const report: TaskReport = await get('tasks/' + id + '/report')
    return report.checks.find(check => check.id === 'not_stuck')?.passed
  }
  assert.equal(await notStuck(), false)
  assert.equal(digest.counts.running, 1)
  for (const card of [
    (await get('overview')).tasks.find((task: { id: string }) => task.id === id),
    (await get('tasks/' + id)).task, await get('tasks/' + id + '/report')
  ]) {
    assert.equal(card.suspectedStuck, true)
    assert.equal(card.status, 'running')
    assert.equal(card.updatedAt, updatedAt)
  }
  assert.deepEqual(events, [true])
  store.append({ type: 'task.log', ts, taskId: id, turnIndex: 1, line: 'progress', stream: 'stdout' })
  assert.equal(state().suspectedStuck, false)
  assert.equal(await notStuck(), true)
  assert.deepEqual(events, [true, false])
  t.mock.timers.tick(500)
  store.checkActivity()
  assert.equal(state().suspectedStuck, false)
  t.mock.timers.tick(1)
  store.checkActivity()
  assert.equal(state().suspectedStuck, true)
  store.append({ type: 'task.state', ts, payload: { ...state(), paused: true } })
  assert.equal(await notStuck(), null)
  t.mock.timers.tick(1000)
  store.checkActivity()
  assert.equal(state().suspectedStuck, false)
  assert.deepEqual(events, [true, false, true, false])
  const next: TaskDigest = await get('digest')
  assert.ok(!next.attention.some(item => item.id === id))
})

test('observed turns count local starts, excluding previews, merged prompts, pauses and cancellations', async t => {
  const f = await fixture(t)
  const { id } = await (await f.dispatch('turns')).json()
  const card = () => f.hub.store.detail(id)!.task
  assert.equal(card().observedTurns, 0)
  f.hub.tick()
  assert.equal(card().observedTurns, 1)
  for (const action of ['pause', 'resume']) await f.post(id + '/action', { action })
  for (const instruction of ['one', 'two']) await f.post(id + '/steer', { instruction })
  assert.equal(card().observedTurns, 1)
  assert.equal(card().pending.length, 2)
  for (let n = 0; n < 12; n++) f.hub.tick()
  assert.equal(card().observedTurns, 2)
  assert.equal(card().turn.prompt, 'one\ntwo')
  f.restart()
  assert.equal(card().observedTurns, 2)
  const path = join(f.directory, id + '.json')
  const legacy = JSON.parse(await readFile(path, 'utf8'))
  delete legacy.detail.task.observedTurns
  await writeFile(path, JSON.stringify(legacy))
  f.restart()
  assert.equal(card().observedTurns, 2)
  const queued = await (await f.dispatch()).json()
  const stopped = await f.post(queued.id + '/action', { action: 'stop' })
  assert.equal((await stopped.json()).observedTurns, 0)
})

test('all copies invalid stops startup without exposing snapshot contents or overwriting them', async t => {
  const f = await fixture(t)
  const { id } = await (await f.dispatch('corrupt')).json()
  const path = join(f.directory, id + '.json')
  const invalid = 'private prompt'
  await writeFile(path, invalid)
  await writeFile(path + '.bak', invalid)
  assert.throws(f.restart, { message: 'No valid snapshot or backup for ' + id + '.json' })
  assert.equal(await readFile(path, 'utf8'), invalid)
})
