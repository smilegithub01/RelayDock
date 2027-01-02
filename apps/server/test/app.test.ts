import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { eventNames, providers, reportedTokens, resolveBotState } from '@relaydock/protocol'
import type { AgentEvent, EventPage, ExecutorHealth, HubSettings, TaskBrief, TaskCardState, TaskDetail, TaskDigest, TaskReport } from '@relaydock/protocol'
import { createApp } from '../src/app.js'

function setup(capacity?: number) {
  const hub = createApp(capacity, {})
  const request = (path: string, data?: unknown) => hub.app.request('/api/' + path,
    data ? { method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } } : {})
  const dispatch = () => request('tasks/dispatch', { prompt: 'Test', provider: 'mock', taskType: 'coding' })
  return { ...hub, request, dispatch }
}

test('six bots, provider/status filters and a complete snapshot contract', async () => {
  const { store, request, tick } = setup()
  const { tasks, resources } = store.overview()
  assert.equal(resources.mode, 'demo')
  assert.ok(tasks.every(task => task.executor === 'mock' && task.metrics.demoCostUsd !== undefined))
  assert.ok(tasks.some(task => task.metrics.demoCostUsd! > 0))
  assert.deepEqual(resources.taskMetrics, Object.fromEntries(tasks.map(task => [task.id, task.metrics])))
  assert.equal(reportedTokens(resources.today), tasks.reduce((sum, task) => sum + reportedTokens(task.metrics)!, 0))
  assert.deepEqual(Object.keys(resources.providerQuotas), [...providers])
  for (const quota of Object.values(resources.providerQuotas)) {
    assert.ok(!quota.reported && quota.usedTokens > 0 && quota.demoLimitTokens! > quota.usedTokens)
    assert.equal(quota.activeSlots, tasks.filter(task => task.provider === quota.executor &&
      ['running', 'streaming', 'building'].includes(task.status)).length)
  }
  assert.equal(new Set(tasks.map(t => resolveBotState(t.taskType, t.status))).size, 6)
  const task = tasks.find(t => t.status === 'running')!
  const filtered = await request(`tasks?provider=${task.provider}&status=running`)
  assert.deepEqual(await filtered.json(), [task])
  tick()
  const detail: TaskDetail = await (await request('tasks/' + task.id)).json()
  assert.equal(detail.steps.length, task.stepTotal)
  assert.equal(detail.steps[task.stepCurrent - 1]?.label, task.stepLabel)
  assert.ok(task.createdAt && detail.tools[0]?.startedAt)
  assert.ok(detail.diffs.length && detail.tools.length)
  assert.ok(detail.logs.length > detail.task.recentLogs.length)
  assert.deepEqual(detail.task.recentLogs, detail.logs.slice(-2).map(log => log.line))
  const next = store.overview().resources
  assert.equal(next.global.activeSlots, 3)
  assert.ok(reportedTokens(next.today)! > reportedTokens(resources.today)!)
  assert.ok(detail.task.metrics.demoCostUsd! > task.metrics.demoCostUsd!)
  assert.equal(next.providerQuotas.claude!.usedTokens - resources.providerQuotas.claude!.usedTokens,
    reportedTokens(detail.task.metrics)! - reportedTokens(task.metrics)!)
  const report: TaskReport = await (await request('tasks/' + task.id + '/report')).json()
  assert.equal(report.usage, null)
  assert.equal(report.checks.find(check => check.id === 'usage_reported')?.passed, null)
})

test('demo dispatch validates cwd without exposing it or starting a CLI', async () => {
  const { request, store } = setup()
  const input = { provider: 'mock', prompt: 'Test', taskType: 'coding' }
  const count = store.tasks().length
  assert.equal((await request('tasks/dispatch', { ...input, cwd: '.' })).status, 400)
  assert.equal(store.tasks().length, count)
  const response = await request('tasks/dispatch', { ...input, cwd: import.meta.dirname })
  assert.equal(response.status, 201)
  const task: TaskCardState = await response.json()
  assert.equal(task.executor, 'mock')
  assert.equal(task.source, 'unknown')
  assert.equal(task.jobCardPath, undefined)
  assert.equal('cwd' in task, false)
  assert.equal(task.cwdLabel, 'demo')
})

