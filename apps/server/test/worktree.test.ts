import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { TestContext } from 'node:test'
import type { TaskCardState, TaskReport } from '@relaydock/protocol'
import { createApp } from '../src/app.js'
import { createWorktree, planWorktree, withGitLockRetry } from '../src/gitWorktree.js'

const file = 'hello world.txt'
const cleanup = { action: 'cleanup', confirm: true }
const check = { action: 'check' }

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, {
    cwd, env: { PATH: process.env.PATH, LC_ALL: 'C' }, encoding: 'utf8', stdio: 'pipe'
  }).trim()
}

function commit(cwd: string, value: string) {
  writeFileSync(join(cwd, file), value + '\n')
  git(cwd, 'add', '.')
  git(cwd, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', value)
}

function fixture(t: TestContext, demo = false) {
  const root = mkdtempSync(join(tmpdir(), 'relaydock-worktree-'))
  const cwd = join(root, 'test repo')
  mkdirSync(cwd)
  git(cwd, 'init', '-qb', 'main')
  writeFileSync(join(cwd, '.gitignore'), 'ignored\n')
  commit(cwd, 'base')
  const env = {
    PATH: process.env.PATH, RELAYDOCK_CODEX: demo ? '0' : '1',
    RELAYDOCK_CODEX_BIN: join(import.meta.dirname, 'fixtures/codex'),
    RELAYDOCK_WORKSPACE_ROOT: join(root, 'workspaces'), RELAYDOCK_DATA_DIR: join(root, 'data')
  }
  let hub = createApp(undefined, env)
  const restart = () => { hub.shutdown(); hub = createApp(undefined, env) }
  t.after(() => { hub.shutdown(); rmSync(root, { recursive: true }) })
  const request = (path: string, data?: unknown) => hub.app.request('/api/tasks/' + path,
    data ? { method: 'POST', body: JSON.stringify(data) } : {})
  const input = { provider: 'codex', taskType: 'coding', prompt: 'base', cwd, worktree: true }
  async function dispatch(overrides: Record<string, unknown> = {}): Promise<TaskCardState> {
    const result = await request('dispatch', { ...input, ...overrides })
    assert.equal(result.status, 201)
    return result.json()
  }
  async function report(id: string): Promise<TaskReport> {
    const response = await request(id + '/wait?timeoutMs=5000')
    assert.equal((await response.json()).timedOut, false)
    return (await request(id + '/report')).json()
  }
  const manage = (id: string, action: unknown) => request(id + '/worktree', action)
  return { cwd, root, input, dispatch, request, manage, report, restart, hub }
}

function mergeResult(report: TaskReport) {
  const result = report.checks.find(item => item.id === 'merge_tree')
  assert.ok(result)
  assert.equal(result.passed, report.worktree?.mergeTree)
  return result.passed
}

test('worktree dispatch isolates parallel CLI writes, net diffs and resumed turns from the original index', async t => {
  const { cwd, dispatch, report, request, restart, hub } = fixture(t)
  commit(cwd, 'committed')
  writeFileSync(join(cwd, file), 'local edit')
  git(cwd, 'add', file)
  const [a, b] = await Promise.all([dispatch({ prompt: 'alpha', idempotencyKey: 'isolate' }), dispatch({ prompt: 'beta' })])
  const [first, second] = await Promise.all([report(a.id), report(b.id)])
  assert.equal(first.status, 'completed')
  assert.equal(second.status, 'completed')
  assert.notEqual(first.cwd, second.cwd)
  assert.equal(first.cwd, first.worktree!.path)
  assert.ok(first.worktree!.branch.includes(a.id.slice(2, 10)))
  assert.ok(first.cwd!.includes(a.id.slice(2, 10)))
  assert.equal(git(first.cwd!, 'branch', '--show-current'), first.worktree!.branch)
  assert.equal(readFileSync(join(second.cwd!, file), 'utf8'), 'beta\n')
  assert.match(hub.store.detail(a.id)!.diffs[0]!.patch, /-committed\n\+alpha/)
  assert.equal(hub.store.overview().tasks.find(task => task.id === a.id)!.worktree!.cleanup, 'dirty')
  restart()
  assert.equal((await request('dispatch', { provider: 'codex', taskType: 'coding', idempotencyKey: 'isolate' })).status, 200)
  assert.equal((await request(a.id + '/steer', { instruction: 'resume' })).status, 200)
  assert.equal((await report(a.id)).cwd, first.cwd)
  assert.equal(readFileSync(join(first.cwd!, file), 'utf8'), 'resume\n')
  assert.equal(readFileSync(join(cwd, file), 'utf8'), 'local edit')
  assert.equal(git(cwd, 'show', ':' + file), 'local edit')
  assert.equal(git(cwd, 'branch', '--show-current'), 'main')
  assert.equal(git(cwd, 'worktree', 'list').split('\n').length, 3)
})

test('dirty, staged, untracked and ignored files survive even when written after the last clean check', async t => {
  const { dispatch, report, manage } = fixture(t)
  const { id } = await dispatch({ prompt: 'preserve' })
  const result = await report(id)
  assert.equal(result.worktree!.cleanup, 'dirty')
  assert.equal(mergeResult(result), null)
  const path = result.cwd!
  assert.equal((await manage(id, cleanup)).status, 409)
  assert.equal(readFileSync(join(path, file), 'utf8'), 'preserve\n')
  git(path, 'add', file)
  assert.equal((await (await manage(id, check)).json()).worktree.cleanup, 'dirty')
  commit(path, 'saved')
  for (const name of ['untracked', 'ignored']) {
    assert.equal((await (await manage(id, check)).json()).worktree.cleanup, 'clean')
    writeFileSync(join(path, name), 'keep')
    assert.equal((await manage(id, cleanup)).status, 409)
    assert.equal((await report(id)).worktree!.cleanup, 'dirty')
    assert.equal(readFileSync(join(path, name), 'utf8'), 'keep')
    unlinkSync(join(path, name))
  }
})

test('merge-tree checks track the dispatch branch tip, real conflicts and unavailable targets', async t => {
  const { cwd, dispatch, report, manage, request } = fixture(t)
  const { id } = await dispatch()
  const result = await report(id)
  assert.equal(mergeResult(result), true)
  assert.equal(result.worktree!.baseRef, 'refs/heads/main')
  commit(result.cwd!, 'task commit')
  commit(cwd, 'base commit')
  git(cwd, 'switch', '-qc', 'different')
  assert.equal((await request(id + '/steer', { instruction: 'task commit' })).status, 200)
  assert.equal(mergeResult(await report(id)), false)
  assert.equal(git(cwd, 'status', '--porcelain'), '')
  assert.equal(git(result.cwd!, 'status', '--porcelain'), '')
  git(cwd, 'branch', '-m', 'main', 'renamed')
  assert.equal((await manage(id, check)).status, 200)
  assert.equal(mergeResult(await report(id)), null)
})

test('only completed clean worktrees can be confirmed and removed, retaining branch and snapshot', async t => {
  const { cwd, dispatch, report, manage, request, restart } = fixture(t)
  const { id } = await dispatch({ taskType: 'review' })
  assert.equal((await report(id)).status, 'needs_review')
  assert.equal((await manage(id, cleanup)).status, 409)
  assert.equal((await request(id + '/action', { action: 'approve' })).status, 200)
  const result = await report(id)
  assert.equal((await manage(id, { action: 'cleanup' })).status, 400)
  assert.equal((await manage(id, { action: 'cleanup', confirm: 'true' })).status, 400)
  assert.ok(existsSync(result.cwd!))
  commit(result.cwd!, 'retained')
  restart()
  assert.equal((await manage(id, cleanup)).status, 200)
  restart()
  const cleaned = await report(id)
  assert.equal(cleaned.updatedAt, result.updatedAt)
  assert.equal(cleaned.worktree!.cleanup, 'removed')
  assert.equal(existsSync(result.cwd!), false)
  assert.equal(git(cwd, 'show', result.worktree!.branch + ':' + file), 'retained')
  assert.equal((await manage(id, cleanup)).status, 409)
  assert.equal((await request(id + '/steer', { instruction: 'again' })).status, 409)
  assert.equal((await request(id + '/handoff', {})).status, 409)
})

test('cleanup refuses a shared active checkout and a changed branch', async t => {
  const { dispatch, report, manage, request } = fixture(t)
  const { id } = await dispatch()
  const parent = await report(id)
  const child = await request(id + '/handoff', { prompt: 'child' })
  assert.equal(child.status, 201)
  assert.equal((await manage(id, cleanup)).status, 409)
  await report((await child.json()).id)
  commit(parent.cwd!, 'child commit')
  git(parent.cwd!, 'switch', '-qc', 'unrelated')
  assert.equal((await manage(id, cleanup)).status, 409)
  assert.ok(existsSync(parent.cwd!))
  assert.equal((await report(id)).worktree!.cleanup, 'unchecked')
})

test('operator stop inspects partial CLI writes, retains them and blocks cleanup', async t => {
  const { dispatch, request, report, manage } = fixture(t)
  const task = await dispatch({ prompt: 'wait' })
  const heartbeat = join(task.worktree!.path, 'heartbeat')
  const deadline = Date.now() + 5000
  while (!existsSync(heartbeat) && Date.now() < deadline) await delay(20)
  assert.ok(existsSync(heartbeat))
  assert.equal((await request(task.id + '/action', { action: 'stop' })).status, 200)
  const stopped = await report(task.id)
  assert.equal(stopped.status, 'stopped')
  assert.equal(stopped.worktree!.cleanup, 'dirty')
  assert.equal(mergeResult(stopped), null)
  assert.equal((await manage(task.id, cleanup)).status, 409)
  assert.ok(existsSync(heartbeat))
})

test('worktree add retries a temporary branch lock without breaking the lock itself', async t => {
  const { cwd } = fixture(t)
  const env = { PATH: process.env.PATH }
  const tree = await planWorktree(cwd, 't_12345678-abcd', env, value => value)
  git(cwd, 'config', 'core.filesRefLockTimeout', '0')
  mkdirSync(join(cwd, '.git/refs/heads/relaydock'))
  const lock = join(cwd, '.git/refs/heads', tree.branch + '.lock')
  writeFileSync(lock, 'held')
  const release = delay(150).then(() => {
    assert.equal(readFileSync(lock, 'utf8'), 'held')
    unlinkSync(lock)
  })
  await Promise.all([createWorktree(cwd, tree, env), release])
  assert.equal(git(tree.path, 'branch', '--show-current'), tree.branch)
})

test('Git lock contention backs off 200/400/800 ms, stops after three retries, skips unrelated errors', async t => {
  const { cwd } = fixture(t)
  const lock = join(cwd, '.git/index.lock')
  writeFileSync(lock, 'fixture')
  const waits: number[] = []
  let attempts = 0
  const add = async () => { attempts++; git(cwd, 'add', file) }
  await assert.rejects(withGitLockRetry(add, async ms => { waits.push(ms) }))
  assert.equal(attempts, 4)
  assert.deepEqual(waits, [200, 400, 800])
  await withGitLockRetry(add, async ms => { assert.equal(ms, 200); unlinkSync(lock) })
  assert.equal(attempts, 6)
  let retries = 0
  await assert.rejects(withGitLockRetry(async () => git(cwd, 'add', 'missing'), async () => { retries++ }))
  assert.equal(retries, 0)
})

test('non-Git, unborn HEAD and invalid worktree input fail before queueing, older tasks remain readable', async t => {
  const { input, request, dispatch, report, root, hub, restart, manage } = fixture(t)
  for (const overrides of [{ cwd: root }, { cwd: undefined }, { worktree: 'true' }, { worktree: null }]) {
    const response = await request('dispatch', { ...input, ...overrides })
    assert.equal(response.status, 400)
    assert.match((await response.json()).error, /worktree/)
  }
  mkdirSync(join(root, 'empty'))
  git(join(root, 'empty'), 'init', '-q')
  assert.equal((await request('dispatch', { ...input, cwd: join(root, 'empty') })).status, 400)
  assert.deepEqual(hub.store.tasks(), [])
  const old = await dispatch({ worktree: undefined })
  const original = await report(old.id)
  restart()
  assert.deepEqual(await report(old.id), original)
  assert.equal(original.worktree, undefined)
  assert.equal(original.checks.some(item => item.id === 'merge_tree'), false)
  assert.equal((await manage(old.id, cleanup)).status, 409)
})

test('Demo only simulates the worktree lifecycle and never claims a Git check passed', async t => {
  const { cwd, dispatch, hub, report, manage } = fixture(t, true)
  const { id } = await dispatch()
  for (let i = 0; i < 16; i++) hub.tick()
  assert.equal((await manage(id, cleanup)).status, 409)
  await hub.app.request('/api/tasks/' + id + '/action', { method: 'POST', body: JSON.stringify({ action: 'approve' }) })
  const result = await report(id)
  assert.equal(result.cwd, null)
  assert.match(result.worktree!.path, /^demo\//)
  assert.equal(mergeResult(result), null)
  assert.equal((await manage(id, cleanup)).status, 200)
  assert.equal(git(cwd, 'worktree', 'list').split('\n').length, 1)
})
