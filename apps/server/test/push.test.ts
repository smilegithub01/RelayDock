import assert from 'node:assert/strict'
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, randomUUID, verify } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { inboxKind, pushTitleLimit, type PushRegistration, type TaskCardState } from '@relaydock/protocol'
import { createApp } from '../src/app.js'

function browser() {
  const client = createECDH('prime256v1')
  const auth = randomBytes(16)
  const subscription: PushRegistration = {
    endpoint: 'https://web.push.apple.com/' + randomUUID(),
    keys: { p256dh: client.generateKeys().toString('base64url'), auth: auth.toString('base64url') }
  }
  // Decode the wire format independently, using only the browser's keys.
  function decrypt(body: Buffer) {
    assert.equal(body.readUInt32BE(16), 4096)
    assert.equal(body[20], 65)
    const sender = body.subarray(21, 86)
    const info = Buffer.concat([Buffer.from('WebPush: info\0'), client.getPublicKey(), sender])
    const secret = Buffer.from(hkdfSync('sha256', client.computeSecret(sender), auth, info, 32))
    const salt = body.subarray(0, 16)
    const key = Buffer.from(hkdfSync('sha256', secret, salt, 'Content-Encoding: aes128gcm\0', 16))
    const nonce = Buffer.from(hkdfSync('sha256', secret, salt, 'Content-Encoding: nonce\0', 12))
    const decipher = createDecipheriv('aes-128-gcm', key, nonce)
    decipher.setAuthTag(body.subarray(-16))
    const decoded = Buffer.concat([decipher.update(body.subarray(86, -16)), decipher.final()])
    assert.equal(decoded.at(-1), 2)
    return JSON.parse(decoded.subarray(0, -1).toString()) as unknown
  }
  return { subscription, decrypt }
}

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'relaydock-webpush-'))
  const token = randomUUID()
  const env = { RELAYDOCK_DATA_DIR: directory, RELAYDOCK_TOKEN: token, RELAYDOCK_VAPID_SUBJECT: 'mailto:ops@example.org',
    RELAYDOCK_STUCK_THRESHOLD_MS: '50' }
  const start = () => createApp(undefined, env)
  let hub = start()
  t.after(() => { hub.shutdown(); rmSync(directory, { recursive: true, force: true }) })
  const sends: { url: string; headers: Headers; body: Buffer; init: RequestInit }[] = []
  let result = 201
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    sends.push({ url, headers: new Headers(init.headers), body: init.body as Buffer, init })
    if (!result) throw new DOMException('Timeout', 'TimeoutError')
    return new Response(null, { status: result })
  })
  const request = (path: string, data?: unknown, auth = true) => hub.app.request('/api/' + path, {
    method: data === undefined ? 'GET' : 'POST', body: JSON.stringify(data),
    headers: auth ? { Authorization: 'Bearer ' + token } : {}
  })
  const push = (name: string, data?: unknown) => request('push/' + name, data)
  return {
    get hub() { return hub }, directory, sends, request, push,
    restart() { hub.shutdown(); hub = start() },
    respond(status: number) { result = status },
    async review(title?: string) {
      const response = await request('tasks/dispatch', {
        provider: 'codex', taskType: 'review', title, prompt: 'private prompt and code', jobCardPath: '/private/job.md'
      })
      const { id } = await response.json() as TaskCardState
      for (let i = 0; i < 12; i++) hub.tick()
      const task = hub.store.detail(id)!.task
      assert.equal(task.status, 'needs_review')
      return task
    }
  }
}

