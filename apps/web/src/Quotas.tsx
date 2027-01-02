import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Clock3, Info } from 'lucide-react'
import { Link } from 'react-router'
import type { ExecutorHealth, Overview } from '@relaydock/protocol'
import { modelLabel } from './model'
import { api } from './feed'
import { DemoQuota, Panel, ProviderIcon, providerNames, statusNames } from './shared'
import {
  aggregateDailyUsage, compositionBuckets, inputShare, localDateKey, quotaExecutors, quotaProvider, rankedQuotaTasks, shortTaskId,
  tasksInWindow, tokenTotal, type CompositionBucket, type DailyUsage, type QuotaExecutorFilter,
  type QuotaMetric, type QuotaTask, type QuotaWindow, unreportedTaskCount
} from './quotas'

const inputLabel = '输入 tokens（含重复缓存上下文，≠ 实际计费量）'
const outputLabel = '输出 tokens（生成量，更能反映实际产出）'
const trendLabel = '按任务创建时间所在本地日期汇总，跨天长任务整体归入创建日；仅涵盖当前可查任务，不含已清理归档差额'
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 })
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 })

function formatTokens(value: number) {
  return value >= 100_000 ? compact.format(value) : value.toLocaleString()
}

function formatOptional(value: number | undefined) {
  return value === undefined ? '未上报' : formatTokens(value)
}

function executorLabel(executor: string) {
  return providerNames[executor as keyof typeof providerNames] ?? executor
}

function dateLabel(date: string, now: string) {
  const today = localDateKey(now)
  if (date === today) return '今'
  return date.slice(5)
}

function timeLabel(value: string | undefined) {
  if (!value) return '时间未记录'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return '时间未记录'
  return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}

function HealthMeta({ health }: { health?: ExecutorHealth }) {
  if (!health) return <span className="quota-health muted">实时健康暂不可用</span>
  return <span className="quota-health">
    运行 {health.runningTasks} · 排队 {health.queuedTasks} · 疑似卡住 {health.suspectedStuckTasks}
    <br />最近事件 · {health.lastEventAt ? timeLabel(health.lastEventAt) : '暂无记录'}
    <br />最近终态 · {health.lastTerminal ? `${statusNames[health.lastTerminal.status]} · ${timeLabel(health.lastTerminal.at)}` : '暂无记录'}
  </span>
}

function ExecutorCard({ executor, overview, health, window, tasks }: {
  executor: typeof quotaExecutors[number]
  overview: Overview
  health?: ExecutorHealth
  window: QuotaWindow
  tasks: QuotaTask[]
}) {
  const quota = overview.resources.providerQuotas[executor]
  const demoLimit = overview.resources.mode === 'demo' && quota?.demoLimitTokens
  const windowTasks = tasksInWindow(tasks, window, overview.resources.ts, executor)
  const usage = aggregateDailyUsage(tasks, window, overview.resources.ts, executor)
  const input = usage.reduce((sum, day) => sum + day.input, 0)
  const output = usage.reduce((sum, day) => sum + day.output, 0)
  const unreported = usage.reduce((sum, day) => sum + day.unreportedCount, 0)
  const status = health ? !health.enabled ? '已停用' : (health.quota?.online ?? quota?.online) ? '在线' : '离线'
    : quota ? quota.online ? '在线' : '离线' : '状态暂不可用'
  const statusTone = status === '在线' ? 'online' : status === '离线' ? 'offline' : 'disabled'
  return <Panel className={'quota-executor-card ' + statusTone}>
    <div className="quota-card-head">
      <span className="row gap-2"><ProviderIcon provider={executor}/><b>{executorLabel(executor)}</b><span className="quota-status">{status}</span></span>
      <span className="quota-slots">槽位 {quota ? `${quota.activeSlots}/${overview.resources.global.maxSlots}` : '暂不可用'}</span>
    </div>
    {demoLimit && quota ? <>
      <DemoQuota used={quota.usedTokens} limit={demoLimit}/>
      <div className="quota-card-foot"><span>近{window}天 · {windowTasks.length} 个会话</span><span>出 {formatTokens(output)} · 入 {formatTokens(input)}</span></div>
    </> : <>
      <div className="quota-card-value">
        {quota?.reported ? <><strong title={quota.usedTokens.toLocaleString()}>{formatTokens(quota.usedTokens)}</strong><small>tokens</small><span className="quota-reported-compat">{quota.usedTokens.toLocaleString()} tokens reported</span></> : <strong className="unreported">未上报</strong>}
      </div>
      <div className="quota-card-foot">
        <span>累计已上报（含归档）</span>
        {quota?.reported ? windowTasks.length ? <span>近{window}天 出 {formatOptional(output)} · 入 {formatOptional(input)}{unreported ? `（${unreported} 条未上报）` : ''}</span> : <span>近{window}天无任务</span>
          : <span>该执行器暂不上报用量，不代表零消耗</span>}
      </div>
      <HealthMeta health={health}/>
    </>}
  </Panel>
}

