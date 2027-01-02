
export const historyProviders = ['opencode', 'codex', 'antigravity'] as const
export const cliProviders = ['claude', ...historyProviders] as const
export const providers = [...cliProviders, 'ollama', 'mock'] as const
export const statuses = ['queued', 'running', 'streaming', 'building', 'needs_review', 'completed', 'failed', 'stopped'] as const
export const taskTypes = ['coding', 'streaming_doc', 'building', 'review', 'audit', 'general'] as const
export const actions = ['pause', 'resume', 'stop', 'approve', 'reject'] as const
export const roles = ['research', 'formalizer', 'executor', 'perf', 'lander', 'verifier'] as const

export type HistoryProvider = typeof historyProviders[number]
export type CliProvider = typeof cliProviders[number]
export type AgentProvider = typeof providers[number]
export type TaskStatus = typeof statuses[number]
export type TaskType = typeof taskTypes[number]
export type TaskAction = typeof actions[number]
export type TaskRole = typeof roles[number]

export interface TaskTurn {
  index: number
  prompt: string
  status: TaskStatus
  startedAt?: string
  finishedAt?: string
  outputRate?: number
  usage?: Pick<TokenMetrics, 'input_tokens' | 'output_tokens'>
}

export interface PendingInstruction {
  id: string
  instruction: string
}

export interface TaskStep {
  turnIndex: number;
  index: number;
  label: string;
  status: 'pending' | 'active' | 'done' | 'failed';
  startedAt?: string;
  finishedAt?: string;
}

export interface ToolCallRecord {
  turnIndex: number;
  id: string;
  name: string;
  inputPreview: string;
  outputPreview?: string;
  durationMs?: number;
  startedAt?: string;
  status: 'running' | 'ok' | 'error';
}

interface Patch {
  additions: number;
  deletions: number;
  patch: string;
}

export interface DiffHunk extends Patch {
  filePath: string;
  // Only present for a re-edited file. Null means the file returned to its initial state.
  cumulative?: Patch | null
}

export function cumulativeDiffs(diffs: DiffHunk[]): DiffHunk[] {
  return diffs.flatMap(diff => diff.cumulative === null ? [] :
    [{ filePath: diff.filePath, ...(diff.cumulative ?? diff) }])
}

export interface TokenMetrics {
  /** Simulated session spend. Only MockAdapter supplies this field. */
  demoCostUsd?: number;
  tok_per_sec?: number;
  input_tokens?: number;
  output_tokens?: number;
}

export function reportedTokens(metrics: TokenMetrics) {
  if (metrics.input_tokens === undefined && metrics.output_tokens === undefined) return undefined
  return (metrics.input_tokens ?? 0) + (metrics.output_tokens ?? 0)
}

export interface TaskWorktree {
  path: string
  branch: string
  baseRef: string | null
  cleanup: 'unchecked' | 'clean' | 'dirty' | 'removed'
  // Last merge-tree result for committed tips only. Never a safety verdict.
  mergeTree: boolean | null
}

export interface TaskCardState {
  observedTurns: number
  suspectedStuck: boolean
  interrupted?: { reason: 'server_restart' | 'server_shutdown'; at: string }
  archived?: boolean
  id: string;
  parentTaskId: string | null
  /** Direct task dependencies. A task can start only after all are completed. */
  dependsOn: string[]
  /** Direct dependencies that are still pending or caused dependency review. */
  blockedBy: string[]
  title: string;
  /** Only a separately supplied title may appear in a notification. Legacy cards omit this. */
  explicitTitle?: true
  provider: AgentProvider;
  routedFrom?: AgentProvider
  executor: 'mock' | CliProvider;
  model?: string // Pinned argument for follow-ups, including the first reported native default.
  actualModel?: string // Latest model ID reported by the CLI. Absent on legacy and simulated tasks.
  source: string;
  role?: TaskRole | null; // Omitted for tasks dispatched before role templates.
  jobCardPath?: string;
  taskType: TaskType;
  status: TaskStatus;
  turn: TaskTurn;
  pending: PendingInstruction[];
  queuePosition?: number;
  sessionIssue?: 'expired' | 'workspace_missing';
  stepCurrent: number;
  stepTotal: number;
  stepLabel?: string;
  createdAt?: string;
  metrics: TokenMetrics;
  cwdLabel?: string;
  worktree?: TaskWorktree
  recentLogs: string[]; // 仅保留最近 2 行摘要供卡片展示
  paused?: boolean;
  updatedAt: string;
}

export type AttentionReason = 'needs_review' | 'failed' | 'suspected_stuck' | 'interrupted'

