import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { ChevronLeft, ChevronRight, History } from 'lucide-react'
import { cliProviders } from '@relaydock/protocol'
import type { CliProvider, HistoryPage, HistoryDetail, Overview } from '@relaydock/protocol'
import type { Connection } from './feed'
import { api } from './feed'
import { ProviderIcon, providerNames, Select } from './shared'
import { Detail } from './Detail'

const limit = 15

export function HistoryList() {
  const [provider, select] = useState<CliProvider | 'all'>('all')
  const [offset, change] = useState(0)
  const [page, setPage] = useState<HistoryPage>()
  const [error, failed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ offset: String(offset), limit: String(limit) })
    if (provider !== 'all') params.set('provider', provider)
    failed(false)
    setPage(undefined)
    void api.history(params, controller.signal).then(setPage, () => {
      if (!controller.signal.aborted) failed(true)
    })
    return () => controller.abort()
  }, [offset, provider])
  const skipped = cliProviders.filter(key => page?.skipped[key])
  return <section className="panel archive">
    <div className="toolbar">
      <h2 className="row gap-2"><History size={17}/>本机历史 {page && <span className="count">{page.total}</span>}</h2>
      <div className="row gap-2">
        <Select label="历史来源" options={['all', ...cliProviders]} value={provider} onChange={key => {
          select(key); change(0)
        }}>{key => key === 'all' ? '全部来源' : providerNames[key]}</Select>
        <button disabled={!offset} aria-label="上一页" onClick={() => change(offset - limit)}><ChevronLeft size={15}/></button>
        <button disabled={!page || offset + limit >= page.total} aria-label="下一页" onClick={() => change(offset + limit)}><ChevronRight size={15}/></button>
      </div>
    </div>
    {!!skipped.length && <small>已跳过无法解析的记录 · {skipped.map(p => providerNames[p] + ' ' + page!.skipped[p]).join(' · ')}</small>}
    {error ? <p role="alert">无法读取本机历史</p> : !page ? <small>正在读取本机历史…</small> :
      !page.total ? <small>没有找到会话</small> : page.items.map(item =>
        <Link key={item.id} to={'/history/' + item.id} className="archive-row">
          <span className="row gap-2"><ProviderIcon provider={item.provider}/>{providerNames[item.provider]}</span>
          <b>{item.title}</b><time dateTime={item.updatedAt}>{new Date(item.updatedAt).toLocaleString()}</time>
        </Link>)}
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
