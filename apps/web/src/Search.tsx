import { asError } from './errors'
import type { MessageKey } from './messages'
import { useI18n } from './i18n'
import { useEffect, useState } from 'react'
import { Clock3, FileCode2, Search as SearchIcon } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import type { SearchExcerpt, SearchResponse, SearchField } from '@relaydock/protocol'
import { api } from './feed'
import { providerNames, statusNames } from './shared'

const fieldNames: Record<SearchField, MessageKey> = {
  title: 'title', reply: 'reply', filePath: 'filePath', executor: 'executor', model: 'model', source: 'source', status: 'status'
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function Highlight({ text, terms }: { text: string; terms: string[] }) {
  if (!text || !terms.length) return <>{text}</>
  const pattern = terms.toSorted((a, b) => b.length - a.length).map(escapeRegExp).join('|')
  if (!pattern) return <>{text}</>
  const matcher = new RegExp(`(${pattern})`, 'ig')
  return <>{text.split(matcher).map((part, index) =>
    terms.some(term => part.toLocaleLowerCase() === term.toLocaleLowerCase())
      ? <mark key={index}>{part}</mark> : <span key={index}>{part}</span>)}</>
}

function SearchExcerptRow({ excerpt, terms }: { excerpt: SearchExcerpt; terms: string[] }) {
  const { t } = useI18n()
  return <div className="search-excerpt">
    <span className="search-field">{t(fieldNames[excerpt.field])}</span>
    <span className="search-excerpt-text"><Highlight text={excerpt.text} terms={terms}/></span>
  </div>
}

function SearchResult({ result, terms }: { result: SearchResponse['results'][number]; terms: string[] }) {
  const { t, fmt } = useI18n()
  return <Link className="search-result panel" to={'/tasks/' + encodeURIComponent(result.id)}>
    <div className="search-result-heading">
      <h2><Highlight text={result.title} terms={terms}/></h2>
      <span className="search-status" data-status={result.status}>{t(statusNames[result.status])}</span>
    </div>
    <div className="search-result-meta">
      <span>{providerNames[result.executor]}</span>
      <span><Clock3 size={13}/>{fmt.shortDateTime(result.updatedAt)}</span>
    </div>
    {result.excerpts.map(excerpt => <SearchExcerptRow key={excerpt.field} excerpt={excerpt} terms={terms}/>) }
  </Link>
}

export function Search() {
  const { t, errorText } = useI18n()
  const [params] = useSearchParams()
  const query = params.get('q')?.trim() ?? ''
  const [result, setResult] = useState<SearchResponse>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<Error>()
  useEffect(() => {
    if (!query) {
      setResult(undefined)
      setLoading(false)
      setError(undefined)
      return
    }
    const controller = new AbortController()
    setLoading(true)
    setError(undefined)
    const timer = setTimeout(() => {
      void api.search(query, controller.signal).then(value => {
        if (controller.signal.aborted) return
        setResult(value)
        setLoading(false)
      }).catch(value => {
        if (controller.signal.aborted) return
        setError(asError(value, 'searchFailed'))
        setLoading(false)
      })
    }, 220)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query])
  const terms = query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return <section className="search-page">
    <div className="search-page-heading">
      <div>
        <h1>{t('globalSearch')}</h1>
        <p className="muted">{t('searchHint')}</p>
      </div>
      <SearchIcon size={22} aria-hidden="true"/>
    </div>
    {!query ? <div className="search-empty panel"><SearchIcon size={25}/><strong>{t('startSearch')}</strong><span>{t('fieldsHint')}</span></div> :
      loading ? <p className="search-state" role="status">{t('searching')}</p> : error ? <p className="search-state error" role="alert">{errorText(error)}</p> :
        result && result.results.length ? <>
          <p className="search-count" role="status">{t('results', { total: result.total, count: result.results.length })}</p>
          <div className="search-results">{result.results.map(item => <SearchResult key={item.id} result={item} terms={terms}/>)}</div>
        </> : <div className="search-empty panel"><FileCode2 size={25}/><strong>{t('noMatches')}</strong><span>{t('trySearch')}</span></div>}
  </section>
}