export function attentionReason(task: TaskCardState): AttentionReason | undefined {
  if (task.status === 'needs_review' || task.status === 'failed') return task.status
  if (task.status === 'stopped' && task.interrupted) return 'interrupted'
  if (task.suspectedStuck) return 'suspected_stuck'
}

export interface ExecutorHealth {
  provider: AgentProvider
  enabled: boolean
  runningTasks: number
  queuedTasks: number
  suspectedStuckTasks: number
  lastEventAt: string | null
  lastTerminal: { status: TaskStatus; at: string } | null
  quota: Pick<NonNullable<ResourceSnapshot['providerQuotas'][CliProvider]>, 'reported' | 'online' | 'usedTokens'> | null
}

export interface TaskDigest {
  executors: Partial<Record<AgentProvider, { enabled: boolean; running: number; suspectedStuck: number }>>
  counts: Record<TaskStatus, number>
  attention: (Pick<TaskCardState, 'id' | 'provider' | 'source' | 'status' | 'updatedAt' | 'title'> & {
    reason: AttentionReason
    suspectedStuck?: true
  })[]
}

export interface TaskWaitResult extends Pick<TaskCardState, 'id' | 'status' | 'updatedAt'> {
  timedOut: boolean
}

interface TaskSummary extends Pick<TaskCardState, 'id' | 'title' | 'parentTaskId' | 'provider' | 'source' | 'status' | 'observedTurns'> {
  routedFrom: AgentProvider | null
  model: string | null
  actualModel?: string
  jobCardPath: string | null
  cwd: string | null
  usage: NonNullable<TaskTurn['usage']> | null
  role: TaskRole | null
}

export interface TaskBrief extends TaskSummary {
  handoffSuggested: boolean
  changedFilePaths: string[]
  changedFilePathsTruncated: boolean
  firstPromptExcerpt: string | null
  firstPromptExcerptTruncated: boolean
  lastReplyExcerpt: string | null
  lastReplyExcerptTruncated: boolean
  contextEstimate: {
    estimatedTokens: number | null
    basis: string
    estimated: true
  }
}

export interface TaskEvidence {
  files: { path: string; additions: number; deletions: number }[]
  filesTruncated: boolean
  totals: { files: number; additions: number; deletions: number }
  tools: Record<'total' | ToolCallRecord['status'], number>
  steps: Record<'total' | TaskStep['status'], number>
}

export interface TaskCheck {
  id: 'terminal' | 'reply_present' | 'usage_reported' | 'no_tool_errors' | 'diff_captured' | 'not_interrupted' | 'not_stuck' | 'merge_tree'
  label: string
  passed: boolean | null
}

export interface EvidencePackage {
  commit: string
  tests: { command: string; passed: number; total: number }
  changedFiles: string[]
  screenshots: string[]
  tunnelCheck?: { status: number; checkedAt: string }
  skipReason?: string
}

export type EvidenceField = 'commit' | 'tests.command' | 'tests.passed' | 'tests.total' |
  'changedFiles' | 'screenshots' | 'tunnelCheck' | 'tunnelCheck.status' | 'tunnelCheck.checkedAt' | 'skipReason'

export interface EvidenceValidation {
  passed: boolean
  checks: { field: EvidenceField; passed: boolean; reason: string }[]
}

export interface VerifierVerdict {
  verdict: 'pass' | 'fail'
  checks: { check: string; result: 'pass' | 'fail'; evidence: string; missing?: string }[]
  issue?: 'invalidVerdict' | 'incompleteEvidence'
}

export interface TaskVerification {
  validation?: EvidenceValidation
  evidencePackage?: EvidencePackage
  verifierTaskId?: string
  verdict?: VerifierVerdict
}

export interface TaskReport extends TaskSummary, Pick<TaskCardState, 'worktree' | 'updatedAt' | 'interrupted' | 'suspectedStuck'> {
  handoffSuggested: boolean
  createdAt: string | null
  durationMs: number | null
  changedFiles: number
  finalReply: string | null
  finalReplyLimit: number
  finalReplyTruncated: boolean
  evidence: TaskEvidence
  verification?: TaskVerification
  checks: TaskCheck[]
}

/** Whether the stored turn count has reached the deterministic Codex handoff reminder. */
export function handoffSuggested(task: Pick<TaskCardState, 'provider' | 'observedTurns'>) {
  return task.provider === 'codex' && task.observedTurns >= 65
}

export type InboxKind = 'needs_review' | 'failed' | 'suspected_stuck' | 'handoff'