test('push CRUD is bearer-only, upserts per endpoint and persists the private key and deletion', async t => {
  const f = fixture(t)
  const { subscription } = browser()
  const { endpoint } = subscription
  const publicHub = createApp(undefined, {})
  for (const name of ['config', 'subscribe', 'status', 'unsubscribe', 'test']) {
    const data = name === 'config' ? undefined : subscription
    const path = 'push/' + name
    assert.equal((await f.request(path, data, false)).status, 401)
    assert.equal((await publicHub.app.request('/api/' + path, { method: data ? 'POST' : 'GET' })).status, 403)
  }
  const config = await f.push('config')
  assert.equal(config.headers.get('Cache-Control'), 'no-store')
  const saved = await config.json()
  assert.deepEqual(Object.keys(saved), ['publicKey'])
  assert.equal(Buffer.from(saved.publicKey, 'base64url').length, 65)
  const path = join(f.directory, 'relaydock-push.json')
  assert.equal(statSync(path).mode & 0o777, 0o600)
  const status = async () => (await f.push('status', { endpoint })).json()
  assert.deepEqual(await status(), { subscribed: false })
  for (const bad of ['http://web.push.apple.com/invalid', 'https://localhost/x', 'https://example.org/x',
    'https://web.push.apple.com.example.org/x', 'https://user@fcm.googleapis.com/x', 'https://fcm.googleapis.com:1234/x'])
    assert.equal((await f.push('subscribe', { ...subscription, endpoint: bad })).status, 400)
  assert.equal((await f.push('subscribe', { endpoint, keys: { ...subscription.keys, auth: 'bad' } })).status, 400)
  assert.equal((await f.push('subscribe', { ...subscription, notifyCompleted: 'false' })).status, 400)
  assert.equal((await f.push('subscribe', { endpoint, keys: { ...subscription.keys, p256dh: 'A'.repeat(87) } })).status, 400)
  const updated = browser()
  for (const keys of [subscription.keys, updated.subscription.keys]) {
    const response = await f.push('subscribe', { keys, endpoint, ignored: 'not stored' })
    assert.deepEqual(await response.json(), { subscribed: true })
  }
  const stored = readFileSync(path, 'utf8')
  assert.ok(!stored.includes('not stored') && !stored.includes(subscription.keys.auth))
  f.restart()
  assert.deepEqual(await (await f.push('config')).json(), saved)
  assert.deepEqual(await status(), { subscribed: true, notifyCompleted: true })
  assert.equal((await f.push('test', { endpoint })).status, 200)
  assert.equal(f.sends.length, 1)
  assert.deepEqual(updated.decrypt(f.sends[0]!.body), { kind: 'test' })
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await (await f.push('unsubscribe', { endpoint })).json(), { subscribed: false })
  f.restart()
  assert.deepEqual(await status(), { subscribed: false })
  assert.equal((await f.push('test', { endpoint })).status, 404)
  assert.ok(!readFileSync(path, 'utf8').includes(endpoint))
})