test('demo dispatch metadata is projected consistently to the response, SSE, overview and detail', async () => {
  const { request, store, tick } = setup()
  const metadata = { title: 'Run checks', model: 'vendor/brand-new@latest', source: 'xiaolian', jobCardPath: '/remote/任务 1.md',
    parentTaskId: store.tasks()[0]!.id }
  function check({ title, model, source, jobCardPath, parentTaskId }: TaskCardState) {
    assert.deepEqual({ title, model, source, jobCardPath, parentTaskId }, metadata)
  }
  const start = store.cursor
  const response = await request('tasks/dispatch', { provider: 'mock', prompt: 'Test', taskType: 'general', ...metadata })
  const task: TaskCardState = await response.json()
  check(task)
  const first = store.next(start)
  assert.ok(first?.type === 'task.state')
  check(first.payload)
  tick()
  check(store.overview().tasks.find(t => t.id === task.id)!)
  check((await (await request('tasks/' + task.id)).json()).task)
})

test('dispatch, pause, resume, steer, review and terminal action guards', async () => {
  const { request, dispatch, tick, store } = setup()
  const start = store.cursor
  const response = await dispatch()
  assert.equal(response.status, 201)
  const task: TaskCardState = await response.json()
  const path = 'tasks/' + task.id
  const action = (action: string) => request(path + '/action', { action })
  const current = () => store.detail(task.id)!.task
  assert.equal(task.status, 'queued')
  tick()
  assert.equal(current().status, 'running')
  await action('pause')
  const pausedMetrics = structuredClone(current().metrics)
  for (let i = 0; i < 10; i++) tick()
  assert.equal(current().paused, true)
  assert.deepEqual(current().metrics, pausedMetrics)
  await action('resume')
  assert.equal(current().status, 'running')
  assert.equal((await request(path + '/steer', { instruction: 'Change scope' })).status, 200)
  assert.match(current().recentLogs.at(-1)!, /Change scope/)
  assert.equal(current().status, 'running')
  assert.equal(current().pending.length, 1)
  for (let i = 0; i < 23; i++) tick()
  assert.equal(current().turn.index, 2)
  assert.equal(current().status, 'needs_review')
  assert.equal((await action('approve')).status, 200)
  assert.equal(current().status, 'completed')
  assert.equal((await action('stop')).status, 409)
  assert.equal((await request(path + '/evidence', {})).status, 422)
  assert.equal((await request(path + '/steer', { instruction: 'again' })).status, 200)
  assert.equal(current().status, 'queued')
  tick()
  assert.equal(current().turn.index, 3)
  assert.equal(store.detail(task.id)?.verification, undefined)
  const events: AgentEvent[] = []
  let next = store.next(start)
  while (next) { events.push(next); next = store.next(next.id) }
  assert.deepEqual(new Set(events.map(e => e.type)), new Set(eventNames))
  assert.equal(events[0]?.type, 'task.state')
  assert.equal(events.at(-1)?.id, store.cursor)
})

test('wait observes the requested task through a queued follow-up and returns terminal states immediately', async () => {
  const { request, dispatch, tick, store } = setup()
  const { id }: TaskCardState = await (await dispatch()).json()
  const path = 'tasks/' + id
  const waiting = request(path + '/wait?timeoutMs=2000')
  tick()
  await request(path + '/steer', { instruction: 'Continue' })
  for (let i = 0; i < 23; i++) tick()
  const task = store.detail(id)!.task
  assert.equal(task.turn.index, 2)
  assert.deepEqual(await (await waiting).json(), { id, status: 'needs_review', updatedAt: task.updatedAt, timedOut: false })
  assert.equal((await (await request(path + '/wait')).json()).status, 'needs_review')
  await request(path + '/action', { action: 'approve' })
  assert.equal((await (await request(path + '/wait')).json()).status, 'completed')
  const review = store.tasks().find(task => task.status === 'needs_review')!
  await request('tasks/' + review.id + '/action', { action: 'reject' })
  assert.equal((await (await request('tasks/' + review.id + '/wait')).json()).status, 'stopped')
})

