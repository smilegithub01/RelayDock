import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants, existsSync } from 'node:fs'
import { access, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { cliProviders, cumulativeDiffs, providers } from '@relaydock/protocol'
import type { CliProvider, ExecutorHealth, TaskBrief, TaskCardState, TaskReport, TaskType } from '@relaydock/protocol'
import { createApp } from '../src/app.js'

function git(cwd: string, ...args: string[]) {
  execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.org', ...args],
    { cwd, env: { PATH: process.env.PATH } })
}

async function setup(t: TestContext, enabled: readonly CliProvider[], persist = false) {
  const fixtures = join(import.meta.dirname, 'fixtures')
  for (const cli of ['codex', 'agy', 'opencode', 'claude']) await access(join(fixtures, cli), constants.X_OK)
  const root = await mkdtemp(join(tmpdir(), 'relaydock-cli-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const env: NodeJS.ProcessEnv = {
    FIXTURE_API_KEY: randomUUID(),
    PATH: fixtures + ':' + process.env.PATH, RELAYDOCK_TOKEN: randomUUID(), RELAYDOCK_WORKSPACE_ROOT: root,
    RELAYDOCK_OPENCODE_MODEL: 'fixture/model', RELAYDOCK_ANTIGRAVITY_MODEL: 'fixture-model'
  }
  if (persist) env.RELAYDOCK_DATA_DIR = join(root, 'state')
  for (const key of enabled) {
    const flag = 'RELAYDOCK_' + key.toUpperCase()
    env[flag] = '1'
    env[flag + '_MAX'] = '1'
  }
  let server = createApp(undefined, env)
  t.after(() => server.shutdown())
  const restart = (overrides?: NodeJS.ProcessEnv) => {
    server.shutdown()
    server = createApp(undefined, { ...env, ...overrides })
    return server.store
  }
  const detail = (id: string) => server.store.detail(id)!
  const request = (path: string, data?: unknown) => server.app.request('/api/' + path, {
    method: data === undefined ? 'GET' : 'POST', body: JSON.stringify(data), headers: { Authorization: 'Bearer ' + env.RELAYDOCK_TOKEN }
  })
  const post = (path: string, data: unknown) => request(path, data)
  const get = (path: string) => request(path)
  async function dispatch(provider: CliProvider, prompt: string, taskType: TaskType = 'coding', cwd?: string) {
    const response = await post('tasks/dispatch', { provider, prompt, taskType, cwd })
    assert.equal(response.status, 201)
    const task: TaskCardState = await response.json()
    assert.equal(task.executor, provider)
    return task.id
  }
  async function action(id: string, action: string) {
    assert.equal((await post('tasks/' + id + '/action', { action })).status, 200)
  }
  async function until(id: string, match: (data: ReturnType<typeof detail>) => boolean) {
    for (let i = 0; i < 300; i++) {
      const data = detail(id)
      if (match(data)) return data
      if (data.task.status === 'failed') assert.fail(data.task.recentLogs.join(' '))
      await delay(20)
    }
    assert.fail('Timeout waiting for ' + id)
  }
  const resources = () => server.store.overview().resources
  return { root, post, get, dispatch, action, detail, until, tick: () => server.tick(), restart, resources, secret: env.FIXTURE_API_KEY! }
}

test('a failed CLI prerequisite holds a different executor for review without launching a process', async t => {
  const { dispatch, post, until, detail, resources, restart } = await setup(t, ['codex', 'opencode'], true)
  const first = await dispatch('opencode', 'fail')
  const response = await post('tasks/dispatch', {
    provider: 'codex', taskType: 'coding', prompt: 'dependent', dependsOn: [first]
  })
  assert.equal(response.status, 201)
  const dependent = await response.json() as TaskCardState
  assert.deepEqual(dependent.blockedBy, [first])
  await until(first, d => d.task.status === 'failed')
  const held = detail(dependent.id).task
  assert.equal(held.status, 'needs_review')
  assert.deepEqual(held.blockedBy, [first])
  assert.equal(held.turn.startedAt, undefined)
  assert.equal(resources().global.activeSlots, 0)
  restart()
  assert.equal(detail(dependent.id).task.status, 'needs_review')
  assert.deepEqual(detail(dependent.id).task.blockedBy, [first])
})

test('verifier receives the package read-only and the independent verdict survives restart', async t => {
  const { dispatch, post, until, restart, detail } = await setup(t, ['codex', 'opencode'], true)
  const parentTaskId = await dispatch('codex', 'Make a change')
  await until(parentTaskId, d => d.task.status === 'completed')
  const result = await post('tasks/' + parentTaskId + '/evidence', {
    commit: 'abcdef1', tests: { command: 'pnpm test', passed: 1, total: 1 },
    changedFiles: ['hello world.txt'], screenshots: [], skipReason: 'Local CLI fixture'
  })
  assert.equal(result.status, 200)
  restart()
  const child = await post('tasks/dispatch', {
    parentTaskId, provider: 'opencode', role: 'verifier', taskType: 'general', prompt: 'Review tests'
  })
  assert.equal(child.status, 201)
  const { id } = await child.json()
  const review = await until(id, d => d.task.status === 'completed')
  assert.deepEqual(review.diffs, [])
  assert.equal(review.verification?.verdict?.verdict, 'pass')
  restart()
  assert.deepEqual(detail(parentTaskId).verification, detail(id).verification)
  assert.equal(detail(parentTaskId).verification?.verdict?.checks[0]?.evidence, 'test.log')
})

test('CLI fallback selects the target default, projects quotas and preserves routing across restart', async t => {
  const { get, post, restart, until } = await setup(t, ['codex', 'opencode'], true)
  const health = async (): Promise<ExecutorHealth[]> => (await get('executors/health')).json()
  assert.equal((await post('settings', { enabled: { codex: false, opencode: true }, maxSlots: 1 })).status, 200)
  const empty = await health()
  assert.equal(empty.length, 2)
  assert.deepEqual(empty.find(row => row.provider === 'codex'), {
    provider: 'codex', enabled: false, runningTasks: 0, queuedTasks: 0, suspectedStuckTasks: 0,
    lastEventAt: null, lastTerminal: null, quota: null
  })
  assert.deepEqual(empty.find(row => row.provider === 'opencode')?.quota, { online: true, reported: false, usedTokens: 0 })
  const input = { provider: 'codex', fallbackProvider: 'opencode', idempotencyKey: 'route', taskType: 'coding', prompt: 'first' }
  const task: TaskCardState = await (await post('tasks/dispatch', input)).json()
  assert.equal(task.executor, 'opencode')
  assert.equal(task.model, 'fixture/model')
  await until(task.id, detail => detail.task.status === 'completed')
  const target = (await health()).find(row => row.provider === 'opencode')!
  assert.deepEqual(target.quota, { online: true, reported: true, usedTokens: 35 })
  assert.equal(target.lastTerminal?.status, 'completed')
  restart()
  const retry = await post('tasks/dispatch', input)
  assert.equal(retry.status, 200)
  const result = await retry.json()
  assert.equal(result.id, task.id)
  assert.equal(result.routedFrom, 'codex')
  assert.equal((await (await get('tasks/' + task.id + '/brief')).json()).routedFrom, 'codex')
  assert.equal((await health()).find(row => row.provider === 'opencode')?.lastTerminal?.status, 'completed')
})

for (const provider of cliProviders) {
  test(provider + ' pins explicit, configured and native models across follow-ups and restarts', async t => {
    const { post, restart, until, root } = await setup(t, [provider], true)
    const key = 'RELAYDOCK_' + provider.toUpperCase() + '_MODEL'
    for (const [model, fallback] of [['vendor/new-v2.1:beta#high', 'other'], [undefined, 'configured'], [undefined, undefined]]) {
      const expected = model ?? fallback
      restart({ [key]: fallback, FIXTURE_MODEL: expected ?? '' })
      const response = await post('tasks/dispatch', { provider, model, prompt: 'first', taskType: 'general' })
      assert.equal(response.status, 201)
      const card: TaskCardState = await response.json()
      assert.equal(card.model, expected)
      const { id } = card
      const completed = () => until(id, d => d.task.status === 'completed')
      await completed()
      const saved = JSON.parse(await readFile(join(root, 'state', id + '.json'), 'utf8'))
      assert.equal(saved.detail.task.model, expected)
      for (const instruction of ['again', 'after restart']) {
        if (instruction === 'after restart') restart({ [key]: 'changed', FIXTURE_MODEL: expected ?? '' })
        assert.equal((await post('tasks/' + id + '/steer', { instruction })).status, 200)
        const { task } = await completed()
        assert.equal(task.model, expected)
        assert.equal(task.turn.prompt, instruction)
      }
    }
  })

  test(provider + ' runs in cwd and diffs the dirty working tree without touching its index or objects', async t => {
    const { root, dispatch, post, until, restart } = await setup(t, [provider], true)
    const cwd = join(root, 'existing project')
    const filename = provider === 'codex' ? 'hello world.txt' : 'sample.txt'
    const target = join(cwd, filename)
    await mkdir(cwd)
    git(cwd, 'init', '-q')
    await writeFile(target, 'committed\n')
    git(cwd, 'add', '.')
    git(cwd, 'commit', '-qm', 'base')
    await writeFile(target, 'staged\n')
    git(cwd, 'add', '.')
    await writeFile(target, 'local\nedit\n')
    await writeFile(join(cwd, 'untracked'), 'leave alone\n')
    const metadata = () => readdir(join(cwd, '.git'), { recursive: true }).then(files => files.sort())
    const index = () => readFile(join(cwd, '.git', 'index'))
    const before = await metadata()
    const staged = await index()

    restart({ FIXTURE_CWD: cwd })
    const id = await dispatch(provider, 'first', 'coding', cwd)
    const completed = () => until(id, data => data.task.status === 'completed')
    const first = await completed()
    assert.equal(first.diffs.length, 1)
    const diff = first.diffs[0]!
    assert.equal(diff.filePath, filename)
    assert.equal(diff.additions, 1)
    assert.equal(diff.deletions, 2)
    assert.match(diff.patch, /-local\n-edit\n\+first/)
    assert.equal(await readFile(target, 'utf8'), 'first\n')

    restart({ FIXTURE_CWD: cwd, RELAYDOCK_WORKSPACE_ROOT: join(root, 'different') })
    assert.equal((await post('tasks/' + id + '/steer', { instruction: 'next' })).status, 200)
    const next = await completed()
    assert.match(next.turnDiffs!.at(-1)!.patch, /-first\n\+next/)
    assert.match(cumulativeDiffs(next.diffs)[0]!.patch, /-local\n-edit\n\+next/)
    assert.equal(await readFile(target, 'utf8'), 'next\n')
    assert.deepEqual(await index(), staged)
    assert.deepEqual(await metadata(), before)
    assert.deepEqual((await readdir(cwd)).sort(), ['.git', filename, 'untracked'].sort())
    assert.equal(existsSync(join(root, id)), false)
  })
}

test('a safe CLI-reported model fills an unknown default once and is reused on resume', async t => {
  const { dispatch, post, until, restart } = await setup(t, ['antigravity'], true)
  const model = 'reported-v2'
  const env = {
    RELAYDOCK_ANTIGRAVITY_MODEL: undefined, FIXTURE_MODEL: '', FIXTURE_REPORTED_MODEL: model, FIXTURE_RESUME_MODEL: model
  }
  restart(env)
  const id = await dispatch('antigravity', 'first')
  const completed = () => until(id, d => d.task.status === 'completed')
  assert.equal((await completed()).task.model, model)
  for (const instruction of ['again', 'after restart']) {
    if (instruction === 'after restart') restart({ ...env, FIXTURE_REPORTED_MODEL: 'another' })
    assert.equal((await post('tasks/' + id + '/steer', { instruction })).status, 200)
    assert.equal((await completed()).task.model, model)
  }
  restart({ ...env, FIXTURE_REPORTED_MODEL: 'invalid;model' })
  const invalid = await dispatch('antigravity', 'second')
  assert.equal((await until(invalid, d => d.task.status === 'completed')).task.model, undefined)
})

test('external diffs include tracked files matching ignore rules but skip ignored local files', async t => {
  const { root, dispatch, post, until, restart } = await setup(t, ['opencode'], true)
  const cwd = join(root, 'project')
  await mkdir(cwd)
  git(cwd, 'init', '-q')
  await writeFile(join(cwd, 'sample.txt'), 'original\n')
  git(cwd, 'add', 'sample.txt')
  await writeFile(join(cwd, '.gitignore'), '*.txt\n')
  const index = await readFile(join(cwd, '.git', 'index'))

  restart({ FIXTURE_CWD: cwd })
  const id = await dispatch('opencode', 'first', 'coding', cwd)
  const completed = () => until(id, data => data.task.status === 'completed')
  const first = await completed()
  assert.equal(first.diffs[0]?.filePath, 'sample.txt')
  assert.match(first.diffs[0]!.patch, /-original\n\+first/)
  await writeFile(join(cwd, 'ignored.txt'), 'local\n')
  assert.equal((await post('tasks/' + id + '/steer', { instruction: 'next' })).status, 200)
  const next = await completed()
  assert.deepEqual(next.diffs.map(diff => diff.filePath), ['sample.txt'])
  assert.match(next.turnDiffs!.at(-1)!.patch, /-first\n\+next/)
  assert.deepEqual(await readFile(join(cwd, '.git', 'index')), index)
})

test('new files and later changes are relative to cwd in a linked Git worktree subdirectory', async t => {
  const { root, dispatch, post, until, restart } = await setup(t, ['opencode'], true)
  const repo = join(root, 'repo')
  const worktree = join(root, 'linked')
  const cwd = join(worktree, 'subdir')
  await mkdir(repo)
  git(repo, 'init', '-q')
  git(repo, 'commit', '--allow-empty', '-qm', 'initial')
  git(repo, 'worktree', 'add', '-q', '--detach', worktree)
  await mkdir(cwd)
  restart({ FIXTURE_CWD: cwd })
  const id = await dispatch('opencode', 'new', 'coding', cwd)
  const first = await until(id, data => data.task.status === 'completed')
  assert.equal(first.diffs[0]?.filePath, 'sample.txt')
  assert.equal(first.diffs[0]?.additions, 1)
  assert.equal(first.diffs[0]?.deletions, 0)
  await writeFile(join(worktree, 'outside.txt'), 'unrelated change')
  assert.equal((await post('tasks/' + id + '/steer', { instruction: 'edited' })).status, 200)
  const next = await until(id, data => data.task.status === 'completed')
  const totals = cumulativeDiffs(next.diffs)
  assert.equal(totals.length, 1)
  assert.match(totals[0]!.patch, /\+edited/)
  assert.equal(totals[0]?.deletions, 0)
})

test('dispatch rejects malformed and sensitive model IDs before emitting events or writing snapshots', async t => {
  const { root, restart, post, secret } = await setup(t, ['opencode'], true)
  const store = restart()
  const cursor = store.cursor
  for (const model of ['', ' ', 'foo bar', 'foo\n', 'a;b', 'a&b', 'a|b', 'a`b', 'a$(cmd)', '--help',
    'a\0b', 'a'.repeat(257), null, 42, {}, [], secret]) {
    const response = await post('tasks/dispatch', { provider: 'opencode', prompt: 'Test', taskType: 'coding', model })
    assert.equal(response.status, 400)
    assert.match((await response.json()).error, /model/)
  }
  assert.equal(store.cursor, cursor)
  assert.deepEqual(store.tasks(), [])
  assert.deepEqual(await readdir(join(root, 'state')), [])
})

test('parent, source and a remote job card survive CLI execution, restart and follow-up', async t => {
  const { root, dispatch, post, restart, until } = await setup(t, ['opencode'], true)
  const parentTaskId = await dispatch('opencode', 'first')
  const source = 'xiaolian'
  const jobCardPath = join(root, 'remote', '任务 1.md')
  const response = await post('tasks/dispatch', {
    provider: 'opencode', taskType: 'general', prompt: 'Test', source, jobCardPath, parentTaskId
  })
  assert.equal(response.status, 201)
  const { id }: TaskCardState = await response.json()
  const completed = () => until(id, data => data.task.status === 'completed')
  await completed()
  const snapshot = JSON.parse(await readFile(join(root, 'state', id + '.json'), 'utf8'))
  const store = restart()
  assert.equal((await post('tasks/' + id + '/steer', { instruction: 'Edit' })).status, 200)
  const next = await completed()
  for (const task of [snapshot.detail.task, store.overview().tasks.find(task => task.id === id), next.task]) {
    assert.equal(task.parentTaskId, parentTaskId)
    assert.equal(task.source, source)
    assert.equal(task.jobCardPath, jobCardPath)
  }
  assert.equal(existsSync(jobCardPath), false)
})

test('CLI report matches the waited task, accumulated counters and net file changes across restarts', async t => {
  const { root, post, get, restart } = await setup(t, ['opencode'], true)
  const cwd = join(root, 'project')
  await mkdir(cwd)
  git(cwd, 'init', '-q')
  await writeFile(join(cwd, 'sample.txt'), 'original\n')
  const input = { provider: 'opencode', title: 'Update the sample', source: 'xiaolian', jobCardPath: '/remote/card.md', cwd }
  const response = await post('tasks/dispatch', { ...input, taskType: 'coding', prompt: 'changed' })
  assert.equal(response.status, 201)
  const { id, createdAt }: TaskCardState = await response.json()
  const path = 'tasks/' + id
  const report = async (): Promise<TaskReport> => (await get(path + '/report')).json()
  const brief = async (): Promise<TaskBrief> => (await get(path + '/brief')).json()
  const wait = async () => {
    const result = await (await get(path + '/wait?timeoutMs=5000')).json()
    assert.equal(result.status, 'completed')
    assert.equal(result.timedOut, false)
    return result.updatedAt
  }
  const updatedAt = await wait()
  const first = await report()
  const { evidence, checks, ...original } = first
  assert.deepEqual(original, {
    ...input, id, parentTaskId: null, routedFrom: null, observedTurns: 1, handoffSuggested: false, suspectedStuck: false,
    role: null, model: 'fixture/model', status: 'completed', createdAt, updatedAt,
    durationMs: Date.parse(updatedAt) - Date.parse(createdAt!), usage: { input_tokens: 30, output_tokens: 5 },
    changedFiles: 1, finalReply: 'OK', finalReplyLimit: 2000, finalReplyTruncated: false
  })
  assert.deepEqual(evidence, {
    files: [{ path: 'sample.txt', additions: 1, deletions: 1 }], filesTruncated: false,
    totals: { files: 1, additions: 1, deletions: 1 },
    tools: { total: 1, ok: 1, error: 0, running: 0 },
    steps: { total: 2, done: 2, failed: 0, active: 0, pending: 0 }
  })
  assert.deepEqual(Object.fromEntries(checks.map(check => [check.id, check.passed])), {
    terminal: true, reply_present: true, usage_reported: true, no_tool_errors: true,
    diff_captured: true, not_interrupted: true, not_stuck: null
  })
  const handoff = await brief()
  assert.equal(handoff.title, input.title)
  assert.deepEqual(handoff.changedFilePaths, ['sample.txt'])
  assert.equal(handoff.changedFilePathsTruncated, false)
  assert.equal(handoff.cwd, first.cwd)
  assert.deepEqual(handoff.usage, first.usage)
  restart({ RELAYDOCK_OPENCODE: '0' })
  assert.deepEqual(await report(), first)
  assert.deepEqual(await brief(), handoff)
  restart()
  assert.equal((await post(path + '/steer', { instruction: 'original' })).status, 200)
  await wait()
  const next = await report()
  assert.equal(next.observedTurns, 2)
  assert.equal(next.changedFiles, 0)
  assert.deepEqual(next.evidence.totals, { files: 0, additions: 0, deletions: 0 })
  assert.equal(next.checks.find(check => check.id === 'diff_captured')?.passed, false)
  assert.equal(next.finalReply, 'Revised')
  assert.deepEqual(next.usage, { input_tokens: 60, output_tokens: 10 })
  assert.deepEqual(await brief(), {
    ...handoff, observedTurns: 2, usage: next.usage, changedFilePaths: [],
    firstPromptExcerpt: 'changed', firstPromptExcerptTruncated: false,
    lastReplyExcerpt: 'Revised', lastReplyExcerptTruncated: false,
    contextEstimate: { ...handoff.contextEstimate, estimatedTokens: 6 }
  })
  restart({ FIXTURE_API_KEY: 'project' })
  assert.equal((await brief()).cwd, join(root, '[redacted]'))
})

test('reports preserve explicit zero, missing counters, CLI defaults and absent replies', async t => {
  const { root, dispatch, get } = await setup(t, ['codex', 'opencode'])
  async function run(provider: CliProvider, prompt: string): Promise<TaskReport> {
    const id = await dispatch(provider, prompt)
    const wait = await get('tasks/' + id + '/wait?timeoutMs=5000')
    assert.equal((await wait.json()).timedOut, false)
    const report: TaskReport = await (await get('tasks/' + id + '/report')).json()
    const brief: TaskBrief = await (await get('tasks/' + id + '/brief')).json()
    assert.deepEqual(brief.usage, report.usage)
    return report
  }
  const partial = await run('codex', 'partial usage')
  assert.deepEqual(partial.usage, { input_tokens: 0 })
  assert.equal(partial.checks.find(check => check.id === 'usage_reported')?.passed, true)
  assert.equal(partial.model, null)
  assert.equal(partial.jobCardPath, null)
  assert.equal(partial.source, 'unknown')
  assert.equal(partial.cwd, join(root, partial.id))
  assert.equal(partial.finalReply, 'OK')
  const missing = await run('opencode', 'no usage')
  assert.equal(missing.usage, null)
  assert.equal(missing.checks.find(check => check.id === 'usage_reported')?.passed, null)
  const failed = await run('opencode', 'fail')
  assert.equal(failed.status, 'failed')
  assert.equal(failed.finalReply, null)
  assert.equal(failed.usage, null)
})

test('invalid parentTaskId, source or job card cannot create tasks, events or snapshots', async t => {
  const { root, restart, post, secret } = await setup(t, ['opencode'], true)
  const store = restart()
  const cursor = store.cursor
  for (const [field, values] of [
    ['parentTaskId', ['t_' + randomUUID(), '', ' ', null, [], 42, {}]],
    ['source', ['', 'a b', 'a;b', '--flag', 'a\n', 'a'.repeat(65), null, {}, 1, 'source-' + secret]],
    ['jobCardPath', ['', 'card.md', '../card', '~/card', '/bad\0path', '/bad\npath', '/' + 'a'.repeat(4096),
      null, [], 42, '/' + secret]]
  ] as const) {
    for (const value of values) {
      const response = await post('tasks/dispatch', {
        provider: 'opencode', prompt: 'Test', taskType: 'coding', [field]: value
      })
      assert.equal(response.status, 400)
      assert.ok((await response.json()).error.includes(field))
    }
  }
  assert.equal(store.cursor, cursor)
  assert.deepEqual(store.tasks(), [])
  assert.deepEqual(await readdir(join(root, 'state')), [])
})

test('dispatch rejects invalid cwd before creating a CLI task or snapshot', async t => {
  const { root, restart, post } = await setup(t, ['opencode'], true)
  const store = restart()
  const cursor = store.cursor
  for (const cwd of ['.', '', join(root, 'missing'), import.meta.filename, null, 42, [], root + '\0']) {
    const response = await post('tasks/dispatch', { provider: 'opencode', prompt: 'Test', taskType: 'coding', cwd })
    assert.equal(response.status, 400)
    assert.match((await response.json()).error, /cwd/)
  }
  assert.equal(store.cursor, cursor)
  assert.deepEqual(store.tasks(), [])
  assert.deepEqual(await readdir(join(root, 'state')), [])
})

test('external dispatch pins the real cwd across follow-ups and restart, and never recreates it', async t => {
  const { root, restart, dispatch, post, detail, until } = await setup(t, ['opencode'], true)
  const cwd = join(root, 'existing project')
  const link = join(root, 'link')
  await mkdir(cwd)
  await symlink(cwd, link)
  restart({ FIXTURE_CWD: cwd })
  const id = await dispatch('opencode', 'first', 'coding', link)
  const completed = () => until(id, data => data.task.status === 'completed')
  const steer = (instruction: string) => post('tasks/' + id + '/steer', { instruction })
  const first = await completed()
  assert.deepEqual(first.diffs, [])
  assert.equal(first.task.cwdLabel, 'existing project')
  assert.ok(!JSON.stringify(first).includes(root))
  assert.deepEqual(await readdir(cwd), ['sample.txt'])
  const { cli } = JSON.parse(await readFile(join(root, 'state', id + '.json'), 'utf8'))
  assert.equal(cli.cwd, cwd)
  await rm(link)
  for (const instruction of ['second', 'after restart']) {
    if (instruction === 'after restart') restart({ FIXTURE_CWD: cwd })
    assert.equal((await steer(instruction)).status, 200)
    await completed()
    assert.equal(await readFile(join(cwd, 'sample.txt'), 'utf8'), instruction + '\n')
  }
  await rm(cwd, { recursive: true })
  assert.equal((await steer('missing')).status, 409)
  assert.equal(detail(id).task.sessionIssue, 'workspace_missing')
  restart()
  assert.equal(detail(id).task.sessionIssue, 'workspace_missing')
  assert.equal((await steer('missing')).status, 409)
  assert.ok(!existsSync(cwd) && !existsSync(join(root, id)))
})

test('a queued external dispatch cannot start in a replacement workspace after restart', async t => {
  const { root, dispatch, restart, action, detail, until } = await setup(t, ['opencode'], true)
  const cwd = join(root, 'temporary')
  await mkdir(cwd)
  const active = await dispatch('opencode', 'wait')
  await until(active, data => data.tools.length === 1)
  const id = await dispatch('opencode', 'queued', 'coding', cwd)
  assert.equal(detail(id).task.status, 'queued')
  await rm(cwd, { recursive: true })
  restart()
  assert.equal(detail(id).task.sessionIssue, 'workspace_missing')
  await action(id, 'resume')
  await until(id, data => data.task.status === 'failed')
  assert.equal(detail(id).task.sessionIssue, 'workspace_missing')
  assert.ok(!existsSync(cwd) && !existsSync(join(root, id)))
})

for (const [provider, tool, input, output] of [
  ['antigravity', 'write_file', 11, 3], ['opencode', 'write', 30, 5]
] as const) {
  test(provider + ' maps real event shapes, exact usage, literal argv and same-session review', async t => {
    const { dispatch, root, resources, post, until, action, tick } = await setup(t, [provider])
    const other = provider === 'opencode' ? 'antigravity' : 'opencode'
    assert.equal((await post('tasks/dispatch', { provider: other, prompt: 'Test', taskType: 'general' })).status, 409)
    const prompt = '--literal "$(touch injected)"; touch injected'
    const id = await dispatch(provider, prompt, 'review')
    const file = join(root, id, 'sample.txt')
    const result = await until(id, data => data.task.status === 'needs_review')
    assert.equal(await readFile(file, 'utf8'), prompt + '\n')
    assert.equal(existsSync(join(root, id, 'injected')), false)
    assert.equal(result.tools.length, 1)
    assert.equal(result.tools[0]?.name, tool)
    assert.equal(result.tools[0]?.status, 'ok')
    assert.equal(result.tools[0]?.durationMs, 21)
    assert.match(result.tools[0]!.inputPreview, /sample.txt/)
    assert.deepEqual(result.logs.map(log => log.line), ['OK'])
    assert.equal(result.diffs[0]?.filePath, 'sample.txt')
    assert.deepEqual(result.task.turn.usage, { input_tokens: input, output_tokens: output })
    assert.ok(result.task.metrics.tok_per_sec !== undefined && result.task.metrics.tok_per_sec > 0)
    assert.equal((await post('tasks/' + id + '/steer', { instruction: 'revision' })).status, 200)
    const revised = await until(id, data => data.task.status === 'needs_review')
    assert.equal(await readFile(file, 'utf8'), 'revision\n')
    assert.equal(revised.diffs[0]?.deletions, 1)
    assert.deepEqual(revised.tools.map(tool => tool.status), ['ok', 'ok'])
    assert.equal(revised.logs.at(-1)?.line, 'Revised')
    await action(id, 'approve')
    tick()
    assert.equal(resources().providerQuotas[provider]?.usedTokens, 2 * (input + output))
    assert.equal(resources().providerQuotas[other], undefined)
    assert.deepEqual(resources().taskMetrics[id], revised.task.metrics)
  })

  test(provider + ' stops paused work, fails on error or incomplete turns, omits missing usage', async t => {
    const { dispatch, action, detail, until, resources, secret } = await setup(t, [provider])
    const id = await dispatch(provider, 'wait')
    await until(id, data => data.tools[0]?.status === 'running')
    await action(id, 'pause')
    assert.equal(detail(id).task.paused, true)
    await action(id, 'resume')
    await action(id, 'stop')
    assert.equal(detail(id).task.status, 'stopped')
    assert.equal(detail(id).tools[0]?.status, 'error')
    const failed = await until(await dispatch(provider, 'fail'), data => data.task.status === 'failed')
    assert.equal(failed.tools[0]?.status, 'error')
    assert.match(failed.logs.at(-1)!.line, /fixture denied \[redacted\]/)
    assert.ok(!JSON.stringify(failed).includes(secret))
    const limited = await until(await dispatch(provider, 'limit'), data => data.task.status === 'failed')
    assert.match(limited.logs.at(-1)!.line, /429/)
    const missing = await until(await dispatch(provider, 'no usage'), data => data.task.status === 'completed')
    assert.equal(missing.task.turn.usage, undefined)
    assert.deepEqual(missing.task.metrics, {})
    assert.deepEqual(missing.history, [])
    assert.equal(resources().providerQuotas[provider]?.usedTokens, 0)
    const partial = await until(await dispatch(provider, 'partial'), data => data.task.status === 'failed')
    assert.match(partial.logs.at(-1)!.line, /did not report completion/)
  })
}

test('all independent queues share global capacity and retain all CLI metrics across hub ticks', async t => {
  const { resources, dispatch, detail, post, action, tick, until } = await setup(t, cliProviders)
  const enabled = Object.fromEntries(cliProviders.map(key => [key, true]))
  const configure = () => post('settings', { enabled, maxSlots: cliProviders.length })
  const base = resources().global.activeSlots
  assert.equal(base, 0)
  const first = await Promise.all(cliProviders.map(p => dispatch(p, 'wait')))
  const next = await Promise.all(cliProviders.map(p => dispatch(p, 'next')))
  const queued = (provider: CliProvider) => next.find(id => detail(id).task.provider === provider)!
  assert.equal(resources().global.activeSlots, base + cliProviders.length)
  assert.ok(first.every(id => detail(id).task.status === 'running'))
  assert.ok(next.every(id => detail(id).task.status === 'queued'))
  enabled.opencode = false
  assert.equal((await configure()).status, 200)
  for (const id of first) await action(id, 'stop')
  await until(queued('codex'), data => data.task.status === 'completed')
  assert.equal(detail(queued('opencode')).task.status, 'queued')
  enabled.opencode = true
  assert.equal((await configure()).status, 200)
  for (const id of next) await until(id, data => data.task.status === 'completed')
  tick()
  const { providerQuotas, taskMetrics, global } = resources()
  assert.equal(global.activeSlots, base)
  assert.deepEqual(resources().today, { input_tokens: 74, output_tokens: 15 })
  assert.equal(providerQuotas.claude?.usedTokens, 20)
  assert.equal(providerQuotas.antigravity?.usedTokens, 14)
  assert.equal(providerQuotas.opencode?.usedTokens, 35)
  assert.equal(providerQuotas.codex?.usedTokens, 20)
  assert.ok(next.every(id => taskMetrics[id] && 'input_tokens' in taskMetrics[id]))
})

test('a single free global slot cannot be claimed by two different providers', async t => {
  const { dispatch, action, resources, detail, post, until } = await setup(t, cliProviders)
  const enabled = Object.fromEntries(cliProviders.map(key => [key, true]))
  const maxSlots = resources().global.activeSlots + 1
  assert.equal((await post('settings', { enabled, maxSlots })).status, 200)
  const first = await dispatch('opencode', 'wait')
  const second = await dispatch('antigravity', 'next')
  assert.equal(resources().global.activeSlots, maxSlots)
  assert.equal(detail(second).task.status, 'queued')
  await action(first, 'stop')
  await until(second, data => data.task.status === 'completed')
  assert.equal(resources().global.activeSlots, maxSlots - 1)
})

test('CLI retries failed and stopped turns in place, including immediate Stop → follow-up', async t => {
  const { dispatch, until, action, detail, post, resources } = await setup(t, ['opencode'])
  const id = await dispatch('opencode', 'fail')
  await until(id, data => data.task.status === 'failed')
  const steer = (instruction: string) => post('tasks/' + id + '/steer', { instruction })
  assert.equal((await steer('wait')).status, 200)
  await until(id, data => data.tools.at(-1)?.status === 'running')
  await action(id, 'stop')
  assert.equal(detail(id).task.status, 'stopped')
  assert.equal((await steer('retry')).status, 200)
  const result = await until(id, data => data.task.status === 'completed')
  assert.deepEqual(result.turns.map(turn => turn.status), ['failed', 'stopped', 'completed'])
  assert.ok(result.turns.every(turn => turn.startedAt && turn.finishedAt))
  assert.equal(result.logs.at(-1)?.line, 'Revised')
  assert.equal(resources().providerQuotas.opencode?.usedTokens, 35)
})

test('FIFO follow-ups merge, remove one or cancel all, and never charge for cancelled prompts', async t => {
  const { root, dispatch, until, action, detail, post, resources } = await setup(t, ['opencode'])
  const completed = async () => {
    const id = await dispatch('opencode', 'original')
    await until(id, data => data.task.status === 'completed')
    return id
  }
  const first = await completed()
  const second = await completed()
  const holder = await dispatch('opencode', 'wait')
  const steer = (id: string, data: unknown) => post('tasks/' + id + '/steer', data)
  await steer(first, { instruction: 'discard' })
  for (const instruction of ['a', 'b', 'c']) await steer(second, { instruction })
  assert.equal(detail(first).task.queuePosition, 1)
  assert.equal(detail(second).task.queuePosition, 2)
  const cancel = [detail(second).task.pending[1]!.id]
  assert.equal((await steer(second, { cancel })).status, 200)
  assert.equal((await steer(second, { cancel })).status, 409)
  assert.equal(detail(second).turns[1]?.prompt, 'a\nc')
  await steer(first, { cancel: detail(first).task.pending.map(p => p.id) })
  assert.equal(detail(first).task.status, 'completed')
  assert.equal(detail(first).turns.length, 1)
  assert.equal(detail(second).task.queuePosition, 1)
  await action(holder, 'stop')
  const result = await until(second, data => data.task.status === 'completed')
  assert.equal(await readFile(join(root, second, 'sample.txt'), 'utf8'), 'a\nc\n')
  assert.deepEqual(result.turns.map(turn => turn.usage), Array(2).fill({ input_tokens: 30, output_tokens: 5 }))
  assert.equal(result.task.metrics.input_tokens, 60)
  assert.equal(result.task.metrics.output_tokens, 10)
  assert.equal(resources().providerQuotas.opencode?.usedTokens, 105)
})

for (const [provider, tokens, session, filename] of [
  ['opencode', 35, 'ses_fixture', 'sample.txt'],
  ['antigravity', 14, 'fixture-conversation', 'sample.txt'],
  ['codex', 20, '00000000-0000-0000-0000-000000000111', 'hello world.txt']
] as const) {
  test(provider + ' restart restores the private session, Git baseline and usage exactly once', async t => {
    const { root, dispatch, post, detail, resources, restart, until } = await setup(t, [provider], true)
    const id = await dispatch(provider, 'before')
    const before = await until(id, data => data.task.status === 'completed')
    const snapshot = join(root, 'state', id + '.json')
    assert.equal((await stat(snapshot)).mode & 0o777, 0o600)
    const raw = await readFile(snapshot, 'utf8')
    assert.ok(raw.includes(session) && raw.includes(join(root, id)))
    const store = restart()
    assert.equal(store.next(before.cursor), null)
    assert.deepEqual(detail(id).turns, before.turns)
    assert.equal(resources().providerQuotas[provider]?.usedTokens, tokens)
    assert.equal((await post('tasks/' + id + '/steer', { instruction: 'after' })).status, 200)
    const after = await until(id, data => data.task.status === 'completed')
    assert.deepEqual(after.turns.map(turn => turn.prompt), ['before', 'after'])
    assert.ok(after.steps.some(step => step.turnIndex === 2 && step.label.startsWith('继续运行 ')))
    assert.ok(after.logs.some(log => log.turnIndex === 2 && ['Revised', 'Resuming'].includes(log.line)))
    assert.equal(await readFile(join(root, id, filename), 'utf8'), 'after\n')
    assert.equal(after.diffs[0]?.deletions, 1)
    const total = cumulativeDiffs(after.diffs)[0]!
    assert.equal(total.deletions, 0)
    assert.match(total.patch, /\+after/)
    assert.doesNotMatch(total.patch, /before/)
    assert.equal(resources().providerQuotas[provider]?.usedTokens, tokens * 2)
    assert.ok(!JSON.stringify(after).includes(session))
    assert.ok(!JSON.stringify(after).includes(root))
    restart()
    assert.equal(resources().providerQuotas[provider]?.usedTokens, tokens * 2)
  })
}

test('expired session, disabled CLI and missing workspace cannot silently start fresh', async t => {
  const { root, dispatch, restart, post, detail, until } = await setup(t, ['opencode'], true)
  const id = await dispatch('opencode', 'first')
  await until(id, data => data.task.status === 'completed')
  const steer = () => post('tasks/' + id + '/steer', { instruction: 'expired' })
  restart({ RELAYDOCK_OPENCODE: '0' })
  assert.equal((await steer()).status, 409)
  restart()
  assert.equal((await steer()).status, 200)
  const expired = await until(id, data => data.task.status === 'failed')
  assert.equal(expired.task.sessionIssue, 'expired')
  assert.ok(!JSON.stringify(expired).includes('ses_fixture'))
  restart()
  assert.equal((await steer()).status, 409)
  assert.equal(detail(id).task.sessionIssue, 'expired')
  await rm(join(root, id), { recursive: true })
  assert.equal((await steer()).status, 409)
  assert.equal(detail(id).task.sessionIssue, 'workspace_missing')
  assert.equal(existsSync(join(root, id)), false)
})

test('restart never auto-executes queued work and restores mock review turns', async t => {
  const { root, dispatch, action, restart, post, detail, tick, until } = await setup(t, ['opencode'], true)
  const active = await dispatch('opencode', 'wait')
  await until(active, data => data.tools.length === 1)
  const queued = await dispatch('opencode', 'pending')
  restart({ RELAYDOCK_OPENCODE: '0' })
  const response = await post('tasks/dispatch', { provider: 'codex', prompt: 'demo', taskType: 'general' })
  const { id: mock }: TaskCardState = await response.json()
  for (let i = 0; i < 12; i++) tick()
  assert.equal(detail(mock).task.status, 'needs_review')
  assert.ok(detail(mock).task.metrics.demoCostUsd! > 0)
  const live = restart()
  tick()
  assert.equal(live.detail(mock), undefined)
  assert.equal(live.detail('t_106'), undefined)
  assert.ok(live.logSnapshot().logs.every(event => event.taskId === active || event.taskId === queued))
  assert.equal(detail(active).task.status, 'stopped')
  assert.equal(detail(active).task.interrupted?.reason, 'server_shutdown')
  assert.ok(Date.parse(detail(active).task.interrupted!.at))
  assert.equal(detail(queued).task.paused, true)
  assert.equal(existsSync(join(root, queued)), false)
  await action(queued, 'resume')
  await until(queued, data => data.task.status === 'completed')
  restart({ RELAYDOCK_OPENCODE: '0' })
  await action(mock, 'approve')
  await post('tasks/' + mock + '/steer', { instruction: 'again' })
  tick()
  assert.equal(detail(mock).turns[1]?.status, 'running')
  const real = restart()
  assert.ok(real.overview().tasks.every(task => task.executor === 'opencode'))
  const snapshot = real.overview().resources
  assert.equal(snapshot.providerQuotas.opencode?.usedTokens, 35)
  assert.deepEqual(snapshot.today, { input_tokens: 30, output_tokens: 5 })
  assert.doesNotMatch(JSON.stringify(snapshot), /demoLimitTokens|demoCostUsd/)
  assert.equal(snapshot.taskMetrics[mock], undefined)
})

test('duplicate CLI results count once and structured upstream overload stops the fixture without retry', async t => {
  const { dispatch, resources, until } = await setup(t, ['antigravity'])
  const done = await until(await dispatch('antigravity', 'duplicate'), data => data.task.status === 'completed')
  assert.deepEqual(done.turns[0]?.usage, { input_tokens: 11, output_tokens: 3 })
  const stop = await until(await dispatch('antigravity', 'overload'), data => data.task.status === 'failed')
  assert.match(stop.logs.at(-1)!.line, /overloaded/)
  assert.equal(stop.turns.length, 1)
  assert.equal(resources().providerQuotas.antigravity?.usedTokens, 14)
})

test('explicit zero survives restart, missing fields and legacy zero placeholders stay hidden', async t => {
  const { root, dispatch, restart, until, detail, resources } = await setup(t, ['codex'], true)
  const id = await dispatch('codex', 'partial usage')
  const done = await until(id, data => data.task.status === 'completed')
  assert.deepEqual(done.task.metrics, { input_tokens: 0 })
  restart()
  assert.deepEqual(detail(id).turns[0]?.usage, { input_tokens: 0 })
  const file = join(root, 'state', id + '.json')
  const snapshot = JSON.parse(await readFile(file, 'utf8'))
  snapshot.version = 1
  snapshot.detail.task.metrics = { input_tokens: 17, output_tokens: 0, tok_per_sec: 0 }
  snapshot.detail.task.turn.usage = { input_tokens: 17, output_tokens: 0 }
  await writeFile(file, JSON.stringify(snapshot))
  restart()
  assert.deepEqual(detail(id).task.metrics, { input_tokens: 17 })
  assert.deepEqual(detail(id).turns[0]?.usage, { input_tokens: 17 })
  assert.equal(resources().providerQuotas.codex?.usedTokens, 17)
})

test('every CLI combination starts empty and rejects unconfigured providers without emitting demo events', async t => {
  for (let mask = 1; mask < 2 ** cliProviders.length; mask++) {
    const enabled = cliProviders.filter((_, i) => mask & (1 << i))
    const { app, tick, store, shutdown } = createApp(undefined, Object.fromEntries(
      enabled.map(p => ['RELAYDOCK_' + p.toUpperCase(), '1'])
    ))
    t.after(shutdown)
    const post = (path: string, body: unknown) => app.request('/api/' + path, {
      method: 'POST', body: JSON.stringify(body)
    })
    const before = store.cursor
    tick()
    assert.deepEqual(await (await app.request('/api/tasks')).json(), [])
    assert.deepEqual(store.logSnapshot().logs, [])
    const { resources } = store.overview()
    assert.equal(resources.mode, 'real')
    assert.deepEqual(resources.global, { activeSlots: 0, maxSlots: 6 })
    assert.deepEqual(resources.enabled, Object.fromEntries(enabled.map(p => [p, true])))
    assert.deepEqual(resources.taskMetrics, {})
    assert.deepEqual(resources.providerQuotas, Object.fromEntries(enabled.map(executor =>
      [executor, { executor, online: true, activeSlots: 0, reported: false, usedTokens: 0 }])))
    const event = store.next(before)
    assert.ok(event?.type === 'metrics.snapshot')
    assert.deepEqual(event.payload, resources)
    for (const provider of providers) {
      if (resources.enabled[provider]) continue
      assert.equal((await post('tasks/dispatch', { provider, prompt: 'Test', taskType: 'coding' })).status, 409)
    }
    assert.equal(store.next(event.id), undefined)
    assert.equal((await post('settings', { maxSlots: 2, enabled: { ...resources.enabled, mock: true } })).status, 400)
    const off = Object.fromEntries(enabled.map(key => [key, false]))
    assert.equal((await post('settings', { maxSlots: 2, enabled: off })).status, 200)
    tick()
    assert.deepEqual(store.overview().resources.providerQuotas, {})
    assert.equal(store.overview().resources.mode, 'real')
    assert.deepEqual(store.overview().tasks, [])
    assert.equal((await post('tasks/dispatch', { provider: enabled[0], prompt: 'Test', taskType: 'coding' })).status, 409)
  }
})

test('archive keeps CLI snapshots, provider totals and daily usage through restart and undo', async t => {
  const { dispatch, post, until, restart, resources } = await setup(t, ['opencode'], true)
  const id = await dispatch('opencode', 'original')
  await until(id, detail => detail.task.status === 'completed')
  const original = resources().today
  assert.deepEqual(original, { input_tokens: 30, output_tokens: 5 })
  const scope = 'tasks'
  const hidden = await (await post('visibility', { scope, action: 'hide', id })).json()
  assert.equal(hidden.count, 1)
  const restored = restart()
  assert.equal(restored.overview().tasks.length, 0)
  assert.equal(restored.detail(id)?.task.archived, true)
  assert.deepEqual(restored.detail(id)?.turns[0]?.usage, original)
  assert.deepEqual(resources().today, original)
  assert.equal(resources().providerQuotas.opencode?.reported, true)
  assert.equal((await post('visibility', { scope, action: 'undo', operation: hidden.operation })).status, 200)
  assert.equal(restart().overview().tasks[0]?.id, id)
})

test('an absolute CLI override runs the selected executable outside PATH', async t => {
  const { root, dispatch, until, restart } = await setup(t, ['opencode'])
  const bin = join(root, 'custom executable')
  await symlink(join(import.meta.dirname, 'fixtures', 'opencode'), bin)
  // Only Git and Node are available by name, so the default command cannot satisfy this test.
  const path = join(root, 'bin')
  await mkdir(path)
  await symlink(process.execPath, join(path, 'node'))
  await symlink(execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), join(path, 'git'))
  restart({ PATH: path, RELAYDOCK_OPENCODE_BIN: bin })
  const id = await dispatch('opencode', 'chosen')
  const result = await until(id, detail => detail.task.status === 'completed')
  assert.equal(result.diffs[0]?.filePath, 'sample.txt')
})

