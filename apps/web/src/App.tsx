import { useEffect, useState } from 'react'
import { Boxes, Gauge, LayoutGrid, ScrollText, Settings2, Waypoints } from 'lucide-react'
import { Link, NavLink, Route, Routes, useLocation, useMatch } from 'react-router'
import { connect } from './feed'
import type { Connection, Feed } from './feed'
import { Detail } from './Detail'
import { Logs } from './Logs'
import { Quotas, Settings } from './Workspace'
import { Overview } from './Overview'

const nav = [
  { path: '/', name: 'Overview', icon: LayoutGrid },
  { path: '/quotas', name: 'Quotas', icon: Gauge },
  { path: '/logs', name: 'Logs', icon: ScrollText },
  { path: '/settings', name: 'Settings', icon: Settings2 },
]

function Header({ connection }: { connection: Connection }) {
  return <header><div className="container-wide header-inner">
    <Link to="/" className="wordmark row gap-2">
      <span className="brand"><Waypoints size={21} strokeWidth={2.4}/></span>RelayDock
    </Link>
    <nav>{nav.map(({ path, name, icon: Icon }) =>
      <NavLink key={path} to={path}><Icon size={16}/>{name}</NavLink>
    )}</nav>
    <div className="row gap-4 ml-auto">
      <span className="row gap-2 muted"><Boxes size={15}/>Mock Hub</span>
      <span className={'connection row gap-2 ' + connection}><i className="dot"/>{connection}</span>
    </div>
  </div></header>
}

export function App() {
  const { pathname } = useLocation()
  const id = useMatch('/tasks/:id')?.params.id
  const scope = id ? 'tasks/' + encodeURIComponent(id) : pathname === '/logs' ? 'logs' : ''
  const [connection, setConnection] = useState<Connection>('Connecting')
  const [feed, setFeed] = useState<Feed>()
  useEffect(() => connect(scope, setFeed, setConnection), [scope])
  const task = feed?.overview.tasks.find(task => task.id === id)
  const title = nav.find(item => item.path === pathname)?.name
  return <>
    <Header connection={connection}/>
    <main className="container-wide">
      {title && <h1 className="page-title">{title}</h1>}
      {feed ? <Routes>
        <Route path="/" element={<Overview overview={feed.overview}/>}/>
        <Route path="/tasks/:id" element={task ?
          <Detail key={task.id} task={task} detail={feed.detail?.task.id === id ? feed.detail : undefined}/> :
          <p className="empty">Task not found. <Link to="/">Back to overview</Link></p>}/>
        <Route path="/quotas" element={<Quotas overview={feed.overview}/>}/>
        <Route path="/logs" element={feed.globalLogs ?
          <Logs logs={feed.globalLogs.logs} tasks={feed.overview.tasks}/> : <p className="empty">Loading logs…</p>}/>
        <Route path="/settings" element={<Settings resources={feed.overview.resources}/>}/>
        <Route path="*" element={<Link to="/">Back to overview</Link>}/>
      </Routes> : <div className="empty">{connection === 'Offline' ? 'Hub offline. Retrying…' : 'Connecting to hub…'}</div>}
    </main>
  </>
}
