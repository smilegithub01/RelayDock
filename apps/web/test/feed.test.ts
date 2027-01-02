import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createApp } from '../../server/src/app.js'
import { batchMs, connect, mergeBatch, mergeSnapshot, pollMs, silenceMs } from '../src/feed.js'
import type { Feed } from '../src/feed.js'

class Stream extends EventTarget {
  static current: Stream
  static CLOSED = 2
  onopen?: () => void
  onerror?: () => void
  readyState = 1
  closed = false
  constructor(readonly url: string) {
    super()
    Stream.current = this
  }
  close() { this.closed = true }
}

test('batch a burst once, then reload overview and the selected detail on reset', async t => {
  const { app, store, tick } = createApp(undefined, {})
  const paths: string[] = []
  const frames: Feed[] = []
  const task = store.overview().tasks.find(task => task.status === 'running')!
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    paths.push(path)
    return app.request(path)
  })
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: Stream })
  const close = connect('tasks/' + task.id, feed => frames.push(feed), () => {})
  t.after(() => { close(); Reflect.deleteProperty(globalThis, 'EventSource') })
  await delay(10)
  assert.equal(frames.length, 1)
  assert.ok(batchMs >= 100 && batchMs <= 250)
  const first = Stream.current
  const start = store.cursor
  for (let i = 0; i < 10; i++) tick()
  let event = store.next(start)
  while (event) {
    first.dispatchEvent(new MessageEvent(event.type, { data: JSON.stringify(event) }))
    event = store.next(event.id)
  }
  assert.equal(frames.length, 1)
  await delay(batchMs + 30)
  assert.equal(frames.length, 2)
  assert.deepEqual(frames[1]?.detail, store.detail(task.id))
  tick()
  first.dispatchEvent(new Event('reset'))
  await delay(10)
  assert.equal(first.closed, true)
  assert.notEqual(Stream.current, first)
  assert.deepEqual(paths, ['/api/overview', '/api/tasks/' + task.id, '/api/overview', '/api/tasks/' + task.id])
  assert.deepEqual(frames[2]?.overview, store.overview())
  assert.deepEqual(frames[2]?.detail, store.detail(task.id))
})

test('overlapping snapshot and replay deliver each reply and tool once, including a lost tail on reset', async t => {
  const { app, store, tick } = createApp(32, {})
  const task = await (await app.request('/api/tasks/dispatch', { method: 'POST',
    body: JSON.stringify({ provider: 'mock', taskType: 'coding', prompt: 'Replay' }) })).json()
  const frames: Feed[] = []
  let overlap = true
  let first = store.cursor
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    if (path.includes('/tasks/') && overlap) {
      overlap = false
      tick()
    }
    return app.request(path)
  })
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: Stream })
  const close = connect('tasks/' + task.id, feed => frames.push(feed), () => {})
  t.after(() => { close(); Reflect.deleteProperty(globalThis, 'EventSource') })
  await t.waitFor(() => assert.equal(frames.length, 1))
  for (let i = 0; i < 9; i++) {
    tick()
    let event = store.next(first)
    while (event) {
      Stream.current.dispatchEvent(new MessageEvent(event.type, { data: JSON.stringify(event) }))
      first = event.id
      event = store.next(first)
    }
  }
  await t.waitFor(() => assert.ok(frames.length >= 2))
  assert.deepEqual(frames.at(-1)?.detail, store.detail(task.id))
  const partial = frames.at(-1)?.detail?.blocks?.at(-1)
  assert.equal(partial?.kind, 'reply')
  for (let i = 0; i < 8; i++) tick()
  assert.equal(store.next(first), null)
  Stream.current.dispatchEvent(new Event('reset'))
  await t.waitFor(() => assert.deepEqual(frames.at(-1)?.detail, store.detail(task.id)))
  assert.deepEqual(frames.at(-1)?.detail?.blocks?.map(b => b.kind), ['tool', 'tool', 'tool', 'reply'])
  assert.notDeepEqual(frames.at(-1)?.detail?.blocks?.at(-1), partial)
})

