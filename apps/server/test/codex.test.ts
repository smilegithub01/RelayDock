import { setTimeout as delay } from 'node:timers/promises'
import type { AgentEvent, TaskCardState, TaskType } from '@relaydock/protocol'
import { createApp } from '../src/app.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { constants, existsSync, statSync } from 'node:fs'
import { access, mkdtemp, readFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { codexDriver } from '../src/CodexAdapter.js'
import { CliProcess } from '../src/cliProcess.js'
import { childEnvironment, CliWorkspace } from '../src/cliWorkspace.js'

async function setupEnv(t: TestContext) {
  const fixtures = join(import.meta.dirname, 'fixtures')
  // Never fall through to a globally installed CLI if the fixture loses its mode.
  await access(join(fixtures, 'codex'), constants.X_OK)
  const root = await mkdtemp(join(tmpdir(), 'relaydock-'))
  t.after(() => rm(root, { recursive: true }))
  return {
    PATH: fixtures + ':' + process.env.PATH,
    RELAYDOCK_TOKEN: randomUUID(), RELAYDOCK_WORKSPACE_ROOT: root,
    RELAYDOCK_CODEX: '1'
  }
}

test('stdin is literal, Git indexes new files and the resumed revision separately', async t => {
  const config = await setupEnv(t)
  const env = childEnvironment(config)
  const workspace = new CliWorkspace(config.RELAYDOCK_WORKSPACE_ROOT, 't_test', env)
  const { signal } = new AbortController()
  await workspace.init(signal)
  const process = new CliProcess(codexDriver)
  let thread: string | undefined
  const prompt = `"double"; touch injected; echo 'single' $(touch injected)`
  const run = (text: string) => process.run(workspace.cwd, env, text, thread, event => {
    if (typeof event.session === 'string') thread = event.session
  })
  assert.equal(await run(prompt), undefined)
  assert.ok(thread)
  assert.equal(await readFile(join(workspace.cwd, 'hello world.txt'), 'utf8'), prompt + '\n')
  assert.equal(existsSync(join(workspace.cwd, 'injected')), false)
  const [created] = await workspace.changes(signal)
  assert.equal(created?.filePath, 'hello world.txt')
  assert.equal(created.additions, 1)
  assert.equal(await run('revision'), undefined)
  const [revised] = await workspace.changes(signal)
  assert.equal(revised?.deletions, 1)
  assert.match(revised.patch, /\+revision/)
  assert.deepEqual(await workspace.changes(signal), [])
})

async function until(condition: () => boolean) {
  const end = Date.now() + 5000
  while (!condition()) {
    if (Date.now() > end) assert.fail('Timed out waiting for ' + condition)
    await delay(15)
  }
}

async function hub(t: TestContext, overrides: NodeJS.ProcessEnv = {}) {
  const env = { ...await setupEnv(t), ...overrides }
  const { app, store, shutdown, tick } = createApp(undefined, env)
  t.after(shutdown)
  const post = (path: string, input: unknown) => app.request('/api/tasks/' + path, {
    method: 'POST', headers: { Authorization: 'Bearer ' + env.RELAYDOCK_TOKEN },
    body: JSON.stringify(input)
  })
  const dispatch = async (prompt: string, taskType: TaskType = 'coding') => {
    const result = await post('dispatch', { prompt, taskType, provider: 'codex' })
    assert.equal(result.status, 201)
    const card: TaskCardState = await result.json()
    return card.id
  }
  const detail = (id: string) => store.detail(id)!
  const action = (id: string, action: string) => post(id + '/action', { action })
  const steer = (id: string, instruction: string) => post(id + '/steer', { instruction })
  const path = (id: string, file: string) => join(env.RELAYDOCK_WORKSPACE_ROOT, id, file)
  return { store, tick, post, dispatch, detail, action, steer, path }
}

test('Codex JSONL projects logs, tools, Git, steps and exact usage independently of seeds', async t => {
  const { store, tick, post, dispatch, detail, action } = await hub(t)
  const quota = () => store.overview().resources.providerQuotas.codex!
  assert.deepEqual(quota(), { executor: 'codex', online: true, usedTokens: 0 })
  assert.ok(store.overview().tasks.every(task => task.executor === 'mock'))
  assert.equal((await action('t_105', 'pause')).status, 200)
  assert.equal(detail('t_105').task.paused, true)
  const mock: TaskCardState = await (await post('dispatch', {
    prompt: 'Demo', provider: 'ollama', taskType: 'coding'
  })).json()
  assert.equal(mock.executor, 'mock')
  const cursor = store.cursor
  const id = await dispatch('literal')
  await until(() => detail(id).task.status === 'completed')
  tick()
  const { task, steps, tools, logs, diffs } = detail(id)
  assert.equal(task.executor, 'codex')
  assert.ok(steps.every(step => step.status === 'done'))
  assert.deepEqual(logs.map(log => log.line), ['Starting', 'OK'])
  assert.deepEqual(task.recentLogs, ['Starting', 'OK'])
  assert.equal(tools[0]?.status, 'ok')
  assert.equal(tools[0].inputPreview.length, 512)
  assert.equal(tools[0].outputPreview?.length, 1024)
  assert.match(diffs[0]!.patch, /\+literal/)
  assert.deepEqual(task.turn.usage, { input_tokens: 17, output_tokens: 3 })
  assert.ok(task.metrics.tok_per_sec !== undefined && task.metrics.tok_per_sec > 0)
  assert.equal(quota().usedTokens, 20)
  assert.deepEqual(store.overview().resources.taskMetrics[id], task.metrics)
  const events: AgentEvent[] = []
  let event = store.next(cursor)
  while (event) { events.push(event); event = store.next(event.id) }
  assert.ok(events.some(e => e.type === 'task.state' && e.payload.id === id && e.payload.status === 'streaming'))
  assert.deepEqual(events.flatMap(e => e.type === 'task.tool' && e.taskId === id ? [e.payload.status] : []), ['running', 'ok'])
  assert.equal((await action(id, 'stop')).status, 409)
  assert.equal((await post(id + '/steer', { instruction: 'again' })).status, 200)
  await until(() => detail(id).task.status === 'completed')
  assert.equal(detail(id).turns.length, 2)
  assert.equal(quota().usedTokens, 40)
})

test('steer queues CLI resume on the same thread; review supports revision, approve and reject', async t => {
  const { store, dispatch, detail, action, steer, path } = await hub(t)
  const id = await dispatch('steer', 'review')
  await until(() => detail(id).tools[0]?.status === 'running')
  assert.equal((await action(id, 'approve')).status, 409)
  assert.equal((await steer(id, 'revision')).status, 200)
  await until(() => detail(id).task.status === 'needs_review')
  assert.equal(await readFile(path(id, 'hello world.txt'), 'utf8'), 'revision\n')
  assert.deepEqual(detail(id).tools.map(tool => tool.status), ['ok', 'ok'])
  assert.ok(detail(id).logs.some(entry => entry.line === 'Resuming'))
  assert.equal(detail(id).diffs[0]?.deletions, 1)
  assert.equal(store.overview().resources.providerQuotas.codex?.usedTokens, 40)
  assert.equal((await steer(id, 'newer')).status, 200)
  await until(() => detail(id).task.status === 'needs_review')
  assert.equal((await action(id, 'approve')).status, 200)
  assert.equal(detail(id).task.status, 'completed')
  const rejected = await dispatch('review', 'review')
  await until(() => detail(rejected).task.status === 'needs_review')
  await action(rejected, 'reject')
  assert.equal(detail(rejected).task.status, 'stopped')
  assert.equal(await readFile(path(id, 'hello world.txt'), 'utf8'), 'newer\n')
  assert.equal(await readFile(path(rejected, 'hello world.txt'), 'utf8'), 'review\n')
})

test('pause, resume and stop control the CLI and detached worker; released slot drains FIFO', async t => {
  const { dispatch, detail, action, path } = await hub(t, { RELAYDOCK_CODEX_MAX: '1' })
  const id = await dispatch('wait')
  const file = path(id, 'heartbeat')
  const beats = () => statSync(file).size
  await until(() => existsSync(file) && beats() > 0)
  const waiting = await dispatch('second')
  assert.equal(detail(waiting).task.status, 'queued')
  await action(id, 'pause')
  assert.equal(detail(id).task.paused, true)
  assert.equal((await action(id, 'pause')).status, 409)
  await delay(35)
  const frozen = beats()
  await delay(100)
  assert.equal(beats(), frozen)
  assert.equal(detail(waiting).task.status, 'queued')
  await action(id, 'resume')
  await until(() => beats() > frozen)
  await action(id, 'stop')
  assert.equal(detail(id).task.status, 'stopped')
  const stopped = beats()
  await until(() => detail(waiting).task.status === 'completed')
  assert.equal(beats(), stopped)
  assert.equal(detail(id).tools[0]?.status, 'error')
})

test('timeout kills the worker; a paused queued task waits for manual resume', async t => {
  const { dispatch, detail, action, path } = await hub(t, {
    RELAYDOCK_CODEX_MAX: '1', RELAYDOCK_CODEX_TIMEOUT_MS: '1000'
  })
  const id = await dispatch('wait')
  const next = await dispatch('next')
  await action(next, 'pause')
  await until(() => detail(id).task.status === 'failed')
  assert.match(detail(id).logs.at(-1)!.line, /timeout/)
  assert.equal(detail(next).task.status, 'queued')
  const beats = () => statSync(path(id, 'heartbeat')).size
  const stopped = beats()
  await action(next, 'resume')
  await until(() => detail(next).task.status === 'completed')
  assert.equal(beats(), stopped)
})

test('nonzero exit preserves stderr tail; simulated rate limit stops without retry', async t => {
  const { dispatch, detail } = await hub(t)
  const id = await dispatch('fail')
  await until(() => detail(id).task.status === 'failed')
  assert.match(detail(id).logs.at(-1)!.line, /fixture stderr tail$/)
  assert.equal(detail(id).logs.at(-1)?.stream, 'stderr')
  assert.equal(detail(id).tools[0]?.status, 'error')
  const limited = await dispatch('limit')
  await until(() => detail(limited).task.status === 'failed')
  assert.match(detail(limited).logs.at(-1)!.line, /429/)
  assert.equal(detail(limited).tools.length, 1)
})

test('CLI is opt-in; dispatch defaults to MockAdapter', async t => {
  const { dispatch, detail, tick } = await hub(t, { RELAYDOCK_CODEX: undefined })
  const id = await dispatch('demo')
  tick()
  assert.equal(detail(id).task.executor, 'mock')
  assert.equal(detail(id).task.status, 'running')
})

test('default limit reserves two slots and cancelled queued work never starts', async t => {
  const { dispatch, detail, action, path } = await hub(t)
  const first = await dispatch('wait')
  const second = await dispatch('wait')
  const cancelled = await dispatch('cancelled')
  const last = await dispatch('last')
  assert.equal(detail(cancelled).task.status, 'queued')
  assert.equal(detail(last).task.status, 'queued')
  await action(cancelled, 'stop')
  await until(() => existsSync(path(first, 'heartbeat')) && existsSync(path(second, 'heartbeat')))
  await action(first, 'stop')
  await until(() => detail(last).task.status === 'completed')
  assert.equal(detail(cancelled).task.status, 'stopped')
  assert.equal(existsSync(path(cancelled, '.git')), false)
  await action(second, 'stop')
})

test('missing CLI fails the task without leaking the parent environment or hanging the queue', async t => {
  const bin = await mkdtemp(join(tmpdir(), 'relaydock-bin-'))
  t.after(() => rm(bin, { recursive: true }))
  await symlink('/usr/bin/git', join(bin, 'git'))
  const { dispatch, detail } = await hub(t, { PATH: bin, RELAYDOCK_CODEX_MAX: '1' })
  const first = await dispatch('missing')
  const second = await dispatch('missing')
  await until(() => [first, second].every(id => detail(id).task.status === 'failed'))
  assert.equal(detail(first).logs.at(-1)?.line, 'Unable to start Codex')
})
