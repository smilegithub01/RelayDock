import { useEffect, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Link } from 'react-router'
import { ArrowDownToLine, Search } from 'lucide-react'
import type { LogEntry, TaskCardState } from '@relaydock/protocol'
import { Panel, Select, time } from './shared'

export function LogList({ logs, tasks }: { logs: LogEntry[]; tasks?: TaskCardState[] }) {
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

  const names = new Map(tasks?.map(task => [task.id, task.title]))
  return <>
    <div className="row justify-between mb-3 gap-2">
      <small>{logs.length.toLocaleString()} 条日志</small>
      <button aria-pressed={follow} onClick={() => setFollow(!follow)}>
        <ArrowDownToLine size={14}/>{follow ? '跟随中' : '跟随最新日志'}
      </button>
    </div>
    <div className="log-viewport" ref={parent} onWheel={e => { if (e.deltaY < 0) setFollow(false) }}
      onTouchMove={() => setFollow(false)} tabIndex={0} aria-label="实时日志">
      {!logs.length && <p className="empty">暂无匹配的日志。</p>}
      <div style={{ height: rows.getTotalSize(), position: 'relative' }}>
        {rows.getVirtualItems().map(row => {
          const log = logs[row.index]!
          return <div className="log-row" key={row.key} data-index={row.index} ref={rows.measureElement}
            style={{ transform: `translateY(${row.start}px)` }}>
            <time>{time(log.ts)}</time>
            {tasks && <Link to={'/tasks/' + log.taskId}>{names.get(log.taskId) ?? log.taskId}</Link>}
            <span className={log.stream}>{log.line}</span>
          </div>
        })}
      </div>
    </div>
  </>
}

export function Logs({ logs, tasks }: { logs: LogEntry[]; tasks: TaskCardState[] }) {
  const [query, setQuery] = useState('')
  const [task, setTask] = useState('')
  const [stream, setStream] = useState<LogEntry['stream'] | 'all'>('all')
  const search = query.toLowerCase().trim()
  const filtered = logs.filter(log => (!task || task === log.taskId) &&
    (stream === 'all' || log.stream === stream) && log.line.toLowerCase().includes(search))
  return <Panel className="global-logs">
    <div className="toolbar">
      <label className="field row gap-2 grow"><Search size={15}/><input type="search" placeholder="搜索日志" aria-label="搜索日志"
        value={query} onChange={e => setQuery(e.target.value)}/></label>
      <Select label="按任务筛选" value={task} options={['', ...tasks.map(t => t.id)]} onChange={setTask}>
        {key => tasks.find(t => t.id === key)?.title ?? '全部任务'}
      </Select>
      <Select label="输出流" value={stream} options={['all', 'stdout', 'stderr']} onChange={setStream}>
        {key => key === 'all' ? '全部输出流' : key === 'stdout' ? '标准输出' : '标准错误'}
      </Select>
    </div>
    <LogList logs={filtered} tasks={tasks}/>
  </Panel>
}