test('archive and undo via SSE survive live updates, cleanup only applies to confirmed completed IDs', async () => {
  const { app, store, tick } = createApp(undefined, {})
  let feed: Feed = { overview: store.overview() }
  const sync = () => {
    const events = []
    let event = store.next(feed.overview.cursor)
    while (event) { events.push(event); event = store.next(event.id) }
    feed = mergeBatch(feed, events)
    assert.deepEqual(feed.overview.tasks.map(t => t.id).sort(), store.overview().tasks.map(t => t.id).sort())
  }
  const post = (action: string, fields = {}) => app.request('/api/visibility', {
    method: 'POST', body: JSON.stringify({ scope: 'tasks', action, ...fields })
  })
  const id = feed.overview.tasks.find(t => t.status === 'running')!.id
  const hidden = await (await post('hide', { id })).json()
  tick()
  sync()
  assert.equal(feed.overview.tasks.length, 5)
  assert.equal((await (await app.request('/api/tasks?archived=1')).json())[0].id, id)
  assert.equal((await (await app.request('/api/tasks/' + id)).json()).task.archived, true)
  await post('undo', { operation: hidden.operation })
  sync()
  const preview = await (await post('preview')).json()
  assert.equal(preview.count, 1)
  assert.equal(store.overview().tasks.length, 6)
  const review = feed.overview.tasks.find(t => t.status === 'needs_review')!
  await app.request('/api/tasks/' + review.id + '/action', { method: 'POST', body: JSON.stringify({ action: 'approve' }) })
  assert.equal((await post('confirm', { fingerprint: preview.fingerprint })).status, 409)
  const updated = await (await post('preview')).json()
  assert.equal(updated.count, 2)
  const batch = await (await post('confirm', { fingerprint: updated.fingerprint })).json()
  sync()
  assert.equal(feed.overview.tasks.length, 4)
  assert.ok(feed.overview.tasks.every(t => t.status !== 'completed'))
  await post('undo', { operation: batch.operation })
  sync()
  assert.equal(feed.overview.tasks.length, 6)
})

test('detail commits ordered unique updates, replays gaps and recovers a silent or closed stream', async t => {
  const { app, store, tick } = createApp(undefined, {})
  const { id } = await (await app.request('/api/tasks/dispatch', {
    method: 'POST', body: JSON.stringify({ provider: 'mock', taskType: 'coding', prompt: 'Live' })
  })).json()
  const frames: Feed[] = []
  const states: string[] = []
  t.mock.method(globalThis, 'fetch', (path: string) => app.request(path))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: Stream })
  const close = connect('tasks/' + id, feed => frames.push(feed), state => states.push(state))
  t.after(() => { close(); Reflect.deleteProperty(globalThis, 'EventSource') })
  await new Promise(resolve => setImmediate(resolve))

  const cursor = () => frames.at(-1)!.overview.cursor
  const events = () => {
    const batch = []
    for (let next = store.next(cursor()); next; next = store.next(next.id)) batch.push(next)
    return batch
  }
  const send = (source: Stream, batch: ReturnType<typeof events>) => {
    for (const event of batch) source.dispatchEvent(new MessageEvent(event.type, { data: JSON.stringify(event) }))
  }
  const replay = (previous: Stream) => {
    assert.ok(previous.closed)
    const source = Stream.current
    assert.notEqual(source, previous)
    assert.equal(new URL(source.url, 'http://localhost').searchParams.get('since'), cursor())
    send(previous, events())
    send(source, events())
    t.mock.timers.tick(batchMs)
    assert.deepEqual(frames.at(-1)?.detail, store.detail(id))
    assert.equal(cursor(), store.cursor)
    return source
  }

  const first = Stream.current
  for (let i = 0; i < 9; i++) tick()
  const burst = events().reverse()
  send(first, [...burst, ...burst])
  t.mock.timers.tick(batchMs)
  assert.deepEqual(frames.at(-1)?.detail, store.detail(id))
  assert.ok(frames.at(-1)?.detail?.tools.length)
  const partial = frames.at(-1)?.detail?.blocks?.at(-1)
  assert.equal(partial?.kind, 'reply')

  tick()
  send(first, events().slice(1))
  t.mock.timers.tick(batchMs)
  const second = replay(first)
  assert.notDeepEqual(frames.at(-1)?.detail?.blocks?.at(-1), partial)
  send(second, burst)
  t.mock.timers.tick(batchMs)
  assert.deepEqual(frames.at(-1)?.detail, store.detail(id))
  assert.equal(cursor(), store.cursor)

  second.onopen!()
  tick()
  send(second, events())
  second.readyState = Stream.CLOSED
  second.onerror!()
  t.mock.timers.tick(2000)
  const third = replay(second)
  tick()
  t.mock.timers.tick(silenceMs)
  assert.equal(states.at(-1), 'Polling')
  send(third, events())
  t.mock.timers.tick(batchMs)
  assert.equal(states.at(-1), 'Live')
  assert.equal(frames.at(-1)?.detail?.task.status, 'needs_review')
  assert.equal(frames.at(-1)?.detail?.blocks?.filter(b => b.kind === 'reply').length, 1)
})

