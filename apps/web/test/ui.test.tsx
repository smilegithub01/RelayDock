import { randomUUID } from 'node:crypto'
import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import { constants } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { Shell } from '../src/Shell.js'
import { App } from '../src/App.js'
import { api, ApiError, taskCommands } from '../src/feed.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router'
import { logLimit } from '@relaydock/protocol'
import type { TaskCardState } from '@relaydock/protocol'
import { createApp } from '../../server/src/app.js'
import { Markdown } from '../src/Markdown.js'
import { Detail } from '../src/Detail.js'
import { LogList, Logs } from '../src/Logs.js'
import { Overview } from '../src/Overview.js'
import { Search } from '../src/Search.js'
import { Quotas } from '../src/Quotas.js'
import { Settings } from '../src/Workspace.js'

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
  await act(() => root.render(<MemoryRouter>
    <Shell overview={overview} connection="Live"><Overview overview={overview}/></Shell>
  </MemoryRouter>))
  assert.equal(container.querySelector('.top .demo')?.textContent, '演示')
  assert.equal(container.querySelectorAll('.metric').length, 5)
  assert.match(container.querySelector('.session-cost')!.textContent, /模拟.*\$[\d.]+ USD/)
  assert.doesNotMatch(container.textContent, /暂无上报|未上报|— Token/)
  assert.equal(container.querySelectorAll('.demo-budgets .meter').length, Object.keys(overview.resources.enabled).length)
  const bots = Array.from(container.querySelectorAll('svg.bot'), svg => svg.getAttribute('data-bot'))
  assert.equal(new Set(bots).size, 6)
  for (const item of overview.tasks) {
    const card = container.querySelector(`a[href="/tasks/${item.id}"]`)!.closest('article')!
    const summary = card.querySelector('.summary, .approval-card .muted')
    assert.equal(summary?.textContent, item.recentLogs.at(-1) || '—')
  }
  assert.equal(container.querySelectorAll('.dispatch').length, 1)
  assert.equal(container.querySelectorAll('option[value=antigravity]').length, 2)
  assert.match(container.textContent, /Antigravity/)
  await act(() => root.render(<MemoryRouter><Detail now={overview.resources.ts} task={task} detail={detail}/></MemoryRouter>))
  assert.equal(container.querySelector('.task-heading .demo')?.textContent, '演示数据')
  assert.equal(container.querySelectorAll('.detail-grid > *').length, 3)
  assert.equal(container.querySelectorAll('.tool').length, detail.tools.length)
  assert.match(container.querySelector('.info-panel')!.textContent, new RegExp(task.stepLabel!))
  assert.ok(container.querySelector('.info-panel[hidden]'))
  assert.match(container.querySelector('.change-summary')!.textContent, /查看变更/)
  assert.equal(container.querySelectorAll('.diff').length, detail.diffs.length)
  assert.match(container.textContent, /追加指令/)
  await act(() => root.render(<MemoryRouter>
    <Quotas overview={overview}/><Settings resources={overview.resources}/>
    <Logs logs={store.logSnapshot().logs} tasks={overview.tasks}/>
  </MemoryRouter>))
  assert.equal(container.querySelectorAll('[role=switch]').length, Object.keys(overview.resources.enabled).length)
  assert.match(container.textContent, /模拟配额与负载/)
  assert.equal(container.querySelectorAll('.quota-executor-card .meter').length, Object.keys(overview.resources.enabled).length)
  assert.equal(container.querySelectorAll('.quota-task-row').length, overview.tasks.length)
  await act(() => buttonIn('.quota-filters', 'Codex').click())
  assert.equal(container.querySelectorAll('.quota-task-row').length, overview.tasks.filter(task => task.provider === 'codex').length)
  assert.doesNotMatch(container.textContent, /暂无执行器配置|暂无上报/)
  assert.ok(container.querySelector('.log-row'))
})

test('the overview graph shows blockers across status filters and updates when a prerequisite stops', async t => {
  const { app, store } = createApp(undefined, {})
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  const render = () => act(() => root.render(<MemoryRouter initialEntries={['/?status=queued']}>
    <Overview overview={store.overview()}/>
  </MemoryRouter>))
  await render()
  const graph = () => container.querySelector('.task-graph')!
  assert.match(graph().textContent, /暂无任务依赖关系/)
  const response = await app.request('/api/tasks/dispatch', { method: 'POST', body: JSON.stringify({
    provider: 'mock', taskType: 'general', prompt: 'Check result', dependsOn: ['t_106']
  }) })
  assert.equal(response.status, 201)
  const { id } = await response.json() as TaskCardState
  await render()
  assert.equal(graph().querySelectorAll('section').length, 2)
  assert.ok(graph().querySelector(`[data-status="queued"] a[href="/tasks/${id}"]`))
  assert.match(graph().querySelector('.task-graph-edge')!.textContent, /重构认证中间件→Check result等待 重构认证中间件 完成/)
  await app.request('/api/tasks/t_106/action', { method: 'POST', body: JSON.stringify({ action: 'stop' }) })
  await render()
  assert.ok(graph().querySelector('[data-status="needs_review"]'))
  assert.match(graph().textContent, /依赖任务失败或已停止 · 重构认证中间件/)
})

test('global search renders results and the explicit empty state at 390px', async t => {
  const { app } = createApp(undefined, {})
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => app.request(path, init))
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(<MemoryRouter initialEntries={['/search?q=auth']}><Search/></MemoryRouter>))
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)) })
  assert.equal(container.querySelectorAll('.search-result').length, 1)
  assert.equal(container.querySelector<HTMLAnchorElement>('.search-result')?.getAttribute('href'), '/tasks/t_106')
  assert.match(container.textContent, /重构认证中间件/)
  await act(() => root.render(null))
  await act(() => root.render(<MemoryRouter initialEntries={['/search?q=not-found']}><Search/></MemoryRouter>))
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)) })
  assert.match(container.textContent, /没有匹配的任务/)
  assert.equal(container.querySelectorAll('.search-result').length, 0)
})

test('executor dots ignore dashboard filters and show the last task event or an explicit empty state on tap', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { app, store } = createApp(undefined, { RELAYDOCK_STUCK_THRESHOLD_MS: '100' })
  const enabled = { ...store.overview().resources.enabled, opencode: false }
  await app.request('/api/settings', { method: 'POST', body: JSON.stringify({ enabled, maxSlots: 6 }) })
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => app.request(path, init))
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  const render = () => act(() => root.render(<MemoryRouter initialEntries={['/?provider=ollama']}>
    <Overview overview={store.overview()}/>
  </MemoryRouter>))
  const dot = (label: string) => container.querySelector<HTMLButtonElement>(`.health [aria-label^="${label} ·"]`)!
  await render()
  assert.equal(dot('Codex').dataset.health, 'enabled')
  const start = new Date().toISOString()
  t.mock.timers.tick(101)
  store.checkActivity()
  await render()
  assert.equal(dot('Codex').dataset.health, 'stalled')
  assert.equal(dot('Codex').getAttribute('aria-label'), 'Codex · 疑似卡住')
  assert.equal(dot('OpenCode').dataset.health, 'disabled')
  assert.equal(dot('Mock').dataset.health, 'enabled')
  await act(() => dot('Codex').click())
  assert.equal(container.querySelector('.health time')?.getAttribute('datetime'), start)
  await act(() => dot('Mock').click())
  assert.match(container.querySelector('.health')!.textContent, /暂无记录/)
})

