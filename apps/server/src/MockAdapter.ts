import { awaitingFollowUp, providers } from '@relaydock/protocol'
import type {
  AgentProvider, DispatchInput, HubSettings, MockMetrics, MockQuota, ResourceSnapshot,
  SteerInput, TaskCardState, TaskDetail, TaskStatus, TaskStep, TaskType, ToolCallRecord
} from '@relaydock/protocol'
import type { AgentAdapter } from './adapter.js'
import { changePending, setStatus, startFollowUp } from './turns.js'
import { AdapterEvents } from './adapter.js'

interface Run {
  card: TaskCardState & { metrics: MockMetrics }
  ticks: number
  interval: number
  readyAt: number
  file: string
  steps: TaskStep[]
}

const labels = ['Inspect workspace', 'Apply changes', 'Run checks', 'Request approval', 'Publish artifacts']
const work: Record<TaskType, TaskStatus> = {
  coding: 'running', streaming_doc: 'streaming', building: 'building',
  review: 'running', audit: 'running', general: 'running'
}
const scripts: Record<TaskType, string[]> = {
  coding: ['Resolving imports', 'Updating implementation', 'Checking types', 'Running unit tests'],
  streaming_doc: ['Reading API schema', 'Writing examples', 'Rendering reference', 'Checking links'],
  building: ['Compiling modules', 'Bundling assets', 'Optimizing chunks', 'Checking bundle size'],
  review: ['Reading changes', 'Reviewing boundaries', 'Checking coverage', 'Preparing report'],
  audit: ['Collecting dependencies', 'Checking versions', 'Checking licenses', 'Summarizing results'],
  general: ['Inspecting workspace', 'Planning changes', 'Processing files', 'Verifying output']
}
const now = () => new Date().toISOString()
const active = (run: Run) => ['streaming', 'running', 'building'].includes(run.card.status)

export class MockAdapter extends AdapterEvents implements AgentAdapter {
  readonly id = 'mock-local'
  readonly provider = 'mock'
  private readonly runs = new Map<string, Run>()
  private clock = 0
  private readonly queue: Run[] = []
  private settings: HubSettings = {
    enabled: { claude_code: true, opencode: true, codex: true, antigravity: true, ollama: true, mock: true },
    maxSlots: 6, sessionBudgetUsd: 20
  }
  private readonly quotas: Record<AgentProvider, MockQuota>

  constructor(private readonly externalSlots = () => 0) {
    super()
    const quota = (usedTokens: number, dailyLimitTokens: number): MockQuota => ({
      executor: 'mock', usedTokens, dailyLimitTokens, online: true, resetAt: this.nextReset()
    })
    this.quotas = {
      claude_code: quota(84620, 120000), opencode: quota(44210, 100000),
      antigravity: quota(9600, 60000),
      codex: quota(38100, 80000), ollama: quota(24000, 160000), mock: quota(0, 100000)
    }
  }

  private nextReset() {
    const date = new Date()
    date.setUTCHours(24, 0, 0, 0)
    return date.toISOString()
  }

  seed() {
    // Long-running background jobs keep the dashboard useful while shorter dispatches run.
    const seeds = [
      ['Refactor auth middleware', 'claude_code', 'coding', 3, 'src/auth/session.ts'],
      ['Generate API reference', 'codex', 'streaming_doc', 2, 'docs/api.md'],
      ['Build production bundle', 'opencode', 'building', 3, 'vite.config.ts'],
      ['Review payment flow', 'antigravity', 'review', 4, 'src/billing/checkout.ts'],
      ['Index workspace files', 'ollama', 'general', 0, 'src/workspace/index.ts'],
      ['Audit dependencies', 'codex', 'audit', 5, 'src/audit.ts']
    ] as const
    for (const [i, [prompt, provider, taskType, step, file]] of Array.from(seeds.entries()).reverse()) {
      const run = this.create({ prompt, provider, taskType }, `t_${106 - i}`, file, 180 + i * 30)
      if (step === 0) run.readyAt = 120
      else {
        run.card.metrics.ctx_pct = 10 + step * 8 + i
        run.card.metrics.cost_usd = (i + step) * 0.14
        this.move(run, step)
        this.tool(run, 'ok', 1)
        if (step >= 2) this.diff(run)
        this.log(run, step === 4 ? 'Waiting for review' : step === 5 ? 'All checks passed' : 'Workspace loaded')
      }
    }
    this.snapshot()
  }

  restore(detail: TaskDetail) {
    const { task, steps, diffs } = detail
    if (!('ctx_pct' in task.metrics)) throw new Error('Invalid mock metrics')
    const run: Run = {
      card: { ...task, metrics: task.metrics }, interval: 4, readyAt: 0, ticks: 0,
      steps: steps.filter(step => step.turnIndex === task.turn.index),
      file: diffs[0]?.filePath ?? (task.taskType === 'streaming_doc' ? 'docs/guide.md' : 'src/options.ts')
    }
    const previous = this.queue.findIndex(item => item.card.id === task.id)
    if (previous >= 0) this.queue.splice(previous, 1)
    this.runs.set(task.id, run)
    if (task.status === 'queued') this.queue.push(run)
  }

