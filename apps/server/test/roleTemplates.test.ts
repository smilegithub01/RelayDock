import assert from 'node:assert/strict'
import { test } from 'node:test'
import { roles } from '@relaydock/protocol'
import type { TaskBrief, TaskCardState, TaskReport } from '@relaydock/protocol'
import { createApp } from '../src/app.js'
import { rolePromptPrefix } from '../src/roleTemplates.js'
import { taskBrief, taskReport } from '../src/taskQueries.js'

function setup(capacity?: number) {
  const hub = createApp(capacity, {})
  const request = (path: string, data?: unknown) => hub.app.request('/api/' + path,
    data ? { method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } } : {})
  const dispatch = (input: Record<string, unknown>) => request('tasks/dispatch', input)
  return { ...hub, request, dispatch }
}

test('dispatch stores each of the five roles and puts the role skeleton in the prompt', async () => {
  const { dispatch, store } = setup()
  for (const role of roles) {
    const response = await dispatch({ provider: 'mock', taskType: 'general', prompt: 'Do the work.', role })
    assert.equal(response.status, 201)
    const task: TaskCardState = await response.json()
    assert.equal(task.role, role)
    assert.equal(task.title, 'Do the work.')
    assert.equal(task.turn.prompt.startsWith(rolePromptPrefix(role)), true)
    assert.ok(task.turn.prompt.includes('True target'))
    assert.ok(task.turn.prompt.includes('Scope'))
    assert.ok(task.turn.prompt.includes('Done checks'))
    assert.ok(task.turn.prompt.includes('Evidence'))
    assert.ok(task.turn.prompt.includes('Stop conditions'))
    assert.ok(task.turn.prompt.includes('Red lines'))
    assert.match(task.turn.prompt, /handoffs between agents to 3 round trips by default.*stop and report/)
    assert.match(task.turn.prompt, /routine and scheduled tasks in separate sessions/)
    assert.match(task.turn.prompt, /Use skills.*Do not create a bot for each skill/)
    assert.equal(task.turn.prompt.endsWith('Do the work.'), true)
    // The stored task and the overview expose the same role.
    assert.equal(store.overview().tasks.find(item => item.id === task.id)!.role, role)
  }
})

test('a dispatch with a role and no prompt uses the skeleton placeholder', async () => {
  const { request } = setup()
  const response = await request('tasks/dispatch', { provider: 'mock', taskType: 'general', role: 'research' })
  assert.equal(response.status, 201)
  const task: TaskCardState = await response.json()
  assert.equal(task.role, 'research')
  assert.equal(task.title, 'research')
  assert.equal(task.turn.prompt, rolePromptPrefix('research'))
})

test('dispatch uses an explicit title for search, brief and report without rewriting the role prompt', async () => {
  const { dispatch, request } = setup()
  const title = 'Cache rollout'
  const prompt = 'Inspect the eviction policy.\n\nExplain the tradeoffs.'
  const response = await dispatch({ provider: 'mock', taskType: 'coding', role: 'executor', prompt, title })
  assert.equal(response.status, 201)
  const task: TaskCardState = await response.json()
  assert.equal(task.title, title)
  assert.equal(task.turn.prompt, rolePromptPrefix('executor') + '\n' + prompt)
  const { results } = await (await request('search?q=rollout')).json()
  assert.equal(results.length, 1)
  assert.equal(results[0].id, task.id)
  assert.equal(results[0].title, title)
  assert.deepEqual(results[0].matchedFields, ['title'])
  for (const endpoint of ['brief', 'report']) {
    const summary: TaskBrief | TaskReport = await (await request('tasks/' + task.id + '/' + endpoint)).json()
    assert.equal(summary.title, title)
  }
})

test('dispatch validates a single-line title by Unicode code point before creating a task', async () => {
  const { dispatch, store } = setup()
  const input = { provider: 'mock', taskType: 'general', prompt: 'Inspect the cache.' }
  const before = store.tasks().length
  const limit = '💡'.repeat(120)
  for (const title of [null, 42, {}, '', '  ', 'a\nb', limit + 'a', 'password=private']) {
    const response = await dispatch({ ...input, title })
    assert.equal(response.status, 400)
    assert.match((await response.json()).error, /title/)
  }
  assert.equal(store.tasks().length, before)
  const accepted = await dispatch({ ...input, title: limit })
  assert.equal(accepted.status, 201)
  assert.equal((await accepted.json()).title, limit)
})

test('derived titles skip pasted templates, preserve genuine headings and shorten only after redaction', async () => {
  const { dispatch } = setup()
  const input = { provider: 'mock', taskType: 'general' }
  for (const [prompt, expected] of [
    [rolePromptPrefix('lander') + '\n\n  Check the build.\n\nDetails follow.', 'Check the build.'],
    ['True target: fix the cache.\n\nScope: tests', 'True target: fix the cache.'],
    ['题'.repeat(79) + '💡', '题'.repeat(79) + '💡'],
    ['💡'.repeat(81), '💡'.repeat(79) + '…'],
    ['a'.repeat(65) + ' password=confidential', 'a'.repeat(65) + ' password=[red…']
  ] as const) {
    const response = await dispatch({ ...input, prompt })
    const task: TaskCardState = await response.json()
    assert.equal(task.title, expected)
    assert.equal(task.turn.prompt, prompt)
  }
})

test('an invalid role returns 400 without creating a task', async () => {
  const { request, store } = setup()
  const before = store.tasks().length
  for (const role of ['designer', 'admin', 5, true]) {
    const response = await request('tasks/dispatch', { provider: 'mock', taskType: 'general', prompt: 'Test', role })
    assert.equal(response.status, 400)
    assert.match((await response.json()).error, /Invalid role/)
  }
  assert.equal(store.tasks().length, before)
})

test('tasks without a role store null and legacy tasks without the role field stay compatible', async () => {
  const { request, store, tick } = setup()
  const response = await request('tasks/dispatch', { provider: 'mock', taskType: 'general', prompt: 'No role' })
  assert.equal(response.status, 201)
  const task: TaskCardState = await response.json()
  assert.equal(task.role, null)
  tick()
  const detail = store.detail(task.id)!
  assert.equal(detail.task.role, null)
  // Simulate a legacy snapshot without the role field.
  const legacyTask: TaskCardState = { ...detail.task }
  delete legacyTask.role
  const brief: TaskBrief = taskBrief({ ...detail, task: legacyTask }, null)
  assert.equal(brief.role, null)
  const report: TaskReport = taskReport({ ...detail, task: legacyTask }, null)
  assert.equal(report.role, null)
  // A role-bearing task exposes the role in the brief.
  const withRole = await request('tasks/dispatch', { provider: 'mock', taskType: 'general', prompt: 'Research the cache.', role: 'research' })
  const roleTask: TaskCardState = await withRole.json()
  const roleDetail = store.detail(roleTask.id)!
  const roleBrief = taskBrief(roleDetail, null)
  assert.equal(roleBrief.role, 'research')
  assert.equal(roleTask.title, 'Research the cache.')
})

test('a role-bearing dispatch exposes the role in report and brief', async () => {
  const { request } = setup()
  const response = await request('tasks/dispatch', { provider: 'mock', taskType: 'general', prompt: 'Perf the query.', role: 'perf' })
  assert.equal(response.status, 201)
  const task: TaskCardState = await response.json()
  const report: TaskReport = await (await request('tasks/' + task.id + '/report')).json()
  const brief: TaskBrief = await (await request('tasks/' + task.id + '/brief')).json()
  assert.equal(report.role, 'perf')
  assert.equal(brief.role, 'perf')
})