test('example buttons fill editable drafts and only Dispatch creates a simulated task', async t => {
  const { app, store } = createApp(undefined, { RELAYDOCK_CODEX_MODELS: 'one,two' })
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => app.request(path, init))
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(async () => {
    await act(() => root.unmount())
    window.localStorage.clear()
  })
  const overview = store.overview()
  await act(() => root.render(<MemoryRouter><Overview overview={overview}/></MemoryRouter>))
  const form = container.querySelector<HTMLFormElement>('form.dispatch')!
  const prompt = form.querySelector<HTMLInputElement>('#dispatch')!
  const focus = t.mock.method(prompt, 'focus', () => {})
  const group = form.querySelector('[aria-label="示例任务"]')!
  assert.match(group.textContent, /演示数据/)
  const [inspect, create] = group.querySelectorAll('button')
  assert.ok(inspect && create)
  const field = (label: string) => form.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)!
  const change = (label: string, value: string) => act(() => {
    const select = field(label)
    select.value = value
    select.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  await change('派发执行器', 'codex')
  await change('任务模型', 'two')
  await change('任务角色', 'executor')
  await act(() => inspect.click())
  assert.equal(focus.mock.callCount(), 1)
  assert.match(prompt.value, /只读.*Git/)
  assert.equal(field('任务类型').value, 'general')
  assert.equal(field('任务角色').value, '')
  assert.equal(prompt.disabled, false)
  await act(() => create.click())
  assert.match(prompt.value, /新建 hi.txt.*已有则跳过/)
  assert.equal(field('任务类型').value, 'coding')
  assert.equal(field('派发执行器').value, 'codex')
  assert.equal(field('任务模型').value, 'two')
  assert.equal(store.overview().tasks.length, overview.tasks.length)
  await act(() => form.querySelector<HTMLButtonElement>('.primary')!.click())
  const tasks = store.overview().tasks
  assert.equal(tasks.length, overview.tasks.length + 1)
  const task = tasks.find(item => item.turn.prompt === prompt.value)!
  assert.equal(task.executor, 'mock')
  assert.equal(task.provider, 'codex')
  assert.equal(task.model, 'two')
  assert.equal(task.role, null)
  assert.equal(task.source, 'window')
})

test('Dispatch restores only current per-provider choices and clears a selection on default', async t => {
  const { app, store } = createApp(undefined, {
    RELAYDOCK_CODEX_MODELS: 'one,two', RELAYDOCK_OPENCODE_MODELS: 'vendor/small,vendor/large'
  })
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => app.request(path, init))
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(async () => {
    await act(() => root.unmount())
    window.localStorage.clear()
  })
  const key = 'relaydock.model.'
  window.localStorage.setItem(key + 'codex', 'removed')
  window.localStorage.setItem(key + 'opencode', 'vendor/large')
  const overview = store.overview()
  await act(() => root.render(<MemoryRouter><Overview overview={overview}/></MemoryRouter>))
  const provider = container.querySelector<HTMLSelectElement>('[aria-label="派发执行器"]')!
  const model = container.querySelector<HTMLSelectElement>('[aria-label="任务模型"]')!
  const change = (select: HTMLSelectElement, value: string) => act(() => {
    select.value = value
    select.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  assert.equal(provider.value, 'claude')
  assert.equal(provider.selectedOptions[0]?.text, 'Claude Code · 演示')
  assert.equal(model.options[0]?.text, '默认（未指定）')
  await change(provider, 'opencode')
  assert.equal(model.value, 'vendor/large')
  await change(provider, 'codex')
  assert.deepEqual(Array.from(model.options, option => option.value), ['', 'one', 'two'])
  assert.equal(model.value, '')
  await change(model, 'two')
  assert.equal(window.localStorage.getItem(key + 'codex'), 'two')
  await change(provider, 'opencode')
  assert.equal(model.value, 'vendor/large')
  await change(model, '')
  assert.equal(window.localStorage.getItem(key + 'opencode'), null)
  await change(provider, 'codex')
  assert.equal(model.value, 'two')
})

test('cards and task headings show model and source, with job card paths in task info', async t => {
  const { app, store } = createApp(undefined, {})
  const model = 'vendor/new-version'
  const source = 'xiaolian'
  const jobCardPath = '/remote/任务 1.md'
  const response = await app.request('/api/tasks/dispatch', {
    method: 'POST', body: JSON.stringify({ model, source, jobCardPath, provider: 'mock', taskType: 'general', prompt: 'Test' })
  })
  const { id } = await response.json()
  const overview = store.overview()
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(<MemoryRouter><Overview overview={overview}/></MemoryRouter>))
  for (const task of overview.tasks) {
    const card = container.querySelector('a[href="/tasks/' + task.id + '"] .task-model')
    assert.equal(card?.textContent, '模型 · ' + (task.id === id ? model : task.model))
    assert.equal(card?.nextElementSibling?.textContent, '来源 · ' + (task.id === id ? source : task.source))
  }
  const detail = store.detail(id)!
  await act(() => root.render(<MemoryRouter>
    <Detail now={overview.resources.ts} task={detail.task} detail={detail}/>
  </MemoryRouter>))
  assert.equal(container.querySelector('.detail-heading .task-model')?.textContent, '模型 · ' + model)
  assert.equal(container.querySelector('.detail-heading .task-source')?.textContent, '来源 · ' + source)
  await act(() => container.querySelector<HTMLButtonElement>('button[aria-label="任务信息"]')!.click())
  assert.equal(container.querySelector('.info-panel:not([hidden]) .job-card-path')?.textContent, '任务书路径' + jobCardPath)
})

test('detail header keeps its controls and truncates a long title on a plain heading', async t => {
  const { store } = createApp(undefined, {})
  const detail = store.detail(store.tasks().find(task => task.status === 'completed')!.id)!
  const title = 'True target: state what the task must achieve, not how. ' + 'Long title sentence '.repeat(12)
  const model = 'vendor/very-long-model-name-that-must-not-wrap-word-by-word'
  const task = { ...detail.task, title, model, actualModel: undefined }
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(<MemoryRouter>
    <Detail task={task} detail={{ ...detail, task }} now={task.updatedAt}/>
  </MemoryRouter>))
  const bar = container.querySelector('.detail-bar')!
  assert.ok(bar.querySelector('.detail-back'))
  assert.ok(bar.querySelector('.detail-executor'))
  assert.equal(bar.querySelector('.badge')?.textContent, '已完成')
  assert.ok(bar.querySelector('.detail-bar-actions .handoff-heading'))
  assert.ok(bar.querySelector('.detail-bar-actions [aria-label="任务信息"]'))
  assert.ok(bar.querySelector('.detail-bar-actions [aria-label="查看产物"]'))
  assert.ok(bar.querySelector('.detail-bar-actions .actions'))
  const heading = container.querySelector('h1.detail-title.truncate')!
  assert.equal(heading.textContent, title)
  assert.equal(heading.childElementCount, 0)
  assert.equal(heading.closest('button, [role="button"], [aria-expanded]'), null)
  const modelNode = container.querySelector('.task-meta .task-model')!
  assert.equal(modelNode.textContent, '模型 · ' + model)
  assert.equal(modelNode.getAttribute('title'), model)
  const css = await readFile(new URL('../src/detail.css', import.meta.url), 'utf8')
  assert.match(css, /\.detail-title\s*\{[^}]*font-size:\s*18px/)
  assert.match(css, /\.task-heading \.task-meta small\s*\{[^}]*white-space:\s*nowrap/)
  assert.doesNotMatch(css, /\.detail-heading h1\s*\{[^}]*max-height/)
})