/**
 * A task gets one row. The order keeps an approval request actionable when a
 * task also carries a stale failure, stall, or handoff signal.
 */
export function inboxKind(task: TaskCardState): InboxKind | undefined {
  if (task.status === 'needs_review') return 'needs_review'
  if (task.status === 'failed') return 'failed'
  if (task.suspectedStuck) return 'suspected_stuck'
  if (handoffSuggested(task)) return 'handoff'
}

export function isTerminalStatus(status: TaskStatus) {
  return ['completed', 'failed', 'stopped', 'needs_review'].includes(status)
}

export function isRunningTask(task: TaskCardState) {
  return !task.paused && ['running', 'streaming', 'building'].includes(task.status)
}

export interface HostUsage {
  cpu: number
  memory: number
  disk: number
}

export interface ResourceSnapshot {
  visibilityRevision?: string
  host?: HostUsage
  /** Public display name. Demo snapshots omit the server's hostname. */
  hostLabel?: string
  /** Time zone used for the per-turn day boundary in today. */
  timeZone: string
  today: NonNullable<TaskTurn['usage']>
  mode: 'real' | 'demo'
  ts: string
  enabled: HubSettings['enabled']
  global: { activeSlots: number; maxSlots: number }
  providerQuotas: Partial<Record<AgentProvider, {
    executor: AgentProvider
    /** Demo budget including earlier simulated activity. Never an upstream limit. */
    demoLimitTokens?: number
    activeSlots: number
    reported: boolean
    usedTokens: number
    online: boolean
  }>>
  taskMetrics: Record<string, TokenMetrics>
}

export type TaskGraphNode = Pick<TaskCardState, 'id' | 'title' | 'status' | 'provider' | 'parentTaskId' | 'dependsOn' | 'blockedBy'> & {
  role: TaskRole | null
}
export interface TaskGraphEdge {
  from: string
  to: string
  kind: 'dependency' | 'parent'
}
export interface TaskGraph {
  nodes: TaskGraphNode[]
  edges: TaskGraphEdge[]
}

// Both the graph endpoint and live overview project edges from visible cards.
export function taskGraphEdges(tasks: readonly TaskCardState[]): TaskGraphEdge[] {
  const visible = new Set(tasks.map(task => task.id))
  const edges: TaskGraphEdge[] = []
  for (const { id: to, dependsOn = [], parentTaskId } of tasks) {
    for (const from of dependsOn) {
      if (visible.has(from)) edges.push({ from, to, kind: 'dependency' })
    }
    if (parentTaskId && visible.has(parentTaskId)) edges.push({ from: parentTaskId, to, kind: 'parent' })
  }
  return edges
}

export interface ReplyBlock {
  kind: 'reply'
  turnIndex: number
  id: string
  text: string
}
export type ConversationBlock = ReplyBlock | { kind: 'tool'; turnIndex: number; id: string }

export type AgentEvent =
  | { id: string; type: 'task.state'; ts: string; payload: TaskCardState }
  | { id: string; type: 'task.step'; ts: string; taskId: string; payload: TaskStep }
  | { id: string; type: 'task.log'; ts: string; taskId: string; turnIndex: number; line: string; stream: 'stdout' | 'stderr' }
  | { id: string; type: 'task.reply'; ts: string; taskId: string; payload: ReplyBlock }
  | { id: string; type: 'task.tool'; ts: string; taskId: string; payload: ToolCallRecord }
  | { id: string; type: 'task.diff'; ts: string; taskId: string; payload: DiffHunk }
  | { id: string; type: 'task.verification'; ts: string; taskId: string; payload: TaskVerification }
  | { id: string; type: 'metrics.snapshot'; ts: string; payload: ResourceSnapshot };

export const eventNames = [
  'task.state', 'task.step', 'task.log', 'task.reply', 'task.tool', 'task.diff', 'task.verification', 'metrics.snapshot'
] as const satisfies readonly AgentEvent['type'][]

export interface EventPage {
  events: AgentEvent[]
  cursor: string
  reset: boolean
  truncated: boolean
  latestCursor?: string
}

export function isEventCursor(value: string) {
  return /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}:(?:0|[1-9]\d*)$/i.test(value) &&
    Number.isSafeInteger(Number(value.split(':')[1]))
}

export type BotState = 'coder_typing' | 'courier_beam' | 'engineer_wrench' |
  'analyst_clip' | 'idle_sleep' | 'guardian_ok'