  private create(input: DispatchInput, id: string, file: string, interval: number) {
    const run: Run = {
      ticks: 0, interval, file, readyAt: this.clock,
      steps: this.steps(1),
      card: {
        id, executor: 'mock', provider: input.provider, taskType: input.taskType, title: input.prompt,
        turn: { index: 1, prompt: input.prompt, status: 'queued' }, pending: [],
        stepCurrent: 0, stepTotal: labels.length, status: 'queued', createdAt: now(), updatedAt: now(), recentLogs: [],
        metrics: { tok_per_sec: 0, ctx_pct: 0, cost_usd: 0, ram_mb: 0 }
      }
    }
    this.runs.set(id, run)
    this.queue.push(run)
    this.state(run)
    for (const payload of run.steps) this.emit({ type: 'task.step', taskId: id, payload })
    this.log(run, `Queued · ${file}`)
    return run
  }

  private steps(turnIndex: number): TaskStep[] {
    return labels.map((label, index) => ({ turnIndex, index: index + 1, label, status: 'pending' }))
  }

  private state(run: Run) {
    run.card.updatedAt = now()
    this.emit({ type: 'task.state', payload: { ...run.card } })
  }

  private log(run: Run, line: string, stream: 'stdout' | 'stderr' = 'stdout') {
    run.card.recentLogs = [...run.card.recentLogs, line].slice(-2)
    this.emit({ type: 'task.log', taskId: run.card.id, turnIndex: run.card.turn.index, line, stream })
    this.state(run)
  }

  private move(run: Run, index: number) {
    const card = run.card
    card.stepCurrent = index
    card.stepLabel = labels[index - 1]
    setStatus(card, index === 5 ? 'completed' : index === 4 ? 'needs_review' : work[card.taskType])
    delete card.queuePosition
    run.ticks = 0
    run.steps = run.steps.map(step => {
      const status = step.index < index || index === 5 ? 'done' : step.index === index ? 'active' : 'pending'
      const payload: TaskStep = { ...step, status }
      if (status !== 'pending') payload.startedAt = step.startedAt ?? now()
      if (status === 'done') payload.finishedAt = step.finishedAt ?? now()
      this.emit({ type: 'task.step', taskId: card.id, payload })
      return payload
    })
    this.log(run, labels[index - 1]!)
    if (index <= 3) this.tool(run, 'running', index)
    if (index === 2) this.diff(run)
  }

  private tool(run: Run, status: ToolCallRecord['status'], step = run.card.stepCurrent) {
    const name = step === 1 ? 'Read' : step === 2 ? 'Write' : 'Shell'
    this.emit({
      type: 'task.tool', taskId: run.card.id,
      payload: {
        turnIndex: run.card.turn.index, id: `${run.card.id}-${run.card.turn.index}-${step}`, name, status, startedAt: run.steps[step - 1]?.startedAt,
        inputPreview: step === 3 ? 'pnpm test' : run.file,
        ...(status !== 'running' && {
          outputPreview: status === 'error' ? 'Cancelled' : step === 3 ? 'Checks passed' : 'Processed 1 file',
          durationMs: 120 * step + run.ticks * 10
        })
      }
    })
  }

  private diff(run: Run) {
    const file = run.file
    const [before, after] = file.endsWith('.md') ?
      ['# API', '# API reference\n+\n+Use GET /api/overview to load active tasks.'] :
      ['export const options = {}', 'export const options = {\n+  cache: true,\n+}']
    this.emit({
      type: 'task.diff', taskId: run.card.id,
      payload: {
        filePath: file, additions: 3, deletions: 1,
        patch: `--- a/${file}\n+++ b/${file}\n@@ -1 +1,3 @@\n-${before}\n+${after}\n`
      }
    })
  }

  private slots() { return Array.from(this.runs.values()).filter(active).length }
  private hasSlot() { return this.slots() + this.externalSlots() < this.settings.maxSlots }

  tick() {
    this.clock++
    for (const run of this.queue) {
      const { card } = run
      if (card.paused || run.readyAt > this.clock || !this.hasSlot() || !this.settings.enabled[card.provider]) continue
      if (awaitingFollowUp(card)) {
        if (card.turn.status === 'needs_review') this.move(run, 5)
        startFollowUp(card)
        run.steps = this.steps(card.turn.index)
      }
      delete card.queuePosition
      if (!card.stepCurrent) this.move(run, 1)
      else {
        setStatus(card, work[card.taskType])
        this.log(run, 'Resumed')
      }
    }
    for (const run of this.runs.values()) {
      const { card } = run
      if (!active(run)) continue
      run.ticks++
      if (run.ticks >= run.interval) {
        this.tool(run, 'ok')
        if (card.stepCurrent === 3 && card.pending.length) {
          this.move(run, 5)
          card.status = 'queued'
          this.queue.push(run)
          this.state(run)
        } else this.move(run, card.stepCurrent + 1)
      } else {
        const script = scripts[card.taskType]
        this.log(run, `${script[run.ticks % script.length]} · ${run.ticks}/${run.interval}`)
      }
    }
    this.snapshot(true)
  }

