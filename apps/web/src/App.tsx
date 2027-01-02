import { lazy, Suspense, useEffect, useState } from 'react'
import { Shell } from './Shell'
import { Link, Route, Routes, useLocation, useMatch } from 'react-router'
import { accessRequired, connect, saveAccessToken } from './feed'
import type { Connection, Feed } from './feed'
import { HistoryView } from './History'
import { Detail } from './Detail'
import { canControl } from './shared'
import { Logs } from './Logs'
import { Overview } from './Overview'
import { Inbox } from './Inbox'
import { Search } from './Search'

const Quotas = lazy(() => import('./Workspace').then(module => ({ default: module.Quotas })))
const Settings = lazy(() => import('./Workspace').then(module => ({ default: module.Settings })))

export function App() {
  const { pathname } = useLocation()
  const id = useMatch('/tasks/:id')?.params.id
  const archive = useMatch('/history/:id')?.params.id
  const scope = id ? 'tasks/' + encodeURIComponent(id) : pathname === '/logs' ? 'logs' : ''
  const [connection, setConnection] = useState<Connection>('Connecting')
  const [feed, setFeed] = useState<Feed>()
  const [locked, setLocked] = useState(false)
  useEffect(() => {
    if (locked) return
    function lock() {
      setFeed(undefined)
      setLocked(true)
    }
    accessRequired.addEventListener('unauthorized', lock)
    const disconnect = connect(scope, setFeed, setConnection)
    return () => {
      accessRequired.removeEventListener('unauthorized', lock)
      disconnect()
    }
  }, [scope, locked])
  if (locked) return <main className="grid min-h-(--safe-height) place-items-center">
    <form className="panel grid gap-4 w-full max-w-sm" onSubmit={event => {
      event.preventDefault()
      const value = event.currentTarget.querySelector('input')!.value.trim()
      if (!value) return
      saveAccessToken(value)
      setLocked(false)
    }}>
      <h1>RelayDock</h1>
      <label htmlFor="access">Enter a valid access token to connect.</label>
      <input type="password" id="access" className="panel p-3" required pattern="[!-~]+" autoComplete="off"/>
      <small>Saved in this browser. Use a trusted device.</small>
      <button type="submit" className="primary">Connect</button>
    </form>
  </main>
  const task = feed?.overview.tasks.find(task => task.id === id)
  if (feed && archive) return <HistoryView key={archive} id={archive} overview={feed.overview} connection={connection}/>
  if (feed && id) {
    const detail = feed.detail?.task.id === id ? feed.detail : undefined
    const current = detail?.task ?? task
    if (current) return <Detail key={id} task={current} now={feed.overview.resources.ts} tasks={feed.overview.tasks}
      readOnly={!canControl(current, feed.overview.resources)} detail={detail} connection={connection}/>
    return <p className="empty">{feed.missing === id ? 'Task not found.' : 'Loading task…'} <Link to="/">Back to overview</Link></p>
  }
  const title = ({ '/quotas': 'Quotas', '/logs': 'Logs', '/settings': 'Settings', '/inbox': 'Needs you', '/search': 'Search' } as Record<string,string>)[pathname]
  return <Shell overview={feed?.overview} task={task} connection={connection}>
      {title && <h1 className="page-title">{title}</h1>}
      {feed ? <Suspense fallback={<p className="empty">Loading…</p>}><Routes>
        <Route path="/" element={<Overview overview={feed.overview}/>}/>
        <Route path="/inbox" element={<Inbox overview={feed.overview}/>}/>
        <Route path="/quotas" element={<Quotas overview={feed.overview}/>}/>
        <Route path="/logs" element={feed.globalLogs ?
          <Logs logs={feed.globalLogs.logs} tasks={feed.overview.tasks}/> : <p className="empty">Loading logs…</p>}/>
        <Route path="/settings" element={<Settings resources={feed.overview.resources}/>}/>
        <Route path="/search" element={<Search/>}/>
        <Route path="*" element={<Link to="/">Back to overview</Link>}/>
      </Routes></Suspense> : <div className="empty">{connection === 'Offline' ? 'Hub offline. Retrying…' : 'Connecting to hub…'}</div>}
  </Shell>
}
