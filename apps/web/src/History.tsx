import { useI18n } from './i18n'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { ChevronLeft, ChevronRight, History } from 'lucide-react'
import { historyProviders } from '@relaydock/protocol'
import type { HistoryProvider, HistoryPage } from '@relaydock/protocol'
import { api } from './feed'
import { ProviderIcon, providerNames, Select } from './shared'
import { ListItem, Restore } from './Visibility'

const limit = 15

export function HistoryList({ query = '', revision, hidden = false }: {
  query?: string; revision?: string; hidden?: boolean
}) {
  const { t, fmt } = useI18n()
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
      <h2 className="row gap-2"><History size={17}/>{hidden ? t('hiddenHistory') : t('localHistory')} {page && <span className="count">{fmt.number(page.total)}</span>}</h2>
      <div className="row gap-2">
        <Select label={t('historySource')} options={['all', ...historyProviders]} value={provider} onChange={key => {
          select(key); change({ query, offset: 0 })
        }}>{key => key === 'all' ? t('allSources') : providerNames[key]}</Select>
        <button disabled={!offset} aria-label={t('previous')} onClick={() => change({ query, offset: offset - limit })}><ChevronLeft size={15}/></button>
        <button disabled={!page || offset + limit >= page.total} aria-label={t('next')} onClick={() => change({ query, offset: offset + limit })}><ChevronRight size={15}/></button>
      </div>
    </div>
    {!!skipped.length && <small>{t('skipped')} {skipped.map(p => providerNames[p] + ' ' + fmt.number(page!.skipped[p]!)).join(' · ')}</small>}
    {error ? <p role="alert">{t('historyError')}</p> : !page ? <small>{t('loadingHistory')}</small> :
      !page.total ? <small>{query ? t('noHistoryMatches') : t('noSessions')}</small> : page.items.map(item => {
        const summary = <>
          <span className="row gap-2"><ProviderIcon provider={item.provider}/>{providerNames[item.provider]}</span>
          <b>{item.title}</b><time dateTime={item.updatedAt}>{fmt.dateTime(item.updatedAt)}</time>
        </>
        return hidden ? <div className="restore-row" key={item.id}>
          <div className="archive-row">{summary}</div><Restore scope="history" id={item.id}/>
        </div> : <ListItem key={item.id} scope="history" id={item.id}>
          <Link to={'/history/' + item.id} className="archive-row">{summary}</Link>
        </ListItem>
      })}
  </section>
}
