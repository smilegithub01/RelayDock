import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { cliProviders, pushTitleLimit } from '@relaydock/protocol'

test('manifest keeps the install shell and icons under the site root or demo subdirectory', async () => {
  const manifest: {
    name: string
    display: string
    start_url: string
    scope: string
    theme_color: string
    background_color: string
    icons: { src: string }[]
  } = JSON.parse(await readFile(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'))
  assert.equal(manifest.name, 'RelayDock')
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.theme_color, '#0A0A0C')
  assert.equal(manifest.background_color, '#0A0A0C')
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0)
  for (const icon of manifest.icons) await access(new URL('../public/' + icon.src, import.meta.url))
  for (const base of ['https://example.org/', 'https://example.org/RelayDock/']) {
    const url = new URL('manifest.webmanifest', base)
    assert.equal(new URL(manifest.start_url, url).href, base)
    assert.equal(new URL(manifest.scope, url).href, base)
    for (const icon of manifest.icons) {
      const src = new URL(icon.src, url)
      assert.equal(new URL('.', src).href, base)
    }
  }
})

test('the iOS viewport and app container respect all four safe area insets', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8')
  const { window } = new JSDOM(html, { url: 'http://localhost/' })
  const { document } = window
  const meta = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content
  assert.match(meta('viewport') ?? '', /\bviewport-fit=cover\b/)
  assert.equal(meta('theme-color'), '#0A0A0C')
  assert.equal(meta('apple-mobile-web-app-status-bar-style'), 'black-translucent')

  const style = document.createElement('style')
  style.textContent = await readFile(new URL('../src/style.css', import.meta.url), 'utf8')
  document.head.append(style)
  const root = window.getComputedStyle(document.documentElement)
  for (const side of ['top', 'right', 'bottom', 'left']) {
    assert.equal(root.getPropertyValue(`--safe-${side}`), `env(safe-area-inset-${side}, 0px)`)
  }
  assert.equal(window.getComputedStyle(document.getElementById('root')!).padding,
    'var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left)')
})

test('service worker keeps API and token responses out of caches, caches static assets, and expires old versions', async () => {
  const source = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8')
  assert.match(source, /isApi\(url\)/)
  assert.match(source, /url\.searchParams\.has\('token'\)/)
  assert.match(source, /if \(request\.mode === 'navigate'\)/)
  assert.match(source, /if \(isStaticAsset\(request, url\)\)/)
  assert.match(source, /cache\.put\(request, response\.clone\(\)\)/)
  assert.match(source, /key\.startsWith\('relaydock-static-'\) && key !== STATIC_CACHE/)
  const apiGuard = source.indexOf('if (!sameOrigin(url) || isApi(url) || url.searchParams.has(\'token\')) return')
  const responseCache = source.indexOf('cache.put(request, response.clone())')
  assert.ok(apiGuard >= 0 && apiGuard < responseCache)
})

test('worker displays short completion titles and executors, restricts actions to reviews and opens local task details', async () => {
  const { runInNewContext } = await import('node:vm')
  const source = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8')
  interface Notice {
    title: string
    options: { body: string; tag: string; data: unknown; actions?: { action: string; title: string }[] }
  }
  const listeners = new Map<string, (event: object) => void>()
  const notifications: Notice[] = []
  const opened: string[] = []
  let closed = 0
  const self = {
    addEventListener(name: string, listener: (event: object) => void) { listeners.set(name, listener) },
    Notification: { maxActions: 2 },
    registration: {
      async showNotification(title: string, options: Notice['options']) { notifications.push({ title, options }) }
    },
    clients: { async openWindow(path: string) { opened.push(path) } }
  }
  runInNewContext(source, { self })
  function dispatch(name: string, fields: object) {
    let pending: Promise<void> | undefined
    listeners.get(name)!({ ...fields, waitUntil(result: Promise<void>) { pending = result } })
    return pending
  }
  const push = (kind: string, id = 't_review-1', fields = {}) => dispatch('push', {
    data: { json: () => ({ kind, taskId: id, body: 'private', url: 'https://example.org', token: 'private', ...fields }) }
  })
  const click = (action = '') => dispatch('notificationclick', {
    action, notification: { data: notifications.at(-1)!.options.data, close() { closed++ } }
  })
  await push('unknown')
  await push('needs_review', '../other')
  await push('completed', '../other', { title: 'Release', executor: 'codex' })
  await push('completed', 't_bad', { title: 'Release', executor: 'unknown' })
  await push('completed', 't_bad', { title: 'Release', executor: 'mock' })
  await push('completed', 't_bad', { title: 'a\nb', executor: 'codex' })
  await push('completed', 't_bad', { title: 'a'.repeat(pushTitleLimit + 1), executor: 'codex' })
  assert.equal(notifications.length, 0)
  await push('demo:needs_review')
  const notice = notifications[0]!
  assert.match(notice.title, /演示/)
  assert.equal(notice.options.actions?.map(action => action.title).join('/'), '接受/拒绝')
  assert.doesNotMatch(JSON.stringify(notice), /private|example.org|token/)
  await click('approve')
  await click('deny')
  await click()
  await click('invalid')
  assert.deepEqual(opened, ['/tasks/t_review-1?review=approve', '/tasks/t_review-1?review=deny',
    '/tasks/t_review-1', '/tasks/t_review-1'])
  assert.equal(closed, 4)
  self.Notification.maxActions = 0
  await push('needs_review')
  assert.equal(notifications.at(-1)!.options.tag, notice.options.tag)
  assert.equal(notifications.at(-1)!.options.actions, undefined)
  self.Notification.maxActions = 2
  for (const kind of ['failed', 'suspected_stuck', 'handoff', 'test']) {
    await push(kind)
    assert.equal(notifications.at(-1)!.options.actions, undefined)
    await click('approve')
    assert.equal(opened.at(-1), kind === 'test' ? '/inbox' : '/tasks/t_review-1')
  }
  const title = '🚀'.repeat(pushTitleLimit)
  for (const executor of [...cliProviders, 'mock']) {
    const demo = executor === 'mock'
    await push(demo ? 'demo:completed' : 'completed', 't_done', { executor, title })
    const completion = notifications.at(-1)!
    assert.equal(completion.title, demo ? 'RelayDock · 演示' : 'RelayDock')
    assert.match(completion.options.body, new RegExp('任务已完成 · ' + executor + '.* · ' + title, 'i'))
    assert.doesNotMatch(JSON.stringify(completion), /private|example.org|token/)
    assert.equal(completion.options.actions, undefined)
    await click('approve')
    assert.equal(opened.at(-1), '/tasks/t_done')
  }
})