test('silent detail polling requests only deltas, then overlapping SSE resumes from the published cursor', async t => {
  const { app, store, tick } = createApp(undefined, {})
  const task = store.overview().tasks.find(item => item.status === 'running')!
  const frames: Feed[] = []
  const states: string[] = []
  const paths: string[] = []
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    paths.push(path)
    return app.request(path)
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: Stream })
  const close = connect('tasks/' + task.id, feed => frames.push(feed), state => states.push(state))
  t.after(() => { close(); Reflect.deleteProperty(globalThis, 'EventSource') })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(paths, ['/api/overview', '/api/tasks/' + task.id])

  const delta = () => '/api/events?since=' + encodeURIComponent(store.cursor)
  const start = delta()
  const before = store.cursor
  tick()
  t.mock.timers.tick(silenceMs)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(states.at(-1), 'Polling')
  assert.deepEqual(paths.slice(2), [start])
  assert.deepEqual(frames.at(-1)?.detail, store.detail(task.id))
  assert.deepEqual(frames.at(-1)?.overview, store.overview())

  t.mock.timers.tick(pollMs)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(paths.slice(2), [start, delta()])
  assert.equal(frames.length, 2)
  const polled = paths.length
  const event = store.next(before)
  assert.ok(event)
  Stream.current.dispatchEvent(new MessageEvent(event.type, { data: JSON.stringify(event) }))
  t.mock.timers.tick(batchMs)
  assert.equal(states.at(-1), 'Live')
  assert.equal(frames.length, 2)
  const cursor = store.cursor
  tick()
  for (let next = store.next(cursor); next; next = store.next(next.id))
    Stream.current.dispatchEvent(new MessageEvent(next.type, { data: JSON.stringify(next) }))
  t.mock.timers.tick(batchMs)
  assert.deepEqual(frames.at(-1)?.detail, store.detail(task.id))
  assert.deepEqual(frames.at(-1)?.overview, store.overview())
  t.mock.timers.tick(pollMs)
  assert.equal(paths.length, polled)
})

test('polling drains truncated pages from the last delivered event without skipping global logs', async t => {
  const { app, store } = createApp(undefined, {})
  const paths: string[] = []
  const frames: Feed[] = []
  t.mock.method(globalThis, 'fetch', (path: string) => {
    paths.push(path)
    return app.request(path)
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: Stream })
  const close = connect('logs', feed => frames.push(feed), () => {})
  t.after(() => { close(); Reflect.deleteProperty(globalThis, 'EventSource') })
  await new Promise(resolve => setImmediate(resolve))
  const start = store.cursor
  const taskId = store.tasks()[0]!.id
  const emit = (line: string) => store.append({ type: 'task.log', line, taskId, turnIndex: 1, stream: 'stdout', ts: new Date().toISOString() })
  for (let i = 0; i < 500; i++) emit(String(i))
  const boundary = store.cursor
  emit('last')
  t.mock.timers.tick(silenceMs)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(frames.at(-1)?.overview.cursor, boundary)
  t.mock.timers.tick(0)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(paths, ['/api/overview', '/api/logs', '/api/events?since=' + encodeURIComponent(start),
    '/api/events?since=' + encodeURIComponent(boundary)])
  assert.deepEqual(frames.at(-1)?.globalLogs, store.logSnapshot())
  assert.equal(frames.at(-1)?.overview.cursor, store.cursor)
})

test('polling reloads only the selected scope on reset, HTTP error or an incomplete delta', async t => {
  const { app, store, tick } = createApp(16, {})
  const task = store.tasks()[0]!
  const paths: string[] = []
  const frames: Feed[] = []
  let mode = 'reset'
  t.mock.method(globalThis, 'fetch', (path: string) => {
    paths.push(path)
    if (path.startsWith('/api/events?')) {
      if (mode === 'error') return new Response(null, { status: 503 })
      if (mode === 'gap') return Response.json({ events: [], cursor: store.cursor, truncated: false, reset: false })
    }
    return app.request(path)
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: Stream })
  const close = connect('tasks/' + task.id, feed => frames.push(feed), () => {})
  t.after(() => { close(); Reflect.deleteProperty(globalThis, 'EventSource') })
  await new Promise(resolve => setImmediate(resolve))
  for (mode of ['reset', 'error', 'gap', 'ok']) {
    paths.length = 0
    const cursor = store.cursor
    tick()
    if (mode === 'reset') {
      for (let n = 0; n < 5; n++) tick()
      assert.equal(store.next(cursor), null)
    }
    t.mock.timers.tick(mode === 'reset' ? silenceMs : pollMs)
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(paths, ['/api/events?since=' + encodeURIComponent(cursor),
      ...(mode === 'ok' ? [] : ['/api/overview', '/api/tasks/' + task.id])])
    assert.deepEqual(frames.at(-1)?.detail, store.detail(task.id))
    assert.deepEqual(frames.at(-1)?.overview, store.overview())
  }
})

test('snapshot polling never regresses a newer stream frame', () => {
  const { store, tick } = createApp(undefined, {})
  const task = store.overview().tasks[0]!
  const older: Feed = { overview: store.overview(), detail: store.detail(task.id) }
  tick()
  const current: Feed = { overview: store.overview(), detail: store.detail(task.id) }
  assert.equal(mergeSnapshot(current, older), current)
})

test('a reset after restart drops the old detail if the new hub no longer knows the task', async () => {
  const { app, store } = createApp(undefined, {})
  const { id } = await (await app.request('/api/tasks/dispatch', { method: 'POST',
    body: JSON.stringify({ provider: 'mock', taskType: 'general', prompt: 'Temporary' }) })).json()
  const previous: Feed = { overview: store.overview(), detail: store.detail(id) }
  const next: Feed = { overview: createApp(undefined, {}).store.overview(), missing: id }
  assert.deepEqual(mergeSnapshot(previous, next), next)
})
