import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { roles } from '@relaydock/protocol'
import type { TaskCardState, TaskVerification } from '@relaydock/protocol'
import { createApp } from '../../server/src/app.js'
import { Shell } from '../src/Shell.js'
import { Overview } from '../src/Overview.js'
import { Detail } from '../src/Detail.js'
import { LanguageProvider } from '../src/i18n.js'
import { VerificationPanel } from '../src/TaskEvidence.js'
import { validateEvidence } from '../../server/src/verification.js'

const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true, url: 'http://localhost' })
const { window } = dom
Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', {
  get() { return this.className === 'log-viewport' ? 320 : 38 }
})
Object.defineProperty(window.HTMLElement.prototype, 'offsetWidth', { value: 390 })
Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { get() { return this.offsetHeight } })
Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get() { return this.offsetWidth } })
window.HTMLElement.prototype.scrollTo = function () {
  // jsdom has no layout; the stub only prevents scroll errors in the virtualized log list.
}

test('the dispatch form role selection and task cards expose the role', async t => {
  const { app, store } = createApp(undefined, {})
  const response = await app.request('/api/tasks/dispatch', {
    method: 'POST', body: JSON.stringify({ provider: 'mock', taskType: 'general', prompt: 'Research the cache option.', role: 'research' })
  })
  assert.equal(response.status, 201)
  const task: TaskCardState = await response.json()
  const overview = store.overview()
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(<MemoryRouter>
    <Shell overview={overview} connection="Live"><Overview overview={overview}/></Shell>
  </MemoryRouter>))
  const roleSelect = container.querySelector('select[aria-label="任务角色"]')
  assert.ok(roleSelect)
  const optionValues = Array.from(roleSelect.querySelectorAll('option')).map(option => option.getAttribute('value'))
  assert.deepEqual(optionValues, ['', ...roles])
  const optionLabels = Array.from(roleSelect.querySelectorAll('option')).map(option => option.textContent)
  assert.deepEqual(optionLabels, ['无角色', '调研', '需求整理', '执行', '性能优化', '验收', '独立验收'])
  const card = container.querySelector(`a[href="/tasks/${task.id}"]`)!.closest('article')!
  assert.match(card.textContent!, /角色 · 调研/)
  const detail = store.detail(task.id)!
  await act(() => root.render(<MemoryRouter><Detail now={overview.resources.ts} task={task} detail={detail}/></MemoryRouter>))
  assert.match(container.textContent!, /角色 · 调研/)
})

test('verification distinguishes absent evidence, failed fields and a cited verdict in both languages', async t => {
  const container = document.getElementById('root')!
  const root = createRoot(container)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(<VerificationPanel/>))
  assert.match(container.textContent!, /无证据包/)
  assert.match(container.textContent!, /暂无裁决/)
  const value = {
    ...validateEvidence({}),
    verdict: {
      verdict: 'fail', checks: [{ check: 'Build', result: 'fail', evidence: 'build.log', missing: 'Exit code' }]
    }
  } satisfies TaskVerification
  window.localStorage.setItem('relaydock.language', 'en')
  t.after(() => window.localStorage.clear())
  await act(() => root.render(<LanguageProvider><VerificationPanel value={value}/></LanguageProvider>))
  assert.match(container.textContent!, /Evidence checklistFailed/)
  assert.match(container.textContent!, /Git commit hash required/)
  assert.match(container.textContent!, /Verifier verdictFailed/)
  assert.match(container.textContent!, /build.log/)
  assert.match(container.textContent!, /Exit code/)
  assert.equal(container.querySelectorAll('.verification li .removed').length, value.validation.checks.length)
})
