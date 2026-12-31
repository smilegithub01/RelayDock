import { homedir } from 'node:os'
import { resolve } from 'node:path'
import type {
  DispatchInput, HubSettings, ResourceSnapshot, TaskCardState, TaskStatus, TaskStep,
  TokenMetrics, ToolCallRecord
} from '@relaydock/protocol'
import { AdapterEvents } from './adapter.js'
import type { AgentAdapter } from './adapter.js'
import { CodexProcess, isObject } from './codexProcess.js'
import { childEnvironment, CodexWorkspace } from './codexWorkspace.js'

interface Job {
  card: TaskCardState & { metrics: TokenMetrics }
  workspace: CodexWorkspace
  process: CodexProcess
  abort: AbortController
  wake?: () => void
  remainingMs: number
  turns: number
  thread?: string
  instructions: string[]
  step?: TaskStep
  tools: Map<string, ToolCallRecord>
}

const now = () => new Date().toISOString()
const tokens = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0
function setting(value: string | undefined, fallback: number) {
  const n = Number(value)
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(n) || n <= 0 || n > 2147483647) throw new Error('Invalid Codex limit or timeout')
  return n
}

export class CodexAdapter extends AdapterEvents implements AgentAdapter {
  readonly id = 'codex-cli'
  readonly provider = 'codex'
  private readonly root: string
  private readonly max: number
  private readonly timeout: number
  private readonly env: NodeJS.ProcessEnv
  private readonly token?: string
  private readonly jobs = new Map<string, Job>()
  private readonly active = new Set<Job>()
  private readonly queue: Job[] = []
  private readonly metrics: ResourceSnapshot['taskMetrics'] = {}
  private usedTokens = 0
  private enabled = true
  private base?: ResourceSnapshot

  constructor(env: NodeJS.ProcessEnv = process.env) {
    super()
    this.root = resolve(env.RELAYDOCK_WORKSPACE_ROOT || resolve(homedir(), 'work/relaydock-workspaces'))
    this.max = setting(env.RELAYDOCK_CODEX_MAX, 2)
    this.timeout = setting(env.RELAYDOCK_CODEX_TIMEOUT_MS, 30 * 60 * 1000)
    this.env = childEnvironment(env)
    this.token = env.RELAYDOCK_TOKEN
  }

  get activeSlots() { return this.active.size }

  configure(settings: HubSettings) {
    this.enabled = settings.enabled.codex
  }

  // Always compose with the latest unmodified mock snapshot. Seed traffic must
  // neither inflate the CLI quota nor erase usage between turns.
  updateResources(snapshot: ResourceSnapshot) {
    this.base = snapshot
    this.drain()
  }

  private snapshot() {
    if (!this.base) return
    const { global, providerQuotas, taskMetrics } = this.base
    this.emit({ type: 'metrics.snapshot', payload: {
      ts: now(), global: { ...global, activeSlots: global.activeSlots + this.activeSlots },
      providerQuotas: { ...providerQuotas, codex: {
        executor: 'codex', online: this.enabled, usedTokens: this.usedTokens
      } },
      taskMetrics: { ...taskMetrics, ...this.metrics }
    } })
  }

  private redact(text: string) {
    return this.token ? text.replaceAll(this.token, '[redacted]') : text
  }

  private state(job: Job, status: TaskStatus = job.card.status) {
    job.card.status = status
    job.card.updatedAt = now()
    this.metrics[job.card.id] = job.card.metrics
    this.emit({ type: 'task.state', payload: { ...job.card } })
  }

  private log(job: Job, text: string, stream: 'stdout' | 'stderr' = 'stdout') {
    for (const line of this.redact(text).trim().split(/\r?\n/)) {
      this.emit({ type: 'task.log', taskId: job.card.id, line, stream })
      job.card.recentLogs = [...job.card.recentLogs, line.slice(0, 240)].slice(-2)
    }
    this.state(job)
  }