test('lineage links a card to its parent and shows only direct relatives in detail', async t => {
  const { app, store, tick } = createApp(undefined, {})
  const dispatch = async (prompt: string, parentTaskId?: string): Promise<TaskCardState> =>
    (await app.request('/api/tasks/dispatch', {
      method: 'POST', body: JSON.stringify({ provider: 'mock', taskType: 'coding', prompt, parentTaskId })
    })).json()
  const parent = await dispatch('Plan')
  const task = await dispatch('Build', parent.id)
  const child = await dispatch('Test', task.id)
  await dispatch('Publish', child.id)
  tick()
  const { tasks, resources } = store.overview()
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(<MemoryRouter><Overview overview={store.overview()}/></MemoryRouter>))
  const card = (id: string) => container.querySelector(`.card-link[href="/tasks/${id}"]`)!.closest('article')!
  assert.equal(card(parent.id).querySelector('.parent-link'), null)
  const badge = card(task.id).querySelector('.parent-link')!
  assert.equal(badge.textContent, '续自')
  assert.equal(badge.getAttribute('href'), '/tasks/' + parent.id)
  assert.equal(badge.closest('.card-link'), null)

  const render = (id: string, visible = tasks) => {
    const detail = store.detail(id)!
    return act(() => root.render(<MemoryRouter>
      <Detail now={resources.ts} task={detail.task} detail={detail} tasks={visible}/>
    </MemoryRouter>))
  }
  await render(task.id)
  const links = container.querySelectorAll('.lineage a')
  assert.equal(links.length, 2)
  assert.equal(links[0]?.getAttribute('href'), '/tasks/' + parent.id)
  assert.match(links[0]!.textContent, /父任务Plan/)
  assert.equal(links[1]?.getAttribute('href'), '/tasks/' + child.id)
  assert.match(links[1]!.textContent, /子任务Test运行中/)
  await render(task.id, tasks.filter(item => item.id !== parent.id))
  assert.equal(container.querySelector('.lineage a')?.getAttribute('href'), '/tasks/' + parent.id)
  await render(parent.id)
  assert.equal(container.querySelector('.lineage li a')?.getAttribute('href'), '/tasks/' + task.id)
  await render('t_106')
  assert.equal(container.querySelector('.lineage'), null)
})

test('all statuses share four fixed card slots with a reserved two-line summary', async t => {
  const overview = createApp(undefined, {}).store.overview()
  const long = '长内容'.repeat(200)
  overview.tasks = (['running', 'completed', 'failed'] as const).map((status, i) => ({
    ...overview.tasks[i]!, metrics: {}, status, title: i ? long : 'Short', cwdLabel: long, recentLogs: i ? ['old', long] : []
  }))
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(<MemoryRouter><Overview overview={overview}/></MemoryRouter>))
  const cards = container.querySelectorAll('.task-card')
  assert.equal(cards.length, 3)
  for (const card of cards) {
    assert.ok(card.querySelector('.provider time'))
    assert.ok(card.querySelector('h3.truncate'))
    assert.ok(card.querySelector('.summary.line-clamp-2'))
    assert.equal(card.querySelector('.card-footer .truncate')?.textContent, long)
  }
  assert.equal(container.querySelector('.running .summary')?.textContent, '—')
  const css = await readFile(new URL('../src/dashboard.css', import.meta.url), 'utf8')
  assert.match(css, /\n\.task-card\s*\{\s*height: 156px;[^}]*overflow: hidden/)
  assert.match(css, /\.card-link \.summary\s*\{[^}]*line-height: 18px; min-height: 36px/)
  assert.doesNotMatch(css, /\.task-card [^{]*\.summary[^{}]*\{[^}]*display: none/)
})

test('Rerun keeps the title and replays the original instructions once, even after a follow-up', async t => {
  const { app, store, tick } = createApp(undefined, {})
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => app.request(path, init))
  const prompt = 'Inspect the files.\n\n' + 'Check the output. '.repeat(80).trim()
  const original = await api.dispatch({ provider: 'mock', taskType: 'coding', role: 'executor', title: 'Inspect files', prompt })
  tick()
  await api.steer(original.id, { instruction: 'Follow-up' })
  for (let i = 0; i < 23; i++) tick()
  await api.act(original.id, { action: 'approve' })
  assert.equal(store.detail(original.id)!.task.turn.index, 2)
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(<MemoryRouter><Overview overview={store.overview()}/></MemoryRouter>))
  const card = container.querySelector('a[href="/tasks/' + original.id + '"]')!.closest('article')!
  await act(async () => { card.querySelector<HTMLButtonElement>('button.accept')!.click() })
  const next = store.overview().tasks[0]!
  assert.notEqual(next.id, original.id)
  assert.equal(next.title, original.title)
  assert.equal(next.role, original.role)
  assert.equal(next.turn.prompt, original.turn.prompt)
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
  const { app } = createApp(undefined, { RELAYDOCK_TOKEN: token, HOME: join(tmpdir(), randomUUID()) })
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
  const task = await api.dispatch({ provider: 'mock', taskType: 'general', prompt: 'Test' })
  assert.equal(task.status, 'queued')
  assert.equal(task.source, 'window')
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
  let reject!: (reason: Error) => void
  const pending = new Promise<Response>((_, fail) => { reject = fail })
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => {
    if (offline) return pending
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
  assert.equal(field.placeholder, '继续追问，保留上下文…')
  assert.equal(field.value, 'saved question')
  await submit()
  assert.match(container.querySelector('.outgoing')!.textContent, /saved question.*发送中/)
  await act(async () => { reject(new Error('Offline')) })
  assert.match(container.querySelector('.outgoing.failed')!.textContent, /Offline.*重发/)
  assert.equal(field.value, 'saved question')
  assert.equal(window.localStorage.getItem(key), field.value)
  offline = false
  await act(() => container.querySelector<HTMLButtonElement>('.outgoing.failed button')!.click())
  assert.equal(window.localStorage.getItem(key), null)
  assert.equal(field.value, '')
  tick()
  await render()
  assert.equal(field.placeholder, '追加指令或排队等待下一轮…')
  assert.equal(container.querySelector('.steer .primary')?.textContent, '加入队列')
  const turns = Array.from(container.querySelectorAll('.turn'))
  assert.equal(turns.length, 2)
  assert.equal(container.querySelectorAll('.outgoing').length, 0)
  assert.equal(container.querySelectorAll('.bubble').length, 2)
  assert.ok(container.querySelector('.thinking'))
  assert.match(turns[1]!.textContent, /saved question/)
  assert.match(container.querySelector('.detail-heading')!.textContent, /第 2 轮/)
})

function failCompletedTask(store: ReturnType<typeof createApp>['store']) {
  const completed = store.overview().tasks.find(t => t.status === 'completed')!
  const failed: TaskCardState = { ...completed, status: 'failed', turn: { ...completed.turn, status: 'failed' } }
  store.append({ type: 'task.state', ts: failed.updatedAt, payload: failed })
  return failed
}

