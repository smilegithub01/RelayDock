import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { createApp } from '../../server/src/app.js'
import { inboxCount, inboxItems, inboxKind } from '../src/inbox.js'
import type { TaskCardState } from '@relaydock/protocol'
import { Inbox } from '../src/Inbox.js'
import { InstallPrompt } from '../src/InstallPrompt.js'
import { Shell } from '../src/Shell.js'

const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true, url: 'http://localhost' })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })

function task(base: TaskCardState, patch: Partial<TaskCardState> & { id: string }): TaskCardState {
  return {
    ...base,
    ...patch,
    turn: { ...base.turn, status: patch.status ?? base.turn.status },
  }
}

test('inbox aggregates review, failure, stall, and deterministic Codex handoff rows', () => {
  const { store } = createApp(undefined, {})
  const base = store.overview().tasks
  const now = store.overview().resources.ts
  const review = task(base.find(item => item.status === 'needs_review')!, { id: 'inbox-review', updatedAt: now })
  const failed = task(base.find(item => item.status === 'completed')!, { id: 'inbox-failed', status: 'failed', updatedAt: now })
  const stuck = task(base.find(item => item.status === 'running')!, { id: 'inbox-stuck', suspectedStuck: true, updatedAt: now })
  const handoff = task(base[0]!, { id: 'inbox-handoff', provider: 'codex', observedTurns: 65, status: 'completed', updatedAt: now })
  const items = inboxItems([review, failed, stuck, handoff])
  assert.deepEqual(items.map(item => item.kind).toSorted(), ['failed', 'handoff', 'needs_review', 'suspected_stuck'])
  assert.equal(inboxCount([review, failed, stuck, handoff]), 4)
  assert.equal(inboxKind(handoff), 'handoff')
  assert.equal(inboxKind({ ...handoff, status: 'failed', suspectedStuck: true }), 'failed')
})

test('inbox has an empty state when no task carries a needs-you signal', () => {
  const { store } = createApp(undefined, {})
  const neutral = store.overview().tasks.filter(task => task.status === 'running').map(task => ({ ...task, suspectedStuck: false }))
  assert.equal(inboxItems(neutral).length, 0)
  assert.equal(inboxCount(neutral), 0)
})

test('inbox route renders the count badge, rows, empty state, and shared approval confirmation', async t => {
  const { store } = createApp(undefined, {})
  const base = store.overview().tasks
  const now = store.overview().resources.ts
  const review = task(base.find(item => item.status === 'needs_review')!, { id: 'route-review', updatedAt: now })
  const failed = task(base.find(item => item.status === 'completed')!, { id: 'route-failed', status: 'failed', updatedAt: now })
  const stuck = task(base.find(item => item.status === 'running')!, { id: 'route-stuck', suspectedStuck: true, updatedAt: now })
  const handoff = task(base[0]!, { id: 'route-handoff', provider: 'codex', observedTurns: 65, status: 'completed', updatedAt: now })
  const overview = { ...store.overview(), tasks: [review, failed, stuck, handoff] }
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(<MemoryRouter initialEntries={['/inbox']}>
    <Shell overview={overview} connection="Live"><Inbox overview={overview}/></Shell>
  </MemoryRouter>))
  assert.equal(container.querySelector('.nav-count')?.textContent, '4')
  assert.equal(container.querySelectorAll('.inbox-row').length, 4)
  assert.ok(container.querySelector('.approval-card'))
  await act(() => container.querySelectorAll<HTMLButtonElement>('.approval-card button')[1]!.click())
  assert.match(container.querySelector('.approval-card')!.textContent, /确认拒绝/)
  const emptyOverview = { ...overview, tasks: overview.tasks.map(item => ({ ...item, status: 'running' as const, suspectedStuck: false, observedTurns: 0 })) }
  await act(() => root.render(<MemoryRouter initialEntries={['/inbox']}>
    <Shell overview={emptyOverview} connection="Live"><Inbox overview={emptyOverview}/></Shell>
  </MemoryRouter>))
  assert.match(container.querySelector('.inbox-empty')!.textContent, /没有需要你处理的事/)
  assert.equal(container.querySelector('.nav-count'), null)
})

test('install prompt can be dismissed and remembers the choice', async t => {
  window.localStorage.removeItem('relaydock.install-dismissed')
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => {
    window.localStorage.removeItem('relaydock.install-dismissed')
    return act(() => root.unmount())
  })
  await act(() => root.render(<InstallPrompt/>))
  const event = new window.Event('beforeinstallprompt', { cancelable: true })
  Object.defineProperties(event, {
    prompt: { value: async () => undefined },
    userChoice: { value: Promise.resolve({ outcome: 'dismissed', platform: 'web' }) },
  })
  await act(() => window.dispatchEvent(event))
  assert.ok(container.querySelector('.install-prompt'))
  await act(() => container.querySelector<HTMLButtonElement>('.install-dismiss')!.click())
  assert.equal(window.localStorage.getItem('relaydock.install-dismissed'), '1')
  await act(() => root.render(<InstallPrompt/>))
  assert.equal(container.querySelector('.install-prompt'), null)
})
