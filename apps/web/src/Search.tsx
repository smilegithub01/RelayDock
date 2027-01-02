import { useEffect, useState } from 'react'
import { Clock3, FileCode2, Search as SearchIcon } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import type { SearchExcerpt, SearchResponse, SearchField } from '@relaydock/protocol'
import { api } from './feed'
import { providerNames, statusNames } from './shared'

const fieldNames: Record<SearchField, string> = {
  title: '标题', reply: '回复', filePath: '文件路径', executor: '执行器', model: '模型', source: '来源', status: '状态'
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
  return <div className="search-excerpt">
    <span className="search-field">{fieldNames[excerpt.field]}</span>
    <span className="search-excerpt-text"><Highlight text={excerpt.text} terms={terms}/></span>
  </div>
}

function updatedAt(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short', hour12: false })
}

function SearchResult({ result, terms }: { result: SearchResponse['results'][number]; terms: string[] }) {
  return <Link className="search-result panel" to={'/tasks/' + encodeURIComponent(result.id)}>
    <div className="search-result-heading">
      <h2><Highlight text={result.title} terms={terms}/></h2>
      <span className="search-status" data-status={result.status}>{statusNames[result.status]}</span>
    </div>
    <div className="search-result-meta">
      <span>{providerNames[result.executor]}</span>
      <span><Clock3 size={13}/>{updatedAt(result.updatedAt)}</span>
    </div>
    {result.excerpts.map(excerpt => <SearchExcerptRow key={excerpt.field} excerpt={excerpt} terms={terms}/>) }
  </Link>
}

export function Search() {
  const [params] = useSearchParams()
  const query = params.get('q')?.trim() ?? ''
  const [result, setResult] = useState<SearchResponse>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!query) {
      setResult(undefined)
      setLoading(false)
      setError('')
      return
    }
    const controller = new AbortController()
    setLoading(true)
    setError('')
    const timer = setTimeout(() => {
      void api.search(query, controller.signal).then(value => {
        if (controller.signal.aborted) return
        setResult(value)
        setLoading(false)
      }).catch(value => {
        if (controller.signal.aborted) return
        setError(value instanceof Error ? value.message : '搜索失败')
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
        <h1>全局任务搜索</h1>
        <p className="muted">搜索标题、回复、文件路径和任务元字段。多个关键词需要同时命中。</p>
      </div>
      <SearchIcon size={22} aria-hidden="true"/>
    </div>
    {!query ? <div className="search-empty panel"><SearchIcon size={25}/><strong>输入关键词开始搜索</strong><span>支持任务标题、回复摘录、改动文件路径、执行器、模型、来源和状态。</span></div> :
      loading ? <p className="search-state" role="status">正在搜索…</p> : error ? <p className="search-state error" role="alert">{error}</p> :
        result && result.results.length ? <>
          <p className="search-count" role="status">找到 {result.total} 个任务，显示前 {result.results.length} 个</p>
          <div className="search-results">{result.results.map(item => <SearchResult key={item.id} result={item} terms={terms}/>)}</div>
        </> : <div className="search-empty panel"><FileCode2 size={25}/><strong>没有匹配的任务</strong><span>换一个关键词或减少关键词数量后重试。</span></div>}
  </section>
}
