import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../src/app.js'
import { cpuTimes, hostUsage, todayUsage } from '../src/dashboard.js'

test('Shanghai day uses each real turn start, skipping imported copies, pending turns and missing counters', () => {
  const { store } = createApp(undefined, {})
  const demo = store.detail('t_101')!
  const now = '2026-12-31T16:00:00Z'
  const real = { ...demo, task: { ...demo.task, executor: 'opencode' as const },
    turns: ['2026-12-31T15:59:59Z', now, '2027-01-01T15:59:59Z', '2027-01-01T16:00:00Z', undefined]
      .map((startedAt, i) => ({ ...demo.task.turn, index: i + 1, startedAt,
        usage: i === 2 ? { output_tokens: 3 } : { input_tokens: 7, output_tokens: 0 } })) }
  const imported = { ...real, imported: true, importedTurnCount: 2 }
  assert.deepEqual(todayUsage([{ ...demo, turns: real.turns }], now), {})
  assert.deepEqual(todayUsage([real], now), { input_tokens: 7, output_tokens: 3 })
  assert.deepEqual(todayUsage([real, imported], now), { input_tokens: 7, output_tokens: 6 })
  assert.deepEqual(todayUsage([real], '2026-12-31T15:59:59Z'), { input_tokens: 7, output_tokens: 0 })
})

test('host uses CPU deltas, available memory and df usable capacity, rejecting incomplete samples', () => {
  const before = cpuTimes('cpu  5 0 5 80 10 0 0 0 4 0\ncpu0 1')
  const after = cpuTimes('cpu 15 0 15 150 20 0 0 0 9 0')
  const mem = 'MemTotal: 1000 kB\nMemFree: 100 kB\nMemAvailable:  400 kB'
  const disk = { blocks: 110, bfree: 30, bavail: 20 }
  assert.deepEqual(hostUsage(before, after, mem, disk), { cpu: 20, memory: 60, disk: 80 })
  assert.throws(() => cpuTimes('cpu0 1 2 3 4'))
  assert.throws(() => cpuTimes('cpu 1 2 bad 4'))
  assert.throws(() => hostUsage(before, after, 'MemTotal: 40 kB', disk))
  assert.throws(() => hostUsage(after, after, mem, disk))
  assert.throws(() => hostUsage(before, after, mem, { ...disk, bfree: 120 }))
})

test('demo day starts at Shanghai midnight and excludes saved CLI counters', () => {
  const { store } = createApp(undefined, {})
  const demo = store.detail('t_106')!
  const start = '2026-12-31T16:00:00Z'
  const turn = { ...demo.task.turn, startedAt: start }
  assert.ok(turn.usage)
  const details = [
    { ...demo, turns: [turn] },
    { ...demo, task: { ...demo.task, executor: 'codex' as const },
      turns: [{ ...turn, usage: { input_tokens: 9 } }] }
  ]
  assert.deepEqual(todayUsage(details, start, 'demo'), turn.usage)
  assert.deepEqual(todayUsage(details, start), { input_tokens: 9 })
  assert.deepEqual(todayUsage(details, '2027-01-01T16:00:00Z', 'demo'), { input_tokens: 0, output_tokens: 0 })
})

test('configured day boundaries apply to overview and subsequent metrics snapshots in both modes', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T15:59:59Z') })
  const demo = createApp(undefined, { RELAYDOCK_TIME_ZONE: 'UTC', RELAYDOCK_HOST_LABEL: '演示节点' })
  const real = createApp(undefined, { RELAYDOCK_CODEX: '1', RELAYDOCK_TIME_ZONE: 'UTC', RELAYDOCK_HOST_LABEL: '构建机' })
  const sample = demo.store.detail('t_106')!
  real.store.restore({ ...sample, task: { ...sample.task, executor: 'codex', provider: 'codex' } })
  t.mock.timers.tick(1000) // Midnight in the default zone, still the same day in UTC.
  for (const [hub, label] of [[demo, '演示节点'], [real, '构建机']] as const) {
    const since = hub.store.cursor
    hub.tick()
    const { resources } = await (await hub.app.request('/api/overview')).json()
    assert.equal(resources.timeZone, 'UTC')
    assert.equal(resources.hostLabel, label)
    assert.ok(resources.today.input_tokens > 0)
    const snapshot = hub.store.eventsSince(since).events.find(event => event.type === 'metrics.snapshot')
    assert.deepEqual(snapshot?.payload, resources)
  }
  t.mock.timers.tick(8 * 3600 * 1000)
  real.tick()
  demo.tick()
  assert.deepEqual(real.store.overview().resources.today, {})
  assert.deepEqual(demo.store.overview().resources.today, { input_tokens: 0, output_tokens: 0 })
})
