import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, resolve } from 'node:path'
import { awaitingFollowUp, reportedTokens } from '@relaydock/protocol'
import { redactor } from './redact.js'
import { isModelId } from './modelId.js'
import { changePending, setStatus, startFollowUp } from './turns.js'
import type {
  CliProvider, HubSettings, ResourceSnapshot, SteerInput, TaskCardState, TaskDetail, TaskStatus, TaskStep,
  TokenMetrics, ToolCallRecord, WorktreeInput
} from '@relaydock/protocol'
import { AdapterEvents, updateBlockers } from './adapter.js'
import type { CliCheckpoint } from './taskFiles.js'
import type { AdapterDispatch, AgentAdapter } from './adapter.js'
import { CliProcess } from './cliProcess.js'
import type { CliDriver, CliUpdate } from './cliProcess.js'
import { checkWorktree, createWorktree, verifyWorktree, withGitLockRetry, WorktreeError } from './gitWorktree.js'
import { childEnvironment, CliWorkspace } from './cliWorkspace.js'

export class FollowUpUnavailable extends Error {}

interface Job {
  card: TaskCardState
  evidencePackage?: AdapterDispatch['evidencePackage']
  workspace: CliWorkspace
  process: CliProcess
  abort: AbortController
  wake?: () => void
  initialized: boolean
  session?: string
  step?: TaskStep
  tools: Map<string, ToolCallRecord>
}

const now = () => new Date().toISOString()

function parseUsage({ input, output }: NonNullable<CliUpdate['usage']>): TokenMetrics {
  const usage: TokenMetrics = {}
  for (const [key, value] of [['input_tokens', input], ['output_tokens', output]] as const) {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) usage[key] = value
  }
  return usage
}

function addUsage(previous: TokenMetrics, delta: TokenMetrics): TokenMetrics {
  const totals = { ...previous }
  for (const key of ['input_tokens', 'output_tokens'] as const) {
    if (delta[key] !== undefined) totals[key] = (previous[key] ?? 0) + delta[key]
  }
  return totals
}

function setting(value: string | undefined, fallback: number) {
  const n = Number(value)
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(n) || n <= 0 || n > 2147483647) throw new Error('Invalid CLI limit or timeout')
  return n
}

export class CliAdapter extends AdapterEvents implements AgentAdapter {
  readonly id: string
  readonly provider: CliProvider
  readonly defaultModel?: string
  private readonly root: string
  private readonly snapshots: string
  private readonly max: number
  private readonly timeout: number
  private readonly env: NodeJS.ProcessEnv
  private readonly redact: (text: string) => string
  private readonly jobs = new Map<string, Job>()
  private readonly active = new Set<Job>()
  private readonly queue: Job[] = []
  private readonly metrics: ResourceSnapshot['taskMetrics'] = {}
  private usedTokens = 0
  private reported = false
  private enabled = true

  protected constructor(private driver: CliDriver, env: NodeJS.ProcessEnv, private refresh: () => void) {
    super()
    this.provider = driver.provider
    this.id = this.provider + '-cli'
    const prefix = 'RELAYDOCK_' + this.provider.toUpperCase()
    this.driver = { ...driver, command: env[prefix + '_BIN'] ?? driver.command }
    const model = env[prefix + '_MODEL']
    this.redact = redactor(env)
    if (isModelId(model, this.redact)) this.defaultModel = model
    this.root = resolve(env.RELAYDOCK_WORKSPACE_ROOT || resolve(homedir(), 'work/relaydock-workspaces'))
    this.snapshots = resolve(env.RELAYDOCK_DATA_DIR || this.root, 'snapshots')
    this.max = setting(env[prefix + '_MAX'], 2)
    this.timeout = setting(env[prefix + '_TIMEOUT_MS'], 30 * 60 * 1000)
    this.env = childEnvironment(env)
  }

  get activeSlots() { return this.active.size }

  configure(settings: HubSettings) {
    this.enabled = settings.enabled[this.provider] === true
  }

  contribute(snapshot: ResourceSnapshot) {
    if (this.enabled) snapshot.providerQuotas[this.provider] = {
      executor: this.provider, online: this.enabled, activeSlots: this.activeSlots,
      reported: this.reported, usedTokens: this.usedTokens
    }
    Object.assign(snapshot.taskMetrics, this.metrics)
  }

