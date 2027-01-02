import { useI18n } from './i18n'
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

function executorLabel(executor: string) {
  return providerNames[executor as keyof typeof providerNames] ?? executor
}

function HealthMeta({ health }: { health?: ExecutorHealth }) {
  const { t, fmt } = useI18n()
  if (!health) return <span className="quota-health muted">{t('healthUnavailable')}</span>
  return <span className="quota-health">
    {t('activeTasks')} {fmt.number(health.runningTasks)} · {t('waiting')} {fmt.number(health.queuedTasks)} · {t('stuck')} {fmt.number(health.suspectedStuckTasks)}
    <br />{t('lastEvent')} {health.lastEventAt ? fmt.monthTime(health.lastEventAt) : t('noRecords')}
    <br />{t('lastTerminal')} {health.lastTerminal ? `${t(statusNames[health.lastTerminal.status])} · ${fmt.monthTime(health.lastTerminal.at)}` : t('noRecords')}
  </span>
}

function ExecutorCard({ executor, overview, health, window, tasks }: {
  executor: typeof quotaExecutors[number]
  overview: Overview
  health?: ExecutorHealth
  window: QuotaWindow
  tasks: QuotaTask[]
}) {
  const { t, fmt } = useI18n()
  const quota = overview.resources.providerQuotas[executor]
  const demoLimit = overview.resources.mode === 'demo' && quota?.demoLimitTokens
  const windowTasks = tasksInWindow(tasks, window, overview.resources.ts, executor)
  const usage = aggregateDailyUsage(tasks, window, overview.resources.ts, executor)
  const input = usage.reduce((sum, day) => sum + day.input, 0)
  const output = usage.reduce((sum, day) => sum + day.output, 0)
  const unreported = usage.reduce((sum, day) => sum + day.unreportedCount, 0)
  const status = health ? !health.enabled ? 'disabled' : (health.quota?.online ?? quota?.online) ? 'online' : 'offline'
    : quota ? quota.online ? 'online' : 'offline' : 'statusUnavailable'
  const statusTone = status === 'online' ? 'online' : status === 'offline' ? 'offline' : 'disabled'
  return <Panel className={'quota-executor-card ' + statusTone}>
    <div className="quota-card-head">
      <span className="row gap-2"><ProviderIcon provider={executor}/><b>{executorLabel(executor)}</b><span className="quota-status">{t(status)}</span></span>
      <span className="quota-slots">{t('slotCount')} {quota ? `${fmt.number(quota.activeSlots)}/${fmt.number(overview.resources.global.maxSlots)}` : t('notAvailable')}</span>
    </div>
    {demoLimit && quota ? <>
      <DemoQuota used={quota.usedTokens} limit={demoLimit}/>
      <div className="quota-card-foot"><span>{t('sessionsInWindow', { days: window, count: windowTasks.length })}</span><span>{t('out')} {fmt.tokens(output)} · {t('in')} {fmt.tokens(input)}</span></div>
    </> : <>
      <div className="quota-card-value">
        {quota?.reported ? <><strong title={fmt.number(quota.usedTokens)}>{fmt.tokens(quota.usedTokens)}</strong><small>Token</small><span className="quota-reported-compat">{fmt.number(quota.usedTokens)} {t('tokensReported')}</span></> : <strong className="unreported">{t('unreported')}</strong>}
      </div>
      <div className="quota-card-foot">
        <span>{t('allReported')}</span>
        {quota?.reported ? windowTasks.length ? <span>{t('lastDays', { days: window })} {t('out')} {fmt.optional(output)} · {t('in')} {fmt.optional(input)}{unreported ? t('missingCount', { count: unreported }) : ''}</span> : <span>{t('emptyWindow', { days: window })}</span>
          : <span>{t('unreportedHint')}</span>}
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
  const { t } = useI18n()
  return <div className="quota-filters panel" aria-label={t('usageFilters')}>
    <div className="quota-filter-group">
      <span className="quota-filter-label">{t('executor')}</span>
      {options.map(value => <button key={value} className={executor === value ? 'selected' : ''}
        aria-pressed={executor === value} onClick={() => setExecutor(value)}>{value === 'all' ? t('all') : executorLabel(value)}</button>)}
    </div>
    <div className="quota-filter-group">
      <span className="quota-filter-label">{t('window')}</span>
      {([7, 14, 30] as const).map(value => <button key={value} className={window === value ? 'selected' : ''}
        aria-pressed={window === value} onClick={() => setWindow(value)}>{t('days', { days: value })}</button>)}
    </div>
  </div>
}

function DaySummary({ day, selectedExecutor, now, window }: { day: DailyUsage; selectedExecutor: QuotaExecutorFilter; now: string; window: QuotaWindow }) {
  const { t, fmt } = useI18n()
  const totalReported = day.inputReported || day.outputReported
  const executorSummary = selectedExecutor === 'all' ? Object.entries(day.byExecutor)
    .filter(([, item]) => item && (item.input + item.output > 0 || item.unreported > 0))
    .map(([executor, item]) => `${executorLabel(executor)} ${item!.input + item!.output > 0 ? fmt.tokens(item!.input + item!.output) : t('unreported')}`)
    .join(' · ') : ''
  return <div className="quota-day-summary" aria-live="polite">
    <div><b>{day.date === localDateKey(now) ? t('today') : fmt.day(day.date + 'T00:00:00')}</b> · {t('totalTasks', { count: day.tasks })} {day.unreportedCount > 0 && <span className="missing-badge">{fmt.number(day.unreportedCount)} {t('missingReports')}</span>}</div>
    <div>{t('totalReported')} {totalReported ? fmt.tokens(day.input + day.output) : t('unreported')} · {t('output')} {fmt.optional(day.outputReported ? day.output : undefined)} · {t('input')} {fmt.optional(day.inputReported ? day.input : undefined)}</div>
    {executorSummary && <div>{executorSummary}</div>}
    {day.partialCount > 0 && <small>{t('partial')} {t('inputLabel')}</small>}
    {!day.tasks && <small>{t('noDayTasks', { days: window })}</small>}
  </div>
}

function Trend({ tasks, now, executor, window, metric, setMetric }: {
  tasks: QuotaTask[]; now: string; executor: QuotaExecutorFilter; window: QuotaWindow; metric: QuotaMetric; setMetric: (value: QuotaMetric) => void
}) {
  const { t, fmt } = useI18n()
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
    <div className="quota-section-head"><div><h2>{t('dailyTrend')}</h2><small>{t('trendLabel')}</small></div><div className="quota-toggle" role="group" aria-label={t('trendMetric')}>
      <button className={metric === 'total' ? 'selected' : ''} onClick={() => setMetric('total')}>{t('totalReported')}</button>
      <button className={metric === 'output' ? 'selected' : ''} onClick={() => setMetric('output')}>{t('outputOnly')}</button>
    </div></div>
    <div className="quota-legend"><span><i className="legend-output"/>{t('output')}</span><span><i className="legend-input"/>{t('cachedInput')}</span><span className="quota-average">{t('average', { days: window })} {total ? fmt.tokens(total / window) : t('unreported')}</span></div>
    <div className={'quota-chart-scroll window-' + window} ref={scrollRef}>
      <div className="quota-chart" style={{ '--quota-days': days.length } as React.CSSProperties}>
        <div className="quota-average-line" style={{ bottom: `${Math.min(100, total / window / max * 100)}%` }}><span>{t('average', { days: window })}</span></div>
        {days.map(day => {
          const totalValue = day.input + day.output
          const value = metric === 'total' ? totalValue : day.output
          const outputHeight = totalValue ? day.output / max * 100 : 0
          const inputHeight = totalValue ? day.input / max * 100 : 0
          const missing = day.tasks > 0 && !day.inputReported && !day.outputReported
          return <button key={day.date} className={'quota-bar-column' + (day.date === selectedDate ? ' selected' : '')}
            aria-label={fmt.day(day.date + 'T00:00:00') + ' ' + t('taskCount', { count: day.tasks })} aria-pressed={day.date === selectedDate} onClick={() => setSelectedDate(day.date)}>
            <span className="quota-bar-area">
              {value > 0 && <><i className="quota-bar-input" style={{ height: `${inputHeight}%` }}/><i className="quota-bar-output" style={{ height: `${outputHeight}%` }}/></>}
              {missing && <i className="quota-bar-missing"/>}
            </span><small>{day.date === localDateKey(now) ? t('today') : fmt.day(day.date + 'T00:00:00')}</small>
          </button>
        })}
      </div>
    </div>
    {selected && <DaySummary day={selected} selectedExecutor={executor} now={now} window={window}/>}
    <div className="quota-trend-empty muted">{!days.some(day => day.tasks) ? t('noWindowTasks', { days: window }) : days.every(day => !day.inputReported && !day.outputReported) ? t('noneReported', { days: window, count: days.reduce((sum, day) => sum + day.tasks, 0) }) : ''}</div>
  </Panel>
}

function Composition({ tasks, now, executor, window, share }: {
  tasks: QuotaTask[]; now: string; executor: QuotaExecutorFilter; window: QuotaWindow; share: ReturnType<typeof inputShare>
}) {
  const { t, fmt } = useI18n()
  const [mode, setMode] = useState<'source' | 'model' | 'ratio'>('source')
  const buckets = mode === 'ratio' ? [] : compositionBuckets(tasks, window, now, executor, mode, t)
  const total = buckets.reduce((sum, bucket) => sum + bucket.total, 0)
  return <Panel className="quota-composition">
    <div className="quota-section-head"><div><h2>{t('composition')}</h2><small>{t('inputLabel')} · {t('outputLabel')}</small></div></div>
    <div className="quota-tabs" role="tablist">
      <button role="tab" aria-selected={mode === 'source'} className={mode === 'source' ? 'selected' : ''} onClick={() => setMode('source')}>{t('bySource')}</button>
      <button role="tab" aria-selected={mode === 'model'} className={mode === 'model' ? 'selected' : ''} onClick={() => setMode('model')}>{t('byModel')}</button>
      <button role="tab" aria-selected={mode === 'ratio'} className={mode === 'ratio' ? 'selected' : ''} onClick={() => setMode('ratio')}>{t('ratio')}</button>
    </div>
    {mode === 'ratio' ? <div className="quota-ratio">
      {share ? <>
        <div className="quota-ratio-track"><i className="quota-bar-output" style={{ width: `${(1 - share.ratio) * 100}%` }}/><i className="quota-bar-input" style={{ width: `${share.ratio * 100}%` }}/></div>
        <div className="row justify-between"><span>{t('output')} {fmt.tokens(share.output)} ({fmt.percent(1 - share.ratio)})</span><span>{t('input')} {fmt.tokens(share.input)} ({fmt.percent(share.ratio)})</span></div>
      </> : t('noRatio')}
    </div> : !total ? <p className="quota-no-data">{t('noBreakdown')}</p> : <div className="quota-buckets">{buckets.map(bucket => <CompositionRow key={bucket.label} bucket={bucket} total={total}/>)}</div>}
  </Panel>
}

function CompositionRow({ bucket, total }: { bucket: CompositionBucket; total: number }) {
  const { t, fmt } = useI18n()
  return <div className="quota-bucket"><div className="row justify-between gap-2"><span className="truncate">{bucket.label}</span><small>{fmt.tokens(bucket.total)} · {t('bucketCount', { count: bucket.tasks })}</small></div><div className="quota-bucket-track"><div style={{ width: `${bucket.total / total * 100}%` }}/></div></div>
}

function TopTasks({ tasks, now, executor, window, metric }: { tasks: QuotaTask[]; now: string; executor: QuotaExecutorFilter; window: QuotaWindow; metric: QuotaMetric }) {
  const { t, fmt } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const ranked = rankedQuotaTasks(tasks, window, now, executor, metric)
  const visible = ranked.slice(0, expanded ? 30 : 10)
  const allFiltered = tasksInWindow(tasks, window, now, executor, true)
  const missing = unreportedTaskCount(tasks, window, now, executor)
  return <Panel className="quota-top">
    <div className="quota-section-head"><div><h2>{t('topTasks')}</h2><small>{t('privacyHint')}</small></div></div>
    {!visible.length ? <p className="quota-no-data">{t('noTopTasks')}</p> : <div className="quota-task-list">{visible.map(task => {
      const total = tokenTotal(task)
      const input = task.metrics.input_tokens
      const output = task.metrics.output_tokens
      return <Link key={task.id} to={'/tasks/' + encodeURIComponent(task.id)} className="quota-task-row">
        <div className="quota-task-primary"><code>{shortTaskId(task.id)}</code><span className="quota-chip">{executorLabel(quotaProvider(task))}</span><span className="quota-chip">{task.source || t('unknownSource')}</span>{task.parentTaskId && <span className="quota-child">↳ {t('child')}</span>}<strong>{metric === 'output' ? fmt.optional(output) : fmt.optional(total)}</strong><ArrowRight size={14}/></div>
        <div className="quota-task-secondary"><span>{modelLabel(task, t)}</span><span>{t(statusNames[task.status])}</span><span className={task.observedTurns >= 10 ? 'turn-warning' : ''}>{fmt.turns(task.observedTurns)}</span><span>{task.createdAt ? fmt.monthTime(task.createdAt) : t('unknownTime')}</span><span>{t('out')} {fmt.optional(output)} / {t('in')} {fmt.optional(input)}</span></div>
      </Link>
    })}</div>}
    {missing > 0 && <p className="quota-missing-note">{t('hiddenTasks', { count: missing })}</p>}
    {ranked.length > 10 && !expanded && <button className="quota-expand" onClick={() => setExpanded(true)}>{t('showThirty')}</button>}
    {expanded && allFiltered.length > 30 && <p className="quota-missing-note">{t('taskListHint')}</p>}
  </Panel>
}

function ExecutorCards({ overview, health, window, tasks }: { overview: Overview; health: ExecutorHealth[]; window: QuotaWindow; tasks: QuotaTask[] }) {
  const { t } = useI18n()
  const configured = quotaExecutors.filter(executor => overview.resources.providerQuotas[executor] || health.some(row => row.provider === executor))
  if (!configured.length) return <Panel className="quota-executors-empty"><p>{t('noExecutors')}</p></Panel>
  return <div className="quota-executor-grid quota-grid">{configured.map(executor => <ExecutorCard key={executor} executor={executor} overview={overview} health={health.find(row => row.provider === executor)} window={window} tasks={tasks}/>)}</div>
}

export function Quotas({ overview }: { overview: Overview }) {
  const { t, fmt } = useI18n()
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
      <div><p className="eyebrow">RELAYDOCK / {demo ? t('demo') : t('monitor')}</p>
        {demo ? <><h1>{t('demoLoad')}</h1><p>{t('usageDemoHint')}</p></> :
          <><h1>{t('reportedLoad')}</h1><p>{t('reportedHint')}</p></>}
      </div>
      <span className="quota-updated"><Clock3 size={14}/> {t('snapshot')} {fmt.monthTime(overview.resources.ts)}</span>
    </header>
    <ExecutorCards overview={overview} health={health} window={window} tasks={tasks}/>
    <FilterBar executor={effectiveExecutor} window={window} setExecutor={setExecutor} setWindow={setWindow} options={filterOptions}/>
    <Panel className="quota-method-strip">
      <Info size={16}/>
      <div>
        <strong aria-live="polite">{t('inputShare')} {share ? fmt.percent(share.ratio) : t('notAvailable')}</strong>
        {demo ? <small>{t('demoFormula')}</small> : <>
          <small>{t('formula')}</small>
          <p>{t('shareHint')}</p>
        </>}
      </div>
    </Panel>
    <div className="quota-analysis-grid"><Trend tasks={tasks} now={overview.resources.ts} executor={effectiveExecutor} window={window} metric={metric} setMetric={setMetric}/><Composition share={share} tasks={tasks} now={overview.resources.ts} executor={effectiveExecutor} window={window}/></div>
    <TopTasks tasks={tasks} now={overview.resources.ts} executor={effectiveExecutor} window={window} metric={metric}/>
    {!demo && <details className="quota-footnote panel"><summary>{t('method')}</summary><div>
      <p>{t('providerHint')}</p>
      <p>{t('cacheHint')}</p>
      <p>{t('inputLabel')}</p>
      <p>{t('outputLabel')}</p>
      <p>{t('totalHint')}</p>
    </div></details>}
  </div>
}
