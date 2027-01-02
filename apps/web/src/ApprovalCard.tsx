import { useRef, useState } from 'react'
import { Check, FileDiff, X } from 'lucide-react'
import type { TaskCardState } from '@relaydock/protocol'
import { api } from './feed'

type Decision = 'approve' | 'reject'

export function ApprovalCard({ task, inspect, intent }: {
  task: TaskCardState; inspect: () => void; intent?: Decision
}) {
  // An intent from a notification link is never authorization to submit.
  const [confirming, confirm] = useState(intent)
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const locked = useRef(false)
  const busy = status === 'sending' || status === 'sent'
  const latest = task.recentLogs.at(-1)

  async function decide(action: Decision) {
    if (locked.current) return
    locked.current = true
    setStatus('sending')
    try {
      await api.act(task.id, { action, reviewTurn: task.turn.index })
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
        confirming === 'approve' ? <strong>确认接受第 {task.turn.index} 轮结果？</strong> :
        confirming ? <span className="removed">拒绝将停止任务，已有变更会保留</span> :
        <><strong>等待审批</strong><span className="truncate muted" title={latest}>{latest || '暂无日志'}</span></>}
    </div>
    <div className="approval-actions">
      {confirming ? <>
        <button className={confirming === 'approve' ? 'accept' : 'stop'} disabled={busy} onClick={() => void decide(confirming)}>
          {confirming === 'approve' ? '确认接受' : '确认拒绝'}
        </button>
        <button disabled={busy} onClick={() => { confirm(undefined); setStatus('idle') }}>取消</button>
      </> : <>
        <button className="accept" disabled={busy} onClick={() => void decide('approve')}><Check size={15}/>接受</button>
        <button disabled={busy} onClick={() => { confirm('reject'); setStatus('idle') }}><X size={15}/>拒绝</button>
      </>}
      <button disabled={busy} onClick={inspect}><FileDiff size={15}/>查看变更</button>
    </div>
  </section>
}