export function resolveBotState(taskType: TaskType, status: TaskStatus): BotState {
  switch (status) {
    case 'completed': return 'guardian_ok'
    case 'streaming': return 'courier_beam'
    case 'building': return 'engineer_wrench'
    case 'needs_review': return 'analyst_clip'
    case 'running':
      if (taskType === 'streaming_doc') return 'courier_beam'
      if (taskType === 'building') return 'engineer_wrench'
      return 'coder_typing'
    default: return 'idle_sleep'
  }
}

export function availableActions(task: TaskCardState): TaskAction[] {
  if (task.paused) return ['resume', 'stop']
  switch (task.status) {
    case 'needs_review': return task.blockedBy?.length ? ['reject', 'stop'] : ['approve', 'reject', 'stop']
    case 'running': case 'building': case 'streaming': case 'queued': return ['pause', 'stop']
    default: return []
  }
}

export interface ModelCatalog {
  provider: AgentProvider
  defaultModel?: string
  models: string[]
  source: 'cli' | 'configured' | 'default'
}

export type TaskCommandResult = TaskCardState & { deduplicated?: true }

export const dispatchTitleLimit = 120
export function isDispatchTitle(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && Array.from(value).length <= dispatchTitleLimit &&
    !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)
}

export interface DispatchInput {
  idempotencyKey?: string
  parentTaskId?: string
  dependsOn?: string[]
  provider: AgentProvider
  fallbackProvider?: AgentProvider
  model?: string
  source?: string
  jobCardPath?: string
  role?: TaskRole | null
  /** Optional single-line title, up to dispatchTitleLimit Unicode code points. */
  title?: string
  prompt: string
  taskType: TaskType
  cwd?: string
  worktree?: boolean
}
export type WorktreeInput = { action: 'check' } | { action: 'cleanup'; confirm: true }
export interface HandoffInput {
  provider?: AgentProvider
  fallbackProvider?: AgentProvider
  prompt?: string
  idempotencyKey?: string
}
export type SteerInput = ({ instruction: string } | { cancel: string[] }) & { idempotencyKey?: string }
export interface ActionInput {
  action: TaskAction
  /** Bind an approval or rejection to the reviewed turn, including retries. */
  reviewTurn?: number
}

export interface PushDevice { endpoint: string }
export interface PushRegistration extends PushDevice {
  keys: { p256dh: string; auth: string }
  /** Omit to keep the existing preference. New and legacy subscriptions default to on. */
  notifyCompleted?: boolean
}
export interface PushConfig { publicKey: string }
export interface PushStatus { subscribed: boolean; notifyCompleted?: boolean }
export const completionPushesPerMinute = 3

// Only completion notifications include a short display title and executor.
export const pushTitleLimit = 40
export type PushPayload =
  | { taskId: string; kind: InboxKind | `demo:${InboxKind}` }
  | { taskId: string; kind: 'completed' | 'demo:completed'; title: string; executor: TaskCardState['executor'] }
  | { kind: 'test' }

export interface HubSettings {
  enabled: Partial<Record<AgentProvider, boolean>>
  maxSlots: number
}

export interface Overview {
  cursor: string
  tasks: TaskCardState[]
  resources: ResourceSnapshot
}

export type LogEntry = Extract<AgentEvent, { type: 'task.log' }>
export interface LogSnapshot { cursor: string; logs: LogEntry[] }
export type VisibilityScope = 'tasks' | 'history'
export type VisibilityInput = { scope: VisibilityScope } & (
  | { action: 'hide' | 'restore'; id: string }
  | { action: 'preview' }
  | { action: 'confirm'; fingerprint: string }
  | { action: 'undo'; operation: string }
)
export interface VisibilityResult {
  count: number
  fingerprint?: string
  operation?: string
}

export function matchesTitle(title: string, query: string) {
  return title.toLowerCase().includes(query.trim().toLowerCase())
}

export interface HistoryItem {
  id: string
  provider: HistoryProvider
  title: string
  updatedAt: string
}
export interface HistoryPage {
  items: HistoryItem[]
  total: number
  skipped: Record<HistoryProvider, number>
}
export interface ResumeInput { instruction: string; cwd?: string; idempotencyKey?: string }
export interface HistoryDetail {
  detail: TaskDetail
  directory?: string
  workspaceMissing: boolean
}

export const searchFields = ['title', 'reply', 'filePath', 'executor', 'model', 'source', 'status'] as const
export type SearchField = typeof searchFields[number]

export interface SearchExcerpt {
  field: SearchField
  text: string
  truncated: boolean
}

export interface TaskSearchResult {
  id: string
  title: string
  executor: TaskCardState['executor']
  status: TaskStatus
  updatedAt: string
  matchedFields: SearchField[]
  excerpts: SearchExcerpt[]
}

