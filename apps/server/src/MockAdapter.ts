import { awaitingFollowUp, providers, reportedTokens } from '@relaydock/protocol'
import type {
  AgentProvider, HubSettings, ResourceSnapshot,
  SteerInput, TaskCardState, TaskDetail, TaskStatus, TaskStep, TaskType, ToolCallRecord, WorktreeInput
} from '@relaydock/protocol'
import type { AdapterDispatch, AgentAdapter } from './adapter.js'
import { changePending, setStatus, startFollowUp } from './turns.js'
import { AdapterEvents } from './adapter.js'

interface Run {
  card: TaskCardState
  ticks: number
  interval: number
  readyAt: number
  file: string
  steps: TaskStep[]
}

// Fictional prior activity and budgets make every provider visible before a
// first dispatch. No provider prices or account readings enter the simulation.
const budgets: Record<AgentProvider, [previous: number, limit: number]> = {
  claude: [218_000, 400_000], codex: [94_000, 300_000], opencode: [157_000, 240_000],
  antigravity: [48_000, 200_000], ollama: [113_000, 240_000], mock: [18_000, 100_000]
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
const reference = [
  '**API reference**', ' for `docs/api.md`',
  '\n\n1. Load the task list', ' with `GET /api/overview`.',
  ' Keep the snapshot cursor.', '\n2. Subscribe to `/api/events/stream`',
  ' starting at that cursor.', ' Apply incoming task updates in order.',
  '\n3. Open `GET /api/tasks/:id`', ' for the full conversation,',
  ' tool calls and file changes.', '\n\nChecking the examples against the schema…'
]
const now = () => new Date().toISOString()
const active = (run: Run) => ['streaming', 'running', 'building'].includes(run.card.status)

export class MockAdapter extends AdapterEvents implements AgentAdapter {
  readonly id = 'mock-local'
  readonly provider = 'mock'
  private readonly runs = new Map<string, Run>()
  private clock = 0
  private readonly queue: Run[] = []
  constructor(private settings: HubSettings,
    private dashboard: (ts: string) => Pick<ResourceSnapshot, 'today' | 'visibilityRevision'>) { super() }

  seed() {
    // Long-running background jobs keep the dashboard useful while shorter dispatches run.
    const seeds = [
      ['Refactor auth middleware', 'claude', 'coding', 3, 'src/auth/session.ts'],
      ['Generate API reference', 'codex', 'streaming_doc', 2, 'docs/api.md'],
      ['Build production bundle', 'opencode', 'building', 3, 'vite.config.ts'],
      ['Review payment flow', 'antigravity', 'review', 4, 'src/billing/checkout.ts'],
      ['Index workspace files', 'ollama', 'general', 0, 'src/workspace/index.ts'],
      ['Audit dependencies', 'codex', 'audit', 5, 'src/audit.ts']
    ] as const
    for (const [i, [prompt, provider, taskType, step, file]] of Array.from(seeds.entries()).reverse()) {
      const run = this.create({
        prompt, provider, taskType, taskId: `t_${106 - i}`,
        source: step === 3 ? 'demo-ci' : step === 2 ? 'demo-docs' : 'demo',
        model: 'demo-' + taskType.split('_')[0]
      }, file, 180 + i * 30)
      if (step === 0) run.readyAt = 120
      else {
        this.consume(run, 1600 + step * 1740 + i * 281, step * 412 + i * 83)
        this.move(run, step, true)
        if (step > 2) this.diff(run)
        this.reply(run, scripts[taskType][0]!)
        this.log(run, step === 4 ? 'Waiting for review' : step === 5 ? 'All checks passed' : 'Workspace loaded')
      }
    }
    this.snapshot()
  }

  restore(detail: TaskDetail) {
    const { task, steps, diffs } = detail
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

  private create(input: AdapterDispatch, file: string, interval: number) {
    const { taskId: id } = input
    const run: Run = {
      ticks: 0, interval, file, readyAt: this.clock,
      steps: this.steps(1),
      card: {
        observedTurns: 0, suspectedStuck: false,
        id, executor: 'mock', cwdLabel: 'demo', provider: input.provider, ...(input.model && { model: input.model }),
        ...(input.worktree && { worktree: { ...input.worktree, path: 'demo/' + input.worktree.branch } }),
        parentTaskId: input.parentTaskId ?? null,
        ...(input.routedFrom && { routedFrom: input.routedFrom }),
        source: input.source ?? 'unknown', ...(input.jobCardPath && { jobCardPath: input.jobCardPath }),
        role: input.role ?? null,
        taskType: input.taskType, title: input.title ?? input.prompt,
        turn: { index: 1, prompt: input.prompt, status: 'queued' }, pending: [],
        stepCurrent: 0, stepTotal: labels.length, status: 'queued', createdAt: now(), updatedAt: now(), recentLogs: [],
        metrics: { input_tokens: 0, output_tokens: 0, demoCostUsd: 0 }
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

  private reply({ card }: Run, text: string) {
    this.emit({ type: 'task.reply', taskId: card.id, payload: {
      kind: 'reply', id: String(card.stepCurrent), turnIndex: card.turn.index, text
    } })
  }

  private move(run: Run, index: number, seeded = false) {
    const card = run.card
    card.stepCurrent = index
    card.stepLabel = labels[index - 1]
    if (card.worktree) card.worktree = { ...card.worktree, cleanup: index >= 4 ? 'clean' : 'unchecked' }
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
    if (seeded) this.tool(run, 'ok', 1)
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
      ['# API', '# API reference\n+\n+Use GET /api/overview for tasks.'] :
      ['export const options = {}', 'export const options = {\n+  cache: true,\n+}']
    this.emit({
      type: 'task.diff', taskId: run.card.id,
      payload: {
        filePath: file, additions: 3, deletions: 1,
        patch: `--- a/${file}\n+++ b/${file}\n@@ -1 +1,3 @@\n-${before}\n+${after}\n`
      }
    })
  }

  private consume({ card }: Run, input: number, output: number) {
    const input_tokens = (card.metrics.input_tokens ?? 0) + input
    const output_tokens = (card.metrics.output_tokens ?? 0) + output
    // One synthetic rate across all providers, independent of real billing.
    card.metrics = { input_tokens, output_tokens, demoCostUsd: (input_tokens + 4 * output_tokens) / 100_000 }
    card.turn = { ...card.turn, usage: {
      input_tokens: (card.turn.usage?.input_tokens ?? 0) + input,
      output_tokens: (card.turn.usage?.output_tokens ?? 0) + output
    } }
  }

  private slots() { return Array.from(this.runs.values()).filter(active).length }
  private hasSlot() { return this.slots() < this.settings.maxSlots }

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
      this.consume(run, run.ticks === 1 ? 320 + run.file.length : 0, 24 + run.ticks % 13)
      if (run.ticks >= run.interval) {
        this.tool(run, 'ok')
        if (card.stepCurrent === 3) this.reply(run, '**Checks passed.** The changes are ready for review.')
        if (card.stepCurrent === 3 && card.pending.length) {
          this.move(run, 5)
          card.status = 'queued'
          this.queue.push(run)
          this.state(run)
        } else this.move(run, card.stepCurrent + 1)
      } else {
        const script = scripts[card.taskType]
        if (card.taskType === 'streaming_doc' && card.stepCurrent === 2 && run.ticks <= reference.length) {
          this.reply(run, reference.slice(0, run.ticks).join(''))
        }
        if (card.stepCurrent === 3 && run.ticks <= 3) {
          this.reply(run, ['**Checks', '**Checks passed.**', '**Checks passed.** The changes are ready'][run.ticks - 1]!)
        }
        this.log(run, `${script[run.ticks % script.length]} · ${run.ticks}/${run.interval}`)
      }
    }
    this.snapshot()
  }

  snapshot() {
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
    const ts = now()
    const { enabled, maxSlots } = this.settings
    const activeSlots = this.slots()
    const providerQuotas: ResourceSnapshot['providerQuotas'] = {}
    const taskMetrics: ResourceSnapshot['taskMetrics'] = {}
    for (const executor of providers) {
      const [usedTokens, demoLimitTokens] = budgets[executor]
      providerQuotas[executor] = {
        executor, usedTokens, demoLimitTokens, activeSlots: 0, online: !!enabled[executor], reported: false
      }
    }
    for (const run of this.runs.values()) {
      const { id, provider, metrics } = run.card
      const quota = providerQuotas[provider]!
      quota.usedTokens += reportedTokens(metrics) ?? 0
      if (active(run)) quota.activeSlots++
      taskMetrics[id] = metrics
    }
    this.emit({ type: 'metrics.snapshot', payload: {
      mode: 'demo', ts, ...this.dashboard(ts), enabled, providerQuotas, taskMetrics,
      host: { cpu: Math.min(100, 8 + activeSlots * 9 + this.clock % 7), memory: Math.min(100, 41 + activeSlots * 4), disk: 36 },
      global: { activeSlots, maxSlots }
    } })
  }

  configure(settings: HubSettings) {
    this.settings = settings
    this.snapshot()
  }

  async dispatch(input: AdapterDispatch) {
    // The API validates cwd in demo mode too. Simulated tasks never use the directory.
    this.create(input, input.taskType === 'streaming_doc' ? 'docs/guide.md' : 'src/options.ts', 4)
    this.snapshot()
  }

  async worktree(id: string, input: WorktreeInput) {
    const run = this.runs.get(id)!
    const { card } = run
    card.worktree = { ...card.worktree!, cleanup: input.action === 'cleanup' ? 'removed' : 'clean' }
    if (input.action === 'cleanup') card.sessionIssue = 'workspace_missing'
    this.emit({ type: 'task.state', payload: { ...card } })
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
    this.log(run, 'Approved by operator')
    this.snapshot()
  }

  async stop(id: string) { await this.finish(id, 'Stopped by operator') }
  async reject(id: string) { await this.finish(id, 'Review rejected') }

  private async finish(id: string, reason: string) {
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
    setStatus(run.card, 'stopped')
    run.card.paused = false
    this.log(run, reason, 'stderr')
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