test('wait validates timeouts and returns the latest nonterminal state without claiming a slot', async () => {
  const { request, dispatch, tick, store } = setup()
  const { id }: TaskCardState = await (await dispatch()).json()
  const path = 'tasks/' + id + '/wait'
  assert.equal((await request('tasks/missing/wait')).status, 404)
  for (const value of ['', '0', '-1', '1.5', '1e3', '600001', 'abc', '1&timeoutMs=2']) {
    assert.equal((await request(path + '?timeoutMs=' + value)).status, 400)
  }
  const waiting = request(path + '?timeoutMs=10')
  tick()
  const response = await waiting
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), {
    id, status: 'running', updatedAt: store.detail(id)!.task.updatedAt, timedOut: true
  })
  assert.equal(store.overview().resources.global.activeSlots, 4)
})

test('aborting a wait leaves the task and other waiters alone', async () => {
  const { app, dispatch, request, store } = setup()
  const { id }: TaskCardState = await (await dispatch()).json()
  const path = 'tasks/' + id
  const controller = new AbortController()
  const aborted = app.request('/api/' + path + '/wait?timeoutMs=600000', { signal: controller.signal })
  const waiting = request(path + '/wait')
  controller.abort()
  assert.equal((await aborted).status, 204)
  assert.equal(store.detail(id)!.task.status, 'queued')
  await request(path + '/action', { action: 'stop' })
  assert.equal((await (await waiting).json()).status, 'stopped')
})

test('reports show live status, null unknowns and a Unicode-safe bounded reply for the current turn', async () => {
  const { dispatch, request, store, tick } = setup()
  const { id }: TaskCardState = await (await dispatch()).json()
  const path = 'tasks/' + id
  const report = async () => (await request(path + '/report')).json()
  assert.equal((await request('tasks/missing/report')).status, 404)
  const queued = await report()
  assert.equal(queued.status, 'queued')
  assert.equal(queued.cwd, null)
  assert.equal(queued.usage, null)
  assert.equal(queued.finalReply, null)
  assert.equal(queued.changedFiles, 0)
  assert.ok(queued.durationMs >= 0)
  tick()
  assert.equal((await report()).status, 'running')
  for (let i = 0; i < 11; i++) tick()
  const text = '📋'.repeat(2000)
  store.append({ taskId: id, type: 'task.reply', ts: new Date().toISOString(),
    payload: { kind: 'reply', turnIndex: 1, id: 'last', text: text + 'extra' } })
  const review = await report()
  assert.equal(review.status, 'needs_review')
  assert.equal(review.finalReply, text)
  assert.equal(review.finalReplyLimit, 2000)
  assert.equal(review.finalReplyTruncated, true)
  assert.equal(review.changedFiles, 1)
  await request(path + '/steer', { instruction: 'Next' })
  tick()
  await request(path + '/action', { action: 'stop' })
  assert.equal((await report()).finalReply, null)
})

test('report caps net files at 50 but counts all changes, tools and steps across turns', async () => {
  const { store, request, dispatch } = setup()
  const { id }: TaskCardState = await (await dispatch()).json()
  const read = async (): Promise<TaskReport> => (await request('tasks/' + id + '/report')).json()
  const ts = new Date().toISOString()
  const patch = { patch: 'private patch', additions: 1, deletions: 2 }
  for (let i = 0; i < 50; i++) {
    store.append({ taskId: id, ts, type: 'task.diff', payload: { ...patch, filePath: 'file-' + i } })
  }
  store.append({ taskId: id, ts, type: 'task.diff', payload: { ...patch, filePath: 'reverted', cumulative: null } })
  store.append({ taskId: id, ts, type: 'task.diff', payload: {
    ...patch, filePath: 'file-0', cumulative: { ...patch, additions: 8, deletions: 0 }
  } })
  const { evidence } = await read()
  assert.equal(evidence.filesTruncated, false)
  assert.deepEqual(evidence.files[0], { path: 'file-0', additions: 8, deletions: 0 })
  assert.deepEqual(evidence.totals, { files: 50, additions: 57, deletions: 98 })
  store.append({ taskId: id, ts, type: 'task.diff', payload: { ...patch, filePath: 'extra', additions: 5 } })
  for (const [index, status] of (['done', 'failed', 'active'] as const).entries()) {
    store.append({ taskId: id, ts, type: 'task.step', payload: { index: index + 1, turnIndex: 1, label: 'Step', status } })
  }
  for (const [index, status] of (['ok', 'error', 'ok', 'running'] as const).entries()) {
    store.append({ taskId: id, ts, type: 'task.tool', payload: {
      id: String(index), turnIndex: index < 2 ? 1 : 2, name: 'Read', inputPreview: 'private input', status
    } })
  }
  const report = await read()
  assert.equal(report.changedFiles, 51)
  assert.equal(report.evidence.files.length, 50)
  assert.deepEqual(report.evidence, {
    files: evidence.files, filesTruncated: true,
    totals: { files: 51, additions: 62, deletions: 100 },
    tools: { total: 4, ok: 2, error: 1, running: 1 },
    steps: { total: 5, done: 1, failed: 1, active: 1, pending: 2 }
  })
  assert.equal(report.checks.find(check => check.id === 'no_tool_errors')?.passed, false)
})