function FilterBar({ executor, window, setExecutor, setWindow, options }: {
  executor: QuotaExecutorFilter
  window: QuotaWindow
  setExecutor: (value: QuotaExecutorFilter) => void
  setWindow: (value: QuotaWindow) => void
  options: readonly (QuotaExecutorFilter)[]
}) {
  return <div className="quota-filters panel" aria-label="用量筛选">
    <div className="quota-filter-group">
      <span className="quota-filter-label">执行器</span>
      {options.map(value => <button key={value} className={executor === value ? 'selected' : ''}
        aria-pressed={executor === value} onClick={() => setExecutor(value)}>{value === 'all' ? '全部' : executorLabel(value)}</button>)}
    </div>
    <div className="quota-filter-group">
      <span className="quota-filter-label">时间窗</span>
      {([7, 14, 30] as const).map(value => <button key={value} className={window === value ? 'selected' : ''}
        aria-pressed={window === value} onClick={() => setWindow(value)}>{value}天</button>)}
    </div>
  </div>
}

function DaySummary({ day, selectedExecutor, now, window }: { day: DailyUsage; selectedExecutor: QuotaExecutorFilter; now: string; window: QuotaWindow }) {
  const totalReported = day.inputReported || day.outputReported
  const executorSummary = selectedExecutor === 'all' ? Object.entries(day.byExecutor)
    .filter(([, item]) => item && (item.input + item.output > 0 || item.unreported > 0))
    .map(([executor, item]) => `${executorLabel(executor)} ${item!.input + item!.output > 0 ? formatTokens(item!.input + item!.output) : '未上报'}`)
    .join(' · ') : ''
  return <div className="quota-day-summary" aria-live="polite">
    <div><b>{dateLabel(day.date, now)}</b> · 共 {day.tasks} 条任务 {day.unreportedCount > 0 && <span className="missing-badge">{day.unreportedCount} 条未上报</span>}</div>
    <div>总上报 {totalReported ? formatTokens(day.input + day.output) : '未上报'} · 输出 {formatOptional(day.outputReported ? day.output : undefined)} · 输入 {formatOptional(day.inputReported ? day.input : undefined)}</div>
    {executorSummary && <div>{executorSummary}</div>}
    {day.partialCount > 0 && <small>部分字段缺失 · {inputLabel}</small>}
    {!day.tasks && <small>近{window}天该日暂无任务记录</small>}
  </div>
}

