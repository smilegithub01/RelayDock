import assert from 'node:assert/strict'
import { test } from 'node:test'
import { providers, reportedTokens } from '@relaydock/protocol'
import { batchMs, type Feed } from '../src/feed.js'
import { createStaticDemo } from '../src/staticDemo.js'

test('static demo batches live MockAdapter updates, keeps state across routes and resets in a new tab', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  const demo = createStaticDemo()
  const frames: Feed[] = []
  const close = demo.connect('tasks/t_105', feed => frames.push(feed), batchMs)
  const first = frames[0]!
  assert.equal(first.overview.resources.mode, 'demo')
  assert.equal(first.overview.resources.timeZone, 'Asia/Shanghai')
  assert.equal(first.overview.resources.hostLabel, undefined)
  assert.deepEqual(Object.keys(first.overview.resources.providerQuotas), [...providers])
  assert.equal(first.detail?.task.status, 'streaming')
  t.mock.timers.tick(1000)
  assert.equal(frames.length, 1)
  t.mock.timers.tick(batchMs)
  assert.equal(frames.length, 2)
  const next = frames[1]!
  assert.ok(reportedTokens(next.overview.resources.today)! > reportedTokens(first.overview.resources.today)!)
  assert.notDeepEqual(next.detail?.blocks, first.detail?.blocks)
  assert.ok(next.detail!.logs.length > first.detail!.logs.length)
  close()

  const task = await demo.commands.dispatch({ provider: 'claude', taskType: 'coding', prompt: 'Inspect files' })
  assert.equal(task.executor, 'mock')
  const disconnect = demo.connect('logs', feed => frames.push(feed), batchMs)
  t.after(disconnect)
  assert.equal(frames.at(-1)?.globalLogs?.logs.at(-1)?.taskId, task.id)
  await demo.api.act(task.id, { action: 'pause' })
  assert.ok((await demo.api.detail(task.id)).task.paused)
  await demo.api.act(task.id, { action: 'resume' })
  await demo.commands.steer(task.id, { instruction: 'Check types' })
  assert.equal((await demo.api.detail(task.id)).task.pending.length, 1)
  assert.equal((await demo.api.report(task.id)).usage, null)
  await assert.rejects(createStaticDemo().api.detail(task.id), /找不到任务/)
})
