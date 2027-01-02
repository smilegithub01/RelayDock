/* global self, caches, URL, fetch, Response */

const CACHE_VERSION = 'v3'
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
  if (request.headers.has('Authorization')) return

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

// Only completions can add a bounded, single-line display title. URLs and actions are local.
const messages = {
  completed: '任务已完成',
  needs_review: '有任务等待审批',
  failed: '有任务执行失败',
  suspected_stuck: '有任务可能卡住了',
  handoff: '有任务建议交接',
  test: '这是一条测试推送',
}

const executors = {
  codex: 'Codex', claude: 'Claude Code', opencode: 'OpenCode', antigravity: 'Antigravity', mock: 'Mock'
}

function taskId(value) {
  return typeof value === 'string' && /^t_[\w-]+$/.test(value) ? value : undefined
}

self.addEventListener('push', event => {
  let payload
  try { payload = event.data?.json() } catch { return }
  if (typeof payload?.kind !== 'string') return
  const demo = payload.kind.startsWith('demo:')
  const kind = demo ? payload.kind.slice(5) : payload.kind
  const id = kind === 'test' ? undefined : taskId(payload.taskId)
  if (!Object.hasOwn(messages, kind) || (!id && kind !== 'test')) return
  let body = messages[kind]
  if (kind === 'completed') {
    const { title, executor } = payload
    if (typeof executor !== 'string' || !Object.hasOwn(executors, executor) || demo !== (executor === 'mock') ||
        typeof title !== 'string' || !title.trim() || Array.from(title).length > 40 ||
        /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(title)) return
    body += ' · ' + executors[executor] + ' · ' + title
  }
  const title = demo ? 'RelayDock · 演示' : 'RelayDock'
  const options = {
    icon: '/relaydock-icon-192.png', body,
    tag: `relaydock-${kind}-${id ?? 'test'}`, data: { taskId: id, kind }
  }
  const show = () => self.registration.showNotification(title, options)
  if (kind === 'needs_review' && self.Notification?.maxActions !== 0) {
    const actions = [{ action: 'approve', title: '接受' }, { action: 'deny', title: '拒绝' }]
    event.waitUntil(self.registration.showNotification(title, { ...options, actions }).catch(show))
  } else event.waitUntil(show())
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const data = event.notification.data
  const id = taskId(data?.taskId)
  const path = id ? '/tasks/' + id : '/inbox'
  const choice = id && data.kind === 'needs_review' && ['approve', 'deny'].includes(event.action)
  // Only the authenticated foreground page can submit a decision for the displayed turn.
  event.waitUntil(self.clients.openWindow(path + (choice ? '?review=' + event.action : '')))
})