test('report checks distinguish unknowns, active work, review and a stopped turn without a reply', async () => {
  const { store, request, dispatch, tick } = setup()
  const { id }: TaskCardState = await (await dispatch()).json()
  const path = 'tasks/' + id
  async function checks() {
    const report: TaskReport = await (await request(path + '/report')).json()
    assert.ok(report.checks.every(check => check.label.trim()))
    return Object.fromEntries(report.checks.map(check => [check.id, check.passed]))
  }
  const queued = {
    terminal: false, reply_present: null, usage_reported: null, no_tool_errors: null,
    diff_captured: null, not_interrupted: true, not_stuck: null
  }
  assert.deepEqual(await checks(), queued)
  tick()
  assert.deepEqual(await checks(), { ...queued, no_tool_errors: true, not_stuck: true })
  for (let i = 0; i < 11; i++) tick()
  const task = store.detail(id)!.task
  assert.equal(task.status, 'needs_review')
  store.append({ type: 'task.state', ts: task.updatedAt, payload: { ...task, metrics: { input_tokens: 10 } } })
  assert.deepEqual(await checks(), { ...queued, terminal: true, reply_present: true, no_tool_errors: true })
  await request(path + '/steer', { instruction: 'Next' })
  tick()
  await request(path + '/action', { action: 'stop' })
  assert.deepEqual(await checks(), { ...queued, terminal: true, reply_present: false, no_tool_errors: false })
})

test('brief projects mock metadata, caps Unicode excerpts and net paths, and estimates all stored text', async () => {
  const { request, store, tick } = setup()
  const metadata = { provider: 'codex', model: 'test/model', source: 'window', jobCardPath: '/remote/card.md' }
  const prompt = '题'.repeat(499) + '💡'
  const reply = '📋'.repeat(1000)
  const input = { ...metadata, prompt: prompt + 'a', taskType: 'coding' }
  const { id }: TaskCardState = await (await request('tasks/dispatch', input)).json()
  const read = async (): Promise<TaskBrief> => (await request('tasks/' + id + '/brief')).json()
  tick()
  const detail = store.detail(id)!
  const ts = detail.task.updatedAt
  store.append({ type: 'task.state', ts, payload: { ...detail.task, metrics: { input_tokens: 42 } } })
  for (const [key, text] of [['early', '1234'], ['last', reply + '中文']] as const)
    store.append({ taskId: id, type: 'task.reply', ts, payload: { kind: 'reply', turnIndex: 1, id: key, text } })
  const paths = Array.from({ length: 21 }, (_, i) => 'src/' + i)
  for (const filePath of paths)
    store.append({ taskId: id, type: 'task.diff', ts, payload: { filePath, additions: 1, deletions: 0, patch: '' } })
  const brief = await read()
  assert.match(brief.contextEstimate.basis, /ASCII/)
  assert.deepEqual(brief, {
    ...metadata, id, parentTaskId: null, routedFrom: null, cwd: null, observedTurns: 1, status: 'running', usage: null,
    title: '题'.repeat(79) + '…', role: null, handoffSuggested: false,
    firstPromptExcerpt: prompt, firstPromptExcerptTruncated: true,
    lastReplyExcerpt: reply, lastReplyExcerptTruncated: true,
    changedFilePaths: paths.slice(0, 20), changedFilePathsTruncated: true,
    contextEstimate: { estimatedTokens: 1504, basis: brief.contextEstimate.basis, estimated: true }
  })
})

