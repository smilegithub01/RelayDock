import { randomUUID } from 'node:crypto'
import { App } from '../src/App.js'
import { api } from '../src/feed.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { logLimit } from '@relaydock/protocol'
import { createApp } from '../../server/src/app.js'
import { Detail } from '../src/Detail.js'
import { LogList, Logs } from '../src/Logs.js'
import { Overview } from '../src/Overview.js'
import { Quotas, Settings } from '../src/Workspace.js'

const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true, url: 'http://localhost' })
const { window } = dom
Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', {
  get() { return this.className === 'log-viewport' ? 320 : 38 }
})
Object.defineProperty(window.HTMLElement.prototype, 'offsetWidth', { value: 390 })
Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { get() { return this.offsetHeight } })
Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get() { return this.offsetWidth } })
window.HTMLElement.prototype.scrollTo = function (options) {
  if (typeof options === 'object') this.scrollTop = options.top ?? 0
}

test('overview and route panels render data from the same adapter, including all six SVGs', async t => {
  const { store } = createApp(undefined, {})
  const overview = store.overview()
  const task = overview.tasks[0]!
  const detail = store.detail(task.id)!
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(<MemoryRouter><Overview overview={overview}/></MemoryRouter>))
  assert.equal(container.querySelectorAll('.metric').length, 4)
  const bots = Array.from(container.querySelectorAll('svg.bot'), svg => svg.getAttribute('data-bot'))
  assert.equal(new Set(bots).size, 6)
  assert.deepEqual(Array.from(container.querySelectorAll('.summary'), node => node.childElementCount),
    overview.tasks.map(item => item.recentLogs.length))
  assert.equal(container.querySelectorAll('.dispatch').length, 1)
  assert.equal(container.querySelectorAll('option[value=antigravity]').length, 2)
  assert.match(container.textContent, /Antigravity/)
  await act(() => root.render(<MemoryRouter><Detail now={overview.resources.ts} task={task} detail={detail}/></MemoryRouter>))
  assert.equal(container.querySelectorAll('.detail-grid > *').length, 3)
  assert.equal(container.querySelectorAll('li').length, task.stepTotal)
  assert.equal(container.querySelectorAll('.diff').length, detail.diffs.length)
  assert.match(container.textContent, /Steer agent/)
  await act(() => root.render(<MemoryRouter>
    <Quotas overview={overview}/><Settings resources={overview.resources}/>
    <Logs logs={store.logSnapshot().logs} tasks={overview.tasks}/>
  </MemoryRouter>))
  assert.equal(container.querySelectorAll('[role=switch]').length, Object.keys(overview.resources.enabled).length)
  assert.match(container.textContent, /No CLI usage available/)
  assert.doesNotMatch(container.textContent, /Resets in|cost|budget/i)
  assert.ok(container.querySelector('.log-row'))
})

test('virtual rows stay bounded at full log capacity', async t => {
  const { app, store, tick } = createApp(undefined, {})
  const id = store.overview().tasks.find(task => task.status === 'running')!.id
  for (let i = 0; i < 1000; i++) {
    if (i % 100 === 0) await app.request('/api/tasks/' + id + '/steer', {
      method: 'POST', body: JSON.stringify({ instruction: 'Continue' })
    })
    tick()
  }
  const { logs } = store.logSnapshot()
  assert.equal(logs.length, logLimit)
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(<MemoryRouter><LogList logs={logs} tasks={store.overview().tasks}/></MemoryRouter>))
  const count = container.querySelectorAll('.log-row').length
  t.diagnostic(`${count} mounted of ${logs.length} at 320px simulated viewport height`)
  assert.ok(count > 0 && count < 40)
})