function Trend({ tasks, now, executor, window, metric, setMetric }: {
  tasks: QuotaTask[]; now: string; executor: QuotaExecutorFilter; window: QuotaWindow; metric: QuotaMetric; setMetric: (value: QuotaMetric) => void
}) {
  const days = aggregateDailyUsage(tasks, window, now, executor)
  const scrollRef = useRef<HTMLDivElement>(null)
  const latest = days.toReversed().find(day => day.tasks > 0)?.date ?? days.at(-1)?.date
  const [selectedDate, setSelectedDate] = useState(latest)
  useEffect(() => setSelectedDate(latest), [latest])
  useEffect(() => {
    if (window === 30 && scrollRef.current) scrollRef.current.scrollLeft = scrollRef.current.scrollWidth
  }, [window])
  const max = Math.max(...days.map(day => metric === 'total' ? day.input + day.output : day.output), 1)
  const total = days.reduce((sum, day) => sum + day.input + day.output, 0)
  const selected = days.find(day => day.date === selectedDate) ?? days.at(-1)!
  return <Panel className="quota-trend">
    <div className="quota-section-head"><div><h2>按天用量趋势</h2><small>{trendLabel}</small></div><div className="quota-toggle" role="group" aria-label="趋势口径">
      <button className={metric === 'total' ? 'selected' : ''} onClick={() => setMetric('total')}>总上报</button>
      <button className={metric === 'output' ? 'selected' : ''} onClick={() => setMetric('output')}>仅输出</button>
    </div></div>
    <div className="quota-legend"><span><i className="legend-output"/>输出</span><span><i className="legend-input"/>输入（含重复上下文）</span><span className="quota-average">{window}日均值 {total ? formatTokens(total / window) : '未上报'}</span></div>
    <div className={'quota-chart-scroll window-' + window} ref={scrollRef}>
      <div className="quota-chart" style={{ '--quota-days': days.length } as React.CSSProperties}>
        <div className="quota-average-line" style={{ bottom: `${Math.min(100, total / window / max * 100)}%` }}><span>{window}日均值</span></div>
        {days.map(day => {
          const totalValue = day.input + day.output
          const value = metric === 'total' ? totalValue : day.output
          const outputHeight = totalValue ? day.output / max * 100 : 0
          const inputHeight = totalValue ? day.input / max * 100 : 0
          const missing = day.tasks > 0 && !day.inputReported && !day.outputReported
          return <button key={day.date} className={'quota-bar-column' + (day.date === selectedDate ? ' selected' : '')}
            aria-label={`${day.date} ${day.tasks} 条任务`} aria-pressed={day.date === selectedDate} onClick={() => setSelectedDate(day.date)}>
            <span className="quota-bar-area">
              {value > 0 && <><i className="quota-bar-input" style={{ height: `${inputHeight}%` }}/><i className="quota-bar-output" style={{ height: `${outputHeight}%` }}/></>}
              {missing && <i className="quota-bar-missing"/>}
            </span><small>{dateLabel(day.date, now)}</small>
          </button>
        })}
      </div>
    </div>
    {selected && <DaySummary day={selected} selectedExecutor={executor} now={now} window={window}/>}
    <div className="quota-trend-empty muted">{!days.some(day => day.tasks) ? `近 ${window} 天暂无任务记录` : days.every(day => !day.inputReported && !day.outputReported) ? `近 ${window} 天有 ${days.reduce((sum, day) => sum + day.tasks, 0)} 条任务，均未上报用量` : ''}</div>
  </Panel>
}

function Composition({ tasks, now, executor, window, share }: {
  tasks: QuotaTask[]; now: string; executor: QuotaExecutorFilter; window: QuotaWindow; share: ReturnType<typeof inputShare>
}) {
  const [mode, setMode] = useState<'source' | 'model' | 'ratio'>('source')
  const buckets = mode === 'ratio' ? [] : compositionBuckets(tasks, window, now, executor, mode)
  const total = buckets.reduce((sum, bucket) => sum + bucket.total, 0)
  return <Panel className="quota-composition">
    <div className="quota-section-head"><div><h2>消耗构成</h2><small>{inputLabel} · {outputLabel}</small></div></div>
    <div className="quota-tabs" role="tablist">
      <button role="tab" aria-selected={mode === 'source'} className={mode === 'source' ? 'selected' : ''} onClick={() => setMode('source')}>按来源</button>
      <button role="tab" aria-selected={mode === 'model'} className={mode === 'model' ? 'selected' : ''} onClick={() => setMode('model')}>按模型</button>
      <button role="tab" aria-selected={mode === 'ratio'} className={mode === 'ratio' ? 'selected' : ''} onClick={() => setMode('ratio')}>出/入比</button>
    </div>
    {mode === 'ratio' ? <div className="quota-ratio">
      {share ? <>
        <div className="quota-ratio-track"><i className="quota-bar-output" style={{ width: `${(1 - share.ratio) * 100}%` }}/><i className="quota-bar-input" style={{ width: `${share.ratio * 100}%` }}/></div>
        <div className="row justify-between"><span>输出 {formatTokens(share.output)} ({percent.format(1 - share.ratio)})</span><span>输入 {formatTokens(share.input)} ({percent.format(share.ratio)})</span></div>
      </> : '暂无可计算占比的完整用量'}
    </div> : !total ? <p className="quota-no-data">当前筛选无已上报用量，无法统计构成</p> : <div className="quota-buckets">{buckets.map(bucket => <CompositionRow key={bucket.label} bucket={bucket} total={total}/>)}</div>}
  </Panel>
}