test('brief leaves missing text and estimates null and uses the same 404 as report', async () => {
  const { request, store, dispatch } = setup()
  const missing = await request('tasks/missing/brief')
  assert.equal(missing.status, 404)
  assert.deepEqual(await missing.json(), await (await request('tasks/missing/report')).json())
  const { id }: TaskCardState = await (await dispatch()).json()
  const detail = store.detail(id)!
  store.restore({ ...detail, turns: [], blocks: undefined })
  const brief: TaskBrief = await (await request('tasks/' + id + '/brief')).json()
  assert.equal(brief.firstPromptExcerpt, null)
  assert.equal(brief.lastReplyExcerpt, null)
  assert.equal(brief.firstPromptExcerptTruncated, false)
  assert.equal(brief.lastReplyExcerptTruncated, false)
  assert.equal(brief.contextEstimate.estimatedTokens, null)
  assert.equal(brief.contextEstimate.estimated, true)
  assert.ok(brief.contextEstimate.basis)
})

test('executor health tracks task activity across ring eviction, including stalls, queue and empty providers', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { app, store } = createApp(2, { RELAYDOCK_STUCK_THRESHOLD_MS: '100' })
  const health = async (): Promise<ExecutorHealth[]> => (await app.request('/api/executors/health')).json()
  const initial = await health()
  assert.deepEqual(initial.map(row => row.provider), [...providers])
  assert.deepEqual(initial.find(row => row.provider === 'mock'), {
    provider: 'mock', enabled: true, runningTasks: 0, queuedTasks: 0, suspectedStuckTasks: 0,
    lastEventAt: null, lastTerminal: null, quota: null
  })
  assert.equal(initial.find(row => row.provider === 'ollama')?.queuedTasks, 1)
  assert.equal(initial.find(row => row.provider === 'antigravity')?.lastTerminal?.status, 'needs_review')
  const start = new Date().toISOString()
  const { id } = store.tasks().find(task => task.status === 'streaming')!
  t.mock.timers.tick(101)
  store.visibilityChanged([id])
  const stale = await health()
  assert.deepEqual(stale.filter(row => row.runningTasks === 1 && row.suspectedStuckTasks === 1)
    .map(row => row.provider), ['claude', 'opencode', 'codex'])
  assert.deepEqual(stale.find(row => row.provider === 'codex'), {
    provider: 'codex', enabled: true, runningTasks: 1, queuedTasks: 0, suspectedStuckTasks: 1,
    lastEventAt: start, lastTerminal: { status: 'completed', at: start }, quota: null
  })
  const digest: TaskDigest = await (await app.request('/api/digest')).json()
  assert.deepEqual(digest.executors, Object.fromEntries(stale.map(row => [row.provider, {
    enabled: row.enabled, running: row.runningTasks, suspectedStuck: row.suspectedStuckTasks
  }])))
  const ts = new Date().toISOString()
  store.append({ type: 'task.log', ts, taskId: id, turnIndex: 1, line: 'progress', stream: 'stdout' })
  const active = (await health()).find(row => row.provider === 'codex')!
  assert.equal(active.lastEventAt, ts)
  assert.equal(active.suspectedStuckTasks, 0)
  assert.deepEqual(active.lastTerminal, { status: 'completed', at: start })
})

