import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'

test('manifest declares the standalone RelayDock install shell', async () => {
  const manifest = JSON.parse(await readFile(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8')) as Record<string, unknown>
  assert.equal(manifest.name, 'RelayDock')
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.start_url, '/')
  assert.equal(manifest.theme_color, '#0A0A0C')
  assert.equal(manifest.background_color, '#0A0A0C')
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0)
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
