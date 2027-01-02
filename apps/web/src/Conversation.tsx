import { lazy, Suspense, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowDown, ChevronRight, FileDiff, RotateCw } from 'lucide-react'
import { isRunningTask } from '@relaydock/protocol'
import type { ConversationBlock, DiffHunk, TaskDetail, TaskTurn, ToolCallRecord } from '@relaydock/protocol'
import { statusNames, time } from './shared'

const Markdown = lazy(async () => ({ default: (await import('./Markdown')).Markdown }))

export interface Delivery {
  prompt: string
  turn: number
  pending: number
  error?: string
}

export function Bubble({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null)
  const [long, setLong] = useState(text.split('\n').length > 6)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const p = ref.current!
    const check = () => setLong(p.scrollHeight > 144 || text.split('\n').length > 6)
    check()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(check)
    observer.observe(p)
    return () => observer.disconnect()
  }, [text])
  return <div className="bubble">
    <p ref={ref} className={open ? '' : 'clamped'}>{text}</p>
    {long && <button aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起' : '展开全部'}</button>}
  </div>
}

export function Outgoing({ prompt, error, retry }: { prompt: string; error?: string; retry: () => void }) {
  return <div role="status" className={'outgoing' + (error ? ' failed' : '')}>
    <Bubble text={prompt}/>
    {error ? <div>{error} <button onClick={retry}><RotateCw size={12}/>重发</button></div> : '发送中…'}
  </div>
}

type Piece = { kind: 'tools'; tools: ToolCallRecord[] } | { kind: 'reply'; text: string }
export function groupBlocks(blocks: ConversationBlock[], tools: Map<string, ToolCallRecord>) {
  const turns = new Map<number, Piece[]>()
  for (const block of blocks) {
    const items = turns.get(block.turnIndex) ?? []
    turns.set(block.turnIndex, items)
    if (block.kind === 'reply') items.push(block)
    else {
      const tool = tools.get(block.id)
      if (!tool) continue
      const last = items.at(-1)
      if (tool.status === 'ok' && last?.kind === 'tools' && last.tools[0]?.status === 'ok') last.tools.push(tool)
      else items.push({ kind: 'tools', tools: [tool] })
    }
  }
  return turns
}

function ms(n: number) { return n < 1000 ? n + ' ms' : Number((n / 1000).toFixed(2)) + 's' }

function Tool({ tool }: { tool: ToolCallRecord }) {
  const [open, setOpen] = useState(tool.status !== 'ok')
  const arg = tool.inputPreview.match(/"(?:path|file_?path|command|cmd|query|url|code|CommandLine)"\s*:\s*"([^"]+)/i)?.[1]
  return <div className={'tool ' + tool.status}>
    <button aria-expanded={open} onClick={() => setOpen(!open)}>
      <i className="dot"/><strong>{tool.name}</strong><span>{arg || tool.inputPreview}</span>
      {tool.durationMs !== undefined && <time>{ms(tool.durationMs)}</time>}<ChevronRight size={14}/>
    </button>
    {open && <div className="tool-data">
      {tool.inputPreview && <pre>{tool.inputPreview}</pre>}
      {tool.outputPreview && <pre>{tool.outputPreview}</pre>}
    </div>}
  </div>
}

function Operations({ tools }: { tools: ToolCallRecord[] }) {
  const [open, setOpen] = useState(false)
  const [limit, setLimit] = useState(20)
  if (tools.length === 1) return <Tool key={tools[0]!.status} tool={tools[0]!}/>
  const elapsed = tools.every(t => t.durationMs !== undefined) ? tools.reduce((n, t) => n + t.durationMs!, 0) : undefined
  return <div className="tool-group">
    <button onClick={() => setOpen(!open)} aria-expanded={open}><i className="dot"/>运行了 {tools.length} 个工具
      {elapsed !== undefined && <time> · {ms(elapsed)}</time>}<ChevronRight className="ml-auto" size={14}/></button>
    {open && <>
      {tools.slice(0, limit).map(t => <Tool key={t.id} tool={t}/>)}
      {tools.length > limit && <button onClick={() => setLimit(limit + 20)}>更多工具</button>}
    </>}
  </div>
}

function Footer({ turn, diffs, inspect, retry }: {
  turn: TaskTurn; diffs: DiffHunk[]; inspect: (index: number) => void; retry?: () => void
}) {
  const start = turn.startedAt && Date.parse(turn.startedAt)
  const end = turn.finishedAt && Date.parse(turn.finishedAt)
  const elapsed = typeof end === 'number' && typeof start === 'number' && end >= start ? end - start : undefined
  const input = turn.usage?.input_tokens
  const output = turn.usage?.output_tokens
  const rate = turn.outputRate ?? (elapsed && output !== undefined ? Number((output * 1000 / elapsed).toPrecision(3)) : undefined)
  const usage = [input !== undefined && input.toLocaleString() + ' in', output !== undefined && output.toLocaleString() + ' out',
    rate !== undefined && rate + ' tok/s', elapsed !== undefined && ms(elapsed)].filter(Boolean)
  return <>
    {diffs.length > 0 && <button className="change-summary" onClick={() => inspect(turn.index)}>
      <FileDiff size={15}/>{diffs.length} 个文件
      <span className="added">+{diffs.reduce((n, d) => n + d.additions, 0)}</span>
      <span className="removed">−{diffs.reduce((n, d) => n + d.deletions, 0)}</span>
      {turn.status === 'needs_review' && <b>待审</b>}
      <span className="ml-auto">{turn.status === 'needs_review' ? '查看本轮变更' : '查看变更'}</span>
    </button>}
    <div className={'turn-meta ' + turn.status}>
      {turn.status !== 'completed' && statusNames[turn.status]} {usage.join(' · ')}
      {turn.status === 'failed' && retry && <button onClick={retry}><RotateCw size={12}/>重试</button>}
    </div>
  </>
}

