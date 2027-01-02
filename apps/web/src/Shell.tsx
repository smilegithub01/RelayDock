import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Bell, Boxes, ChevronRight, CircleUserRound, Gauge, Inbox as InboxIcon, LayoutGrid, ListTodo, Menu, Plus, ScrollText, Search, Server, Settings2, Waypoints, X } from 'lucide-react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import type { Overview, TaskCardState } from '@relaydock/protocol'
import { connectionLabel, standalone } from './feed'
import type { Connection } from './feed'
import { enabledProviders, ProviderIcon, providerNames } from './shared'
import { inboxItems } from './inbox'

const nav = [
  { path: '/', name: 'Overview', icon: LayoutGrid },
  { path: '/?status=queued', name: 'Queues', icon: ListTodo },
  { path: '/quotas', name: 'Quotas', icon: Gauge },
  { path: '/logs', name: 'Logs', icon: ScrollText },
  { path: '/settings', name: 'Settings', icon: Settings2 },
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
      <button className="mobile-toggle" onClick={close} aria-label="Close menu"><X size={16}/></button>
    </div>
    {mode && <small className="phase">{mode === 'real' ? 'CLI workspace' : 'Demo workspace'}</small>}
    <Link to="/#dispatch" className="button launch" onClick={() =>
      requestAnimationFrame(() => document.getElementById('dispatch')?.focus())}><Plus size={16}/>Dispatch Task</Link>
    <nav>
      <h2>Agent aggregation</h2>
      <Link to="/" className={pathname === '/' && !filter && !queue ? 'selected' : ''}>
        <Boxes size={16}/>All Agents<span>{tasks.length}</span>
      </Link>
      {choices.map(provider => {
        const count = tasks.filter(t => t.provider === provider).length
        return <Link key={provider} to={'/?provider=' + provider} className={filter === provider ? 'selected' : ''}>
          <ProviderIcon provider={provider}/>{providerNames[provider]}
          <span><i className="dot Live"/>{count}</span>
        </Link>
      })}
      <h2>Workspace</h2>
      {(() => {
        const count = overview ? inboxItems(overview.tasks).length : 0
        return <Link to="/inbox" className={pathname === '/inbox' ? 'selected' : ''}>
          <InboxIcon size={16}/>Needs you{count > 0 && <span className="nav-count" aria-label={`${count} items need attention`}>{count}</span>}
        </Link>
      })()}
      {nav.map(({ path, name, icon: Icon }) => <Link key={path} to={path}
        className={(queue ? path.includes('queued') : pathname === path) ? 'selected' : ''}>
        <Icon size={16}/>{name}
      </Link>)}
    </nav>
    <div className="node-status row gap-2">
      <i className={'dot ' + connection}/>{standalone ? 'Browser demo' : 'Local Node'} · {connection === 'Live' ? 'Online' : connectionLabel(connection)}
    </div>
    <Link to="/settings" className="operator row gap-2">
      <CircleUserRound size={26}/><div>Local operator<small>{mode === 'demo' ? 'Demo' : connectionLabel(connection)}</small></div>
    </Link>
  </aside>
}

function TopBar({ task, overview, open }: { task?: TaskCardState; overview?: Overview; open: () => void }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const search = useRef<HTMLInputElement>(null)
  const [show, setShow] = useState(false)
  const title = pathname === '/inbox' ? 'Needs you' : nav.find(item => item.path === pathname)?.name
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
    <button className="mobile-toggle" onClick={open} aria-label="Open menu"><Menu size={18}/></button>
    <div className="crumb row gap-2">
      <Link to="/">RelayDock</Link>
      {overview?.resources.mode === 'demo' && <b className="demo">Demo</b>}
      <ChevronRight size={13}/>
      <span>{task?.title ?? title ?? 'Task'}</span>
      {pathname === '/' && <small> / Active dispatch</small>}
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
    {overview && <span className="rate row gap-2"><i className="dot"/>{overview.resources.global.activeSlots}/{overview.resources.global.maxSlots}<span> active slots</span></span>}
    {overview && <span className="hub row gap-2"><Server size={14}/>{overview.resources.mode === 'real' ? 'CLI Hub' : 'Demo Hub'}</span>}
    <button className="bell" aria-label="Review notifications" aria-expanded={show} onClick={() => setShow(!show)}>
      <Bell size={17}/>{pending.length > 0 && <i className="dot"/>}
    </button>
    {show && <section className="panel notices">
      <h2>待处理</h2>
      {!pending.length && <p className="muted">No tasks waiting</p>}
      {pending.map(({ task, kind }) => <Link key={task.id} to={'/tasks/' + task.id} onClick={() => setShow(false)}>{task.title}<small>{kind.replace('_', ' ')}</small></Link>)}
    </section>}
    <Link to="/settings" aria-label="Local operator settings"><CircleUserRound size={24}/></Link>
  </header>
}

export function Shell({ overview, task, connection, children }: {
  overview?: Overview; task?: TaskCardState; connection: Connection; children: ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  return <div className={'shell' + (expanded ? ' expanded' : '')}>
    {expanded && <button className="backdrop" onClick={() => setExpanded(false)} aria-label="Dismiss navigation"/>}
    <Sidebar overview={overview} connection={connection} close={() => setExpanded(false)}/>
    <TopBar task={task} overview={overview} open={() => setExpanded(true)}/>
    <main>{children}</main>
  </div>
}
