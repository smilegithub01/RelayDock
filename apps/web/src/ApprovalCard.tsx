import { useRef, useState } from 'react'
import { Check, FileDiff, X } from 'lucide-react'
import type { TaskCardState } from '@relaydock/protocol'
import { api } from './feed'

export function ApprovalCard({ task, inspect }: { task: TaskCardState; inspect: () => void }) {
  const [confirming, confirm] = useState(false)
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const locked = useRef(false)
  const busy = status === 'sending' || status === 'sent'
  const latest = task.recentLogs.at(-1)

  async function decide(action: 'approve' | 'reject') {
    if (locked.current) return
    locked.current = true
    setStatus('sending')
    try {
      await api.act(task.id, { action })
      // Keep the controls locked until the live feed removes this review.
      setStatus('sent')
    } catch {
      locked.current = false
      setStatus('error')
    }
  }

  return <section className="approval-card" aria-label="任务审批">
    <div className="row gap-2" role="status">
      {status === 'error' ? <span className="failed">审批提交失败，请重试</span> :
        busy ? <span>{status === 'sending' ? '正在提交…' : '已提交，等待状态更新…'}</span> :
        confirming ? <span className="removed">拒绝将停止任务，已有变更会保留</span> :
        <><strong>等待审批</strong><span className="truncate muted" title={latest}>{latest || '暂无日志'}</span></>}
    </div>
    <div className="approval-actions">
      {confirming ? <>
        <button className="stop" disabled={busy} onClick={() => void decide('reject')}>确认拒绝</button>
        <button disabled={busy} onClick={() => { confirm(false); setStatus('idle') }}>取消</button>
      </> : <>
        <button className="accept" disabled={busy} onClick={() => void decide('approve')}><Check size={15}/>接受</button>
        <button disabled={busy} onClick={() => { confirm(true); setStatus('idle') }}><X size={15}/>拒绝</button>
      </>}
      <button disabled={busy} onClick={inspect}><FileDiff size={15}/>查看变更</button>
    </div>
  </section>
}