test('failed and stopped prompts stay editable, and expired sessions can dispatch the previous summary', async t => {
  const { app, store } = createApp(undefined, {})
  const failed = failCompletedTask(store)
  const running = store.overview().tasks.find(t => t.status === 'running')!
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => app.request(path, init))
  await api.act(running.id, { action: 'stop' })
  for (const [task, placeholder] of [
    [failed, '说明如何重试或修复…'],
    [running, '输入新指令以继续任务…']
  ] as const) {
    const detail = store.detail(task.id)!
    if (detail.task.status === 'stopped') detail.task = { ...detail.task, title: 'Short label', sessionIssue: 'expired' }
    await act(() => root.render(<MemoryRouter><Detail key={task.id} now={store.overview().resources.ts}
      task={detail.task} detail={detail}/></MemoryRouter>))
    const field = container.querySelector('textarea')!
    assert.equal(field.placeholder, placeholder)
    assert.equal(field.disabled, false)
  }
  assert.match(container.textContent, /会话已过期/)
  const button = container.querySelector<HTMLButtonElement>('.steer .primary')!
  assert.equal(button.textContent, '使用摘要新建任务')
  await act(async () => { button.click(); await new Promise(resolve => setTimeout(resolve, 0)) })
  const next = store.overview().tasks[0]!
  assert.notEqual(next.id, running.id)
  assert.equal(next.parentTaskId, running.id)
  assert.ok(next.title.includes(running.turn.prompt))
  assert.ok(next.turn.prompt.includes(running.turn.prompt))
  assert.ok(next.turn.prompt.includes('上次结果：'))
  assert.ok(!next.title.includes('上次结果：'))
})

const simulatedLabels = /Mock|Claude Code|Ollama|Demo|演示数据|模拟主机|模拟花费|cost|context window|ctx |budget|daily|\$|NaN|Infinity/i

test('real empty state guides dispatch and only enabled providers appear in the shell, quotas and settings', async t => {
  const { app, store } = createApp(undefined, { RELAYDOCK_OPENCODE: '1', RELAYDOCK_ANTIGRAVITY: '1' })
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  async function render() {
    const overview = store.overview()
    await act(() => root.render(<MemoryRouter>
      <Shell overview={overview} connection="Live">
        <Overview overview={overview}/><Quotas overview={overview}/><Settings resources={overview.resources}/>
      </Shell>
    </MemoryRouter>))
    assert.doesNotMatch(container.textContent, simulatedLabels)
    assert.doesNotMatch(container.textContent, /Codex|Token\/s|0 Token|%|没有匹配的任务/)
  }
  const options = () => Array.from(container.querySelectorAll<HTMLOptionElement>('[aria-label="派发执行器"] option'), node => node.value)
  const links = () => Array.from(container.querySelectorAll<HTMLAnchorElement>('nav a[href*="provider="]'), node => node.search)
  const configure = async (opencode: boolean, antigravity: boolean) => {
    const response = await app.request('/api/settings', { method: 'POST',
      body: JSON.stringify({ enabled: { opencode, antigravity }, maxSlots: 2 }) })
    assert.equal(response.status, 200)
    await render()
  }
  await render()
  assert.match(container.querySelector('.first-task')!.textContent, /暂无任务.*派发任务/)
  assert.equal(container.querySelectorAll('.task-card, .meter, .stack').length, 0)
  const examples = container.querySelector('[aria-label="示例任务"]')!
  assert.match(examples.textContent, /提交后运行 CLI/)
  assert.doesNotMatch(examples.textContent, /演示数据/)
  const prompt = container.querySelector<HTMLInputElement>('#dispatch')!
  t.mock.method(prompt, 'focus', () => {})
  await act(() => examples.querySelector('button')!.click())
  assert.match(prompt.value, /只读.*Git/)
  assert.equal(store.overview().tasks.length, 0)
  assert.deepEqual(options(), ['opencode', 'antigravity'])
  assert.deepEqual(links(), ['?provider=opencode', '?provider=antigravity'])
  await configure(false, true)
  assert.deepEqual(options(), ['antigravity'])
  assert.deepEqual(links(), ['?provider=antigravity'])
  assert.equal(container.querySelectorAll('.quota').length, 1)
  assert.equal(container.querySelector<HTMLSelectElement>('[aria-label="派发执行器"]')?.value, 'antigravity')
  await configure(false, false)
  assert.deepEqual(options(), [])
  assert.equal(container.querySelector('[aria-label="示例任务"]'), null)
  assert.deepEqual(links(), [])
  assert.match(container.textContent, /前往设置启用执行器/)
  assert.equal(container.querySelectorAll('[role=switch]').length, 2)
})

test('CLI overview, filters and detail show only reported usage, including turns with no counters', async t => {
  const fixtures = join(import.meta.dirname, '../../server/test/fixtures')
  await access(join(fixtures, 'opencode'), constants.X_OK)
  const workspace = await mkdtemp(join(tmpdir(), 'relaydock-ui-'))
  const { app, store, shutdown } = createApp(undefined, {
    PATH: fixtures + ':' + process.env.PATH, RELAYDOCK_WORKSPACE_ROOT: workspace,
    RELAYDOCK_OPENCODE: '1', RELAYDOCK_OPENCODE_MODEL: 'fixture/model', RELAYDOCK_OPENCODE_DISCOVER_MODELS: '0',
    FIXTURE_REPORTED_MODEL: 'fixture/actual'
  })
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => app.request(path, init))
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(async () => {
    shutdown()
    await act(() => root.unmount())
    await rm(workspace, { recursive: true, force: true })
  })
  const response = await app.request('/api/tasks/dispatch', { method: 'POST',
    body: JSON.stringify({ provider: 'opencode', taskType: 'general', prompt: 'no usage' }) })
  assert.equal(response.status, 201)
  const id = store.overview().tasks[0]!.id
  async function render() {
    await t.waitFor(() => assert.equal(store.detail(id)?.task.status, 'completed'))
    const overview = store.overview()
    const detail = store.detail(id)!
    await act(() => root.render(<MemoryRouter initialEntries={['/?provider=mock']}>
      <Overview overview={overview}/><Detail task={detail.task} detail={detail} now={overview.resources.ts}/>
      <Quotas overview={overview}/>
    </MemoryRouter>))
    assert.doesNotMatch(container.textContent, simulatedLabels)
    assert.equal(container.querySelectorAll('.meter').length, 0)
    assert.equal(container.querySelectorAll('.task-card').length, 1)
    assert.deepEqual(Array.from(container.querySelectorAll<HTMLOptionElement>('[aria-label="按执行器筛选"] option'),
      node => node.value), ['all', 'opencode'])
  }
  await render()
  assert.doesNotMatch(container.textContent, /Token\/s|资源用量|0 Token|输入 0|输出 0/)
  assert.doesNotMatch(container.querySelector('.info-panel')!.textContent, /输入 Token|输出 Token/)
  const steer = async (instruction: string) => {
    assert.equal((await app.request('/api/tasks/' + id + '/steer', {
      method: 'POST', body: JSON.stringify({ instruction })
    })).status, 200)
    await render()
  }
  assert.equal(container.querySelector('[aria-label="任务模型"] option')?.textContent, '默认 · fixture/model')
  assert.equal(container.querySelector('.task-card .task-model')?.textContent, '模型 · fixture/actual')
  assert.equal(container.querySelector('.detail-heading .task-model')?.textContent, '模型 · fixture/actual')
  assert.match(container.querySelector('.quota-method-strip')!.textContent, /输入占比 暂不可用/)
  await steer('revision')
  assert.match(container.querySelector('.quota-method-strip')!.textContent, /输入占比 85.7%.*输入含重复读取的上下文/)
  assert.match(container.querySelector('.kpis')!.textContent, /35 Token.*输入 30.*输出 5/)
  assert.match(container.querySelector('.quota')!.textContent, /35 Token/)
  assert.match(container.querySelector('.quota-grid')!.textContent, /35 个 Token 已上报/)
  assert.match(container.querySelector('.info-panel')!.textContent, /Token\/s.*输入 Token30.*输出 Token5/)
  await steer('no usage')
  assert.doesNotMatch(Array.from(container.querySelectorAll('.turn-meta')).at(-1)!.textContent, /Token\/s|输入|输出/)
  assert.match(container.querySelectorAll('.turn-meta')[1]!.textContent, /输入 30.*输出 5.*Token\/s/)
  assert.match(container.querySelector('.detail-heading')!.textContent, /输入 30输出 5/)
})