test('a damaged CLI checkpoint recovers its session, interrupted turn and steer receipt together', async t => {
  const { root, post, dispatch, detail, until, tick, restart } = await setup(t, ['opencode'], true)
  const id = await dispatch('opencode', 'first')
  await until(id, d => d.task.status === 'completed')
  const path = 'tasks/' + id + '/steer'
  const input = { instruction: 'wait', idempotencyKey: 'turn-2' }
  assert.equal((await post(path, input)).status, 200)
  await until(id, d => d.tools.some(tool => tool.turnIndex === 2 && tool.status === 'running'))
  tick()
  restart()
  const warnings: string[] = []
  t.mock.method(console, 'warn', (message: string) => warnings.push(message))
  await writeFile(join(root, 'state', id + '.json'), '{')
  restart()
  assert.match(warnings[0]!, /Recovered .*\.bak/)
  assert.equal(detail(id).task.interrupted?.reason, 'server_restart')
  assert.equal(detail(id).task.sessionIssue, undefined)
  const retry = await post(path, input)
  assert.equal((await retry.json()).deduplicated, true)
  assert.equal(detail(id).task.status, 'stopped')
  assert.equal(detail(id).task.observedTurns, 2)
  assert.equal((await post(path, { instruction: 'finish', idempotencyKey: 'turn-3' })).status, 200)
  const final = await until(id, d => d.task.status === 'completed')
  assert.equal(final.task.observedTurns, 3)
  assert.ok(final.steps.some(step => step.turnIndex === 3 && step.label.startsWith('继续运行 ')))
})

