import type { MessageKey } from './messages'
import { LanguageSelect, useI18n } from './i18n'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Bell, Boxes, ChevronRight, CircleUserRound, Gauge, Inbox as InboxIcon, LayoutGrid, ListTodo, Menu, Plus, ScrollText, Search, Server, Settings2, Waypoints, X } from 'lucide-react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import type { Overview, TaskCardState } from '@relaydock/protocol'
import { connectionLabel, standalone } from './feed'
import type { Connection } from './feed'
import { enabledProviders, ProviderIcon, providerNames } from './shared'
import { inboxItems, inboxKindLabels } from './inbox'

export const pageNames: Record<string, MessageKey> = {
  '/': 'overview', '/?status=queued': 'queue', '/quotas': 'usage', '/logs': 'logs',
  '/settings': 'settings', '/inbox': 'inbox', '/search': 'search'
}

const nav = [
  { path: '/', icon: LayoutGrid },
  { path: '/?status=queued', icon: ListTodo },
  { path: '/quotas', icon: Gauge },
  { path: '/logs', icon: ScrollText },
  { path: '/settings', icon: Settings2 },
]

function Sidebar({ overview, connection, close }: { overview?: Overview; connection: Connection; close: () => void }) {
  const { t, fmt } = useI18n()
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
      <button className="mobile-toggle" onClick={close} aria-label={t('closeMenu')}><X size={16}/></button>
    </div>
    {mode && <small className="phase">{mode === 'real' ? t('cliWorkspace') : t('demoWorkspace')}</small>}
    <Link to="/#dispatch" className="button launch" onClick={() =>
      requestAnimationFrame(() => document.getElementById('dispatch')?.focus())}><Plus size={16}/>{t('dispatchTask')}</Link>
    <nav>
      <h2>{t('executor')}</h2>
      <Link to="/" className={pathname === '/' && !filter && !queue ? 'selected' : ''}>
        <Boxes size={16}/>{t('allExecutors')}<span>{fmt.number(tasks.length)}</span>
      </Link>
      {choices.map(provider => {
        const count = tasks.filter(t => t.provider === provider).length
        return <Link key={provider} to={'/?provider=' + provider} className={filter === provider ? 'selected' : ''}>
          <ProviderIcon provider={provider}/>{providerNames[provider]}
          <span><i className="dot Live"/>{fmt.number(count)}</span>
        </Link>
      })}
      <h2>{t('workspace')}</h2>
      {(() => {
        const count = overview ? inboxItems(overview.tasks).length : 0
        return <Link to="/inbox" className={pathname === '/inbox' ? 'selected' : ''}>
          <InboxIcon size={16}/>{t(pageNames['/inbox']!)}{count > 0 && <span className="nav-count" aria-label={t('pendingCount', { count })}>{fmt.number(count)}</span>}
        </Link>
      })()}
      {nav.map(({ path, icon: Icon }) => <Link key={path} to={path}
        className={(queue ? path.includes('queued') : pathname === path) ? 'selected' : ''}>
        <Icon size={16}/>{t(pageNames[path]!)}
      </Link>)}
    </nav>
    <div className="node-status row gap-2">
      <i className={'dot ' + connection}/>{standalone ? t('browserDemo') : t('localNode')} · {t(connectionLabel(connection))}
    </div>
    <Link to="/settings" className="operator row gap-2">
      <CircleUserRound size={26}/><div>{t('localUser')}<small>{mode === 'demo' ? t('demo') : t(connectionLabel(connection))}</small></div>
    </Link>
  </aside>
}

function TopBar({ task, overview, open }: { task?: TaskCardState; overview?: Overview; open: () => void }) {
  const { t, fmt, titleOf } = useI18n()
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
    <button className="mobile-toggle" onClick={open} aria-label={t('openMenu')}><Menu size={18}/></button>
    <div className="crumb row gap-2">
      <Link to="/">RelayDock</Link>
      {overview?.resources.mode === 'demo' && <b className="demo whitespace-nowrap">{t(standalone ? 'mockData' : 'demo')}</b>}
      <ChevronRight size={13}/>
      <span>{task ? titleOf(task) : title ? t(title) : t('task')}</span>
      {pathname === '/' && <small> / {t('scheduling')}</small>}
    </div>
    <label className="search row gap-2">
      <Search size={14}/><input type="search" placeholder={t('searchPlaceholder')} ref={search} aria-label={t('searchLabel')}
        value={params.get('q') ?? ''} onChange={e => {
          const next = new URLSearchParams(params)
          next.delete('page')
          if (e.target.value) next.set('q', e.target.value)
          else next.delete('q')
          navigate('/search?' + next, { replace: true })
        }}/><kbd>⌘K</kbd>
    </label>
    {overview && <span className="rate row gap-2"><i className="dot"/>{fmt.number(overview.resources.global.activeSlots)}/{fmt.number(overview.resources.global.maxSlots)}<span> {t('slotsInUse')}</span></span>}
    {overview && <span className="hub row gap-2"><Server size={14}/>{overview.resources.mode === 'real' ? t('cliService') : t('demoService')}</span>}
    <LanguageSelect compact/>
    <button className="bell" aria-label={t('notifications')} aria-expanded={show} onClick={() => setShow(!show)}>
      <Bell size={17}/>{pending.length > 0 && <i className="dot"/>}
    </button>
    {show && <section className="panel notices">
      <h2>{t('inbox')}</h2>
      {!pending.length && <p className="muted">{t('nothingPending')}</p>}
      {pending.map(({ task, kind }) => <Link key={task.id} to={'/tasks/' + task.id} onClick={() => setShow(false)}>{titleOf(task)}<small>{t(inboxKindLabels[kind])}</small></Link>)}
    </section>}
    <Link to="/settings" aria-label={t('userSettings')}><CircleUserRound size={24}/></Link>
  </header>
}

export function Shell({ overview, task, connection, children }: {
  overview?: Overview; task?: TaskCardState; connection: Connection; children: ReactNode
}) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  return <div className={'shell' + (expanded ? ' expanded' : '')}>
    {expanded && <button className="backdrop" onClick={() => setExpanded(false)} aria-label={t('closeNavigation')}/>}
    <Sidebar overview={overview} connection={connection} close={() => setExpanded(false)}/>
    <TopBar task={task} overview={overview} open={() => setExpanded(true)}/>
    <main>{children}</main>
  </div>
}
