import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SearchResponse, TaskCardState } from '@relaydock/protocol'
import { createApp } from '../src/app.js'

function setup() {
  const hub = createApp(undefined, {})
  const request = (path: string, data?: unknown) => hub.app.request('/api/' + path,
    data ? { method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } } : {})
  return { ...hub, request }
}

test('global search matches title, reply, file path and metadata with AND semantics', async () => {
  const { request, store } = setup()
  const task = store.tasks().find(item => item.status === 'running')!
  const detail = store.detail(task.id)!
  const updatedAt = '2026-12-31T23:59:00.000Z'
  store.append({ type: 'task.state', ts: updatedAt, payload: {
    ...detail.task, title: 'Payment gateway migration', source: 'release-window', model: 'vendor/large',
    updatedAt
  } })
  store.append({ type: 'task.reply', ts: updatedAt, taskId: task.id,
    payload: { kind: 'reply', id: 'search-reply', turnIndex: 1, text: 'The migration is ready for review.' } })
  store.append({ type: 'task.diff', ts: updatedAt, taskId: task.id,
    payload: { filePath: 'src/billing/payment-gateway.ts', additions: 4, deletions: 1, patch: 'patch' } })

  const read = async (query: string) => await (await request('search?q=' + encodeURIComponent(query))).json() as SearchResponse
  const title = await read('PAYMENT')
  assert.ok(title.results.some(item => item.id === task.id && item.matchedFields.includes('title')))
  const reply = await read('ready review')
  assert.ok(reply.results.some(item => item.id === task.id && item.matchedFields.includes('reply')))
  const file = await read('billing gateway')
  assert.ok(file.results.some(item => item.id === task.id && item.matchedFields.includes('filePath')))
  const metadata = await read('release-window large')
  assert.ok(metadata.results.some(item => item.id === task.id && item.matchedFields.includes('source') && item.matchedFields.includes('model')))
  assert.equal((await read('payment absent')).results.length, 0)
})

test('global search validates q, caps limit, bounds excerpts and sorts by updatedAt', async () => {
  const { request, store } = setup()
  const tasks = store.tasks().slice(0, 2)
  const dates = ['2026-12-30T00:00:00.000Z', '2026-12-31T00:00:00.000Z']
  for (const [index, task] of tasks.entries()) {
    const detail = store.detail(task.id)!
    const updatedAt = dates[index]!
    const next: TaskCardState = { ...detail.task, title: 'bulk search task ' + index, updatedAt }
    store.append({ type: 'task.state', ts: updatedAt, payload: next })
    store.append({ type: 'task.reply', ts: updatedAt, taskId: task.id,
      payload: { kind: 'reply', id: 'long-' + index, turnIndex: 1, text: 'x'.repeat(500) + 'needle' + 'y'.repeat(500) } })
  }
  for (let index = 0; index < 50; index++) {
    await request('tasks/dispatch', { provider: 'mock', taskType: 'general', prompt: 'bulk search extra ' + index })
  }
  assert.equal((await request('search')).status, 400)
  assert.equal((await request('search?q=bulk&limit=0')).status, 400)
  const response = await request('search?q=bulk&limit=999')
  assert.equal(response.status, 200)
  const result = await response.json() as SearchResponse
  assert.equal(result.limit, 50)
  assert.ok(result.results.length <= 50)
  const excerpts = await (await request('search?q=needle')).json() as SearchResponse
  assert.ok(excerpts.results.length >= 2)
  for (const item of excerpts.results) for (const excerpt of item.excerpts)
    assert.ok(Array.from(excerpt.text).length <= 240)
  const sorted = await (await request('search?q=needle')).json() as SearchResponse
  assert.ok(sorted.results.indexOf(sorted.results.find(item => item.id === tasks[1]!.id)!) <
    sorted.results.indexOf(sorted.results.find(item => item.id === tasks[0]!.id)!))
})