test('Claude stream-json fixture routes fallback, records actual model and accounts for one result per turn', async t => {
  const { get, post, until, restart, resources } = await setup(t, ['claude'], true)
  const env = {
    RELAYDOCK_CLAUDE_MODEL: 'alias', RELAYDOCK_CLAUDE_MODELS: 'alias,other',
    FIXTURE_MODEL: 'alias', FIXTURE_INIT_MODEL: 'initial', FIXTURE_REPORTED_MODEL: 'fixture-resolved'
  }
  const store = restart(env)
  const start = store.cursor
  const response = await post('tasks/dispatch', {
    provider: 'codex', fallbackProvider: 'claude', taskType: 'coding', prompt: 'duplicate'
  })
  assert.equal(response.status, 201)
  const { id, model, executor, routedFrom }: TaskCardState = await response.json()
  assert.equal(model, 'alias')
  assert.equal(executor, 'claude')
  assert.equal(routedFrom, 'codex')
  const path = 'tasks/' + id
  const completed = () => until(id, detail => detail.task.status === 'completed')
  const first = await completed()
  assert.equal(first.task.actualModel, 'fixture-resolved')
  assert.deepEqual(first.task.turn.usage, { input_tokens: 16, output_tokens: 4 })
  assert.equal(resources().providerQuotas.claude?.usedTokens, 20)
  assert.deepEqual(first.logs.map(entry => entry.line), ['Starting', 'OK'])
  assert.deepEqual(first.blocks?.map(block => block.kind), ['reply', 'tool', 'tool', 'reply'])
  assert.deepEqual(first.tools.map(tool => [tool.name, tool.status, tool.inputPreview, tool.outputPreview]), [
    ['Read', 'error', '{"file_path":"sample.txt"}', 'missing'], ['Write', 'ok', '{"content":"duplicate"}', 'saved']
  ])
  const events = store.eventsSince(start).events
  assert.ok(events.some(event => event.type === 'task.state' && event.payload.actualModel === 'fixture-resolved'))
  assert.ok(!JSON.stringify(events).includes('fixture-claude-session'))
  const health: ExecutorHealth[] = await (await get('executors/health')).json()
  assert.equal(health[0]?.provider, 'claude')
  assert.deepEqual(health[0]?.quota, { reported: true, online: true, usedTokens: 20 })
  assert.equal((await (await get('search?q=fixture-resolved')).json()).results[0].id, id)
  restart({ ...env, RELAYDOCK_CLAUDE_MODEL: 'changed', FIXTURE_REPORTED_MODEL: 'fixture-next' })
  for (const endpoint of ['report', 'brief']) {
    const summary: TaskReport | TaskBrief = await (await get(path + '/' + endpoint)).json()
    assert.equal(summary.actualModel, 'fixture-resolved')
    assert.equal(summary.model, 'alias')
    assert.equal(summary.routedFrom, 'codex')
  }
  const instruction = '--literal prompt\nwith spaces'
  assert.equal((await post(path + '/steer', { instruction })).status, 200)
  const next = await completed()
  assert.equal(next.task.model, 'alias')
  assert.equal(next.task.actualModel, 'fixture-next')
  assert.deepEqual(next.task.recentLogs, ['Resuming', 'OK'])
  assert.equal(next.tools.at(-1)?.inputPreview, JSON.stringify({ content: instruction }))
  assert.equal(resources().providerQuotas.claude?.usedTokens, 40)
  assert.equal((await post(path + '/steer', { instruction: 'expired' })).status, 200)
  const expired = await until(id, detail => detail.task.status === 'failed')
  assert.equal(expired.task.sessionIssue, 'expired')
  assert.ok(!JSON.stringify(expired).includes('fixture-claude-session'))
})

