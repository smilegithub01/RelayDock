import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { aggregateDailyUsage, rankedQuotaTasks, tasksInWindow, unreportedTaskCount } from '../src/quotas.js'
import type { QuotaTask } from '../src/quotas.js'

const now = '2027-01-10T12:00:00'
const task = (id: string, createdAt: string | undefined, executor: QuotaTask['executor'], input_tokens?: number, output_tokens?: number): QuotaTask => ({
  id, parentTaskId: null, provider: executor, executor, source: id === 'missing-date' ? 'manual' : 'xiaolian', model: id === 'no-model' ? undefined : 'gpt-test',
  status: 'completed', observedTurns: id === 'loop' ? 12 : 2, createdAt, metrics: { input_tokens, output_tokens }
})

test('quota daily aggregation follows local dates and keeps missing token fields explicit', () => {
  const rows = [
    task('input-only', '2027-01-09T23:30:00', 'codex', 12),
    task('output-only', '2027-01-09T10:00:00', 'codex', undefined, 8),
    task('unreported', '2027-01-09T08:00:00', 'codex'),
    task('missing-date', undefined, 'codex', 100, 100),
    task('outside', '2026-12-01T08:00:00', 'codex', 99, 99),
  ]
  const days = aggregateDailyUsage(rows, 7, now, 'codex')
  const day = days.find(item => item.date === '2027-01-09')!
  assert.equal(day.tasks, 3)
  assert.equal(day.input, 12)
  assert.equal(day.output, 8)
  assert.equal(day.unreportedCount, 1)
  assert.equal(day.partialCount, 2)
  assert.equal(days.every(item => item.date !== '2026-12-01'), true)
})

test('quota executor and window filters remain linked', () => {
  const rows = [
    task('codex-1', '2027-01-09T10:00:00', 'codex', 2, 1),
    task('open-1', '2027-01-09T10:00:00', 'opencode', 3, 1),
    task('old', '2026-12-01T10:00:00', 'codex', 9, 9),
    task('missing-date', undefined, 'codex', 5, 5),
  ]
  assert.deepEqual(tasksInWindow(rows, 7, now, 'codex').map(item => item.id), ['codex-1'])
  assert.deepEqual(tasksInWindow(rows, 7, now, 'opencode').map(item => item.id), ['open-1'])
  assert.deepEqual(tasksInWindow(rows, 7, now, 'codex', true).map(item => item.id), ['codex-1', 'missing-date'])
})

test('anonymous Top10 sorts by selected metric and retains undated tasks with recorded usage', () => {
  const rows = Array.from({ length: 12 }, (_, index) => task(`task-${index}`, '2027-01-09T10:00:00', 'codex', index, 20 - index))
  rows.push(task('missing-date', undefined, 'codex', 99, 1), task('unreported', undefined, 'codex'))
  const total = rankedQuotaTasks(rows, 7, now, 'codex', 'total')
  const output = rankedQuotaTasks(rows, 7, now, 'codex', 'output')
  assert.equal(total.length, 13)
  assert.equal(output.length, 13)
  assert.equal(total[0]?.id, 'missing-date')
  assert.equal(output[0]?.id, 'task-0')
  assert.equal(unreportedTaskCount(rows, 7, now, 'codex'), 1)
  assert.equal(total.slice(0, 10).length, 10)
})

test('Quotas rendering layer never reads task titles', async () => {
  const source = await readFile(new URL('../src/Quotas.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /task\.title/)
  assert.doesNotMatch(source, /firstPrompt|prompt|对话摘要/)
})
