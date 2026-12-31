
export const cliProviders = ['opencode', 'codex', 'antigravity'] as const
export const providers = ['claude_code', ...cliProviders, 'ollama', 'mock'] as const
export const statuses = ['queued', 'running', 'streaming', 'building', 'needs_review', 'completed', 'failed', 'stopped'] as const
export const taskTypes = ['coding', 'streaming_doc', 'building', 'review', 'audit', 'general'] as const
export const actions = ['pause', 'resume', 'stop', 'approve', 'reject'] as const

export type CliProvider = typeof cliProviders[number]
export type AgentProvider = typeof providers[number]
export type TaskStatus = typeof statuses[number]
export type TaskType = typeof taskTypes[number]
export type TaskAction = typeof actions[number]

export interface TaskStep {
  index: number;
  label: string;
  status: 'pending' | 'active' | 'done' | 'failed';
  startedAt?: string;
  finishedAt?: string;
}

export interface ToolCallRecord {
  id: string;
  name: string;
  inputPreview: string;
  outputPreview?: string;
  durationMs?: number;
  startedAt?: string;
  status: 'running' | 'ok' | 'error';
}

export interface DiffHunk {
  filePath: string;
  additions: number;
  deletions: number;
  patch: string;
}

export interface MockMetrics {
  tok_per_sec: number;
  ctx_pct: number;
  cost_usd: number;
  ram_mb: number;
}

export interface TokenMetrics {
  tok_per_sec: number;
  input_tokens: number;
  output_tokens: number;
}

export interface TaskCardState {
  id: string;
  title: string;
  provider: AgentProvider;
  executor: 'mock' | CliProvider;
  taskType: TaskType;
  status: TaskStatus;
  stepCurrent: number;
  stepTotal: number;
  stepLabel?: string;
  createdAt?: string;
  metrics: MockMetrics | TokenMetrics;
  recentLogs: string[]; // 仅保留最近 2 行摘要供卡片展示
  paused?: boolean;
  updatedAt: string;
}

export interface MockQuota {
  executor: 'mock';
  usedTokens: number;
  dailyLimitTokens: number;
  resetAt: string;
  online: boolean;
}

export interface ResourceSnapshot {
  ts: string;
  global: {
    activeSlots: number;
    maxSlots: number;
    cpuPct: number;
    ramMb: number;
    ramTotalMb?: number;
    sessionCostUsd: number;
    sessionBudgetUsd: number;
  };
  providerQuotas: Record<AgentProvider, MockQuota | {
    executor: CliProvider;
    usedTokens: number;
    online: boolean;
  }>;
  taskMetrics: Record<string, TaskCardState['metrics']>;
}

export type AgentEvent =
  | { id: string; type: 'task.state'; ts: string; payload: TaskCardState }
  | { id: string; type: 'task.step'; ts: string; taskId: string; payload: TaskStep }
  | { id: string; type: 'task.log'; ts: string; taskId: string; line: string; stream: 'stdout' | 'stderr' }
  | { id: string; type: 'task.tool'; ts: string; taskId: string; payload: ToolCallRecord }
  | { id: string; type: 'task.diff'; ts: string; taskId: string; payload: DiffHunk }
  | { id: string; type: 'metrics.snapshot'; ts: string; payload: ResourceSnapshot };

export const eventNames = [
  'task.state', 'task.step', 'task.log', 'task.tool', 'task.diff', 'metrics.snapshot'
] as const satisfies readonly AgentEvent['type'][]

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
    case 'needs_review': return ['approve', 'reject', 'stop']
    case 'running': case 'building': case 'streaming': case 'queued': return ['pause', 'stop']
    default: return []
  }
}

export interface DispatchInput {
  provider: AgentProvider
  prompt: string
  taskType: TaskType
}
export interface SteerInput { instruction: string }
export interface ActionInput { action: TaskAction }
export interface HubSettings {
  enabled: Record<AgentProvider, boolean>
  maxSlots: number
  sessionBudgetUsd: number
}

export interface Overview {
  cursor: string
  tasks: TaskCardState[]
  resources: ResourceSnapshot
}

export type LogEntry = Extract<AgentEvent, { type: 'task.log' }>
export interface LogSnapshot { cursor: string; logs: LogEntry[] }
export interface TaskDetail extends LogSnapshot {
  task: TaskCardState
  steps: TaskStep[]
  tools: ToolCallRecord[]
  diffs: DiffHunk[]
  history: (TaskCardState['metrics'] & { ts: string })[]
}

export const logLimit = 2000
export const historyLimit = 60

function upsert<T>(items: T[], next: T, key: keyof T): T[] {
  const index = items.findIndex(item => item[key] === next[key])
  return index < 0 ? [...items, next] : items.with(index, next)
}

// Use the same projection for the server snapshot and the client's live detail.
export function updateDetail(detail: TaskDetail, event: AgentEvent): TaskDetail {
  const id = detail.task.id
  if ('taskId' in event && event.taskId !== id) return detail
  switch (event.type) {
    case 'task.state':
      return event.payload.id === id ? { ...detail, task: event.payload } : detail
    case 'task.step': return { ...detail, steps: upsert(detail.steps, event.payload, 'index') }
    case 'task.diff': return { ...detail, diffs: upsert(detail.diffs, event.payload, 'filePath') }
    case 'task.tool': return { ...detail, tools: upsert(detail.tools, event.payload, 'id') }
    case 'task.log': return { ...detail, logs: [...detail.logs, event].slice(-logLimit) }
    case 'metrics.snapshot': {
      const metrics = event.payload.taskMetrics[id]
      if (!metrics) return detail
      return {
        ...detail, task: { ...detail.task, metrics },
        history: [...detail.history, { ...metrics, ts: event.ts }].slice(-historyLimit)
      }
    }
  }
}