test('VAPID signs the service origin and encrypted review contains only task ID and generic message key', async t => {
  const f = fixture(t)
  const client = browser()
  const { publicKey } = await (await f.push('config')).json() as { publicKey: string }
  await f.push('subscribe', client.subscription)
  const task = await f.review()
  assert.equal(f.sends.length, 1)
  const { url, headers, body, init } = f.sends[0]!
  assert.equal(url, client.subscription.endpoint)
  assert.equal(init.method, 'POST')
  assert.equal(init.redirect, 'error')
  assert.ok(init.signal)
  assert.equal(headers.get('content-encoding'), 'aes128gcm')
  assert.equal(headers.get('ttl'), '300')
  assert.match(headers.get('topic')!, /^[\w-]{32}$/)
  const match = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(headers.get('authorization')!)
  assert.ok(match)
  assert.equal(match[4], publicKey)
  const point = Buffer.from(publicKey, 'base64url')
  const key = createPublicKey({ format: 'jwk', key: {
    kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url')
  } })
  assert.ok(verify('sha256', Buffer.from(match[1] + '.' + match[2]),
    { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(match[3]!, 'base64url')))
  const claims = JSON.parse(Buffer.from(match[2]!, 'base64url').toString())
  assert.equal(claims.aud, 'https://web.push.apple.com')
  assert.equal(claims.sub, 'mailto:ops@example.org')
  const now = Date.now() / 1000
  assert.ok(claims.exp > now && claims.exp <= now + 86400)
  assert.deepEqual(client.decrypt(body), { taskId: task.id, kind: 'demo:needs_review' })
  await f.push('test', client.subscription)
  assert.ok(!body.subarray(0, 16).equals(f.sends[1]!.body.subarray(0, 16)))
  assert.ok(!body.subarray(21, 86).equals(f.sends[1]!.body.subarray(21, 86)))
})

test('MockAdapter approval sends one default-on completion with only the short title, executor and routing data', async t => {
  const f = fixture(t)
  const client = browser()
  await f.push('subscribe', client.subscription)
  const prefix = '🚀'.repeat(pushTitleLimit - 1)
  const { id } = await f.review(prefix + 'omitted suffix')
  const approve = () => f.request('tasks/' + id + '/action', { action: 'approve', reviewTurn: 1 })
  assert.equal((await approve()).status, 200)
  assert.equal((await approve()).status, 200)
  const task = f.hub.store.detail(id)!.task
  assert.equal(task.status, 'completed')
  assert.equal(inboxKind(task), undefined)
  f.restart()
  for (const action of ['hide', 'restore'])
    assert.equal((await f.request('visibility', { scope: 'tasks', action, id })).status, 200)
  f.hub.store.append({ type: 'task.state', ts: task.updatedAt, payload: task })
  assert.deepEqual(f.sends.map(send => client.decrypt(send.body)), [
    { taskId: id, kind: 'demo:needs_review' },
    { taskId: id, kind: 'demo:completed', executor: 'mock', title: prefix + '…' }
  ])
})

test('legacy subscriptions default to completion alerts without replaying saved tasks', async t => {
  const f = fixture(t)
  const client = browser()
  const { endpoint } = client.subscription
  await f.push('config')
  const path = join(f.directory, 'relaydock-push.json')
  const saved = JSON.parse(readFileSync(path, 'utf8')) as { privateKey: string }
  writeFileSync(path, JSON.stringify({ ...saved, devices: [client.subscription] }))
  f.restart()
  assert.deepEqual(await (await f.push('status', { endpoint })).json(), { subscribed: true, notifyCompleted: true })
  assert.equal(f.sends.length, 0)
  const { id } = await f.review('Check layout')
  assert.equal((await f.request('tasks/' + id + '/action', { action: 'approve' })).status, 200)
  assert.deepEqual(client.decrypt(f.sends.at(-1)!.body),
    { taskId: id, kind: 'demo:completed', executor: 'mock', title: 'Check layout' })
})

test('completion opt-out persists per browser across key refresh and restart, and prompt titles stay private', async t => {
  const f = fixture(t)
  const enabled = browser()
  const muted = browser()
  await f.push('subscribe', enabled.subscription)
  await f.push('subscribe', { ...muted.subscription, keys: browser().subscription.keys, notifyCompleted: false })
  await f.push('subscribe', muted.subscription)
  f.restart()
  assert.deepEqual(await (await f.push('status', muted.subscription)).json(), { subscribed: true, notifyCompleted: false })
  const { id, title } = await f.review()
  assert.equal(title, 'private prompt and code')
  assert.equal((await f.request('tasks/' + id + '/action', { action: 'approve', reviewTurn: 1 })).status, 200)
  const messages = (client: ReturnType<typeof browser>) => f.sends
    .filter(send => send.url === client.subscription.endpoint).map(send => client.decrypt(send.body))
  const review = { taskId: id, kind: 'demo:needs_review' }
  const completion = { taskId: id, kind: 'demo:completed', executor: 'mock', title: '任务 ' + id.slice(2, 10) }
  assert.deepEqual(messages(enabled), [review, completion])
  assert.deepEqual(messages(muted), [review])
  await f.push('subscribe', { ...muted.subscription, notifyCompleted: true })
  const task = f.hub.store.detail(id)!.task
  f.hub.store.append({ type: 'task.state', ts: task.updatedAt, payload: task })
  assert.deepEqual(messages(muted), [review])
  await f.request('tasks/' + id + '/steer', { instruction: 'private follow-up' })
  for (let i = 0; i < 12; i++) f.hub.tick()
  assert.equal((await f.request('tasks/' + id + '/action', { action: 'approve', reviewTurn: 2 })).status, 200)
  assert.deepEqual(messages(muted), [review, review, completion])
})

test('rolling completion cap drops excess across tasks without throttling failures, review or handoff', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const f = fixture(t)
  const client = browser()
  await f.push('subscribe', client.subscription)
  const { store } = f.hub
  const base = store.tasks()[0]!
  function emit(id: string, status: TaskCardState['status'], index = 1, title = 'Build docs') {
    const payload: TaskCardState = { ...base, id, title, explicitTitle: true, provider: 'codex', executor: 'codex',
      status, turn: { ...base.turn, index, status }, observedTurns: index }
    store.append({ type: 'task.state', ts: base.updatedAt, payload })
  }
  emit('t_first', 'completed')
  emit('t_first', 'completed')
  emit('t_second', 'completed', 1, 'Build /private/workspace')
  emit('t_third', 'completed', 1, 'a'.repeat(30) + ' password=private-value')
  emit('t_over', 'completed')
  emit('t_fail', 'failed')
  emit('t_check', 'needs_review')
  emit('t_long', 'running', 65)
  t.mock.timers.tick(59_999)
  emit('t_early', 'completed')
  t.mock.timers.tick(1)
  emit('t_over', 'completed')
  emit('t_long', 'completed', 65)
  emit('t_long', 'completed', 66)
  emit('t_long', 'completed', 65)
  const completion = (taskId: string, title = 'Build docs') => ({ taskId, kind: 'completed', title, executor: 'codex' })
  assert.deepEqual(f.sends.map(send => client.decrypt(send.body)), [
    completion('t_first'), completion('t_second', '任务 second'), completion('t_third', '任务 third'),
    { taskId: 't_fail', kind: 'failed' }, { taskId: 't_check', kind: 'needs_review' },
    { taskId: 't_long', kind: 'handoff' }, completion('t_long'), completion('t_long')
  ])
})