test('disabled dispatch selects the requested fallback once and exposes the original provider from the first event', async () => {
  const { store, request, tick } = setup()
  const enabled = { ...store.overview().resources.enabled, codex: false }
  await request('settings', { enabled, maxSlots: 6 })
  const input = { provider: 'codex', fallbackProvider: 'opencode', taskType: 'coding', prompt: 'Test', idempotencyKey: 'route' }
  const count = store.tasks().length
  const start = store.cursor
  const result = await request('tasks/dispatch', input)
  assert.equal(result.status, 201)
  const task: TaskCardState = await result.json()
  const first = store.next(start)
  assert.ok(first?.type === 'task.state')
  assert.equal(first.payload.routedFrom, 'codex')
  assert.equal(task.provider, 'opencode')
  assert.equal(task.routedFrom, 'codex')
  tick()
  for (const kind of ['report', 'brief']) {
    const summary = await (await request('tasks/' + task.id + '/' + kind)).json()
    assert.equal(summary.provider, 'opencode')
    assert.equal(summary.routedFrom, 'codex')
  }
  await request('settings', { enabled: { ...enabled, codex: true, opencode: false }, maxSlots: 6 })
  const retry = await request('tasks/dispatch', input)
  assert.equal(retry.status, 200)
  assert.deepEqual(await retry.json(), { ...store.detail(task.id)!.task, deduplicated: true })
  assert.equal(store.tasks().length, count + 1)
  const direct = await (await request('tasks/dispatch', { ...input, idempotencyKey: 'direct' })).json()
  assert.equal(direct.provider, 'codex')
  assert.equal(direct.routedFrom, undefined)
  for (const kind of ['report', 'brief'])
    assert.equal((await (await request('tasks/' + direct.id + '/' + kind)).json()).routedFrom, null)
})

test('invalid or disabled fallback returns a specific error without publishing or reserving a key', async () => {
  const { store, request } = setup()
  const enabled = { ...store.overview().resources.enabled, codex: false, opencode: false }
  await request('settings', { enabled, maxSlots: 6 })
  const count = store.tasks().length
  const start = store.cursor
  const send = (fallbackProvider: unknown) => request('tasks/dispatch', {
    provider: 'codex', fallbackProvider, taskType: 'general', prompt: 'Test', idempotencyKey: 'retry'
  })
  for (const fallback of ['codex', 'missing', 1, null, 'opencode']) {
    const response = await send(fallback)
    assert.equal(response.status, fallback === 'opencode' ? 409 : 400)
    assert.match((await response.json()).error, /fallbackProvider/)
  }
  assert.equal(store.cursor, start)
  assert.equal(store.tasks().length, count)
  assert.equal((await send('antigravity')).status, 201)
  assert.equal(store.tasks().length, count + 1)
})

test('validation, stop, reject and slot and adapter switches', async () => {
  const { store, tick, request, dispatch } = setup()
  const review = store.overview().tasks.find(t => t.status === 'needs_review')!
  await request(`tasks/${review.id}/action`, { action: 'reject' })
  assert.equal(store.detail(review.id)?.task.status, 'stopped')
  const enabled = Object.fromEntries(providers.map(p => [p, true])) as HubSettings['enabled']
  const config = { maxSlots: 1, enabled }
  assert.equal((await request('settings', config)).status, 200)
  const task: TaskCardState = await (await dispatch()).json()
  tick()
  assert.equal(store.detail(task.id)?.task.status, 'queued')
  await request(`tasks/${task.id}/action`, { action: 'stop' })
  assert.equal(store.detail(task.id)?.task.status, 'stopped')
  enabled.mock = false
  await request('settings', config)
  assert.equal((await dispatch()).status, 409)
  assert.equal((await request('settings', { ...config, maxSlots: 0 })).status, 400)
  assert.equal((await request('tasks/dispatch', {})).status, 400)
  assert.equal((await request('tasks/unknown')).status, 404)
})

test('event pages replay only the exclusive suffix, reject malformed cursors and reset on overflow or epoch change', async () => {
  const { store, request, tick } = setup(32)
  const since = async (cursor: string): Promise<EventPage> =>
    (await request('events?since=' + encodeURIComponent(cursor))).json()
  const start = store.cursor
  const epoch = start.split(':')[0]
  for (const query of ['', '?since=', '?since=bad', '?since=bad:1', '?since=' + start + '&since=' + start,
    ...['-1', '01', '3.5', '1e3', '9007199254740992', '1:2'].map(s => '?since=' + epoch + ':' + s)]) {
    assert.equal((await request('events' + query)).status, 400)
  }
  tick()
  const mid = store.next(start)!.id
  const events = []
  for (let event = store.next(mid); event; event = store.next(event.id)) events.push(event)
  assert.ok(events.length)
  assert.deepEqual(await since(mid), { events, cursor: store.cursor, reset: false, truncated: false })
  assert.deepEqual(await since(store.cursor), { events: [], cursor: store.cursor, reset: false, truncated: false })
  for (let i = 0; i < 8; i++) tick()
  for (const stale of [mid, setup().store.cursor, epoch + ':999999']) {
    assert.deepEqual(await since(stale), { events: [], cursor: store.cursor, reset: true, truncated: false })
  }
})