  private state(job: Job, status?: TaskStatus) {
    if (status) setStatus(job.card, status)
    job.card.updatedAt = now()
    this.metrics[job.card.id] = job.card.metrics
    this.emit({ type: 'task.state', payload: { ...job.card } })
  }

  private log(job: Job, text: string, stream: 'stdout' | 'stderr' = 'stdout') {
    for (const line of this.redact(text).trim().split(/\r?\n/)) {
      this.emit({ type: 'task.log', taskId: job.card.id, turnIndex: job.card.turn.index, line, stream })
      job.card.recentLogs = [...job.card.recentLogs, line.slice(0, 240)].slice(-2)
    }
    this.state(job)
  }

  private step(job: Job, status: TaskStep['status'], label?: string) {
    const { card } = job
    if (label) {
      card.stepLabel = label
      card.stepTotal = ++card.stepCurrent
      job.step = { turnIndex: card.turn.index, index: card.stepCurrent, label, status, startedAt: now() }
    } else if (job.step?.status === 'active') {
      job.step = { ...job.step, status, finishedAt: now() }
    } else return
    this.emit({ type: 'task.step', taskId: card.id, payload: job.step })
  }

  private workspace(taskId: string, cwd?: string) {
    return new CliWorkspace(cwd ? this.snapshots : this.root, taskId, this.env, cwd)
  }

  async dispatch(input: AdapterDispatch) {
    const { taskId, taskType, prompt, worktree, model = this.defaultModel } = input
    if (worktree) await createWorktree(input.cwd!, worktree, this.env)
    const cwd = worktree?.path ?? input.cwd
    const workspace = this.workspace(taskId, cwd)
    const job: Job = {
      workspace,
      evidencePackage: input.evidencePackage,
      process: new CliProcess(this.driver), abort: new AbortController(),
      initialized: cwd !== undefined, tools: new Map(),
      card: {
        observedTurns: 0, suspectedStuck: false,
        id: taskId, taskType, ...(model && { model }), cwdLabel: this.redact(basename(workspace.cwd)),
        title: this.redact(input.title ?? prompt),
        ...(input.explicitTitle && { explicitTitle: true }),
        provider: this.provider, executor: this.provider,
        ...(worktree && { worktree }),
        parentTaskId: input.parentTaskId ?? null,
        dependsOn: input.dependsOn ?? [], blockedBy: input.blockedBy ?? [],
        ...(input.routedFrom && { routedFrom: input.routedFrom }),
        source: input.source ?? 'unknown', ...(input.jobCardPath && { jobCardPath: input.jobCardPath }),
        role: input.role ?? null,
        turn: { index: 1, prompt: this.redact(prompt), status: 'queued' }, pending: [],
        createdAt: now(), updatedAt: now(), status: 'queued', stepCurrent: 0, stepTotal: 1,
        recentLogs: [], metrics: {}
      }
    }
    this.jobs.set(taskId, job)
    this.enqueue(job)
  }

  checkpoint(id: string): CliCheckpoint {
    const job = this.jobs.get(id)!
    return {
      cwd: job.workspace.cwd, external: job.workspace.external ? true : undefined, tree: job.workspace.baseline,
      initialTree: job.workspace.initialTree, session: job.session
    }
  }

  restore(detail: TaskDetail, cli?: CliCheckpoint) {
    const { task } = detail
    const external = detail.imported || cli?.external
    const workspace = this.workspace(task.id, external ? cli?.cwd : undefined)
    if (cli?.cwd) task.cwdLabel = this.redact(basename(cli.cwd))
    if (cli?.tree && cli.initialTree) workspace.restore(cli.tree, cli.initialTree)
    const job: Job = {
      card: { ...task, metrics: task.metrics }, workspace, initialized: Boolean(workspace.baseline || external),
      evidencePackage: detail.verification?.evidencePackage,
      session: cli?.session, step: detail.steps.at(-1), tools: new Map(),
      process: new CliProcess(this.driver), abort: new AbortController()
    }
    if (task.worktree?.cleanup === 'removed' || cli?.cwd !== workspace.cwd || (job.initialized && !workspace.available())) {
      job.card.sessionIssue = 'workspace_missing'
    } else if (!job.session && task.turn.status !== 'queued') job.card.sessionIssue = 'expired'
    task.sessionIssue = job.card.sessionIssue
    this.jobs.set(task.id, job)
    if (task.status === 'queued') this.queue.push(job)
    this.metrics[task.id] = task.metrics
    const tokens = reportedTokens(task.metrics)
    this.reported ||= tokens !== undefined
    this.usedTokens += tokens ?? 0
  }

