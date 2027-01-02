import { useI18n } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Link } from 'react-router'
import { ArrowDownToLine, Search } from 'lucide-react'
import type { LogEntry, TaskCardState } from '@relaydock/protocol'
import { Panel, Select } from './shared'

export function LogList({ logs, tasks }: { logs: LogEntry[]; tasks?: TaskCardState[] }) {
  const { t, fmt, titleOf } = useI18n()
  const parent = useRef<HTMLDivElement>(null)
  const [follow, setFollow] = useState(true)
  const rows = useVirtualizer({
    count: logs.length, getScrollElement: () => parent.current,
    estimateSize: () => 38, overscan: 6, getItemKey: index => logs[index]!.id
  })
  const last = logs.at(-1)?.id
  useEffect(() => {
    if (last && follow) rows.scrollToIndex(logs.length - 1, { align: 'end' })
  }, [last, follow, rows, logs.length])

  const names = new Map(tasks?.map(task => [task.id, titleOf(task)]))
  return <>
    <div className="row justify-between mb-3 gap-2">
      <small>{t('logCount', { count: logs.length })}</small>
      <button aria-pressed={follow} onClick={() => setFollow(!follow)}>
        <ArrowDownToLine size={14}/>{follow ? t('following') : t('followLogs')}
      </button>
    </div>
    <div className="log-viewport" ref={parent} onWheel={e => { if (e.deltaY < 0) setFollow(false) }}
      onTouchMove={() => setFollow(false)} tabIndex={0} aria-label={t('liveLogs')}>
      {!logs.length && <p className="empty">{t('noMatchingLogs')}</p>}
      <div style={{ height: rows.getTotalSize(), position: 'relative' }}>
        {rows.getVirtualItems().map(row => {
          const log = logs[row.index]!
          return <div className="log-row" key={row.key} data-index={row.index} ref={rows.measureElement}
            style={{ transform: `translateY(${row.start}px)` }}>
            <time>{fmt.time(log.ts)}</time>
            {tasks && <Link to={'/tasks/' + log.taskId}>{names.get(log.taskId) ?? log.taskId}</Link>}
            <span className={log.stream}>{log.line}</span>
          </div>
        })}
      </div>
    </div>
  </>
}

export function Logs({ logs, tasks }: { logs: LogEntry[]; tasks: TaskCardState[] }) {
  const { t, titleOf } = useI18n()
  const [query, setQuery] = useState('')
  const [task, setTask] = useState('')
  const [stream, setStream] = useState<LogEntry['stream'] | 'all'>('all')
  const search = query.toLowerCase().trim()
  const filtered = logs.filter(log => (!task || task === log.taskId) &&
    (stream === 'all' || log.stream === stream) && log.line.toLowerCase().includes(search))
  return <Panel className="global-logs">
    <div className="toolbar">
      <label className="field row gap-2 grow"><Search size={15}/><input type="search" placeholder={t('searchLogs')} aria-label={t('searchLogs')}
        value={query} onChange={e => setQuery(e.target.value)}/></label>
      <Select label={t('filterTask')} value={task} options={['', ...tasks.map(t => t.id)]} onChange={setTask}>
        {key => {
          const item = tasks.find(t => t.id === key)
          return item ? titleOf(item) : t('allTasks')
        }}
      </Select>
      <Select label={t('stream')} value={stream} options={['all', 'stdout', 'stderr']} onChange={setStream}>
        {key => key === 'all' ? t('allStreams') : key === 'stdout' ? t('stdout') : t('stderr')}
      </Select>
    </div>
    <LogList logs={filtered} tasks={tasks}/>
  </Panel>
}