test('GFM renders safe tables, lists and copyable, expandable unfinished fences', async t => {
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  const text = ['# Heading', '- **bold**', '', '| Col | Row |', '| --- | --- |', '| 1 | 2 |', '',
    '![remote](https://example.com/x)', '<script>hidden()</script>', '', '```ts', ...Array<string>(26).fill('const x = 1')].join('\n')
  await act(() => root.render(<Markdown text={text}/>))
  assert.equal(container.querySelector('h1')!.textContent, 'Heading')
  assert.ok(container.querySelector('li strong'))
  assert.ok(container.querySelector('.table-scroll td'))
  assert.ok(!container.querySelector('img, script'))
  assert.match(container.querySelector('.code-card')!.textContent, /ts.*复制/)
  assert.equal(container.querySelector('pre.short-code code')!.textContent.trim().split('\n').length, 26)
  await act(() => container.querySelector<HTMLButtonElement>('.code-card > button')!.click())
  assert.ok(!container.querySelector('.short-code'))
  await act(() => container.querySelector<HTMLButtonElement>('.raw-toggle')!.click())
  assert.equal(container.querySelector('pre')!.textContent, text)
})

test('tool runs group only adjacent successful calls, keep errors open and separate reply snapshots', async t => {
  const { store, app, tick } = createApp(undefined, {})
  const response = await app.request('/api/tasks/dispatch', { method: 'POST',
    body: JSON.stringify({ provider: 'mock', taskType: 'coding', prompt: 'one\n'.repeat(8) }) })
  const { id } = await response.json()
  for (let i = 0; i < 10; i++) tick()
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  async function render() {
    const detail = store.detail(id)!
    await act(() => root.render(<MemoryRouter><Detail task={detail.task} detail={detail} now={detail.task.updatedAt}/></MemoryRouter>))
  }
  await render()
  assert.match(container.querySelector('.tool-group')!.textContent, /运行了 2 个工具/)
  assert.ok(container.querySelector('.tool.running .tool-data'))
  assert.ok(container.querySelector('.cursor'))
  assert.match(container.querySelector('.bubble')!.textContent, /展开全部/)
  await act(() => container.querySelector<HTMLButtonElement>('.tool-group button')!.click())
  assert.equal(container.querySelectorAll('.tool-group .tool').length, 2)

  await app.request('/api/tasks/' + id + '/action', { method: 'POST', body: JSON.stringify({ action: 'stop' }) })
  await render()
  assert.match(container.querySelector('.error .tool-data')!.textContent, /已取消/)
  assert.equal(container.querySelectorAll('.markdown').length, 1)
  assert.ok(!container.querySelector('.cursor'))
})

test('long transcripts mount one segment initially and reveal earlier turns on demand', async t => {
  const { store } = createApp(undefined, {})
  const task = store.overview().tasks.find(t => t.status === 'completed')!
  const detail = store.detail(task.id)!
  detail.turns = Array.from({ length: 150 }, (_, i) => ({ ...task.turn, prompt: 'Question ' + (i + 1), index: i + 1 }))
  detail.task = { ...task, turn: detail.turns[149]! }
  detail.blocks = detail.turns.map(turn => ({ kind: 'reply', turnIndex: turn.index, id: String(turn.index), text: 'Answer' }))
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(<MemoryRouter><Detail task={detail.task} now={task.updatedAt} detail={detail}/></MemoryRouter>))
  assert.equal(container.querySelectorAll('.bubble').length, 20)
  assert.equal(container.querySelector('.bubble')?.textContent, 'Question 131')
  await act(() => container.querySelector<HTMLButtonElement>('.older')!.click())
  assert.equal(container.querySelectorAll('.bubble').length, 40)
  assert.equal(container.querySelector('.bubble')?.textContent, 'Question 111')
})

test('reading history keeps the viewport stable until the new output button is pressed', async t => {
  const { store } = createApp(undefined, {})
  const task = store.overview().tasks.find(t => t.status === 'running')!
  const detail = store.detail(task.id)!
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  const render = async () => act(() => root.render(<MemoryRouter>
    <Detail task={task} now={task.updatedAt} detail={{ ...detail }}/>
  </MemoryRouter>))
  await render()
  const stream = container.querySelector<HTMLElement>('.stream')!
  Object.defineProperty(stream, 'scrollHeight', { value: 1000 })
  async function scroll(distance: number) {
    stream.scrollTop = stream.scrollHeight - stream.clientHeight - distance
    await act(() => { stream.dispatchEvent(new window.Event('scroll')) })
  }
  await scroll(42)
  detail.blocks = [...detail.blocks!, { kind: 'reply', turnIndex: 1, id: 'a', text: 'First' }]
  await render()
  assert.equal(stream.scrollTop, stream.scrollHeight)
  await scroll(300)
  const top = stream.scrollTop
  assert.equal(container.querySelector('.jump')?.textContent, '回到底部')
  detail.blocks = [...detail.blocks!, { kind: 'reply', turnIndex: 1, id: 'b', text: 'More' }]
  await render()
  assert.equal(stream.scrollTop, top)
  assert.equal(container.querySelector('.jump')?.textContent, '新输出')
  await act(() => container.querySelector<HTMLButtonElement>('.jump')!.click())
  assert.equal(stream.scrollTop, stream.scrollHeight)
  assert.equal(container.querySelector('.jump'), null)
})

test('inbox groups review and failure, retries the same turn and stops a running task', async t => {
  const { app, store, tick } = createApp(undefined, {})
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => app.request(path, init))
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  const render = async () => act(() => root.render(<MemoryRouter><Overview overview={store.overview()}/></MemoryRouter>))
  const review = store.overview().tasks.find(t => t.status === 'needs_review')!
  const running = store.overview().tasks.find(t => t.status === 'running')!
  await render()
  assert.equal(container.querySelectorAll('.inbox article').length, 1)
  assert.equal(container.querySelectorAll('.running .stop').length, 3)
  assert.equal(container.querySelectorAll('.remaining .stop').length, 1)
  assert.match(container.querySelector('.inbox')!.textContent, /接受/)
  assert.doesNotMatch(container.querySelector('.inbox')!.textContent, /重试/)
  const failed = failCompletedTask(store)
  await render()
  assert.equal(container.querySelectorAll('.inbox article').length, 2)
  assert.equal(container.querySelector('.inbox .button')?.getAttribute('href'), '/tasks/' + failed.id)
  const retry = buttonIn('.inbox .card-footer', '重试')
  await act(async () => { retry.click() })
  tick()
  await render()
  assert.equal(store.overview().tasks.length, 6)
  assert.deepEqual(store.detail(failed.id)?.turns.map(turn => turn.prompt), [failed.turn.prompt, failed.turn.prompt])
  await api.act(review.id, { action: 'reject' })
  await render()
  assert.equal(container.querySelector('.inbox'), null)
  const stop = container.querySelector<HTMLAnchorElement>(`.running a[href="/tasks/${running.id}"]`)!
    .closest('article')!.querySelector<HTMLButtonElement>('.stop')!
  await act(async () => { stop.click() })
  assert.equal(store.detail(running.id)?.task.status, 'stopped')
})