test('muting completions preserves all blocking alerts, coalesced by turn and kind, with one handoff per task', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const f = fixture(t)
  const client = browser()
  await f.push('subscribe', { ...client.subscription, notifyCompleted: false })
  const { store } = f.hub
  const base = store.tasks().find(task => task.status === 'running')!
  const ts = base.updatedAt
  const id = 't_test'
  const pending = store.tasks().find(task => task.status === 'needs_review')!
  for (const action of ['hide', 'restore']) {
    const result = await f.request('visibility', { scope: 'tasks', action, id: pending.id })
    assert.equal(result.status, 200)
  }
  function emit(status: TaskCardState['status'], observedTurns = 1, index = 1) {
    const payload = { ...base, id, status, provider: 'codex' as const, executor: 'codex' as const,
      turn: { ...base.turn, index, status }, observedTurns }
    store.append({ type: 'task.state', ts, payload })
  }
  for (const state of ['queued', 'completed', 'stopped', 'running', 'building', 'streaming'] as const) emit(state)
  store.append({ type: 'task.log', ts, taskId: id, turnIndex: 1, stream: 'stdout', line: 'private log' })
  assert.equal(f.sends.length, 0)
  t.mock.timers.tick(51)
  store.checkActivity()
  store.checkActivity()
  emit('running')
  t.mock.timers.tick(51)
  store.checkActivity()
  emit('failed')
  emit('failed')
  emit('needs_review', 2, 2)
  emit('needs_review', 2, 2)
  emit('queued', 2, 2)
  emit('needs_review', 2, 2)
  emit('needs_review', 3, 3)
  emit('completed', 64, 64)
  emit('running', 65, 65)
  emit('completed', 66, 66)
  const events = f.sends.map(send => client.decrypt(send.body)) as { taskId: string; kind: string }[]
  assert.deepEqual(events.filter(item => item.taskId === id),
    ['suspected_stuck', 'failed', 'needs_review', 'needs_review', 'handoff'].map(kind => ({ taskId: id, kind })))
})