test('Claude rejects incomplete and error results, masks diagnostics and handles result-only output', async t => {
  const { dispatch, until, restart, secret } = await setup(t, ['claude'])
  restart({ FIXTURE_REPORTED_MODEL: secret })
  const partial = await dispatch('claude', 'partial')
  const incomplete = await until(partial, d => d.task.status === 'failed')
  assert.match(incomplete.task.recentLogs.join(' '), /did not report completion/)
  assert.equal(incomplete.task.actualModel, undefined)
  assert.equal(incomplete.task.turn.usage, undefined)
  const error = await dispatch('claude', 'fail')
  const failed = await until(error, d => d.task.status === 'failed')
  assert.match(failed.task.recentLogs.join(' '), /denied \[redacted\]/)
  assert.ok(!JSON.stringify(failed).includes(secret))
  const limited = await dispatch('claude', 'limit')
  const limit = await until(limited, d => d.task.status === 'failed')
  assert.match(limit.task.recentLogs.join(' '), /429/)
  assert.deepEqual(limit.task.turn.usage, { input_tokens: 0, output_tokens: 3 })
  const only = await dispatch('claude', 'result only')
  const { task } = await until(only, d => d.task.status === 'completed')
  assert.deepEqual(task.recentLogs, ['Result text'])
  assert.equal(task.actualModel, 'fixture-only')
  assert.equal(task.turn.usage, undefined)
})