test('title filter composes with provider and status while demo KPI scope remains global', async t => {
  const { store } = createApp(undefined, {})
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  const overview = store.overview()
  const render = async (query: string) => act(() => root.render(
    <MemoryRouter key={query} initialEntries={['/?' + query]}><Overview overview={overview}/></MemoryRouter>))
  await render('q=API&provider=codex&status=streaming')
  assert.equal(container.querySelectorAll('article').length, 1)
  assert.match(container.querySelector('article')!.textContent, /生成 API 参考文档/)
  assert.match(container.querySelector('.kpis')!.textContent, /3 \/ 6.*Token.*6 个可见会话.*模拟主机.*待审批1失败0已完成1/)
  assert.match(container.querySelector('.host')!.textContent, /CPU\d+%.*内存\d+%.*磁盘\d+%/)
  await render('q=api&provider=opencode')
  assert.equal(container.querySelectorAll('article').length, 0)
  assert.match(container.textContent, /没有匹配的任务/)
  await render('q=codex')
  assert.equal(container.querySelectorAll('article').length, 0)
  await render('q=审计')
  assert.match(container.querySelector('article')!.textContent, /审计项目依赖/)
})

test('overview pages the ordered groups together and clamps the last page after live removals', async t => {
  const { app, store } = createApp(undefined, {})
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => app.request(path, init))
  const overview = store.overview()
  const review = overview.tasks.find(task => task.status === 'needs_review')!
  const queued = overview.tasks.find(task => task.status === 'queued')!
  const running = overview.tasks.filter(task => ['running', 'streaming', 'building'].includes(task.status))
  const reviews = Array.from({ length: 13 }, (_, i) => ({ ...review, id: 'review_' + i }))
  const queue = Array.from({ length: 9 }, (_, i) => ({ ...queued, id: 'queued_' + i }))
  const ordered = [...reviews, ...running, ...queue].map(task => '/tasks/' + task.id)
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  const render = (tasks: TaskCardState[]) => act(() => root.render(
    <MemoryRouter><Overview overview={{ ...overview, tasks }}/></MemoryRouter>))
  const cards = () => Array.from(container.querySelectorAll('.card-link'), link => link.getAttribute('href'))
  const prev = () => container.querySelector<HTMLButtonElement>('[aria-label="上一页任务"]')!
  const next = () => container.querySelector<HTMLButtonElement>('[aria-label="下一页任务"]')!
  await render([...queue, ...running, ...reviews])
  assert.ok(prev().disabled)
  assert.deepEqual(cards(), ordered.slice(0, 12))
  assert.equal(container.querySelector('.filters .count')!.textContent, '25')
  assert.equal(container.querySelector('.inbox .count')!.textContent, '13')
  await act(() => next().click())
  assert.deepEqual(cards(), ordered.slice(12, 24))
  await act(() => next().click())
  assert.deepEqual(cards(), ordered.slice(24))
  assert.ok(next().disabled)
  await render([...queue.slice(0, -1), ...running, ...reviews])
  assert.deepEqual(cards(), ordered.slice(12, 24))
  assert.ok(next().disabled)
  await act(() => prev().click())
  assert.deepEqual(cards(), ordered.slice(0, 12))
  await render(queue)
  assert.equal(container.querySelector('.task-pager'), null)
})

test('overview filters all pages, keeps the query on navigation and resets page on filter changes', async t => {
  const { app, store } = createApp(undefined, {})
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => app.request(path, init))
  const overview = store.overview()
  const queued = overview.tasks.find(task => task.status === 'queued')!
  const tasks = Array.from({ length: 26 }, (_, i) => ({
    ...queued, id: 'task_' + i, title: 'Build ' + i, provider: i % 2 ? 'claude' as const : 'codex' as const
  }))
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  function Location() { return <output>{useLocation().search}</output> }
  const render = (search: string) => act(() => root.render(
    <MemoryRouter key={search} initialEntries={['/?' + search]}>
      <Location/><Overview overview={{ ...overview, tasks: [...tasks, ...overview.tasks] }}/>
    </MemoryRouter>))
  const query = () => new URLSearchParams(container.querySelector('output')!.textContent)
  const titles = () => Array.from(container.querySelectorAll('.card-link h3'), el => el.textContent)
  async function filter(label: string, value: string) {
    const field = container.querySelector<HTMLSelectElement>('[aria-label="' + label + '"]')!
    field.value = value
    await act(() => { field.dispatchEvent(new window.Event('change', { bubbles: true })) })
    assert.equal(query().has('page'), false)
  }
  await render('q=BUILD&page=bad')
  assert.equal(titles().length, 12)
  assert.ok(container.querySelector<HTMLButtonElement>('[aria-label="上一页任务"]')!.disabled)
  await render('q=BUILD&page=99')
  assert.deepEqual(titles(), ['Build 24', 'Build 25'])
  await filter('按执行器筛选', 'codex')
  assert.equal(titles()[0], 'Build 0')
  await act(() => container.querySelector<HTMLButtonElement>('[aria-label="下一页任务"]')!.click())
  assert.deepEqual(Object.fromEntries(query()), { q: 'BUILD', provider: 'codex', page: '2' })
  assert.deepEqual(titles(), ['Build 24'])
  await filter('按状态筛选', 'queued')
  assert.equal(titles()[0], 'Build 0')
  await render('q=build+25&provider=claude&status=queued')
  assert.deepEqual(titles(), ['Build 25'])
  await render('q=build+25&provider=codex&status=queued')
  assert.match(container.textContent, /没有匹配的任务/)
  assert.equal(container.querySelector('.task-pager'), null)
})

test('detail switcher starts on the current task and pages without changing the conversation', async t => {
  const { store } = createApp(undefined, {})
  const task = store.tasks()[0]!
  const tasks = [...Array.from({ length: 24 }, (_, i) => ({ ...task, id: 'task_' + i })), task]
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(<MemoryRouter>
    <Detail task={task} detail={store.detail(task.id)} tasks={tasks} now={task.updatedAt}/>
  </MemoryRouter>))
  const links = () => container.querySelectorAll('.task-switcher a[href^="/tasks/"]')
  assert.equal(links().length, 1)
  assert.equal(links()[0]!.getAttribute('aria-current'), 'page')
  await act(() => container.querySelector<HTMLButtonElement>('[aria-label="上一页任务"]')!.click())
  assert.equal(links().length, 12)
  assert.equal(links()[0]!.getAttribute('href'), '/tasks/task_12')
  assert.equal(container.querySelector('.task-heading h1')!.textContent, task.title)
})

