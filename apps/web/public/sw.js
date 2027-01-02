/* global self, caches, URL, fetch, Response */

const CACHE_VERSION = 'v1'
const STATIC_CACHE = `relaydock-static-${CACHE_VERSION}`
const SHELL_URLS = ['/', '/index.html', '/manifest.webmanifest', '/relaydock-icon.svg', '/relaydock-icon-192.png', '/relaydock-icon-512.png']

function sameOrigin(url) {
  return url.origin === self.location.origin
}

function isApi(url) {
  return url.pathname === '/api' || url.pathname.startsWith('/api/')
}

function isStaticAsset(request, url) {
  return ['script', 'style', 'image', 'font', 'manifest'].includes(request.destination) ||
    /\.(?:css|js|mjs|svg|png|jpg|jpeg|webp|gif|ico|woff2?|ttf|otf|webmanifest)$/i.test(url.pathname)
}

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then(cache => cache.addAll(SHELL_URLS))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([
    caches.keys().then(keys => Promise.all(keys
      .filter(key => key.startsWith('relaydock-static-') && key !== STATIC_CACHE)
      .map(key => caches.delete(key)))),
    self.clients.claim(),
  ]))
})

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (!sameOrigin(url) || isApi(url) || url.searchParams.has('token')) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).then(response => {
        if (response.ok) {
          void caches.open(STATIC_CACHE).then(cache => cache.put('/index.html', response.clone()))
        }
        return response
      }).catch(async () =>
        await caches.match(request) ?? await caches.match('/index.html') ?? Response.error()
      )
    )
    return
  }

  if (isStaticAsset(request, url)) {
    event.respondWith(
      caches.match(request).then(cached => cached ?? fetch(request).then(response => {
        if (response.ok) {
          void caches.open(STATIC_CACHE).then(cache => cache.put(request, response.clone()))
        }
        return response
      }))
    )
  }
})