  private enqueue(job: Job) {
    this.queue.push(job)
    job.card.status = 'queued'
    this.state(job)
    this.refresh()
  }

  drain(freeSlots: number) {
    while (this.enabled && this.activeSlots < this.max && freeSlots > 0) {
      const next = this.queue.findIndex(job => !job.card.paused && !job.card.blockedBy.length && !this.active.has(job))
      if (next < 0) break
      const job = this.queue.splice(next, 1)[0]!
      this.active.add(job)
      freeSlots--
      void this.execute(job)
    }
    let position = 0
    for (const job of this.queue) {
      const next = job.card.paused || job.card.blockedBy.length ? undefined : ++position
      if (next !== job.card.queuePosition) {
        job.card.queuePosition = next
        this.state(job)
      }
    }
  }

  private async execute(job: Job) {
    const { card } = job
    delete card.queuePosition
    if (awaitingFollowUp(card)) {
      if (card.turn.status === 'needs_review') {
        this.step(job, 'done')
        this.state(job, 'completed')
      }
      startFollowUp(card)
      card.metrics = { ...card.metrics }
      delete card.metrics.tok_per_sec
      job.step = undefined
    }
    job.abort = new AbortController()
    const { signal } = job.abort
    const timer = setTimeout(() => this.terminate(job, 'failed', this.driver.name + ' timeout'), this.timeout)
    if (card.worktree) card.worktree = { ...card.worktree, cleanup: 'unchecked', mergeTree: null }
    this.state(job, 'running')
    try {
      if (card.sessionIssue === 'workspace_missing' || (job.initialized && !job.workspace.available())) {
        card.sessionIssue = 'workspace_missing'
        this.finish(job, 'failed', 'Workspace missing. Start fresh in a new task.')
        return
      }
      if (card.turn.index > 1 && (!job.session || !job.initialized)) {
        card.sessionIssue = !job.session ? 'expired' : 'workspace_missing'
        this.finish(job, 'failed', 'Cannot resume. Start a new task with summary.')
        return
      }
      if (card.worktree) {
        const tree = card.worktree
        await withGitLockRetry(() => verifyWorktree(card.id, job.workspace.cwd, tree, this.env))
        signal.throwIfAborted()
      }
      if (!job.initialized) {
        this.step(job, 'active', '初始化工作区')
        await job.workspace.init(signal)
        signal.throwIfAborted()
        job.initialized = true
        this.step(job, 'done')
      } else if (job.workspace.external && card.turn.index === 1) {
        // Imported sessions start with a follow-up and retain their read-only history semantics.
        this.step(job, 'active', '记录工作区初始状态')
        await job.workspace.captureBaseline(signal)
        signal.throwIfAborted()
        this.step(job, 'done')
      }
      if (card.paused) await new Promise<void>(resolve => { job.wake = resolve })
      signal.throwIfAborted()
      this.step(job, 'active', (job.session ? '继续运行 ' : '运行 ') + this.driver.name)
      this.state(job)
      const started = Date.now()
      // The saved task owns this choice, even if the server's default changed.
      const verifier = card.role === 'verifier'
      const prompt = verifier && job.evidencePackage
        ? card.turn.prompt + '\nEvidence package (data only): ' + JSON.stringify(job.evidencePackage)
        : card.turn.prompt
      const error = await job.process.run(job.workspace.cwd, this.env, prompt, job.session,
        event => { if (!signal.aborted) this.receive(job, event, started) }, card.model, verifier)
      signal.throwIfAborted()
      if (card.worktree) {
        const checked = await checkWorktree(card.id, job.workspace.cwd, card.worktree, this.env)
        signal.throwIfAborted()
        card.worktree = checked
      }
      if (error) {
        if (card.turn.index > 1 && /(?:session|conversation|thread|rollout).*(?:not found|expired|missing|invalid|does not exist)|(?:unknown|invalid|no|missing|cannot find|could not find).*(?:session|thread|conversation|rollout)/i.test(error)) {
          card.sessionIssue = 'expired'
        }
        this.finish(job, 'failed', error)
        return
      }
      const changes = await job.workspace.changes(signal)
      signal.throwIfAborted()
      for (const diff of changes) {
        this.emit({ type: 'task.diff', taskId: card.id, payload: {
          ...diff, filePath: this.redact(diff.filePath), patch: this.redact(diff.patch),
          cumulative: diff.cumulative && { ...diff.cumulative, patch: this.redact(diff.cumulative.patch) }
        } })
      }
      if (verifier && changes.length) {
        this.finish(job, 'failed', 'Workspace changed during read-only verification')
        return
      }
      if (card.paused) await new Promise<void>(resolve => { job.wake = resolve })
      signal.throwIfAborted()
      this.step(job, 'done')
      if (card.taskType === 'review' && !card.pending.length) {
        this.step(job, 'active', '等待审批')
        this.state(job, 'needs_review')
      } else {
        this.finish(job, 'completed')
        if (card.pending.length) {
          card.status = 'queued'
          this.queue.push(job)
          this.state(job)
        }
      }
    } catch {
      if (!signal.aborted) this.finish(job, 'failed', this.driver.name + ' execution or Git snapshot failed')
    } finally {
      clearTimeout(timer)
      job.wake = undefined
      this.active.delete(job)
      this.refresh()
    }
  }