function CompositionRow({ bucket, total }: { bucket: CompositionBucket; total: number }) {
  return <div className="quota-bucket"><div className="row justify-between gap-2"><span className="truncate">{bucket.label}</span><small>{formatTokens(bucket.total)} · {bucket.tasks} 条</small></div><div className="quota-bucket-track"><div style={{ width: `${bucket.total / total * 100}%` }}/></div></div>
}

function TopTasks({ tasks, now, executor, window, metric }: { tasks: QuotaTask[]; now: string; executor: QuotaExecutorFilter; window: QuotaWindow; metric: QuotaMetric }) {
  const [expanded, setExpanded] = useState(false)
  const ranked = rankedQuotaTasks(tasks, window, now, executor, metric)
  const visible = ranked.slice(0, expanded ? 30 : 10)
  const allFiltered = tasksInWindow(tasks, window, now, executor, true)
  const missing = unreportedTaskCount(tasks, window, now, executor)
  return <Panel className="quota-top">
    <div className="quota-section-head"><div><h2>高消耗任务 Top 10</h2><small>默认隐藏任务标题；点选条目进入任务详情查看内容</small></div></div>
    {!visible.length ? <p className="quota-no-data">当前筛选暂无带用量的任务</p> : <div className="quota-task-list">{visible.map(task => {
      const total = tokenTotal(task)
      const input = task.metrics.input_tokens
      const output = task.metrics.output_tokens
      return <Link key={task.id} to={'/tasks/' + encodeURIComponent(task.id)} className="quota-task-row">
        <div className="quota-task-primary"><code>{shortTaskId(task.id)}</code><span className="quota-chip">{executorLabel(quotaProvider(task))}</span><span className="quota-chip">{task.source || '未记录来源'}</span>{task.parentTaskId && <span className="quota-child">↳ 子任务</span>}<strong>{metric === 'output' ? formatOptional(output) : formatOptional(total)}</strong><ArrowRight size={14}/></div>
        <div className="quota-task-secondary"><span>{modelLabel(task)}</span><span>{statusNames[task.status]}</span><span className={task.observedTurns >= 10 ? 'turn-warning' : ''}>{task.observedTurns} 轮</span><span>{timeLabel(task.createdAt)}</span><span>出 {formatOptional(output)} / 入 {formatOptional(input)}</span></div>
      </Link>
    })}</div>}
    {missing > 0 && <p className="quota-missing-note">已隐藏当前筛选内 {missing} 条未上报用量的任务</p>}
    {ranked.length > 10 && !expanded && <button className="quota-expand" onClick={() => setExpanded(true)}>展开再看 20 条（Top 30）</button>}
    {expanded && allFiltered.length > 30 && <p className="quota-missing-note">完整任务列表请前往任务页</p>}
  </Panel>
}

function ExecutorCards({ overview, health, window, tasks }: { overview: Overview; health: ExecutorHealth[]; window: QuotaWindow; tasks: QuotaTask[] }) {
  const configured = quotaExecutors.filter(executor => overview.resources.providerQuotas[executor] || health.some(row => row.provider === executor))
  if (!configured.length) return <Panel className="quota-executors-empty"><p>暂无执行器配置 · No CLI usage available.</p></Panel>
  return <div className="quota-executor-grid quota-grid">{configured.map(executor => <ExecutorCard key={executor} executor={executor} overview={overview} health={health.find(row => row.provider === executor)} window={window} tasks={tasks}/>)}</div>
}