test('event pages cap at 500, advertise the head and resume from the last delivered ID without loss', async () => {
  const { store, request } = setup()
  const start = store.cursor
  const payload = store.overview().resources
  const emit = () => store.append({ type: 'metrics.snapshot', ts: payload.ts, payload })
  const read = async (since: string): Promise<EventPage> => (await request('events?since=' + since)).json()
  for (let i = 0; i < 500; i++) emit()
  const boundary = store.cursor
  assert.equal((await read(start)).truncated, false)
  emit()
  const page = await read(start)
  assert.equal(page.truncated, true)
  assert.equal(page.events.length, 500)
  assert.equal(page.cursor, store.cursor)
  assert.equal(page.latestCursor, store.cursor)
  assert.equal(page.events.at(-1)?.id, boundary)
  assert.deepEqual((await read(boundary)).events.map(event => event.id), [store.cursor])
})

test('SSE header wins over query, replay is exclusive, overflow and restarts signal reset', async () => {
  const { app, store, tick } = setup(32)
  const cursor = store.cursor
  tick()
  const first = store.next(cursor)!
  const response = await app.request('/api/events/stream?since=stale', { headers: { 'Last-Event-ID': cursor } })
  assert.match(response.headers.get('content-type')!, /text\/event-stream/)
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let data = ''
  while (!data.includes('data:')) data += (await reader.read()).value
  assert.ok(data.includes('id: ' + first.id))
  assert.ok(data.includes('event: ' + first.type))
  assert.ok(data.includes(JSON.stringify(first)))
  await reader.cancel()
  for (let i = 0; i < 10; i++) tick()
  for (const stale of [cursor, setup().store.cursor]) {
    const reset = await app.request('/api/events/stream', { headers: { 'Last-Event-ID': stale } })
    assert.match(await reset.text(), /event: reset/)
  }
})

test('token gate covers reads, writes and SSE before body validation; query is SSE-only', async () => {
  const token = randomUUID()
  const { app } = createApp(undefined, { RELAYDOCK_TOKEN: token })
  for (const path of ['overview', 'digest', 'logs', 'tasks', 'tasks/t_106', 'tasks/t_106/wait', 'tasks/t_106/report',
    'tasks/t_106/brief', 'executors/health', 'events', 'events/stream', 'unknown']) {
    const response = await app.request('/api/' + path)
    assert.equal(response.status, 401)
    assert.ok(!(await response.text()).includes(token))
    assert.equal((await app.request('/api/' + path, {
      headers: { Authorization: 'Bearer ' + randomUUID() }
    })).status, 401)
  }
  for (const path of ['settings', 'tasks/dispatch', 'tasks/t_106/steer', 'tasks/t_106/action']) {
    assert.equal((await app.request('/api/' + path, { method: 'POST', body: 'invalid' })).status, 401)
  }
  const headers = { Authorization: 'Bearer ' + token }
  assert.equal((await app.request('/api/overview?token=' + token)).status, 401)
  assert.equal((await app.request('/api/overview', { headers })).status, 200)
  assert.equal((await app.request('/api/events/stream?token=' + randomUUID())).status, 401)
  for (const response of [
    await app.request('/api/events/stream?since=stale&token=' + token),
    await app.request('/api/events/stream?since=stale', { headers })
  ]) {
    assert.equal(response.status, 200)
    assert.match(await response.text(), /event: reset/)
  }
})

