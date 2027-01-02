import type { HistoryProvider, ConversationBlock, TaskDetail, TaskTurn, ToolCallRecord } from '@relaydock/protocol'
import { isObject, preview } from '../cliProcess.js'

export function object(value: unknown) {
  return isObject(value) ? value : {}
}

export function string(value: unknown) {
  return typeof value === 'string' ? value : ''
}

export function content(value: unknown): string {
  if (Array.isArray(value)) return value.map(part => string(object(part).text)).filter(Boolean).join('\n')
  return string(value)
}

export function iso(value: unknown) {
  const n = typeof value === 'number' ? value : Date.parse(string(value))
  if (Number.isFinite(n)) return new Date(n).toISOString()
}

export function parsed(line: string) {
  const value: unknown = JSON.parse(line)
  if (!isObject(value)) throw new Error('Invalid history record')
  return value
}

export class Transcript {
  session = ''
  directory = ''
  updatedAt?: string
  turns: TaskTurn[] = []
  blocks: ConversationBlock[] = []
  tools: ToolCallRecord[] = []
  private calls = new Map<string, ToolCallRecord>()
  constructor(readonly provider: HistoryProvider, private mask: (text: string) => string) {}

  get turn() { return this.turns.at(-1) }

  user(prompt: string, startedAt?: string) {
    if (!prompt.trim()) return
    this.calls.clear()
    this.turns.push({ index: this.turns.length + 1, prompt: this.mask(prompt), startedAt, status: 'stopped' })
  }

  reply(text: string, ts?: string) {
    if (!this.turn || !text.trim()) return
    this.blocks.push({ kind: 'reply', turnIndex: this.turn.index, id: String(this.blocks.length), text: this.mask(text) })
    this.finish(ts)
  }

  finish(ts?: string, status: TaskTurn['status'] = 'completed') {
    if (!this.turn) return
    this.turn.status = status
    if (ts) this.turn.finishedAt = ts
  }

  usage(value: unknown, cumulative = false) {
    const usage = object(value)
    if (!this.turn) return
    for (const key of ['input', 'output'] as const) {
      const name = `${key}_tokens` as const
      const n = usage[name] ?? usage[key]
      if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) continue
      const totals = this.turn.usage ??= {}
      totals[name] = (cumulative ? 0 : totals[name] ?? 0) + n
    }
  }

  tool(call: string, name: string, input: unknown, startedAt?: string) {
    if (!this.turn || !name) return
    const id = String(this.blocks.length)
    const turnIndex = this.turn.index
    const tool: ToolCallRecord = {
      id, turnIndex, name: this.mask(name), startedAt, status: 'running',
      inputPreview: this.mask(preview(input) ?? '')
    }
    this.calls.set(call, tool)
    this.tools.push(tool)
    this.blocks.push({ kind: 'tool', id, turnIndex })
  }

  result(call: string, output: unknown, error: boolean, endedAt?: string) {
    const tool = this.calls.get(call)
    if (!tool) return
    tool.outputPreview = this.mask(content(output) || preview(output) || '')
    tool.status = error ? 'error' : 'ok'
    if (tool.startedAt && endedAt) {
      const ms = Date.parse(endedAt) - Date.parse(tool.startedAt)
      if (ms >= 0) tool.durationMs = ms
    }
  }

  detail(id: string): TaskDetail {
    const turn = this.turn!
    const first = this.turns[0]!
    return {
      task: {
        observedTurns: 0, suspectedStuck: false, parentTaskId: null, dependsOn: [], blockedBy: [],
        id, provider: this.provider, executor: this.provider, source: 'unknown', title: first.prompt.slice(0, 120),
        turn, pending: [], taskType: 'general', status: turn.status, createdAt: first.startedAt,
        updatedAt: this.updatedAt!, metrics: {}, stepCurrent: 0, stepTotal: 0, recentLogs: []
      },
      imported: true, importedTurnCount: this.turns.length, cursor: '', turns: this.turns, blocks: this.blocks, tools: this.tools,
      steps: [], diffs: [], logs: [], history: []
    }
  }
}