export interface SearchResponse {
  query: string
  limit: number
  total: number
  searchedTasks: number
  archivedIncluded: boolean
  results: TaskSearchResult[]
}

export interface TaskDetail extends LogSnapshot {
  verification?: TaskVerification
  imported?: boolean
  importedTurnCount?: number
  task: TaskCardState
  turns: TaskTurn[]
  steps: TaskStep[]
  tools: ToolCallRecord[]
  blocks?: ConversationBlock[]
  turnDiffs?: (DiffHunk & { turnIndex: number })[]
  diffs: DiffHunk[]
  history: (TaskCardState['metrics'] & { ts: string })[]
}

export const logLimit = 2000
export const historyLimit = 60

function upsert<T>(items: T[], next: T, key: keyof T): T[] {
  const index = items.findIndex(item => item[key] === next[key])
  return index < 0 ? [...items, next] : items.with(index, next)
}

// Retain the previous turn until the queued follow-up actually claims a slot.
// Cancel can then restore a terminal or review state without fabricating a turn.
export function awaitingFollowUp(task: TaskCardState) {
  return task.status === 'queued' && task.pending.length > 0 && task.turn.status !== 'queued'
}

export function pendingTurn(task: TaskCardState): TaskTurn {
  return { index: task.turn.index + 1, status: 'queued', prompt: task.pending.map(p => p.instruction).join('\n') }
}

export function turnIndex(task: TaskCardState) {
  return task.turn.index + Number(awaitingFollowUp(task))
}

export function projectTurns(history: TaskTurn[], task: TaskCardState): TaskTurn[] {
  const turns = [...history.slice(0, task.turn.index - 1), task.turn]
  if (task.pending.length) turns.push(pendingTurn(task))
  return turns
}

// Use the same projection for the server snapshot and the client's live detail.
export function updateDetail(detail: TaskDetail, event: AgentEvent): TaskDetail {
  const id = detail.task.id
  if ('taskId' in event && event.taskId !== id) return detail
  switch (event.type) {
    case 'task.verification': return { ...detail, verification: event.payload }
    case 'task.state': {
      const task = event.payload
      if (task.id !== id) return detail
      const { metrics } = task
      const previous = detail.task.metrics
      const sample = metrics.tok_per_sec !== undefined && (previous.tok_per_sec !== metrics.tok_per_sec ||
        previous.input_tokens !== metrics.input_tokens || previous.output_tokens !== metrics.output_tokens)
      return {
        ...detail, task, turns: projectTurns(detail.turns, task),
        ...(task.turn.index !== detail.task.turn.index && task.role !== 'verifier' && { verification: undefined }),
        history: sample ? [...detail.history, { ...metrics, ts: event.ts }].slice(-historyLimit) : detail.history
      }
    }
    case 'task.step': {
      const step = event.payload
      const i = detail.steps.findIndex(s => s.turnIndex === step.turnIndex && s.index === step.index)
      return { ...detail, steps: i < 0 ? [...detail.steps, step] : detail.steps.with(i, step) }
    }
    case 'task.diff': {
      const { filePath, additions, deletions, patch } = event.payload
      const turnIndex = detail.task.turn.index
      const changes = (detail.turnDiffs ?? []).filter(d => d.turnIndex !== turnIndex || d.filePath !== filePath)
      return { ...detail, diffs: upsert(detail.diffs, event.payload, 'filePath'),
        turnDiffs: [...changes, { turnIndex, filePath, additions, deletions, patch }] }
    }
    case 'task.reply': case 'task.tool': {
      // The first event fixes the position. Later snapshots replace the text or
      // tool state in place, including when a replay crosses an SSE batch.
      const { id, turnIndex } = event.payload
      const blocks = detail.blocks ?? []
      if (event.type === 'task.reply') {
        const index = blocks.findIndex(b => b.kind === 'reply' && b.id === id && b.turnIndex === turnIndex)
        return { ...detail, blocks: index < 0 ? [...blocks, event.payload] : blocks.with(index, event.payload) }
      }
      const tools = upsert(detail.tools, event.payload, 'id')
      return { ...detail, tools, blocks: tools.length === detail.tools.length ? blocks :
        [...blocks, { kind: 'tool', id, turnIndex }] }
    }
    case 'task.log': return { ...detail, logs: [...detail.logs, event].slice(-logLimit) }
    case 'metrics.snapshot': {
      const metrics = event.payload.taskMetrics[id]
      return metrics ? { ...detail, task: { ...detail.task, metrics } } : detail
    }
  }
}
