import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

test('manifest declares the standalone RelayDock install shell', async () => {
  const manifest = JSON.parse(await readFile(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8')) as Record<string, unknown>
  assert.equal(manifest.name, 'RelayDock')
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.start_url, '/')
  assert.equal(manifest.theme_color, '#0A0A0C')
  assert.equal(manifest.background_color, '#0A0A0C')
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0)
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
