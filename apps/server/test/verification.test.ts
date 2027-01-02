import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { EvidencePackage, TaskCardState, TaskReport } from '@relaydock/protocol'
import { createApp } from '../src/app.js'
import { codexDriver } from '../src/CodexAdapter.js'
import { parseVerdict, validateEvidence } from '../src/verification.js'

const pack: EvidencePackage = {
  commit: 'abc1234', tests: { command: 'pnpm test', total: 2, passed: 2 },
  changedFiles: ['apps/web/src/Detail.tsx'], screenshots: ['detail-390.png'],
  tunnelCheck: { status: 200, checkedAt: '2026-12-01T12:00:00Z' }
}

test('all evidence fields pass with a reason and only known fields survive', () => {
  const { validation, evidencePackage } = validateEvidence({ ...pack, verdict: 'pass' })
  assert.deepEqual(evidencePackage, pack)
  assert.equal(validation.passed, true)
  assert.deepEqual(validation.checks.map(c => c.field), [
    'commit', 'tests.command', 'tests.total', 'tests.passed', 'changedFiles', 'screenshots',
    'tunnelCheck.status', 'tunnelCheck.checkedAt'
  ])
  assert.ok(validation.checks.every(c => c.passed && c.reason))
})

test('missing and wrongly typed evidence fails closed with field-level diagnostics', () => {
  for (const field of Object.keys(pack)) {
    const { validation } = validateEvidence({ ...pack, [field]: undefined })
    assert.equal(validation.passed, false, field)
    assert.ok(validation.checks.some(c => c.field.startsWith(field) && !c.passed && c.reason))
  }
  for (const bad of [null, [], {}, false, 'invalid']) {
    assert.ok(validateEvidence(bad).validation.checks.every(c => !c.passed && c.reason))
  }
  for (const changed of [
    { commit: 1234567 }, { commit: ' ' }, { tests: { ...pack.tests, command: false } },
    { changedFiles: [] }, { changedFiles: [''] }, { screenshots: [null] }, { screenshots: 'x.png' },
    { tunnelCheck: { ...pack.tunnelCheck, status: '200' } }, { tunnelCheck: { ...pack.tunnelCheck, status: 503 } },
    { tunnelCheck: { status: 200, checkedAt: '2026-02-30T10:00:00Z' } },
    { tunnelCheck: {}, skipReason: 'Partial checks cannot be skipped' }
  ]) {
    const result = validateEvidence({ ...pack, ...changed })
    assert.equal(result.validation.passed, false, JSON.stringify(changed))
    assert.equal(result.evidencePackage, undefined)
  }
})

test('partial, zero, fractional and non-numeric test counts cannot pass', () => {
  for (const [passed, total] of [[1, 2], [2, 1], [0, 0], [-1, -1], [1.5, 1.5], ['2', 2], [2, '2']]) {
    const { validation } = validateEvidence({ ...pack, tests: { ...pack.tests, passed, total } })
    assert.equal(validation.passed, false)
    assert.equal(validation.checks.find(c => c.field === 'tests.passed')?.passed, false)
  }
})

test('skipReason permits backend or docs omissions but cannot hide UI changes or missing arrays', () => {
  const docs = { ...pack, changedFiles: ['README.md'], screenshots: [], tunnelCheck: undefined, skipReason: 'Docs only' }
  assert.equal(validateEvidence(docs).validation.passed, true)
  assert.equal(validateEvidence({ ...docs, changedFiles: ['apps/server/src/app.ts'] }).validation.passed, true)
  assert.equal(validateEvidence({ ...docs, changedFiles: pack.changedFiles }).validation.passed, false)
  assert.equal(validateEvidence(docs, ['apps/web/src/messages.ts']).validation.passed, false)
  assert.equal(validateEvidence(docs, ['assets/logo.svg']).validation.passed, false)
  assert.equal(validateEvidence({ ...docs, screenshots: undefined }).validation.passed, false)
  assert.equal(validateEvidence({ ...docs, skipReason: '  ' }).validation.passed, false)
  assert.equal(validateEvidence({ ...pack, tunnelCheck: undefined, skipReason: 'Local browser only' }).validation.passed, true)
})