test('delivery timeout and no response beyond push TTL never approve or re-notify a pending review on restart', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const f = fixture(t)
  const client = browser()
  await f.push('subscribe', client.subscription)
  f.respond(0)
  const task = await f.review()
  t.mock.timers.tick(600000)
  f.hub.tick()
  f.restart()
  const { store } = f.hub
  const restored = store.detail(task.id)!
  store.append({ type: 'task.state', ts: task.updatedAt, payload: restored.task })
  assert.equal(restored.task.status, 'needs_review')
  assert.equal(restored.task.turn.finishedAt, undefined)
  assert.ok(!restored.logs.some(entry => entry.line.includes('用户已接受')))
  assert.equal(f.sends.filter(send => JSON.stringify(client.decrypt(send.body)).includes(task.id)).length, 1)
})

test('review action is idempotent under concurrent retries and restart, rejects stale turns and opposite decisions', async t => {
  const f = fixture(t)
  const { id } = await f.review()
  const action = (action: string, reviewTurn = 1) => f.request('tasks/' + id + '/action', { action, reviewTurn })
  assert.equal((await action('approve', 0)).status, 400)
  assert.equal((await action('stop')).status, 400)
  assert.equal((await action('approve', 2)).status, 409)
  const results = await Promise.all([action('approve'), action('approve')])
  assert.deepEqual(results.map(r => r.status), [200, 200])
  assert.equal((await results[1]!.json()).deduplicated, true)
  f.restart()
  const cursor = f.hub.store.cursor
  assert.equal((await (await action('approve')).json()).deduplicated, true)
  assert.equal((await action('reject')).status, 409)
  assert.equal(f.hub.store.cursor, cursor)
  assert.equal(f.hub.store.detail(id)!.logs.filter(entry => entry.line === '用户已接受').length, 1)
  await f.request('tasks/' + id + '/steer', { instruction: 'new turn' })
  for (let i = 0; i < 12; i++) f.hub.tick()
  assert.equal((await action('approve')).status, 409)
  assert.equal(f.hub.store.detail(id)!.task.status, 'needs_review')
  assert.equal((await action('reject', 2)).status, 200)
  assert.equal((await (await action('reject', 2)).json()).deduplicated, true)
  assert.equal(f.hub.store.detail(id)!.task.status, 'stopped')
  assert.equal(f.hub.store.detail(id)!.logs.filter(entry => entry.line === '审批已拒绝').length, 1)
})

test('tests target the requesting subscription, preserve transient failures and prune expired endpoints', async t => {
  const f = fixture(t)
  const { subscription } = browser()
  const other = browser().subscription
  await f.push('subscribe', subscription)
  await f.push('subscribe', other)
  for (const status of [503, 410]) {
    f.respond(status)
    assert.equal((await f.push('test', subscription)).status, 502)
    assert.equal((await (await f.push('status', subscription)).json()).subscribed, status !== 410)
  }
  f.restart()
  assert.equal((await (await f.push('status', other)).json()).subscribed, true)
  assert.equal((await (await f.push('status', subscription)).json()).subscribed, false)
  assert.ok(f.sends.every(send => send.url === subscription.endpoint))
})

test('corrupt private push data stays private and cannot take down the hub or rotate the key', async t => {
  const f = fixture(t)
  const path = join(f.directory, 'relaydock-push.json')
  const broken = randomUUID()
  writeFileSync(path, broken)
  f.restart()
  const response = await f.push('config')
  assert.equal(response.status, 503)
  assert.ok(!(await response.text()).includes(broken))
  assert.equal((await f.request('overview')).status, 200)
  assert.ok(readFileSync(path, 'utf8') === broken)
  assert.equal(f.sends.length, 0)
})
