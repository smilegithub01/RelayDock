import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { ClipboardCheck, TriangleAlert } from 'lucide-react'
import { api } from './feed'

function Snapshot<T>({ id, name, load, children }: {
  id: string; name: string; load: (id: string, signal: AbortSignal) => Promise<T>; children: (value: T) => ReactNode
}) {
  const [data, setData] = useState<T>()
  const [error, failed] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    failed(false)
    setData(undefined)
    void load(id, controller.signal).then(value => {
      if (!controller.signal.aborted) setData(value)
    }, () => {
      if (!controller.signal.aborted) failed(true)
    })
    return () => controller.abort()
  }, [id, load, attempt])
  if (error) return <div role="alert" className="row gap-3 failed">
    无法加载{name}<button onClick={() => retry(attempt + 1)}>重试</button>
  </div>
  return data ? children(data) : <small role="status">正在加载{name}…</small>
}

function Lines({ additions, deletions }: { additions: number; deletions: number }) {
  return <span className="whitespace-nowrap">
    <span className="added">+{additions}</span> <span className="removed">−{deletions}</span>
  </span>
}

export function EvidencePanel({ id }: { id: string }) {
  return <section className="evidence" aria-label="验收证据">
    <h2 className="row gap-2"><ClipboardCheck size={16}/>验收证据</h2>
    <Snapshot id={id} name="验收证据" load={api.report}>{({ checks, evidence }) => {
      const { files, totals, tools, steps } = evidence
      const preview = files.slice(0, 3)
      return <>
        <ul className="checks">
          {checks.map(({ id, label, passed }) => <li key={id}>
            {passed === null ? <span className="muted" aria-label="不适用或未知">—</span> :
              passed ? <span className="added" aria-label="通过">✓</span> : <span className="removed" aria-label="未通过">✗</span>}
            {label}
          </li>)}
        </ul>
        <small>— 表示不适用或未知</small>
        <div className="evidence-files">
          <div className="row justify-between"><b>净变更 · {totals.files} 个文件</b><Lines {...totals}/></div>
          {preview.map(file => <div className="row justify-between gap-2" key={file.path}>
            <code>{file.path}</code><Lines {...file}/>
          </div>)}
          {totals.files > preview.length && <small>仅列出前 {preview.length} 个文件</small>}
        </div>
        <p>工具 {tools.total} · 成功 {tools.ok} · 错误 {tools.error} · 运行中 {tools.running}</p>
        <p>步骤 {steps.total} · 完成 {steps.done} · 失败 {steps.failed} · 进行中 {steps.active} · 待执行 {steps.pending}</p>
      </>
    }}</Snapshot>
  </section>
}

export function TurnWarning({ id }: { id: string }) {
  const [expanded, toggle] = useState(false)
  return <section className="turn-warning">
    <div className="row justify-between flex-wrap gap-2">
      <div>
        <b className="row gap-2"><TriangleAlert size={16}/>接近会话轮数上限</b>
        <small>基于实测轮数提醒，CLI 上限未知。</small>
      </div>
      <button onClick={() => toggle(!expanded)} aria-expanded={expanded}>{expanded ? '收起' : '查看交接 brief'}</button>
    </div>
    {expanded && <div className="brief">
      <Snapshot id={id} name="交接 brief" load={api.brief}>{brief => {
        const { estimatedTokens, basis } = brief.contextEstimate
        return <>
          <b title={basis}>上下文估算 · {estimatedTokens === null ? '暂无估算' : estimatedTokens.toLocaleString() + ' tokens'}</b>
          <small>依据已保存的提示和回复估算，仅供交接参考。</small>
          <h3>首次提示{brief.firstPromptExcerptTruncated && '（已截断）'}</h3>
          <p>{brief.firstPromptExcerpt ?? '暂无提示'}</p>
          <h3>最近回复{brief.lastReplyExcerptTruncated && '（已截断）'}</h3>
          <p>{brief.lastReplyExcerpt ?? '暂无回复'}</p>
        </>
      }}</Snapshot>
    </div>}
  </section>
}
