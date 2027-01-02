import { LanguageProvider, LanguageSelect, useI18n } from './i18n'
import { lazy, startTransition, Suspense, useEffect, useState } from 'react'
import { pageNames, Shell } from './Shell'
import { Link, Route, Routes, useLocation, useMatch } from 'react-router'
import { accessRequired, connect, saveAccessToken } from './feed'
import type { Connection, Feed } from './feed'
import { canControl } from './shared'
import { Overview } from './Overview'
// The controlled search input navigates on every keystroke. Its route must be ready immediately.
import { Search } from './Search'

const Detail = lazy(() => import('./Detail').then(module => ({ default: module.Detail })))
const HistoryView = lazy(() => import('./HistoryView'))
const Inbox = lazy(() => import('./Inbox').then(module => ({ default: module.Inbox })))
const Logs = lazy(() => import('./Logs').then(module => ({ default: module.Logs })))
const Quotas = lazy(() => import('./Quotas').then(module => ({ default: module.Quotas })))
const Settings = lazy(() => import('./Workspace').then(module => ({ default: module.Settings })))

export function App() {
  return <LanguageProvider><Suspense fallback={<Loading/>}><ConnectedApp/></Suspense></LanguageProvider>
}

function Loading() {
  const { t } = useI18n()
  return <p className="empty">{t('loading')}</p>
}

function ConnectedApp() {
  const { t } = useI18n()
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
    // Keep the shell visible while the first snapshot loads the requested route.
    const disconnect = connect(scope, snapshot => startTransition(() => setFeed(snapshot)), setConnection)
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
      <div className="row justify-between"><h1>RelayDock</h1><LanguageSelect compact/></div>
      <label htmlFor="access">{t('enterToken')}</label>
      <input type="password" id="access" className="panel p-3" required pattern="[!-~]+" autoComplete="off"/>
      <small>{t('trustedDevice')}</small>
      <button type="submit" className="primary">{t('connect')}</button>
    </form>
  </main>
  const task = feed?.overview.tasks.find(task => task.id === id)
  if (feed && archive) return <HistoryView key={archive} id={archive} overview={feed.overview} connection={connection}/>
  if (feed && id) {
    const detail = feed.detail?.task.id === id ? feed.detail : undefined
    const current = detail?.task ?? task
    if (current) return <Detail key={id} task={current} now={feed.overview.resources.ts} tasks={feed.overview.tasks}
      readOnly={!canControl(current, feed.overview.resources)} detail={detail} connection={connection}/>
    return <p className="empty">{feed.missing === id ? t('notFound') : t('loadingTask')} <Link to="/">{t('backToOverview')}</Link></p>
  }
  const title = pathname === '/' ? undefined : pageNames[pathname]
  return <Shell overview={feed?.overview} task={task} connection={connection}>
      {title && <h1 className="page-title">{t(title)}</h1>}
      {feed ? <Routes>
        <Route path="/" element={<Overview overview={feed.overview}/>}/>
        <Route path="/inbox" element={<Inbox overview={feed.overview}/>}/>
        <Route path="/quotas" element={<Quotas overview={feed.overview}/>}/>
        <Route path="/logs" element={feed.globalLogs ?
          <Logs logs={feed.globalLogs.logs} tasks={feed.overview.tasks}/> : <p className="empty">{t('loadingLogs')}</p>}/>
        <Route path="/settings" element={<Settings resources={feed.overview.resources}/>}/>
        <Route path="/search" element={<Search/>}/>
        <Route path="*" element={<Link to="/">{t('backToOverview')}</Link>}/>
      </Routes> : <div className="empty">{connection === 'Offline' ? t('offlineRetry') : t('connectingService')}</div>}
  </Shell>
}
