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

export const typeNames: Record<TaskType, string> = {
  coding: '编程', streaming_doc: '文档', building: '构建',
  review: '代码审查', audit: '审计', general: '通用'
}
export const statusNames: Record<TaskStatus, string> = {
  queued: '排队中', completed: '已完成', running: '运行中', streaming: '输出中',
  building: '构建中', needs_review: '待审批', failed: '失败', stopped: '已停止'
}
export const roleNames: Record<TaskRole, string> = {
  research: '调研', formalizer: '需求整理', executor: '执行', perf: '性能优化', lander: '验收'
}

export const actionNames: Record<TaskAction, string> = {
  pause: '暂停', resume: '继续', stop: '停止', approve: '接受', reject: '拒绝'
}

export const time = (date: string) => new Date(date).toLocaleTimeString('zh-CN', { hour12: false })
export const botKey = (task: TaskCardState) => resolveBotState(task.taskType, task.status)
export const taskLabel = (task: TaskCardState) => task.paused ? '已暂停' :
  task.queuePosition ? '排队中 · #' + task.queuePosition : statusNames[task.status]

export function DemoQuota({ used, limit }: { used: number; limit: number }) {
  const percent = 100 * used / limit
  return <div className="demo-quota">
    <div className="row justify-between">
      <small>{used.toLocaleString()} / {limit.toLocaleString()}</small>
      <b>{Math.round(percent)}%</b>
    </div>
    <Progress percent={percent} color="var(--sky)"/>
  </div>
}

export function MetricSummary({ metrics }: { metrics: TokenMetrics }) {
  return <>
    {metrics.tok_per_sec !== undefined && <span title="最近一轮的平均输出速率">{metrics.tok_per_sec} Token/s</span>}
    {metrics.input_tokens !== undefined && <span>输入 {metrics.input_tokens.toLocaleString()}</span>}
    {metrics.output_tokens !== undefined && <span>输出 {metrics.output_tokens.toLocaleString()}</span>}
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
  const reason = attentionReason(task)
  const warning = reason === 'suspected_stuck' ? '疑似卡住' : reason === 'interrupted' ? '已中断' : undefined
  return <span className="badge" data-bot={botKey(task)} data-warning={warning ? reason : undefined}
    title={warning && taskLabel(task)}><i className="dot"/>{warning ?? taskLabel(task)}</span>
}

export function warnAboutTurns(task: TaskCardState) {
  return task.provider === 'codex' && task.observedTurns >= 65
}

export function ObservedTurns({ task }: { task: TaskCardState }) {
  const warning = warnAboutTurns(task)
  const explanation = task.executor === 'mock' ? '模拟启动轮数' : 'RelayDock 实测启动轮数，不含导入历史和排队中的追问'
  return <small className="turn-count" data-warning={warning || undefined}
    title={warning ? explanation + '。已达 65 轮提醒水位，建议检查上下文。' : explanation}>
    {warning && '⚠ '}{task.executor === 'mock' ? '模拟' : '实测'} {task.observedTurns} 轮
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
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function run(operation: () => Promise<string>) {
    if (busy) return
    setBusy(true)
    setMessage('')
    try { setMessage(await operation()) }
    catch (error) { setMessage(error instanceof Error ? error.message : '操作失败') }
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
  // The CLI discovers steps as it runs and cannot predict a total.
  if (task.executor !== 'mock') return task.stepCurrent > 0 && <div className="step">
    步骤 {task.stepCurrent}{task.stepLabel && ' · ' + task.stepLabel}
  </div>
  const percent = Math.round(100 * task.stepCurrent / task.stepTotal)
  return <div className="step">
    <div className="row justify-between gap-2">
      <span>步骤 {task.stepCurrent}/{task.stepTotal}{task.stepLabel && ' · ' + task.stepLabel}</span>
      <b>{percent}%</b>
    </div>
    <Progress percent={percent}/>
  </div>
}
