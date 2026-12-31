import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveBotState, taskTypes } from '../src/index.js'

for (const [type, status, expected] of [
  ['coding', 'running', 'coder_typing'],
  ['streaming_doc', 'streaming', 'courier_beam'],
  ['building', 'building', 'engineer_wrench'],
  ['review', 'needs_review', 'analyst_clip'],
  ['general', 'queued', 'idle_sleep'],
  ['audit', 'completed', 'guardian_ok'],
] as const) {
  test(`${type} + ${status} → ${expected}`, () => {
    assert.equal(resolveBotState(type, status), expected)
  })
}

test('queued and completed override every task type', () => {
  for (const type of taskTypes) {
    assert.equal(resolveBotState(type, 'queued'), 'idle_sleep')
    assert.equal(resolveBotState(type, 'completed'), 'guardian_ok')
  }
})