test('window dispatch keeps the key through a lost response and rapid clicks, then renews it', async t => {
  const { app, store } = createApp(undefined, {})
  const count = store.tasks().length
  const keys: string[] = []
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    keys.push(JSON.parse(String(init.body)).idempotencyKey)
    const response = await app.request(path, init)
    if (keys.length === 1) throw new Error('Lost response')
    return response
  })
  const commands = taskCommands()
  const send = (prompt = 'Test') => commands.dispatch({ provider: 'mock', taskType: 'general', prompt })
  await assert.rejects(send(), /Lost response/)
  assert.equal((await send()).deduplicated, true)
  assert.equal((await send()).deduplicated, true)
  assert.equal(store.tasks().length, count + 1)
  assert.ok(keys[0] && keys.every(key => key === keys[0]))
  assert.equal((await send('Different')).deduplicated, undefined)
  assert.notEqual(keys[3], keys[0])
})

test('attention cards and detail show measured Codex warnings separately from execution status', async t => {
  const { store } = createApp(undefined, {})
  const overview = store.overview()
  const [running, stopped, other] = overview.tasks
  const task = { ...running!, provider: 'codex' as const, observedTurns: 65, suspectedStuck: true }
  overview.tasks = [
    task,
    { ...stopped!, provider: 'codex', status: 'stopped', observedTurns: 64,
      interrupted: { reason: 'server_restart', at: stopped!.updatedAt } },
    { ...other!, observedTurns: 80, provider: 'opencode' }
  ]
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(<MemoryRouter><Overview overview={overview}/></MemoryRouter>))
  assert.equal(container.querySelectorAll('.task-card').length, 3)
  assert.equal(container.querySelectorAll('.inbox .task-card').length, 2)
  assert.equal(container.querySelectorAll('.turn-count[data-warning]').length, 1)
  assert.match(container.querySelector('.turn-count[data-warning]')!.textContent, /模拟 65 轮/)
  assert.match(container.querySelector('.inbox')!.textContent, /疑似卡住.*已中断/)
  const detail = { ...store.detail(task.id)!, task }
  await act(() => root.render(<MemoryRouter><Detail now={overview.resources.ts} task={task} detail={detail}/></MemoryRouter>))
  assert.match(container.querySelector('.task-heading .turn-count[data-warning]')!.textContent, /65 轮/)
  assert.equal(container.querySelector('.detail-heading .badge')?.textContent, '疑似卡住')
  assert.match(container.querySelector('.detail-heading .actions')!.textContent, /停止/)
})

function buttonIn(selector: string, text: string) {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>(selector + ' button'))
    .find(item => item.textContent === text)
  assert.ok(button, 'Missing button ' + text)
  return button
}

test('inbox approval posts once and locks all controls through the live update', async t => {
  const { app, store } = createApp(undefined, {})
  const review = store.tasks().find(task => task.status === 'needs_review')!
  const sent: string[] = []
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    if (path.endsWith('/action')) {
      sent.push([init.method, path, init.body].join(' '))
      await wait
    }
    return app.request(path, init)
  })
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  const render = () => act(() => root.render(<MemoryRouter><Overview overview={store.overview()}/></MemoryRouter>))
  await render()
  const approve = buttonIn('.inbox .approval-card', '接受')
  await act(() => { approve.click(); approve.click() })
  assert.equal(container.querySelectorAll('.approval-card button:disabled').length, 3)
  assert.deepEqual(sent, ['POST /api/tasks/' + review.id + '/action {"action":"approve","reviewTurn":1}'])
  await act(async () => { release() })
  assert.equal(store.detail(review.id)?.task.status, 'completed')
  assert.equal(approve.disabled, true)
  await render()
  assert.equal(container.querySelector('.approval-card'), null)
})

test('approval is unavailable on read-only cards and unlocks after a failed action', async t => {
  const { app, store } = createApp(undefined, {})
  const overview = store.overview()
  const review = overview.tasks.find(task => task.status === 'needs_review')!
  let requests = 0
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => {
    if (path.endsWith('/action') && ++requests === 1) return new Response(null, { status: 503 })
    return app.request(path, init)
  })
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  const render = (mode: 'demo' | 'real') => act(() => root.render(<MemoryRouter>
    <Overview overview={{ ...overview, resources: { ...overview.resources, mode } }}/>
  </MemoryRouter>))
  await render('real')
  assert.equal(container.querySelector('.approval-card'), null)
  assert.match(container.querySelector('.inbox')!.textContent, /只读/)
  await render('demo')
  const approve = buttonIn('.approval-card', '接受')
  await act(() => approve.click())
  assert.match(container.querySelector('.approval-card')!.textContent, /审批提交失败/)
  assert.equal(approve.disabled, false)
  assert.equal(store.detail(review.id)?.task.status, 'needs_review')
  await act(() => approve.click())
  assert.equal(store.detail(review.id)?.task.status, 'completed')
  assert.equal(requests, 2)
})

test('detail has one approval entry, cancellation sends nothing and confirmed rejection stops the task', async t => {
  const { app, store } = createApp(undefined, {})
  const review = store.tasks().find(task => task.status === 'needs_review')!
  const actions: string[] = []
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => {
    if (path.endsWith('/action')) actions.push([init.method, path, init.body].join(' '))
    return app.request(path, init)
  })
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  const render = (readOnly = false) => {
    const detail = store.detail(review.id)!
    return act(() => root.render(<MemoryRouter initialEntries={['/?tab=logs']}>
      <Detail task={detail.task} detail={detail} now={review.updatedAt} readOnly={readOnly}/>
    </MemoryRouter>))
  }
  await render(true)
  assert.equal(container.querySelector('.approval-card'), null)
  await render()
  assert.equal(container.querySelectorAll('.approval-card').length, 1)
  assert.equal(container.querySelector('.detail-heading .actions'), null)
  const click = (text: string) => act(() => buttonIn('.approval-card', text).click())
  await click('查看变更')
  assert.ok(container.querySelector('.drawer-open .diff'))
  await click('拒绝')
  assert.match(container.querySelector('.approval-card')!.textContent, /停止任务/)
  await click('取消')
  await click('拒绝')
  assert.equal(actions.length, 0)
  await click('确认拒绝')
  assert.deepEqual(actions, ['POST /api/tasks/' + review.id + '/action {"action":"reject","reviewTurn":1}'])
  assert.equal(store.detail(review.id)?.task.status, 'stopped')
  await render()
  assert.equal(container.querySelector('.approval-card'), null)
  assert.match(container.querySelector('.evidence')!.textContent, /失败 1/)
})

test('terminal evidence retries a failed report, renders three check states and only previews net files', async t => {
  const { app, store } = createApp(undefined, {})
  const task = store.tasks().find(item => item.status === 'running')!
  let requests = 0
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => {
    if (path === '/api/tasks/' + task.id + '/report') {
      requests++
      if (requests === 1) return new Response(null, { status: 503 })
      if (requests === 2) return Response.json({ id: task.id, changedFiles: 5 })
    }
    return app.request(path, init)
  })
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  const render = () => {
    const detail = store.detail(task.id)!
    return act(() => root.render(<MemoryRouter>
      <Detail task={detail.task} detail={detail} now={task.updatedAt}/>
    </MemoryRouter>))
  }
  await render()
  assert.equal(requests, 0)
  assert.equal(container.querySelector('.evidence'), null)
  for (let i = 0; i < 4; i++) store.append({ type: 'task.diff', ts: task.updatedAt, taskId: task.id,
    payload: { filePath: 'extra-' + i, additions: 2, deletions: 0, patch: '' } })
  await api.act(task.id, { action: 'stop' })
  await render()
  assert.match(container.querySelector('.evidence [role=alert]')!.textContent, /无法加载验收证据/)
  assert.equal(container.querySelector('.checks, .evidence-files'), null)
  await act(() => buttonIn('.evidence', '重试').click())
  assert.match(container.querySelector('.evidence [role=alert]')!.textContent, /无法加载验收证据/)
  await act(() => buttonIn('.evidence', '重试').click())
  const panel = container.querySelector('.evidence')!
  assert.equal(panel.querySelectorAll('.checks li').length, 7)
  assert.match(panel.textContent, /✓已到终态.*—已上报用量.*✗无工具错误/)
  assert.match(panel.textContent, /5 个文件\+11 −1.*工具 2.*错误 1.*步骤 5.*失败 1/)
  assert.equal(panel.querySelectorAll('code').length, 3)
  assert.equal(requests, 3)
})

