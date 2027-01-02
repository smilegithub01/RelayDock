import type { MessageKey } from './messages'
import { useI18n, type Translate } from './i18n'
import { useState } from 'react'
import { Box, ChevronDown } from 'lucide-react'
import type { ReactNode, CSSProperties } from 'react'
import type { AgentProvider, ResourceSnapshot, TaskCardState, TaskStatus, TaskType, TaskRole, TaskAction, TokenMetrics } from '@relaydock/protocol'
import { attentionReason, providers, resolveBotState } from '@relaydock/protocol'

export const providerNames: Record<AgentProvider, string> = {
  claude: 'Claude Code', opencode: 'OpenCode', codex: 'Codex', antigravity: 'Antigravity', ollama: 'Local Ollama', mock: 'Mock'
}
export function enabledProviders(resources: ResourceSnapshot) {
  return providers.filter(provider => resources.enabled[provider])
}

export function canControl(task: TaskCardState, resources: ResourceSnapshot) {
  return task.executor === 'mock' ? resources.mode === 'demo'
    : resources.mode === 'real' && Object.hasOwn(resources.enabled, task.executor)
}

export const typeNames: Record<TaskType, MessageKey> = {
  coding: 'coding', streaming_doc: 'documentation', building: 'build',
  review: 'review', audit: 'audit', general: 'general'
}
export const statusNames: Record<TaskStatus, MessageKey> = {
  queued: 'queued', completed: 'completed', running: 'running', streaming: 'streaming',
  building: 'building', needs_review: 'reviewNeeded', failed: 'failed', stopped: 'stopped'
}
export const roleNames: Record<TaskRole, MessageKey> = {
  research: 'research', formalizer: 'formalize', executor: 'execute', perf: 'performance', lander: 'acceptance', verifier: 'verifier'
}

export const actionNames: Record<TaskAction, MessageKey> = {
  pause: 'pause', resume: 'resume', stop: 'stop', approve: 'approve', reject: 'reject'
}

export const botKey = (task: TaskCardState) => resolveBotState(task.taskType, task.status)
export const taskLabel = (task: TaskCardState, t: Translate) => task.paused ? t('paused') :
  task.queuePosition ? t('queuedPosition', { position: task.queuePosition }) : t(statusNames[task.status])

export function DemoQuota({ used, limit }: { used: number; limit: number }) {
  const { fmt } = useI18n()
  const percent = 100 * used / limit
  return <div className="demo-quota">
    <div className="row justify-between">
      <small>{fmt.number(used)} / {fmt.number(limit)}</small>
      <b>{Math.round(percent)}%</b>
    </div>
    <Progress percent={percent} color="var(--sky)"/>
  </div>
}

export function MetricSummary({ metrics }: { metrics: TokenMetrics }) {
  const { t, fmt } = useI18n()
  return <>
    {metrics.tok_per_sec !== undefined && <span title={t('lastRate')}>{fmt.number(metrics.tok_per_sec)} Token/s</span>}
    {metrics.input_tokens !== undefined && <span>{t('input')} {fmt.number(metrics.input_tokens)}</span>}
    {metrics.output_tokens !== undefined && <span>{t('output')} {fmt.number(metrics.output_tokens)}</span>}
  </>
}

export function ProviderIcon({ provider }: { provider: AgentProvider }) {
  if (provider === 'mock') return <Box size={17} color="var(--muted)" />
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    {provider === 'claude' && <g stroke="#ec9266" strokeWidth="2.5" strokeLinecap="round">
      {Array.from({ length: 12 }, (_, i) =>
        <path key={i} d={i % 2 ? 'M12 12V3.5' : 'M12 12V1.5'} transform={`rotate(${i * 30} 12 12)`} />)}
    </g>}
    {provider === 'opencode' && <path fill="#d4c2ff" fillRule="evenodd" d="M3 2H21V22H3ZM8 7V17H16V7Z"/>}
    {provider === 'codex' && <g stroke="#7db7ff" strokeWidth="2.1" strokeLinejoin="round" strokeLinecap="round">
      <path d="m12 2 9 5v10l-9 5-9-5V7Z"/><path d="m8 9 3 3-3 3m5 0h3"/>
    </g>}
    {provider === 'antigravity' && <path stroke="#89d6cd" strokeWidth="2.4" strokeLinecap="round"
      d="M3 19C8 19 8 5 12 5S16 19 21 19M9 15Q12 12 15 15"/>}
    {provider === 'ollama' && <g stroke="#d3d7e1" strokeWidth="1.7" strokeLinecap="round">
      <path d="M6 10Q2 0 6 2L10 8H14L18 2Q22 0 18 10Q23 20 12 22Q1 20 6 10Z"/>
      <path d="M9 13h.2m5.6 0h.2M10 18q2-4 4 0"/>
    </g>}
  </svg>
}

