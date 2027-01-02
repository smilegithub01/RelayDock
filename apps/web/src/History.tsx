import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { ChevronLeft, ChevronRight, History } from 'lucide-react'
import { historyProviders } from '@relaydock/protocol'
import type { HistoryProvider, HistoryPage, HistoryDetail, Overview } from '@relaydock/protocol'
import type { Connection } from './feed'
import { api } from './feed'
import { ProviderIcon, providerNames, Select } from './shared'
import { ListItem, Restore } from './Visibility'
import { Detail } from './Detail'

const limit = 15

export function HistoryList({ query = '', revision, hidden = false }: {
  query?: string; revision?: string; hidden?: boolean
}) {
  const [provider, select] = useState<HistoryProvider | 'all'>('all')
  const [position, change] = useState({ query, offset: 0 })
  const offset = position.query === query ? position.offset : 0
  const [page, setPage] = useState<HistoryPage>()
  const [error, failed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ offset: String(offset), limit: String(limit) })
    if (query) params.set('q', query)
    if (hidden) params.set('hidden', '1')
    if (provider !== 'all') params.set('provider', provider)
    failed(false)
    setPage(undefined)
    void api.history(params, controller.signal).then(result => {
      if (controller.signal.aborted) return
      if (offset && offset >= result.total) change({ query, offset: 0 })
      else setPage(result)
    }, () => {
      if (!controller.signal.aborted) failed(true)
    })
    return () => controller.abort()
  }, [offset, provider, query, hidden, revision])
  const skipped = historyProviders.filter(key => page?.skipped[key])
  return <section className="panel archive">
    <div className="toolbar">
      <h2 className="row gap-2"><History size={17}/>{hidden ? '已隐藏的历史' : '本机历史'} {page && <span className="count">{page.total}</span>}</h2>
      <div className="row gap-2">
        <Select label="历史来源" options={['all', ...historyProviders]} value={provider} onChange={key => {
          select(key); change({ query, offset: 0 })
        }}>{key => key === 'all' ? '全部来源' : providerNames[key]}</Select>
        <button disabled={!offset} aria-label="上一页" onClick={() => change({ query, offset: offset - limit })}><ChevronLeft size={15}/></button>
        <button disabled={!page || offset + limit >= page.total} aria-label="下一页" onClick={() => change({ query, offset: offset + limit })}><ChevronRight size={15}/></button>
      </div>
    </div>
    {!!skipped.length && <small>已跳过无法解析的记录 · {skipped.map(p => providerNames[p] + ' ' + page!.skipped[p]).join(' · ')}</small>}
    {error ? <p role="alert">无法读取本机历史</p> : !page ? <small>正在读取本机历史…</small> :
      !page.total ? <small>{query ? '没有匹配的历史会话' : '没有找到会话'}</small> : page.items.map(item => {
        const summary = <>
          <span className="row gap-2"><ProviderIcon provider={item.provider}/>{providerNames[item.provider]}</span>
          <b>{item.title}</b><time dateTime={item.updatedAt}>{new Date(item.updatedAt).toLocaleString()}</time>
        </>
        return hidden ? <div className="restore-row" key={item.id}>
          <div className="archive-row">{summary}</div><Restore scope="history" id={item.id}/>
        </div> : <ListItem key={item.id} scope="history" id={item.id}>
          <Link to={'/history/' + item.id} className="archive-row">{summary}</Link>
        </ListItem>
      })}
  </section>
}

export function HistoryView({ id, overview, connection }: { id: string; overview: Overview; connection: Connection }) {
  const [archive, setArchive] = useState<HistoryDetail>()
  const [error, failed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void api.transcript(id, controller.signal).then(setArchive, () => {
      if (!controller.signal.aborted) failed(true)
    })
    return () => controller.abort()
  }, [id])
  if (!archive) return <p className="empty">{error ? '会话不可用' : '正在加载…'} <Link to="/">返回总览</Link></p>
  const { detail } = archive
  return <Detail task={detail.task} detail={detail} archive={archive} tasks={overview.tasks}
    now={overview.resources.ts} connection={connection}
    readOnly={overview.resources.mode !== 'real' || !overview.resources.enabled[detail.task.provider]}/>
}
