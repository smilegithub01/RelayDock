import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Bell, Boxes, ChevronRight, CircleUserRound, Gauge, Inbox as InboxIcon, LayoutGrid, ListTodo, Menu, Plus, ScrollText, Search, Server, Settings2, Waypoints, X } from 'lucide-react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import type { Overview, TaskCardState } from '@relaydock/protocol'
import { connectionLabel, standalone } from './feed'
import type { Connection } from './feed'
import { enabledProviders, ProviderIcon, providerNames } from './shared'
import { inboxItems, inboxKindLabels } from './inbox'

export const pageNames: Record<string, string> = {
  '/': '总览', '/?status=queued': '排队任务', '/quotas': '用量', '/logs': '日志',
  '/settings': '设置', '/inbox': '待处理', '/search': '搜索'
}

const nav = [
  { path: '/', icon: LayoutGrid },
  { path: '/?status=queued', icon: ListTodo },
  { path: '/quotas', icon: Gauge },
  { path: '/logs', icon: ScrollText },
  { path: '/settings', icon: Settings2 },
]

function Sidebar({ overview, connection, close }: { overview?: Overview; connection: Connection; close: () => void }) {
  const [params] = useSearchParams()
  const { pathname } = useLocation()
  const tasks = overview?.tasks ?? []
  const choices = overview ? enabledProviders(overview.resources) : []
  const mode = overview?.resources.mode
  const filter = choices.find(key => key === params.get('provider'))
  const queue = params.get('status') === 'queued'
  return <aside className="navigation" onClick={event => {
    if ((event.target as Element).closest('a')) close()
  }}>
    <div className="row justify-between">
      <Link to="/" className="wordmark row gap-2">
        <span className="brand"><Waypoints size={21} strokeWidth={2.4}/></span>RelayDock
      </Link>
      <button className="mobile-toggle" onClick={close} aria-label="关闭菜单"><X size={16}/></button>
    </div>
    {mode && <small className="phase">{mode === 'real' ? 'CLI 工作区' : '演示工作区'}</small>}
    <Link to="/#dispatch" className="button launch" onClick={() =>
      requestAnimationFrame(() => document.getElementById('dispatch')?.focus())}><Plus size={16}/>派发任务</Link>
    <nav>
      <h2>执行器</h2>
      <Link to="/" className={pathname === '/' && !filter && !queue ? 'selected' : ''}>
        <Boxes size={16}/>全部执行器<span>{tasks.length}</span>
      </Link>
      {choices.map(provider => {
        const count = tasks.filter(t => t.provider === provider).length
        return <Link key={provider} to={'/?provider=' + provider} className={filter === provider ? 'selected' : ''}>
          <ProviderIcon provider={provider}/>{providerNames[provider]}
          <span><i className="dot Live"/>{count}</span>
        </Link>
      })}
      <h2>工作区</h2>
      {(() => {
        const count = overview ? inboxItems(overview.tasks).length : 0
        return <Link to="/inbox" className={pathname === '/inbox' ? 'selected' : ''}>
          <InboxIcon size={16}/>{pageNames['/inbox']}{count > 0 && <span className="nav-count" aria-label={`${count} 项待处理`}>{count}</span>}
        </Link>
      })()}
      {nav.map(({ path, icon: Icon }) => <Link key={path} to={path}
        className={(queue ? path.includes('queued') : pathname === path) ? 'selected' : ''}>
        <Icon size={16}/>{pageNames[path]}
      </Link>)}
    </nav>
    <div className="node-status row gap-2">
      <i className={'dot ' + connection}/>{standalone ? '浏览器演示' : '本地节点'} · {connectionLabel(connection)}
    </div>
    <Link to="/settings" className="operator row gap-2">
      <CircleUserRound size={26}/><div>本地用户<small>{mode === 'demo' ? '演示' : connectionLabel(connection)}</small></div>
    </Link>
  </aside>
}

function TopBar({ task, overview, open }: { task?: TaskCardState; overview?: Overview; open: () => void }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const search = useRef<HTMLInputElement>(null)
  const [show, setShow] = useState(false)
  const title = pageNames[pathname === '/' && params.get('status') === 'queued' ? '/?status=queued' : pathname]
  const pending = overview ? inboxItems(overview.tasks) : []
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        search.current?.focus()
      }
      if (e.key === 'Escape') setShow(false)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  return <header className="top">
    <button className="mobile-toggle" onClick={open} aria-label="打开菜单"><Menu size={18}/></button>
    <div className="crumb row gap-2">
      <Link to="/">RelayDock</Link>
      {overview?.resources.mode === 'demo' && <b className="demo">演示</b>}
      <ChevronRight size={13}/>
      <span>{task?.title ?? title ?? '任务'}</span>
      {pathname === '/' && <small> / 任务调度</small>}
    </div>
    <label className="search row gap-2">
      <Search size={14}/><input type="search" placeholder="搜索任务、回复与文件…" ref={search} aria-label="搜索任务、回复与文件"
        value={params.get('q') ?? ''} onChange={e => {
          const next = new URLSearchParams(params)
          next.delete('page')
          if (e.target.value) next.set('q', e.target.value)
          else next.delete('q')
          navigate('/search?' + next, { replace: true })
        }}/><kbd>⌘K</kbd>
    </label>
    {overview && <span className="rate row gap-2"><i className="dot"/>{overview.resources.global.activeSlots}/{overview.resources.global.maxSlots}<span> 个槽位使用中</span></span>}
    {overview && <span className="hub row gap-2"><Server size={14}/>{overview.resources.mode === 'real' ? 'CLI 服务' : '演示服务'}</span>}
    <button className="bell" aria-label="查看通知" aria-expanded={show} onClick={() => setShow(!show)}>
      <Bell size={17}/>{pending.length > 0 && <i className="dot"/>}
    </button>
    {show && <section className="panel notices">
      <h2>待处理</h2>
      {!pending.length && <p className="muted">暂无待处理任务</p>}
      {pending.map(({ task, kind }) => <Link key={task.id} to={'/tasks/' + task.id} onClick={() => setShow(false)}>{task.title}<small>{inboxKindLabels[kind]}</small></Link>)}
    </section>}
    <Link to="/settings" aria-label="本地用户设置"><CircleUserRound size={24}/></Link>
  </header>
}

export function Shell({ overview, task, connection, children }: {
  overview?: Overview; task?: TaskCardState; connection: Connection; children: ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  return <div className={'shell' + (expanded ? ' expanded' : '')}>
    {expanded && <button className="backdrop" onClick={() => setExpanded(false)} aria-label="关闭导航"/>}
    <Sidebar overview={overview} connection={connection} close={() => setExpanded(false)}/>
    <TopBar task={task} overview={overview} open={() => setExpanded(true)}/>
    <main>{children}</main>
  </div>
}
