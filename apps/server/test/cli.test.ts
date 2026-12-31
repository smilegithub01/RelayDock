import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { constants, existsSync } from 'node:fs'
import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { cliProviders, providers } from '@relaydock/protocol'
import type { CliProvider, TaskCardState, TaskType } from '@relaydock/protocol'
import { createApp } from '../src/app.js'

async function setup(t: TestContext, enabled: readonly CliProvider[]) {
  const fixtures = join(import.meta.dirname, 'fixtures')
  for (const cli of ['codex', 'agy', 'opencode']) await access(join(fixtures, cli), constants.X_OK)
  const root = await mkdtemp(join(tmpdir(), 'relaydock-cli-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const env: NodeJS.ProcessEnv = {
    FIXTURE_API_KEY: randomUUID(),
    PATH: fixtures + ':' + process.env.PATH, RELAYDOCK_TOKEN: randomUUID(), RELAYDOCK_WORKSPACE_ROOT: root,
    RELAYDOCK_OPENCODE_MODEL: 'fixture/model', RELAYDOCK_ANTIGRAVITY_MODEL: 'fixture-model'
  }
  for (const key of enabled) {
    const flag = 'RELAYDOCK_' + key.toUpperCase()
    env[flag] = '1'
    env[flag + '_MAX'] = '1'
  }
  const { app, store, tick, shutdown } = createApp(undefined, env)
  t.after(shutdown)
  const detail = (id: string) => store.detail(id)!
  const post = (path: string, data: unknown) => app.request('/api/' + path, {
    method: 'POST', body: JSON.stringify(data), headers: { Authorization: 'Bearer ' + env.RELAYDOCK_TOKEN }
  })
  async function dispatch(provider: CliProvider, prompt: string, taskType: TaskType = 'coding') {
    const response = await post('tasks/dispatch', { provider, prompt, taskType })
    assert.equal(response.status, 201)
    const task: TaskCardState = await response.json()
    assert.equal(task.executor, enabled.includes(provider) ? provider : 'mock')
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
  const resources = () => store.overview().resources
  return { root, post, dispatch, action, detail, until, tick, resources, secret: env.FIXTURE_API_KEY! }
}

for (const [provider, tool, input, output] of [
  ['antigravity', 'write_file', 11, 3], ['opencode', 'write', 30, 5]
] as const) {
  test(provider + ' maps real event shapes, exact usage, literal argv and same-session review', async t => {
    const { dispatch, root, resources, post, until, action, tick } = await setup(t, [provider])
    const other = provider === 'opencode' ? 'antigravity' : 'opencode'
    await dispatch(other, 'simulated')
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
    assert.deepEqual(result.task.metrics, { input_tokens: input, output_tokens: output, tok_per_sec: 0 })
    assert.equal((await post('tasks/' + id + '/steer', { instruction: 'revision' })).status, 200)
    const revised = await until(id, data => data.task.status === 'needs_review')
    assert.equal(await readFile(file, 'utf8'), 'revision\n')
    assert.equal(revised.diffs[0]?.deletions, 1)
    assert.deepEqual(revised.tools.map(tool => tool.status), ['ok', 'ok'])
    assert.equal(revised.logs.at(-1)?.line, 'Revised')
    await action(id, 'approve')
    tick()
    assert.equal(resources().providerQuotas[provider].usedTokens, 2 * (input + output))
    assert.equal(resources().providerQuotas[other].executor, 'mock')
    assert.equal(resources().taskMetrics[id]?.tok_per_sec, 0)
  })

  test(provider + ' stops paused work, fails on error or incomplete turns, leaves missing usage at zero', async t => {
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
    await until(await dispatch(provider, 'no usage'), data => data.task.status === 'completed')
    assert.equal(resources().providerQuotas[provider].usedTokens, 0)
    const partial = await until(await dispatch(provider, 'partial'), data => data.task.status === 'failed')
    assert.match(partial.logs.at(-1)!.line, /did not report completion/)
  })
}

test('three independent queues share global capacity and retain all CLI metrics across mock ticks', async t => {
  const { resources, dispatch, detail, post, action, tick, until } = await setup(t, cliProviders)
  const enabled = Object.fromEntries(providers.map(key => [key, true]))
  const configure = () => post('settings', { enabled, maxSlots: 6, sessionBudgetUsd: 20 })
  const base = resources().global.activeSlots
  assert.equal(base, 3)
  const first = await Promise.all(cliProviders.map(p => dispatch(p, 'wait')))
  const next = await Promise.all(cliProviders.map(p => dispatch(p, 'next')))
  const queued = (provider: CliProvider) => next.find(id => detail(id).task.provider === provider)!
  assert.equal(resources().global.activeSlots, base + 3)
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
  assert.equal(providerQuotas.antigravity.usedTokens, 14)
  assert.equal(providerQuotas.opencode.usedTokens, 35)
  assert.equal(providerQuotas.codex.usedTokens, 20)
  assert.ok(next.every(id => taskMetrics[id] && 'input_tokens' in taskMetrics[id]))
})

test('a single free global slot cannot be claimed by two different providers', async t => {
  const { dispatch, action, resources, detail, post, until } = await setup(t, cliProviders)
  const enabled = Object.fromEntries(providers.map(key => [key, true]))
  const maxSlots = resources().global.activeSlots + 1
  assert.equal((await post('settings', { enabled, maxSlots, sessionBudgetUsd: 20 })).status, 200)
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
  assert.equal(resources().providerQuotas.opencode.usedTokens, 35)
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
  assert.deepEqual(result.task.metrics, { input_tokens: 60, output_tokens: 10, tok_per_sec: 0 })
  assert.equal(resources().providerQuotas.opencode.usedTokens, 105)
})