test('Claude is opt-in and legacy claude_code snapshots without model fields stay simulated', async t => {
  const { post, root, restart, get } = await setup(t, [], true)
  const input = { provider: 'claude', taskType: 'general', prompt: 'Old demo' }
  const card: TaskCardState = await (await post('tasks/dispatch', input)).json()
  assert.equal(card.executor, 'mock')
  const file = join(root, 'state', card.id + '.json')
  const snapshot = JSON.parse(await readFile(file, 'utf8'))
  snapshot.detail.task.provider = 'claude_code'
  await writeFile(file, JSON.stringify(snapshot))
  const restored = restart().detail(card.id)!.task
  assert.equal(restored.executor, 'mock')
  assert.equal(restored.provider, 'claude')
  for (const endpoint of ['report', 'brief']) {
    const result = await (await get('tasks/' + card.id + '/' + endpoint)).json()
    assert.equal(result.model, null)
    assert.equal(result.actualModel, undefined)
  }
  restart({ RELAYDOCK_CODEX: '1' })
  assert.equal((await get('models?provider=claude')).status, 409)
  assert.equal((await post('tasks/dispatch', input)).status, 409)
})

for (const provider of cliProviders) {
  test(provider + ' distinguishes a reported model from the pinned dispatch choice', async t => {
    const { post, restart, until, get } = await setup(t, [provider])
    restart({ FIXTURE_MODEL: 'alias', FIXTURE_REPORTED_MODEL: 'fixture-actual' })
    const response = await post('tasks/dispatch', { provider, model: 'alias', taskType: 'general', prompt: 'first' })
    const { id }: TaskCardState = await response.json()
    const { task } = await until(id, detail => detail.task.status === 'completed')
    assert.equal(task.model, 'alias')
    assert.equal(task.actualModel, 'fixture-actual')
    assert.equal((await (await get('tasks/' + id + '/report')).json()).actualModel, 'fixture-actual')
    assert.equal((await (await get('tasks/' + id + '/brief')).json()).actualModel, 'fixture-actual')
  })
}