  private step(job: Job, status: TaskStep['status'], label?: string) {
    const { card } = job
    if (label) {
      card.stepLabel = label
      card.stepTotal = ++card.stepCurrent
      job.step = { index: card.stepCurrent, label, status, startedAt: now() }
    } else if (job.step?.status === 'active') {
      job.step = { ...job.step, status, finishedAt: now() }
    } else return
    this.emit({ type: 'task.step', taskId: card.id, payload: job.step })
  }

  async dispatch(input: DispatchInput & { taskId: string }) {
    const { taskId, taskType, prompt } = input
    const job: Job = {
      workspace: new CodexWorkspace(this.root, taskId, this.env),
      process: new CodexProcess(), abort: new AbortController(), remainingMs: this.timeout,
      turns: 0, instructions: [prompt], tools: new Map(),
      card: {
        id: taskId, taskType, title: this.redact(prompt), provider: 'codex', executor: 'codex',
        createdAt: now(), updatedAt: now(), status: 'queued', stepCurrent: 0, stepTotal: 1,
        recentLogs: [], metrics: { tok_per_sec: 0, input_tokens: 0, output_tokens: 0 }
      }
    }
    this.jobs.set(taskId, job)
    this.enqueue(job)
  }

  private enqueue(job: Job) {
    this.queue.push(job)
    this.state(job, 'queued')
    this.drain()
  }

  private drain() {
    const slots = this.base ? this.base.global.maxSlots - this.base.global.activeSlots : this.max
    while (this.enabled && this.activeSlots < Math.min(slots, this.max)) {
      const next = this.queue.findIndex(job => !job.card.paused)
      if (next < 0) break
      const job = this.queue.splice(next, 1)[0]!
      this.active.add(job)
      void this.execute(job)
    }
    this.snapshot()
  }

  private async execute(job: Job) {
    const { signal } = job.abort
    const start = Date.now()
    const timer = setTimeout(() => this.terminate(job, 'failed', 'Codex timeout'), job.remainingMs)
    this.state(job, 'running')
    try {
      if (!job.step) {
        this.step(job, 'active', 'Initialize workspace')
        await job.workspace.init(signal)
        signal.throwIfAborted()
        this.step(job, 'done')
      }
      while (job.instructions.length) {
        if (job.card.paused) await new Promise<void>(resolve => { job.wake = resolve })
        signal.throwIfAborted()
        const resume = job.turns > 0
        if (resume && !job.thread) {
          this.finish(job, 'failed', 'No Codex thread to resume')
          return
        }
        this.step(job, 'active', resume ? 'Resume Codex' : 'Run Codex')
        job.turns++
        this.state(job, 'running')
        const started = Date.now()
        const error = await job.process.run(job.workspace.cwd, this.env, job.instructions.shift()!, job.thread,
          event => { if (!signal.aborted) this.receive(job, event, started) })
        signal.throwIfAborted()
        if (error) {
          this.finish(job, 'failed', error)
          return
        }
        const changes = await job.workspace.changes(signal)
        signal.throwIfAborted()
        for (const diff of changes) {
          this.emit({ type: 'task.diff', taskId: job.card.id, payload: {
            ...diff, filePath: this.redact(diff.filePath), patch: this.redact(diff.patch)
          } })
        }
        if (job.card.paused) await new Promise<void>(resolve => { job.wake = resolve })
        signal.throwIfAborted()
        this.step(job, 'done')
      }
      if (job.card.taskType === 'review') {
        this.step(job, 'active', 'Operator review')
        this.state(job, 'needs_review')
      } else this.finish(job, 'completed')
    } catch {
      if (!signal.aborted) this.finish(job, 'failed', 'Codex execution or Git snapshot failed')
    } finally {
      clearTimeout(timer)
      job.remainingMs = Math.max(0, job.remainingMs - (Date.now() - start))
      this.active.delete(job)
      this.drain()
    }
  }