export function Status({ task }: { task: TaskCardState }) {
  const { t } = useI18n()
  const reason = attentionReason(task)
  const warning = reason === 'suspected_stuck' ? t('stuck') : reason === 'interrupted' ? t('interrupted') : undefined
  return <span className="badge" data-bot={botKey(task)} data-warning={warning ? reason : undefined}
    title={warning && taskLabel(task, t)}><i className="dot"/>{warning ?? taskLabel(task, t)}</span>
}

export function warnAboutTurns(task: TaskCardState) {
  return task.provider === 'codex' && task.observedTurns >= 65
}

export function ObservedTurns({ task }: { task: TaskCardState }) {
  const { t, fmt } = useI18n()
  const warning = warnAboutTurns(task)
  const explanation = task.executor === 'mock' ? t('demoTurnsHint') : t('turnsHint')
  return <small className="turn-count" data-warning={warning || undefined}
    title={warning ? explanation + t('turnThreshold') : explanation}>
    {warning && '⚠ '}{task.executor === 'mock' ? t('simulated') : t('observed')} {fmt.turns(task.observedTurns)}
  </small>
}

export function Progress({ percent, color }: { percent: number; color?: string }) {
  return <div className="meter" aria-hidden="true">
    <div style={{ width: Math.min(100, Math.max(0, percent)) + '%', background: color }}/>
  </div>
}

export function Select<T extends string>({ label, value, options, onChange, children, style }: {
  label: string; value: T; options: readonly T[]; onChange: (key: T) => void
  children: (key: T) => string; style?: CSSProperties
}) {
  return <label className="select" style={style}>
    <select aria-label={label} value={value} onChange={e => onChange(e.target.value as T)}>
      {options.map(key => <option key={key} value={key}>{children(key)}</option>)}
    </select>
    <ChevronDown size={13}/>
  </label>
}

export function Panel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={'panel ' + className}>{children}</section>
}

export function useCommand() {
  const { t, errorText } = useI18n()
  const [busy, setBusy] = useState(false)
  const [result, setMessage] = useState<MessageKey | Error | ''>('')
  const message = result instanceof Error ? errorText(result) : result && t(result)
  async function run(operation: () => Promise<MessageKey | ''>) {
    if (busy) return
    setBusy(true)
    setMessage('')
    try { setMessage(await operation()) }
    catch (error) { setMessage(error instanceof Error ? error : 'operationFailed') }
    finally { setBusy(false) }
  }
  return { busy, message, run }
}

export function duration(from: string | undefined, to: string) {
  if (!from) return '—'
  const seconds = Math.max(0, Math.floor((Date.parse(to) - Date.parse(from)) / 1000))
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':')
}

export function elapsed(task: TaskCardState, now: string) {
  return duration(task.createdAt, ['completed', 'stopped', 'failed'].includes(task.status) ? task.updatedAt : now)
}

export function StepProgress({ task }: { task: TaskCardState }) {
  const { t, fmt, stepOf } = useI18n()
  // The CLI discovers steps as it runs and cannot predict a total.
  if (task.executor !== 'mock') return task.stepCurrent > 0 && <div className="step">
    {t('step')} {fmt.number(task.stepCurrent)}{task.stepLabel && ' · ' + stepOf(task)}
  </div>
  const percent = Math.round(100 * task.stepCurrent / task.stepTotal)
  return <div className="step">
    <div className="row justify-between gap-2">
      <span>{t('step')} {fmt.number(task.stepCurrent)}/{fmt.number(task.stepTotal)}{task.stepLabel && ' · ' + stepOf(task)}</span>
      <b>{percent}%</b>
    </div>
    <Progress percent={percent}/>
  </div>
}
