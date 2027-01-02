import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Archive, Ellipsis, EyeOff, RotateCcw } from 'lucide-react'
import type { VisibilityInput, VisibilityScope } from '@relaydock/protocol'
import { api, standalone } from './feed'

interface Notice {
  key: number
  message: string
  undo?: VisibilityInput
}

const Change = createContext<(input: VisibilityInput) => void>(() => {})

function Toast({ notice, dismiss }: { notice: Notice; dismiss: (key: number) => void }) {
  const change = useContext(Change)
  const { key, message, undo } = notice
  useEffect(() => {
    const timer = setTimeout(() => dismiss(key), 5000)
    return () => clearTimeout(timer)
  }, [key, dismiss])
  return <div className="panel row gap-3" role="status">
    {message}
    {undo && <button onClick={() => { dismiss(key); change(undo) }}><RotateCcw size={14}/>撤销</button>}
  </div>
}

const presets = { tasks: '归档已完成任务', history: '隐藏 30 天前的导入历史' }
const reminder = '不影响本地工具文件'

export function VisibilityControls({ children }: { children: ReactNode }) {
  const [notices, setNotices] = useState<Notice[]>([])
  const sequence = useRef(0)
  const dismiss = useCallback((key: number) => setNotices(items => items.filter(item => item.key !== key)), [])
  function notify(message: string, undo?: VisibilityInput) {
    const key = ++sequence.current
    setNotices(items => [...items, { key, message, undo }])
  }
  async function change(input: VisibilityInput) {
    const { scope } = input
    try {
      if (input.action === 'preview') {
        const { count, fingerprint } = await api.visibility(input)
        if (!count || !fingerprint) return notify('没有符合条件的项目')
        const hint = scope === 'history' ? reminder : '保留任务快照和工作区'
        if (!window.confirm(presets[scope] + '，将影响 ' + count + ' 项。' + hint + '。确认执行？')) return
        input = { scope, action: 'confirm', fingerprint }
      }
      const { operation, count } = await api.visibility(input)
      if (!operation) return notify('已恢复 ' + count + ' 项')
      const verb = scope === 'tasks' ? '归档' : '隐藏'
      notify('已' + verb + ' ' + count + ' 项', { scope, action: 'undo', operation })
    } catch (error) {
      notify(error instanceof Error ? error.message : '操作失败')
    }
  }
  return <Change value={input => void change(input)}>
    {children}
    <div className="toasts">{notices.map(n => <Toast key={n.key} notice={n} dismiss={dismiss}/>)}</div>
  </Change>
}

function Popover({ label, trigger, children, open, toggle }: {
  label: string; trigger: ReactNode; children: ReactNode; open: boolean; toggle: (open: boolean) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    function outside(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) toggle(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open, toggle])
  return <div ref={root} className="item-actions" onKeyDown={e => { if (e.key === 'Escape') toggle(false) }}
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) toggle(false) }}>
    <button aria-label={label} aria-expanded={open} onClick={() => toggle(!open)}>{trigger}</button>
    {open && <div className="action-menu panel" onClick={() => toggle(false)}>{children}</div>}
  </div>
}

export function Cleanup() {
  const [open, toggle] = useState(false)
  const change = useContext(Change)
  if (standalone) return null
  return <Popover label="清理" trigger="清理" open={open} toggle={toggle}>
    <button onClick={() => change({ scope: 'tasks', action: 'preview' })}>{presets.tasks}</button>
    {api.historyEnabled() && <button onClick={() => change({ scope: 'history', action: 'preview' })}>{presets.history}</button>}
  </Popover>
}

export function ListItem({ scope, id, children }: { scope: VisibilityScope; id: string; children: ReactNode }) {
  const change = useContext(Change)
  const [open, toggle] = useState(false)
  const start = useRef<{ x: number; y: number } | null>(null)
  const task = scope === 'tasks'
  if (standalone) return <div className="list-item">{children}</div>
  return <div className="list-item" onTouchStart={e => {
    const point = e.touches[0]
    start.current = e.touches.length === 1 && point && point.clientX >= 24 && point.clientX <= window.innerWidth - 24
      ? { x: point.clientX, y: point.clientY } : null
  }} onTouchEnd={e => {
    const from = start.current
    const to = e.changedTouches[0]
    start.current = null
    if (from && to && from.x - to.clientX >= 48 && Math.abs(from.y - to.clientY) < 30) toggle(true)
  }}>
    {children}
    <Popover label={task ? '任务操作' : '历史操作'} trigger={<Ellipsis size={17}/>} open={open} toggle={toggle}>
      <button onClick={() => change({ scope, action: 'hide', id })}>
        {task ? <><Archive size={15}/>归档</> : <><EyeOff size={15}/>从列表隐藏</>}
      </button>
      <small>{task ? '保留快照，不会停止任务' : reminder}</small>
    </Popover>
  </div>
}

export function Restore({ scope, id }: { scope: VisibilityScope; id: string }) {
  const change = useContext(Change)
  return <button onClick={() => change({ scope, id, action: 'restore' })}>恢复</button>
}