test('credentials pasted in titles, prompts or steer cannot enter cards or the event stream', async () => {
  const token = randomUUID()
  const { app, store } = createApp(undefined, { RELAYDOCK_TOKEN: token })
  const start = store.cursor
  for (const [path, data] of [
    ['dispatch', { provider: 'mock', taskType: 'general', prompt: 'Run', title: 'Check ' + token }],
    ['dispatch', { provider: 'mock', taskType: 'general', prompt: 'Run ' + token }],
    ['t_106/steer', { instruction: 'Use ' + token }]
  ] as const) {
    const result = await app.request('/api/tasks/' + path, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(data)
    })
    assert.equal(result.status, 400)
    assert.ok(!(await result.text()).includes(token))
  }
  assert.equal(store.cursor, start)
})

test('Antigravity is a filterable mock seed and a required settings switch', async () => {
  const { store, request } = setup()
  const { resources, tasks } = store.overview()
  assert.deepEqual(Object.keys(resources.enabled).sort(), [...providers].sort())
  assert.ok(resources.providerQuotas.antigravity?.demoLimitTokens)
  const seeds = tasks.filter(task => task.provider === 'antigravity')
  assert.ok(seeds.length)
  assert.deepEqual(await (await request('tasks?provider=antigravity')).json(), seeds)
  const enabled = Object.fromEntries(providers.map(key => [key, true]))
  const config = { maxSlots: 6, enabled }
  const input = { provider: 'antigravity', taskType: 'coding', prompt: 'Test' }
  const task: TaskCardState = await (await request('tasks/dispatch', input)).json()
  assert.equal(task.executor, 'mock')
  enabled.antigravity = false
  assert.equal((await request('settings', config)).status, 200)
  assert.equal((await request('tasks/dispatch', input)).status, 409)
  Reflect.deleteProperty(enabled, 'antigravity')
  assert.equal((await request('settings', config)).status, 400)
})

test('mock review queues under load, cancellation restores review and a revision keeps both timelines', async () => {
  const { store, tick, request } = setup()
  const task = store.overview().tasks.find(t => t.status === 'needs_review')!
  const steer = (instruction: string) => request(`tasks/${task.id}/steer`, { instruction })
  const detail = () => store.detail(task.id)!
  const enabled = Object.fromEntries(providers.map(p => [p, true]))
  const slots = (maxSlots: number) => request('settings', { enabled, maxSlots })
  await slots(3)
  assert.equal((await steer('first')).status, 200)
  tick()
  assert.equal(detail().task.queuePosition, 1)
  const cancel = detail().task.pending.map(p => p.id)
  assert.equal((await request(`tasks/${task.id}/steer`, { cancel })).status, 200)
  assert.equal(detail().task.status, 'needs_review')
  assert.equal(detail().turns.length, 1)
  await steer('again')
  await slots(4)
  tick()
  assert.deepEqual(detail().turns.map(t => t.status), ['completed', 'running'])
  assert.deepEqual(detail().steps.map(t => t.turnIndex), [1,1,1,1,1,2,2,2,2,2])
  assert.equal(detail().logs.at(-1)?.turnIndex, 2)
  assert.ok(detail().turns[0]?.finishedAt && detail().turns[1]?.startedAt)
})

test('conversation snapshots preserve tool positions, separate replies from logs and retain per-turn patches', async () => {
  const { store, dispatch, tick, request } = setup()
  const { id }: TaskCardState = await (await dispatch()).json()
  const snapshots = []
  for (let i = 0; i < 12; i++) {
    tick()
    const tail = store.detail(id)!.blocks?.at(-1)
    if (tail?.kind === 'reply') snapshots.push(tail.text)
  }
  assert.equal(new Set(snapshots).size, 4)
  const detail = store.detail(id)!
  assert.deepEqual(detail.blocks?.map(block => block.kind), ['tool', 'tool', 'tool', 'reply'])
  assert.deepEqual(detail.tools.map(tool => tool.status), ['ok', 'ok', 'ok'])
  assert.ok(!JSON.stringify(detail.blocks).includes('Queued'))
  await request('tasks/' + id + '/steer', { instruction: 'Revise' })
  for (let i = 0; i < 12; i++) tick()
  assert.deepEqual(store.detail(id)?.turnDiffs?.map(d => d.turnIndex), [1, 2])
  assert.deepEqual(store.detail(id)?.blocks?.filter(b => b.kind === 'reply').map(b => b.turnIndex), [1, 2])
})
