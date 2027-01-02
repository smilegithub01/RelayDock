import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { TaskWorktree } from '@relaydock/protocol'
import { ClipboardCheck, TriangleAlert } from 'lucide-react'
import { statusNames } from './shared'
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

export function EvidencePanel({ id, worktree }: { id: string; worktree?: TaskWorktree }) {
  return <section className="evidence" aria-label="验收证据">
    <h2 className="row gap-2"><ClipboardCheck size={16}/>验收证据</h2>
    <Snapshot id={id} name="验收证据" load={api.report}>{({ checks, evidence }) => {
      const { files, totals, tools, steps } = evidence
      const preview = files.slice(0, 3)
      return <>
        <ul className="checks">
          {checks.map(check => {
            // A manual recheck updates the card over SSE without replacing the turn.
            const passed = check.id === 'merge_tree' && worktree ? worktree.mergeTree : check.passed
            return <li key={check.id}>
              {passed === null ? <span className="muted" aria-label="不适用或未知">—</span> :
                passed ? <span className="added" aria-label="通过">✓</span> : <span className="removed" aria-label="未通过">✗</span>}
              {check.label}
            </li>
          })}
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

export function TurnWarning({ id, demo, onHandoff }: { id: string; demo: boolean; onHandoff?: () => void }) {
  const [expanded, toggle] = useState(false)
  return <section className="turn-warning">
    <div className="row justify-between flex-wrap gap-2">
      <div>
        <b className="row gap-2"><TriangleAlert size={16}/>接近会话轮数上限</b>
        <small>{demo ? '演示数据，按模拟轮数提醒。' : '基于实测轮数提醒，CLI 上限未知。'}</small>
      </div>
      <div className="row gap-2 flex-wrap">
        {onHandoff && <button type="button" className="primary" onClick={onHandoff}>交接续跑</button>}
        <button type="button" onClick={() => toggle(!expanded)} aria-expanded={expanded}>{expanded ? '收起' : '查看交接摘要'}</button>
      </div>
    </div>
    {expanded && <div className="brief">
      <Snapshot id={id} name="交接摘要" load={api.brief}>{brief => {
        const { estimatedTokens, basis } = brief.contextEstimate
        return <>
          <b title={basis}>上下文估算 · {estimatedTokens === null ? '暂无估算' : estimatedTokens.toLocaleString() + ' Token'}</b>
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

export function HandoffConfirm({ id, title, demo, onComplete, onCancel }: {
  id: string; title?: string; demo: boolean; onComplete: (childId: string) => void; onCancel: () => void
}) {
  const [brief, setBrief] = useState<Awaited<ReturnType<typeof api.brief>>>()
  const [instruction, setInstruction] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    setBrief(undefined)
    setError('')
    void api.brief(id, controller.signal).then(value => {
      if (!controller.signal.aborted) setBrief(value)
    }, reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '无法加载交接摘要')
    })
    return () => controller.abort()
  }, [id])
  async function confirm() {
    if (!brief || busy) return
    setBusy(true)
    setError('')
    try {
      const child = await api.handoff(id, instruction.trim() ? { prompt: instruction.trim() } : {})
      onComplete(child.id)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '交接失败')
      setBusy(false)
    }
  }
  return <section className="handoff-confirm" aria-label="交接续跑确认">
    <div className="row justify-between gap-2">
      <div>
        <h2>交接续跑</h2>
        <small>将创建新的子任务，当前任务不会自动交接。</small>
      </div>
      <button type="button" onClick={onCancel} disabled={busy}>取消</button>
    </div>
    {error && <p role="alert" className="failed">{error}</p>}
    {!brief && !error && <small role="status">正在加载交接摘要…</small>}
    {brief && <>
      <div className="handoff-preview">
        {title && <p><b>标题</b> {title}</p>}
        <p><b>状态</b> {statusNames[brief.status]} · <b>{demo ? '模拟轮数' : '实测轮数'}</b> {brief.observedTurns}</p>
        <p><b>改动文件</b> {brief.changedFilePaths.length ? brief.changedFilePaths.join(', ') : '暂无记录'}
          {brief.changedFilePathsTruncated && ' …（已截断）'}</p>
        <h3>最后回复摘录{brief.lastReplyExcerptTruncated && '（已截断）'}</h3>
        <p>{brief.lastReplyExcerpt ?? '暂无回复'}</p>
      </div>
      <label className="handoff-instruction">追加指令（可选）
        <textarea aria-label="追加交接指令" value={instruction} onChange={event => setInstruction(event.target.value)}
          maxLength={2000} rows={3} placeholder="例如：先运行剩余检查，再继续修复。" disabled={busy}/>
      </label>
      <button type="button" className="primary" onClick={() => void confirm()} disabled={busy}>
        {busy ? '交接中…' : '确认交接续跑'}
      </button>
    </>}
  </section>
}