test('401 locks the dashboard, login restores snapshots, POST and encoded EventSource access', async t => {
  const token = randomUUID() + '+/='
  const { app } = createApp(undefined, { RELAYDOCK_TOKEN: token })
  const container = document.getElementById('root')!
  const root = createRoot(container)
  let stream = ''
  class Source extends EventTarget {
    constructor(url: string) { super(); stream = url }
    close() { stream = '' }
  }
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: Source })
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => app.request(path, init))
  t.after(async () => {
    await act(() => root.unmount())
    Reflect.deleteProperty(globalThis, 'EventSource')
    window.localStorage.clear()
  })
  await act(() => root.render(<MemoryRouter><App/></MemoryRouter>))
  for (const value of [randomUUID(), token]) {
    const field = container.querySelector<HTMLInputElement>('input[type=password]')!
    assert.ok(field)
    field.value = value
    await act(() => { field.form!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })) })
  }
  assert.equal(window.localStorage.getItem('relaydock.access'), token)
  assert.equal(new URL(stream, window.location.href).searchParams.get('token'), token)
  assert.ok(container.querySelector('.dispatch'))
  assert.equal((await api.dispatch({ provider: 'mock', taskType: 'general', prompt: 'Test' })).status, 'queued')
  window.localStorage.clear()
  await act(async () => {
    await assert.rejects(api.act('t_106', { action: 'stop' }), { status: 401 })
  })
  assert.ok(container.querySelector('input[type=password]'))
  assert.equal(stream, '')
})

test('terminal drafts survive failed POST, clear on success and render a grouped follow-up', async t => {
  const { app, store, tick } = createApp(undefined, {})
  const task = store.overview().tasks.find(t => t.status === 'completed')!
  const key = 'relaydock.draft.' + task.id
  window.localStorage.setItem(key, 'saved question')
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(async () => {
    await act(() => root.unmount())
    window.localStorage.clear()
  })
  let offline = true
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => {
    if (offline) throw new Error('Offline')
    return app.request(path, init)
  })
  async function render() {
    const detail = store.detail(task.id)!
    await act(() => root.render(<MemoryRouter>
      <Detail now={store.overview().resources.ts} task={detail.task} detail={detail}/>
    </MemoryRouter>))
  }
  await render()
  const field = container.querySelector('textarea')!
  const submit = () => act(() => { field.form!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })) })
  assert.equal(field.disabled, false)
  assert.equal(field.placeholder, 'Ask a follow-up... (keeps context)')
  assert.equal(field.value, 'saved question')
  await submit()
  assert.equal(field.value, 'saved question')
  assert.equal(window.localStorage.getItem(key), field.value)
  offline = false
  await submit()
  assert.equal(window.localStorage.getItem(key), null)
  assert.equal(field.value, '')
  tick()
  await render()
  assert.equal(field.placeholder, 'Steer or queue next turn...')
  assert.equal(container.querySelector('.steer .primary')?.textContent, 'Queue')
  const turns = Array.from(container.querySelectorAll<HTMLDetailsElement>('details.turn'))
  assert.deepEqual(turns.map(turn => turn.open), [false, true])
  assert.match(turns[1]!.textContent, /saved question/)
  assert.match(container.querySelector('.detail-heading')!.textContent, /Turn 2/)
})

test('failed and stopped prompts stay editable, and expired sessions can dispatch the previous summary', async t => {
  const { app, store } = createApp(undefined, {})
  const review = store.overview().tasks.find(t => t.status === 'needs_review')!
  const running = store.overview().tasks.find(t => t.status === 'running')!
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => app.request(path, init))
  for (const [task, action, placeholder] of [
    [review, 'reject', 'Tell agent how to retry or fix...'],
    [running, 'stop', 'Resume with new instructions...']
  ] as const) {
    await api.act(task.id, { action })
    const detail = store.detail(task.id)!
    if (action === 'stop') detail.task = { ...detail.task, sessionIssue: 'expired' }
    await act(() => root.render(<MemoryRouter><Detail key={task.id} now={store.overview().resources.ts}
      task={detail.task} detail={detail}/></MemoryRouter>))
    const field = container.querySelector('textarea')!
    assert.equal(field.placeholder, placeholder)
    assert.equal(field.disabled, false)
  }
  assert.match(container.textContent, /Session expired/)
  const button = container.querySelector<HTMLButtonElement>('.steer .primary')!
  assert.equal(button.textContent, 'New task with summary')
  await act(() => button.click())
  const next = store.overview().tasks[0]!
  assert.notEqual(next.id, running.id)
  assert.ok(next.title.includes(running.title))
  assert.ok(next.title.includes('Last result:'))
})