test('Codex runs new and resumed verifier turns with a read-only sandbox', () => {
  for (const session of [undefined, 'fixture']) {
    const { args } = codexDriver.turn('Inspect', session, undefined, true)
    assert.deepEqual(args.slice(0, 3), ['exec', '--sandbox', 'read-only'])
    assert.ok(!args.includes('--dangerously-bypass-approvals-and-sandbox'))
    assert.equal(args.includes('resume'), !!session)
  }
})

test('verdict requires JSON, checks, references, consistent results and a complete package', () => {
  const row = { check: 'Build', result: 'pass', evidence: 'build.log' }
  const pass = JSON.stringify({ verdict: 'pass', checks: [row] })
  assert.equal(parseVerdict(pass, true).verdict, 'pass')
  assert.equal(parseVerdict(pass, false).verdict, 'fail')
  assert.equal(parseVerdict('all green', true).verdict, 'fail')
  for (const checks of [[], [null], [{ ...row, evidence: '' }], [{ ...row, result: 'fail', missing: 'Build failed' }]]) {
    assert.equal(parseVerdict(JSON.stringify({ verdict: 'pass', checks }), true).verdict, 'fail')
  }
  const failure = { verdict: 'fail', checks: [{ ...row, result: 'fail', missing: 'Build failed' }] }
  assert.deepEqual(parseVerdict(JSON.stringify(failure), true), failure)
})

function setup() {
  const server = createApp(undefined, {})
  const post = (path: string, data: unknown) => server.app.request('/api/' + path, { method: 'POST', body: JSON.stringify(data) })
  const parent = server.store.tasks().find(t => t.status === 'completed')!
  const dispatch = (input: Partial<TaskCardState> & { fallbackProvider?: string }) => post('tasks/dispatch', {
    provider: 'opencode', taskType: 'general', parentTaskId: parent.id, role: 'verifier', ...input
  })
  return { ...server, parent, post, dispatch }
}

test('same-provider verifier including a routed fallback returns 400 before task creation', async () => {
  const { store, dispatch, post, parent } = setup()
  const { enabled, global } = store.overview().resources
  await post('settings', { enabled: { ...enabled, opencode: false }, maxSlots: global.maxSlots })
  const before = store.tasks()
  const cursor = store.cursor
  assert.equal((await dispatch({ provider: parent.provider })).status, 400)
  assert.equal((await dispatch({ fallbackProvider: parent.provider })).status, 400)
  assert.deepEqual(store.tasks(), before)
  assert.equal(store.cursor, cursor)
  assert.equal((await dispatch({ provider: parent.provider, role: 'executor' })).status, 201)
})

test('verifier with a different provider or no parent is admitted', async () => {
  const { dispatch, parent } = setup()
  for (const input of [{}, { provider: parent.provider, parentTaskId: undefined }]) {
    const response = await dispatch(input)
    assert.equal(response.status, 201)
    const task: TaskCardState = await response.json()
    assert.equal(task.role, 'verifier')
    assert.match(task.turn.prompt, /read-only.*Never change code.*merge/)
    assert.match(task.turn.prompt, /job card, diff and evidence package/)
    assert.match(task.turn.prompt, /every Done Check.*verdict/)
  }
})

test('MockAdapter shows verification on both tasks and stale reviews cannot certify replaced evidence', async () => {
  const { app, store, dispatch, parent, post, tick } = setup()
  const path = 'tasks/' + parent.id
  const report = async (): Promise<TaskReport> => (await app.request('/api/' + path + '/report')).json()
  assert.equal((await report()).verification, undefined)
  assert.equal((await post(path + '/evidence', pack)).status, 200)
  const child = await (await dispatch({})).json()
  for (let i = 0; i < 12; i++) tick()
  const detail = store.detail(child.id)!
  assert.equal(detail.task.status, 'completed')
  assert.deepEqual(detail.diffs, [])
  assert.ok(detail.tools.every(tool => tool.name === 'Read'))
  assert.equal(detail.verification?.verdict?.verdict, 'fail')
  assert.deepEqual((await report()).verification, detail.verification)
  const second = await (await dispatch({})).json()
  const response = await post(path + '/evidence', { ...pack, tests: {} })
  assert.equal(response.status, 422)
  for (let i = 0; i < 12; i++) tick()
  assert.equal(store.detail(second.id)?.task.status, 'completed')
  assert.deepEqual((await report()).verification, { validation: await response.json() })
})