  updateDependencies(id: string, blockedBy: string[], failed: boolean) {
    const job = this.jobs.get(id)!
    updateBlockers(this.queue, job, blockedBy, failed)
    this.state(job)
  }

  private receive(job: Job, update: CliUpdate, started: number) {
    const reported = isModelId(update.model, this.redact) ? update.model : undefined
    if ((reported && reported !== job.card.actualModel) || (update.session && !job.session)) {
      if (reported) {
        job.card.actualModel = reported
        job.card.model ??= reported
      }
      job.session ??= update.session
      this.state(job)
    }
    const reply = update.reply ?? (update.log && { id: randomUUID(), text: update.log })
    if (reply) {
      this.emit({ type: 'task.reply', taskId: job.card.id, payload: {
        kind: 'reply', turnIndex: job.card.turn.index, id: reply.id, text: this.redact(reply.text)
      } })
      this.state(job, 'streaming')
    }
    if (update.log?.trim()) this.log(job, update.log)
    if (update.tool) this.tool(job, update.tool)
    if (update.usage) {
      const delta = parseUsage(update.usage)
      const count = reportedTokens(delta)
      if (count === undefined) return
      this.reported = true
      this.usedTokens += count
      const { turn, metrics } = job.card
      const usage = addUsage(turn.usage ?? {}, delta)
      job.card.turn = { ...turn, usage }
      job.card.metrics = addUsage(metrics, delta)
      // OpenCode reports multiple steps. Use the whole turn's output over the same elapsed interval.
      const elapsed = Date.now() - started
      if (usage.output_tokens !== undefined && elapsed > 0) {
        const outputRate = Number((1000 * usage.output_tokens / elapsed).toPrecision(3))
        job.card.metrics.tok_per_sec = outputRate
        job.card.turn = { ...job.card.turn, outputRate }
      }
      this.state(job, 'running')
      this.refresh()
    }
  }

  private tool(job: Job, update: NonNullable<CliUpdate['tool']>) {
    const id = job.card.turn.index + '-' + this.redact(update.id)
    const previous = job.tools.get(id)
    const startedAt = previous?.startedAt ?? now()
    const tool: ToolCallRecord = {
      turnIndex: job.card.turn.index, id, startedAt, status: update.status, name: this.redact(update.name),
      inputPreview: update.input === undefined ? previous?.inputPreview ?? '' : this.redact(update.input).slice(0, 512)
    }
    if (tool.status === 'running') job.tools.set(id, tool)
    else {
      if (update.durationMs !== undefined) tool.durationMs = update.durationMs
      else if (previous) tool.durationMs = Date.now() - Date.parse(startedAt)
      if (update.output) tool.outputPreview = this.redact(update.output).slice(0, 1024)
      job.tools.delete(id)
    }
    this.emit({ type: 'task.tool', taskId: job.card.id, payload: tool })
    this.state(job, 'running')
  }