  private receive(job: Job, event: Record<string, unknown>, started: number) {
    if (event.type === 'thread.started' && typeof event.thread_id === 'string') job.thread = event.thread_id
    if (event.type === 'turn.completed' && isObject(event.usage)) {
      const input = tokens(event.usage.input_tokens)
      const output = tokens(event.usage.output_tokens)
      this.usedTokens += input + output
      const previous = job.card.metrics
      job.card.metrics = {
        tok_per_sec: Math.round(1000 * output / Math.max(1, Date.now() - started)),
        input_tokens: previous.input_tokens + input, output_tokens: previous.output_tokens + output
      }
      this.state(job, 'running')
      this.snapshot()
      job.card.metrics = { ...job.card.metrics, tok_per_sec: 0 }
      return
    }
    const item = event.item
    if (!isObject(item) || (event.type !== 'item.started' && event.type !== 'item.completed')) return
    if (event.type === 'item.completed' && item.type === 'agent_message' && typeof item.text === 'string') {
      job.card.status = 'streaming'
      this.log(job, item.text)
    }
    if (item.type === 'command_execution' && typeof item.id === 'string') {
      const id = job.turns + '-' + item.id
      const previous = job.tools.get(id)
      const tool: ToolCallRecord = {
        id, name: 'Shell', status: 'running', startedAt: previous?.startedAt ?? now(),
        inputPreview: typeof item.command === 'string' ? this.redact(item.command).slice(0, 512) : previous?.inputPreview ?? ''
      }
      if (event.type === 'item.completed') {
        tool.status = item.exit_code === 0 || (item.exit_code == null && item.status === 'completed') ? 'ok' : 'error'
        tool.durationMs = Date.now() - Date.parse(tool.startedAt!)
        if (typeof item.aggregated_output === 'string') tool.outputPreview = this.redact(item.aggregated_output).slice(0, 1024)
        job.tools.delete(id)
      } else job.tools.set(id, tool)
      this.emit({ type: 'task.tool', taskId: job.card.id, payload: tool })
      this.state(job, 'running')
    }
  }

  private finish(job: Job, status: 'completed' | 'failed' | 'stopped', reason?: string) {
    const taskId = job.card.id
    this.jobs.delete(taskId)
    const queued = this.queue.indexOf(job)
    if (queued >= 0) this.queue.splice(queued, 1)
    for (const tool of job.tools.values()) {
      this.emit({ type: 'task.tool', taskId, payload: { ...tool, status: 'error', outputPreview: 'Interrupted' } })
    }
    job.card.paused = false
    this.step(job, status === 'completed' ? 'done' : 'failed')
    if (reason) this.log(job, reason, 'stderr')
    this.state(job, status)
  }

  private terminate(job: Job, status: 'stopped' | 'failed', reason: string) {
    if (job.abort.signal.aborted) return
    job.abort.abort()
    job.process.control('SIGKILL')
    job.wake?.()
    this.finish(job, status, reason)
  }

  async stop(id: string) { this.terminate(this.jobs.get(id)!, 'stopped', 'Stopped by operator') }
  async approve(id: string) { this.finish(this.jobs.get(id)!, 'completed') }
  async reject(id: string) { this.finish(this.jobs.get(id)!, 'stopped', 'Review rejected') }

  async pause(id: string) {
    const job = this.jobs.get(id)!
    job.process.control('SIGSTOP')
    job.card.paused = true
    this.log(job, 'Paused')
  }

  async resume(id: string) {
    const job = this.jobs.get(id)!
    job.card.paused = false
    job.process.control('SIGCONT')
    job.wake?.()
    job.wake = undefined
    this.log(job, 'Resumed')
    this.drain()
  }

  async steer(id: string, instruction: string) {
    const job = this.jobs.get(id)!
    job.instructions.push(instruction)
    this.log(job, 'Instruction queued')
    if (job.card.status === 'needs_review') {
      this.step(job, 'done')
      this.enqueue(job)
    }
  }

  shutdown() {
    this.enabled = false
    for (const job of this.jobs.values()) this.terminate(job, 'stopped', 'Server shutdown')
  }
}