  snapshot(advance = false) {
    let position = 0
    for (const run of [...this.queue]) {
      const { card } = run
      if (card.status !== 'queued') {
        this.queue.splice(this.queue.indexOf(run), 1)
        continue
      }
      const next = card.paused || run.readyAt > this.clock || !this.settings.enabled[card.provider]
        ? undefined : ++position
      if (card.queuePosition !== next) {
        card.queuePosition = next
        this.state(run)
      }
    }
    const taskMetrics: ResourceSnapshot['taskMetrics'] = {}
    let ramMb = 0
    let sessionCostUsd = 0
    for (const provider of providers) {
      const quota = this.quotas[provider]
      quota.online = this.settings.enabled[provider]
      if (Date.parse(quota.resetAt) <= Date.now()) {
        quota.resetAt = this.nextReset()
        quota.usedTokens = 0
      }
    }
    for (const run of this.runs.values()) {
      const card = run.card
      const speed = active(run) ? Math.round(44 + 17 * Math.sin(this.clock + card.metrics.ctx_pct)) : 0
      const tokens = advance ? speed : 0
      const quota = this.quotas[card.provider]
      quota.usedTokens += tokens
      card.metrics = {
        tok_per_sec: speed, ctx_pct: Math.min(100, card.metrics.ctx_pct + tokens / 500),
        cost_usd: card.metrics.cost_usd + tokens * 0.000018, ram_mb: speed ? 260 + speed * 4 : 0
      }
      taskMetrics[card.id] = card.metrics
      ramMb += card.metrics.ram_mb
      sessionCostUsd += card.metrics.cost_usd
    }
    this.emit({ type: 'metrics.snapshot', payload: {
      ts: now(), providerQuotas: structuredClone(this.quotas), taskMetrics,
      global: {
        activeSlots: this.slots(), maxSlots: this.settings.maxSlots, ramMb, ramTotalMb: 16384,
        cpuPct: Math.min(100, Math.round(this.slots() * 11 + 6 + Math.sin(this.clock) * 4)),
        sessionCostUsd, sessionBudgetUsd: this.settings.sessionBudgetUsd
      }
    } })
  }

  configure(settings: HubSettings) {
    this.settings = settings
    this.snapshot()
  }

  async dispatch(input: DispatchInput & { taskId: string }) {
    this.create(input, input.taskId, input.taskType === 'streaming_doc' ? 'docs/guide.md' : 'src/options.ts', 4)
    this.snapshot()
  }

  async pause(id: string) {
    const run = this.runs.get(id)!
    run.card.paused = true
    if (active(run)) {
      setStatus(run.card, 'queued')
      this.queue.push(run)
    }
    this.log(run, 'Paused')
    this.snapshot()
  }

  async resume(id: string) {
    const run = this.runs.get(id)!
    run.card.paused = false
    run.readyAt = this.clock
    if (!awaitingFollowUp(run.card) && run.card.stepCurrent && this.hasSlot() && this.settings.enabled[run.card.provider]) {
      setStatus(run.card, work[run.card.taskType])
    }
    this.log(run, active(run) ? 'Resumed' : 'Queued to resume')
    this.snapshot()
  }

  async approve(id: string) {
    const run = this.runs.get(id)!
    this.move(run, 5)
    this.log(run, 'Approved · artifacts ready')
    this.snapshot()
  }

  async stop(id: string) { await this.finish(id, 'stopped') }
  async reject(id: string) { await this.finish(id, 'failed') }

  private async finish(id: string, status: 'stopped' | 'failed') {
    const run = this.runs.get(id)!
    if (awaitingFollowUp(run.card)) {
      await this.steer(id, { cancel: run.card.pending.map(item => item.id) })
      return
    }
    const step = run.steps.find(item => item.status === 'active')
    if (step) {
      if (step.index <= 3) this.tool(run, 'error')
      this.emit({ type: 'task.step', taskId: id, payload: { ...step, status: 'failed', finishedAt: now() } })
    }
    run.card.pending = []
    delete run.card.queuePosition
    setStatus(run.card, status)
    run.card.paused = false
    this.log(run, status === 'failed' ? 'Review rejected' : 'Stopped by operator', 'stderr')
    this.snapshot()
  }

  async steer(id: string, input: SteerInput) {
    const run = this.runs.get(id)!
    if (changePending(run.card, input) === 'enqueue') {
      run.readyAt = this.clock
      run.interval = 4
      this.queue.push(run)
    }
    this.log(run, 'instruction' in input ? `Steer · ${input.instruction}` : 'Follow-up cancelled')
    this.snapshot()
  }
}
