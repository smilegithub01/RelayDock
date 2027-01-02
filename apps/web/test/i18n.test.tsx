import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { createApp } from '../../server/src/app.js'
import { ApiError } from '../src/feed.js'
import { browserLanguage, LanguageProvider, LanguageSelect, locales, lookup } from '../src/i18n.js'
import { messages } from '../src/messages.js'
import { Overview } from '../src/Overview.js'
import { Shell } from '../src/Shell.js'

const { window } = new JSDOM('<div id="root"></div>', { url: 'http://localhost', pretendToBeVisual: true })
Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
const container = document.getElementById('root')!

async function choose(value: string) {
  const field = container.querySelector<HTMLSelectElement>('.language-select select')!
  await act(() => {
    field.value = value
    field.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
}

test('only zh browser locales select Chinese', () => {
  for (const language of ['zh', 'zh-Hant-TW', 'ZH-cn']) assert.equal(browserLanguage(language), 'zh')
  for (const language of ['en', 'en-GB', 'fr-CA', 'ja', '']) assert.equal(browserLanguage(language), 'en')
})

test('both dictionaries have matching placeholders and unknown keys never reach the UI', () => {
  for (const [key, { en, zh }] of Object.entries(messages)) {
    assert.ok(en.trim() && zh.trim(), key)
    assert.doesNotMatch(en, /\p{Script=Han}/u, key)
    assert.deepEqual(en.match(/\{\w+\}/g)?.sort(), zh.match(/\{\w+\}/g)?.sort(), key)
  }
  for (const language of ['en', 'zh'] as const) {
    assert.equal(lookup(language, 'missing.internal.key'), '—')
    assert.equal(lookup(language, 'constructor'), '—')
  }
})

test('numbers, compact units, timestamps and recovery errors use the selected locale', () => {
  const time = '2027-03-10T14:05:06'
  const error = new ApiError('Workspace missing. Choose an existing absolute directory.', 409)
  for (const { locale, fmt, t } of Object.values(locales)) {
    assert.equal(fmt.number(12345.67), (12345.67).toLocaleString(locale))
    assert.equal(fmt.dateTime(time), new Date(time).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'medium' }))
    assert.match(t('turn', { turn: 1234 }), /1,234/)
  }
  assert.equal(locales.en.fmt.compact(12000), '12K')
  assert.equal(locales.zh.fmt.compact(12000), '1.2万')
  assert.notEqual(locales.en.fmt.shortTime(time), locales.zh.fmt.shortTime(time))
  assert.equal(locales.en.errorText(error), error.reason)
  assert.match(locales.zh.errorText(error), /绝对路径/)
  assert.equal(error.status, 409)
})

test('English MockAdapter overview switches in place, keeps filters and persists only the language', async t => {
  const { app, store } = createApp(undefined, {})
  t.mock.method(globalThis, 'fetch', (path: string, init: RequestInit) => app.request(path, init))
  t.mock.getter(navigator, 'language', () => 'en-US')
  const root = createRoot(container)
  t.after(async () => {
    await act(() => root.unmount())
    window.localStorage.clear()
  })
  const render = (key: string) => act(() => {
    const overview = store.overview()
    root.render(<MemoryRouter><LanguageProvider key={key}>
      <Shell connection="Live" overview={overview}><Overview overview={overview}/></Shell>
    </LanguageProvider></MemoryRouter>)
  })
  await render('first')
  assert.equal(document.documentElement.lang, 'en-US')
  assert.doesNotMatch(container.textContent, /\p{Script=Han}/u)
  assert.match(container.textContent, /Demo workspace/)
  assert.equal(new Set(Array.from(container.querySelectorAll('svg.bot'), el => el.getAttribute('data-bot'))).size, 6)
  assert.equal(window.localStorage.length, 0)
  const filter = container.querySelector<HTMLSelectElement>('[aria-label="Filter by status"]')!
  await act(() => {
    filter.value = 'building'
    filter.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  const input = container.querySelector('#dispatch')
  await choose('zh')
  assert.equal(container.querySelector('#dispatch'), input)
  assert.equal(container.querySelector('[aria-label="按状态筛选"]'), filter)
  assert.equal(filter.value, 'building')
  assert.equal(container.querySelector('.badge')?.textContent, '构建中')
  assert.equal(document.documentElement.lang, 'zh-CN')
  assert.equal(window.localStorage.length, 1)
  assert.equal(window.localStorage.getItem('relaydock.language'), 'zh')
  await render('reload')
  assert.match(document.title, /智能体工作区/)
  assert.equal(container.querySelector('.badge')?.textContent, '构建中')
  await choose('auto')
  assert.equal(window.localStorage.length, 0)
  assert.equal(document.documentElement.lang, 'en-US')
  assert.equal(container.querySelector('.badge')?.textContent, 'Building')
})

test('invalid or blocked storage falls back to the browser and still allows changes', async t => {
  t.mock.getter(navigator, 'language', () => 'zh-TW')
  const root = createRoot(container)
  t.after(async () => {
    await act(() => root.unmount())
    window.localStorage.clear()
  })
  const render = (key: string) => act(() => root.render(<LanguageProvider key={key}><LanguageSelect/></LanguageProvider>))
  window.localStorage.setItem('relaydock.language', 'invalid')
  await render('invalid')
  assert.equal(document.documentElement.lang, 'zh-CN')
  const blocked = () => { throw new Error('Storage disabled') }
  t.mock.method(window.Storage.prototype, 'getItem', blocked)
  t.mock.method(window.Storage.prototype, 'setItem', blocked)
  await render('blocked')
  assert.equal(document.documentElement.lang, 'zh-CN')
  await choose('en')
  assert.equal(document.documentElement.lang, 'en-US')
  assert.match(document.title, /Agent workspace/)
})

test('demo labels leave user titles and live executor output untouched', () => {
  const { store } = createApp(undefined, {})
  const seed = store.overview().tasks.find(item => item.id === 't_106')!
  const task = { ...seed, id: 'user-task', executor: 'codex' as const }
  assert.notEqual(locales.en.titleOf(seed), seed.title)
  assert.equal(locales.en.titleOf({ ...seed, id: task.id }), seed.title)
  assert.equal(locales.en.titleOf(task), task.title)
  assert.equal(locales.en.summaryOf(task), task.recentLogs.at(-1))
  assert.equal(locales.en.stepOf(task), task.stepLabel)
})