export function Quotas({ overview }: { overview: Overview }) {
  const [health, setHealth] = useState<ExecutorHealth[]>([])
  const [executor, setExecutor] = useState<QuotaExecutorFilter>('all')
  const [window, setWindow] = useState<QuotaWindow>(7)
  const [metric, setMetric] = useState<QuotaMetric>('total')
  const demo = overview.resources.mode === 'demo'
  const tasks = useMemo(() => overview.tasks.filter(task => (task.executor === 'mock') === demo), [overview.tasks, demo])
  const configured = quotaExecutors.filter(item => overview.resources.providerQuotas[item] || tasks.some(task => quotaProvider(task) === item))
  const filterOptions = ['all', ...configured] as QuotaExecutorFilter[]
  const effectiveExecutor = filterOptions.includes(executor) ? executor : 'all'
  const share = inputShare(tasks, window, overview.resources.ts, effectiveExecutor)
  const healthKey = `${overview.resources.ts}:${JSON.stringify(overview.resources.enabled)}:${overview.resources.visibilityRevision ?? ''}`
  useEffect(() => {
    if (demo) return
    const controller = new AbortController()
    void api.health(controller.signal).then(rows => { if (!controller.signal.aborted) setHealth(rows) }, () => {
      if (!controller.signal.aborted) setHealth([])
    })
    return () => controller.abort()
  }, [healthKey, demo])
  return <div className={demo ? 'quotas-page demo-quotas' : 'quotas-page'}>
    <header className="quota-header">
      <div><p className="eyebrow">RELAYDOCK / {demo ? 'DEMO' : 'OBSERVABILITY'}</p>
        {demo ? <><h1>模拟配额与负载</h1><p>Demo · 配额条含模拟历史用量 (tokens)，下方分析仅含当前可见的模拟会话。所有数值均为演示数据。</p></> :
          <><h1>已上报用量与负载</h1><p>仅统计本地已上报用量，不含上游剩余额度、重置时间或费用</p></>}
      </div>
      <span className="quota-updated"><Clock3 size={14}/> 数据快照 · {timeLabel(overview.resources.ts)}</span>
    </header>
    <ExecutorCards overview={overview} health={health} window={window} tasks={tasks}/>
    <FilterBar executor={effectiveExecutor} window={window} setExecutor={setExecutor} setWindow={setWindow} options={filterOptions}/>
    <Panel className="quota-method-strip">
      <Info size={16}/>
      <div>
        <strong aria-live="polite">输入占比 {share ? percent.format(share.ratio) : '暂不可用'}</strong>
        {demo ? <small>模拟会话 · 输入 ÷（输入 + 输出）</small> : <>
          <small>输入 ÷（输入 + 输出） · 仅计两项均已上报的任务</small>
          <p>输入含重复上下文重读，占比高说明泄漏在重读。请结合任务内容核对，此占比不代表费用。</p>
        </>}
      </div>
    </Panel>
    <div className="quota-analysis-grid"><Trend tasks={tasks} now={overview.resources.ts} executor={effectiveExecutor} window={window} metric={metric} setMetric={setMetric}/><Composition share={share} tasks={tasks} now={overview.resources.ts} executor={effectiveExecutor} window={window}/></div>
    <TopTasks tasks={tasks} now={overview.resources.ts} executor={effectiveExecutor} window={window} metric={metric}/>
    {!demo && <details className="quota-footnote panel"><summary>口径与数据缺失说明 ›</summary><div>
      <p>上游额度与费用：各执行器上游未提供配额上限、剩余量、重置时间及单价接口，本页不做估算或模拟进度条。</p>
      <p>重复上下文说明：reported input 包含多轮对话中重复送入的缓存上下文，数值通常远高于实际计费量。</p>
      <p>{inputLabel}</p>
      <p>{outputLabel}</p>
      <p>总量与明细差异：执行器卡片「累计已上报」包含归档任务；下方趋势、构成与排行仅统计当前接口可查的任务记录。</p>
    </div></details>}
  </div>
}