test('only nonterminal Codex tasks from turn 65 offer a lazy, retryable brief with a labeled estimate', async t => {
  const { app, store } = createApp(undefined, {})
  const task = store.tasks().find(item => item.provider === 'codex' && item.status === 'streaming')!
  const detail = store.detail(task.id)!
  let requests = 0
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => {
    if (path === '/api/tasks/' + task.id + '/brief' && ++requests === 1)
      return new Response(null, { status: 503 })
    return app.request(path, init)
  })
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  const render = (changes: Partial<TaskCardState>) => {
    const card = { ...task, ...changes }
    return act(() => root.render(<MemoryRouter>
      <Detail task={card} now={task.updatedAt} detail={{ ...detail, task: card }}/>
    </MemoryRouter>))
  }
  await render({ observedTurns: 64 })
  assert.equal(container.querySelector('.turn-warning'), null)
  await render({ observedTurns: 80, provider: 'opencode' })
  assert.equal(container.querySelector('.turn-warning'), null)
  await render({ observedTurns: 65 })
  assert.match(container.textContent, /接近会话轮数上限.*按模拟轮数提醒/)
  assert.equal(requests, 0)
  await act(() => buttonIn('.turn-warning', '查看交接摘要').click())
  assert.match(container.querySelector('.brief [role=alert]')!.textContent, /无法加载交接摘要/)
  await act(() => buttonIn('.brief', '重试').click())
  const brief = await (await app.request('/api/tasks/' + task.id + '/brief')).json()
  assert.equal(container.querySelector('.brief b')!.textContent, '上下文估算 · ' + brief.contextEstimate.estimatedTokens + ' Token')
  assert.match(container.querySelector('.brief')!.textContent, /生成 API 参考文档.*读取 API 定义/)
  await act(() => buttonIn('.turn-warning', '收起').click())
  assert.equal(container.querySelector('.brief'), null)
  await render({ observedTurns: 66, status: 'needs_review' })
  assert.equal(container.querySelector('.turn-warning'), null)
  assert.equal(requests, 2)
})

test('handoff confirmation waits for a second click, carries the brief and navigates to the child at 390px', async t => {
  const { app, store } = createApp(undefined, {})
  const parent = store.tasks().find(task => task.status === 'completed')!
  const detail = store.detail(parent.id)!
  const posts: string[] = []
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => {
    if (path.endsWith('/handoff')) posts.push(String(init.body))
    return app.request(path, init)
  })
  function LocationProbe() {
    return <output data-testid="location">{useLocation().pathname}</output>
  }
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(<MemoryRouter initialEntries={['/tasks/' + parent.id]}>
    <LocationProbe/><Detail task={detail.task} detail={detail} now={parent.updatedAt}/>
  </MemoryRouter>))
  const open = buttonIn('.detail-heading', '交接续跑')
  await act(() => open.click())
  assert.ok(container.querySelector('.handoff-confirm'))
  assert.equal(posts.length, 0)
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  assert.match(container.querySelector('.handoff-preview')!.textContent!, /已完成.*模拟轮数.*最后回复摘录/)
  const instruction = container.querySelector<HTMLTextAreaElement>('[aria-label="追加交接指令"]')!
  Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!.call(instruction, '确认后继续测试')
  await act(() => instruction.dispatchEvent(new window.Event('input', { bubbles: true })))
  await act(() => buttonIn('.handoff-confirm', '确认交接续跑').click())
  assert.equal(posts.length, 1)
  assert.match(posts[0]!, /idempotencyKey/)
  const child = store.tasks().find(task => task.parentTaskId === parent.id && task.source === 'handoff')!
  assert.equal(container.querySelector('[data-testid="location"]')?.textContent, '/tasks/' + child.id)
  t.diagnostic('390px simulated viewport: handoff confirmation rendered without horizontal overflow')
})

test('notification intents only preselect a decision, require confirmation and use the current turn action endpoint', async t => {
  const { app, store } = createApp(undefined, {})
  const review = store.tasks().find(task => task.status === 'needs_review')!
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => {
    if (path.endsWith('/action')) calls.push([init.method, path, init.body].join(' '))
    return app.request(path, init)
  })
  const root = createRoot(document.getElementById('root')!)
  t.after(() => act(() => root.unmount()))
  const render = (intent: string) => act(() => root.render(
    <MemoryRouter key={intent} initialEntries={['/tasks/' + review.id + '?review=' + intent]}>
      <Detail task={review} detail={store.detail(review.id)} now={review.updatedAt}/>
    </MemoryRouter>))
  await render('deny')
  assert.ok(buttonIn('.approval-card', '确认拒绝'))
  await act(() => buttonIn('.approval-card', '取消').click())
  await render('approve')
  assert.equal(calls.length, 0)
  assert.equal(store.detail(review.id)!.task.status, 'needs_review')
  await act(() => buttonIn('.approval-card', '确认接受').click())
  assert.deepEqual(calls, ['POST /api/tasks/' + review.id + '/action {"action":"approve","reviewTurn":1}'])
  assert.equal(store.detail(review.id)!.task.status, 'completed')
})

test('overview uses the configured usage zone and public host label, marking simulated readings', async t => {
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  const config = { RELAYDOCK_TIME_ZONE: 'America/New_York', RELAYDOCK_HOST_LABEL: '构建机' }
  let hub = createApp(undefined, {})
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => hub.app.request(path, init))
  async function render(env: NodeJS.ProcessEnv, zone: string, host: string) {
    hub = createApp(undefined, env)
    await act(() => root.render(<MemoryRouter><Overview overview={hub.store.overview()}/></MemoryRouter>))
    const label = container.querySelector('.metric [title]')!
    assert.equal(label.textContent, '今日用量 · ' + zone)
    assert.equal(label.getAttribute('title'), zone)
    assert.equal(container.querySelector('.metric.host .muted')?.textContent, host)
  }
  await render({ RELAYDOCK_CODEX: '1' }, 'Asia/Shanghai', '主机 · ' + hostname())
  await render({ RELAYDOCK_CODEX: '1', ...config }, 'America/New_York', '主机 · 构建机')
  await render({}, 'Asia/Shanghai', '模拟主机')
  await render(config, 'America/New_York', '模拟主机 · 构建机')
})

test('localized errors retain the server reason needed for workspace recovery', async t => {
  const reason = 'Workspace missing. Choose an existing absolute directory.'
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: reason }, { status: 409 }))
  await assert.rejects(api.resume('archive', { instruction: '继续' }), error =>
    error instanceof ApiError && error.status === 409 && error.reason === reason &&
    error.message === '工作目录不存在，请指定已有目录的绝对路径。')
})
