import { useI18n } from './i18n'
import { useRef, useState } from 'react'
import { Check, FileDiff, X } from 'lucide-react'
import type { TaskCardState } from '@relaydock/protocol'
import { api } from './feed'

type Decision = 'approve' | 'reject'

export function ApprovalCard({ task, inspect, intent }: {
  task: TaskCardState; inspect: () => void; intent?: Decision
}) {
  const { t, summaryOf } = useI18n()
  // An intent from a notification link is never authorization to submit.
  const blocked = !!task.blockedBy?.length
  const [confirming, confirm] = useState(blocked && intent === 'approve' ? undefined : intent)
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const locked = useRef(false)
  const busy = status === 'sending' || status === 'sent'
  const latest = blocked ? t('dependencyFailed', { task: task.blockedBy.join(', ') }) : summaryOf(task)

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

  return <section className="approval-card" aria-label={t('taskReview')}>
    <div className="row gap-2" role="status">
      {status === 'error' ? <span className="failed">{t('approvalFailed')}</span> :
        busy ? <span>{status === 'sending' ? t('submitting') : t('submitted')}</span> :
        confirming === 'approve' ? <strong>{t('confirmTurn', { turn: task.turn.index })}</strong> :
        confirming ? <span className="removed">{t('rejectHint')}</span> :
        latest === t('awaitingReview') ? <strong className="muted">{latest}</strong> :
        <><strong>{t('awaitingReview')}</strong><span className="truncate muted" title={latest}>{latest || t('noLogs')}</span></>}
    </div>
    <div className="approval-actions">
      {confirming ? <>
        <button className={confirming === 'approve' ? 'accept' : 'stop'} disabled={busy} onClick={() => void decide(confirming)}>
          {confirming === 'approve' ? t('confirmApprove') : t('confirmReject')}
        </button>
        <button disabled={busy} onClick={() => { confirm(undefined); setStatus('idle') }}>{t('cancel')}</button>
      </> : <>
        {!blocked && <button className="accept" disabled={busy} onClick={() => void decide('approve')}><Check size={15}/>{t('approve')}</button>}
        <button disabled={busy} onClick={() => { confirm('reject'); setStatus('idle') }}><X size={15}/>{t('reject')}</button>
      </>}
      <button disabled={busy} onClick={inspect}><FileDiff size={15}/>{t('viewChanges')}</button>
    </div>
  </section>
}
