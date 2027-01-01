import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createApp } from '../../server/src/app.js'
import { batchMs, connect, mergeBatch } from '../src/feed.js'
import type { Feed } from '../src/feed.js'

class Stream extends EventTarget {
  static current: Stream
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