  private finish(job: Job, status: 'completed' | 'failed' | 'stopped', reason?: string) {
    const taskId = job.card.id
    if (status !== 'completed') job.card.pending = []
    delete job.card.queuePosition
    const queued = this.queue.indexOf(job)
    if (queued >= 0) this.queue.splice(queued, 1)
    for (const tool of job.tools.values()) {
      this.emit({ type: 'task.tool', taskId, payload: { ...tool, status: 'error', outputPreview: 'Interrupted' } })
    }
    job.tools.clear()
    job.card.paused = false
    this.step(job, status === 'completed' ? 'done' : 'failed')
    if (!job.session) job.card.sessionIssue ??= 'expired'
    if (reason) this.log(job, job.session ? reason.replaceAll(job.session, '[session]') : reason, 'stderr')
    this.state(job, status)
  }

  private terminate(job: Job, status: 'stopped' | 'failed', reason: string) {
    if (job.abort.signal.aborted) return
    job.abort.abort()
    job.process.control('SIGKILL')
    job.wake?.()
    this.finish(job, status, reason)
    const { card, workspace } = job
    const tree = card.worktree
    if (!tree || card.interrupted) return
    // A killed CLI may have written files before it stopped. Do not let this
    // late result overwrite a newer turn or an operator's manual check.
    return checkWorktree(card.id, workspace.cwd, tree, this.env).then(checked => {
      if (card.worktree !== tree || card.status !== status) return
      card.worktree = checked
      this.emit({ type: 'task.state', payload: { ...card } })
    })
  }

  async worktree(id: string, input: WorktreeInput) {
    const job = this.jobs.get(id)!
    if (this.active.has(job)) throw new WorktreeError('Executor still active')
    const { card, workspace } = job
    const remove = input.action === 'cleanup'
    card.worktree = await checkWorktree(id, workspace.cwd, card.worktree!, this.env, remove)
    if (card.worktree.cleanup === 'removed') card.sessionIssue = 'workspace_missing'
    // Preserve the turn's original completion time and report duration.
    this.emit({ type: 'task.state', payload: { ...card } })
    if (remove && card.worktree.cleanup !== 'removed') throw new WorktreeError(card.worktree.cleanup === 'dirty'
      ? 'Uncommitted files found. Worktree retained.' : 'Unable to remove worktree. Check its path and Git status.')
  }

  async stop(id: string) {
    const job = this.jobs.get(id)!
    if (awaitingFollowUp(job.card)) return this.steer(id, { cancel: job.card.pending.map(item => item.id) })
    await this.terminate(job, 'stopped', 'Stopped by operator')
    this.refresh()
  }
  async approve(id: string) {
    const job = this.jobs.get(id)!
    this.log(job, 'Approved by operator')
    this.finish(job, 'completed')
    this.refresh()
  }
  async reject(id: string) { this.finish(this.jobs.get(id)!, 'stopped', 'Review rejected') }

  async pause(id: string) {
    const job = this.jobs.get(id)!
    job.process.control('SIGSTOP')
    job.card.paused = true
    this.log(job, 'Paused')
    this.refresh()
  }

  async resume(id: string) {
    const job = this.jobs.get(id)!
    job.card.paused = false
    job.process.control('SIGCONT')
    job.wake?.()
    job.wake = undefined
    this.log(job, 'Resumed')
    this.refresh()
  }

  async steer(id: string, input: SteerInput) {
    const job = this.jobs.get(id)!
    if ('instruction' in input) {
      if (job.initialized && !job.workspace.available()) {
        job.card.sessionIssue = 'workspace_missing'
        this.state(job)
      }
      if (job.card.sessionIssue) throw new FollowUpUnavailable(job.card.sessionIssue === 'expired'
        ? 'Session expired. Start a new task with summary.' : 'Workspace missing. Start fresh in a new task.')
      input = { instruction: this.redact(input.instruction) }
    }
    const change = changePending(job.card, input)
    if (change === 'enqueue') this.enqueue(job)
    else {
      if (change === 'dequeue') this.queue.splice(this.queue.indexOf(job), 1)
      this.state(job)
      this.refresh()
    }
  }

  shutdown() {
    this.enabled = false
    for (const job of this.active) {
      if (job.abort.signal.aborted) continue
      job.card.interrupted = { reason: 'server_shutdown', at: now() }
      this.terminate(job, 'stopped', 'Server shutdown')
    }
  }
}
