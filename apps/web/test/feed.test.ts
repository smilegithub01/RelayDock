import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createApp } from '../../server/src/app.js'
import { batchMs, connect } from '../src/feed.js'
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