function streamRows(detail: TaskDetail) {
  const tools = new Map(detail.tools.map(tool => [tool.id, tool]))
  const byTurn = groupBlocks(detail.blocks ?? [], tools)
  const patches = new Map<number, DiffHunk[]>()
  for (const diff of detail.turnDiffs ?? []) {
    const list = patches.get(diff.turnIndex) ?? []
    list.push(diff)
    patches.set(diff.turnIndex, list)
  }
  const rows = []
  for (const turn of detail.turns) {
    const { index } = turn
    rows.push({ kind: 'prompt' as const, turn, key: 'p' + index })
    const pieces = byTurn.get(index) ?? []
    for (const [i, piece] of pieces.entries()) rows.push({ ...piece, key: index + '-' + i })
    const diffs = patches.get(index) ?? []
    rows.push({ kind: 'footer' as const, turn, diffs, last: pieces.at(-1), key: 'f' + index })
  }
  return rows
}

const pageSize = 60

export function Conversation({ detail, delivery, inspect, resend, disabled, children }: {
  detail: TaskDetail; delivery?: Delivery; inspect: (index: number) => void; resend: (prompt: string) => void; disabled: boolean
  children?: ReactNode
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const before = useRef(0)
  const [jump, setJump] = useState(false)
  const [unread, setUnread] = useState(false)
  const [limit, setLimit] = useState(pageSize)
  const [pinnedStart, setPinnedStart] = useState<number>()
  const { task, turns, blocks, tools, turnDiffs } = detail
  const rows = useMemo(() => streamRows(detail), [turns, blocks, tools, turnDiffs])
  // Keep the first rendered row mounted while new blocks arrive below the reader.
  const start = pinnedStart ?? Math.max(0, rows.length - limit)
  const pending = delivery && (delivery.error || (task.turn.index <= delivery.turn && task.pending.length <= delivery.pending))
    ? delivery : undefined

  function follow(value: boolean) {
    following.current = value
    setJump(!value)
    setPinnedStart(previous => value ? undefined : previous ?? start)
    if (value) setUnread(false)
  }
  function bottom() {
    const el = viewport.current!
    el.scrollTop = el.scrollHeight
  }
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => { if (following.current && viewport.current) bottom() })
    observer.observe(viewport.current!)
    observer.observe(viewport.current!.firstElementChild!)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const el = viewport.current!
    if (before.current) {
      el.scrollTop += el.scrollHeight - before.current
      before.current = 0
    } else if (following.current) bottom()
  }, [rows, pending, limit])
  useLayoutEffect(() => {
    if (!following.current) setUnread(true)
  }, [blocks, tools, turnDiffs, task.status, task.turn.index])
  useLayoutEffect(() => {
    if (pending && !pending.error) { follow(true); bottom() }
  }, [pending])

  return <div className="stream-holder">
    <div className="stream" onClickCapture={event => {
      // Let readers expand long blocks without snapping to their end.
      if ((event.target as Element).closest('[aria-expanded], .code-card button, .raw-toggle, .older')) {
        const el = event.currentTarget
        following.current = false
        window.requestAnimationFrame(() => {
          if (el.isConnected) follow(el.scrollHeight - el.clientHeight - el.scrollTop < 1)
        })
      }
    }} ref={viewport} tabIndex={0} aria-label="Conversation" onScroll={event => {
      const el = event.currentTarget
      const distance = el.scrollHeight - el.clientHeight - el.scrollTop
      follow(distance < 80)
    }}>
      <div className="stream-content">
        {start > 0 && <button className="older" onClick={() => {
          before.current = viewport.current!.scrollHeight
          setPinnedStart(Math.max(0, start - pageSize))
          setLimit(limit + pageSize)
        }}>加载更早消息</button>}
        {rows.slice(start).map(row => {
          if (row.kind === 'prompt') return <div className="turn" key={row.key}>
            <div className="divider">Turn {row.turn.index}{row.turn.startedAt && ' · ' + time(row.turn.startedAt).slice(0, 5)}</div>
            <Bubble text={row.turn.prompt}/>
          </div>
          if (row.kind === 'reply') return <Suspense key={row.key} fallback={<pre className="raw">{row.text}</pre>}>
            <Markdown text={row.text}/>
          </Suspense>
          if (row.kind === 'tools') return <Operations key={row.key} tools={row.tools}/>
          const current = task.turn.index === row.turn.index
          const active = current && isRunningTask(task)
          return <div key={row.key} className="turn-end">
            {active && (row.last?.kind === 'reply' ? <i aria-label="Streaming" className="cursor"/> :
              <span role="status" className="thinking">思考中…</span>)}
            <Footer turn={row.turn} diffs={row.diffs} inspect={inspect}
              retry={current && !disabled ? () => resend(row.turn.prompt) : undefined}/>
          </div>
        })}
        {children}
        {pending && <Outgoing {...pending} retry={() => resend(pending.prompt)}/>}
      </div>
    </div>
    {jump && <button className="jump" onClick={() => { follow(true); bottom() }}><ArrowDown size={14}/>{unread ? '新输出' : '回到底部'}</button>}
  </div>
}
