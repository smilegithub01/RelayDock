import { asError } from './errors'
import { useI18n } from './i18n'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { EvidenceField, TaskVerification, TaskWorktree } from '@relaydock/protocol'
import { ClipboardCheck, ListChecks, ShieldCheck, TriangleAlert } from 'lucide-react'
import { statusNames } from './shared'
import { api } from './feed'

function Snapshot<T>({ id, name, load, children }: {
  id: string; name: string; load: (id: string, signal: AbortSignal) => Promise<T>; children: (value: T) => ReactNode
}) {
  const { t } = useI18n()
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
    {t('loadError', { name })}<button onClick={() => retry(attempt + 1)}>{t('retry')}</button>
  </div>
  return data ? children(data) : <small role="status">{t('loadingData', { name })}</small>
}

function Lines({ additions, deletions }: { additions: number; deletions: number }) {
  const { fmt } = useI18n()
  return <span className="whitespace-nowrap">
    <span className="added">+{fmt.number(additions)}</span> <span className="removed">−{fmt.number(deletions)}</span>
  </span>
}

export function EvidencePanel({ id, worktree }: { id: string; worktree?: TaskWorktree }) {
  const { t, fmt, checkLabel } = useI18n()
  return <section className="evidence" aria-label={t('evidence')}>
    <h2 className="row gap-2"><ClipboardCheck size={16}/>{t('evidence')}</h2>
    <Snapshot id={id} name={t('evidence')} load={api.report}>{({ checks, evidence }) => {
      const { files, totals, tools, steps } = evidence
      const preview = files.slice(0, 3)
      return <>
        <ul className="checks">
          {checks.map(check => {
            // A manual recheck updates the card over SSE without replacing the turn.
            const passed = check.id === 'merge_tree' && worktree ? worktree.mergeTree : check.passed
            return <li key={check.id}>
              {passed === null ? <span className="muted" aria-label={t('unknown')}>—</span> :
                passed ? <span className="added" aria-label={t('passed')}>✓</span> : <span className="removed" aria-label={t('notPassed')}>✗</span>}
              {checkLabel(check.label)}
            </li>
          })}
        </ul>
        <small>{t('unknownHint')}</small>
        <div className="evidence-files">
          <div className="row justify-between"><b>{t('netChanges')} {fmt.files(totals.files)}</b><Lines {...totals}/></div>
          {preview.map(file => <div className="row justify-between gap-2" key={file.path}>
            <code>{file.path}</code><Lines {...file}/>
          </div>)}
          {totals.files > preview.length && <small>{t('preview', { count: preview.length })}</small>}
        </div>
        <p>{t('tools')} {fmt.number(tools.total)} · {t('success')} {fmt.number(tools.ok)} · {t('errors')} {fmt.number(tools.error)} · {t('running')} {fmt.number(tools.running)}</p>
        <p>{t('steps')} {fmt.number(steps.total)} · {t('done')} {fmt.number(steps.done)} · {t('failed')} {fmt.number(steps.failed)} · {t('active')} {fmt.number(steps.active)} · {t('pending')} {fmt.number(steps.pending)}</p>
      </>
    }}</Snapshot>
  </section>
}

function Result({ passed }: { passed: boolean }) {
  const { t } = useI18n()
  return <strong className={passed ? 'added' : 'removed'}>{t(passed ? 'passed' : 'notPassed')}</strong>
}

export function VerificationPanel({ value }: { value?: TaskVerification }) {
  const { t, fmt, checkLabel } = useI18n()
  const { validation, verdict, evidencePackage: pack } = value ?? {}
  const values: Partial<Record<EvidenceField, string | number>> = pack ? {
    commit: pack.commit.slice(0, 12), 'tests.command': pack.tests.command,
    'tests.passed': fmt.number(pack.tests.passed), 'tests.total': fmt.number(pack.tests.total),
    changedFiles: fmt.number(pack.changedFiles.length), screenshots: pack.screenshots.length || undefined,
    'tunnelCheck.status': pack.tunnelCheck?.status,
    'tunnelCheck.checkedAt': pack.tunnelCheck && fmt.dateTime(pack.tunnelCheck.checkedAt),
    skipReason: pack.skipReason
  } : {}
  return <section className="verification" aria-label={t('evidenceChecklist')}>
    <h2><ListChecks size={16}/>{t('evidenceChecklist')}{validation && <Result passed={validation.passed}/>}</h2>
    {validation ? <ul>
      {validation.checks.map(({ field, passed, reason }) => <li key={field}>
        <span>{t(field)}</span><small>{values[field] ?? checkLabel(reason)}</small><Result passed={passed}/>
      </li>)}
    </ul> : <small>{t('noEvidencePackage')}</small>}
    <h2><ShieldCheck size={16}/>{t('verifierVerdict')}{verdict && <Result passed={verdict.verdict === 'pass'}/>}</h2>
    {verdict ? <>
      {verdict.issue && <p className="failed">{t(verdict.issue)}</p>}
      {verdict.checks.map(({ check, result, evidence, missing }, index) => <div className="verdict-check" key={index}>
        <div><b>{check}</b><Result passed={result === 'pass'}/></div>
        <p><small>{t('evidenceReference')}</small> {evidence}</p>
        {missing && <p><small>{t('missingProof')}</small> {missing}</p>}
      </div>)}
    </> : <small>{t('noVerdict')}</small>}
  </section>
}

export function TurnWarning({ id, demo, onHandoff }: { id: string; demo: boolean; onHandoff?: () => void }) {
  const { t, fmt, checkLabel } = useI18n()
  const [expanded, toggle] = useState(false)
  return <section className="turn-warning">
    <div className="row justify-between flex-wrap gap-2">
      <div>
        <b className="row gap-2"><TriangleAlert size={16}/>{t('turnLimit')}</b>
        <small>{demo ? t('demoLimitHint') : t('limitHint')}</small>
      </div>
      <div className="row gap-2 flex-wrap">
        {onHandoff && <button type="button" className="primary" onClick={onHandoff}>{t('handoff')}</button>}
        <button type="button" onClick={() => toggle(!expanded)} aria-expanded={expanded}>{expanded ? t('collapse') : t('viewBrief')}</button>
      </div>
    </div>
    {expanded && <div className="brief">
      <Snapshot id={id} name={t('brief')} load={api.brief}>{brief => {
        const { estimatedTokens, basis } = brief.contextEstimate
        return <>
          <b title={checkLabel(basis)}>{t('estimate')} {estimatedTokens === null ? t('noEstimate') : fmt.number(estimatedTokens) + ' Token'}</b>
          <small>{t('estimateHint')}</small>
          <h3>{t('firstPrompt')}{brief.firstPromptExcerptTruncated && t('truncated')}</h3>
          <p>{brief.firstPromptExcerpt ?? t('noPrompts')}</p>
          <h3>{t('recentReply')}{brief.lastReplyExcerptTruncated && t('truncated')}</h3>
          <p>{brief.lastReplyExcerpt ?? t('noReply')}</p>
        </>
      }}</Snapshot>
    </div>}
  </section>
}

export function HandoffConfirm({ id, title, demo, onComplete, onCancel }: {
  id: string; title?: string; demo: boolean; onComplete: (childId: string) => void; onCancel: () => void
}) {
  const { t, fmt, errorText } = useI18n()
  const [brief, setBrief] = useState<Awaited<ReturnType<typeof api.brief>>>()
  const [instruction, setInstruction] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Error>()
  useEffect(() => {
    const controller = new AbortController()
    setBrief(undefined)
    setError(undefined)
    void api.brief(id, controller.signal).then(value => {
      if (!controller.signal.aborted) setBrief(value)
    }, reason => {
      if (!controller.signal.aborted) setError(asError(reason, 'briefError'))
    })
    return () => controller.abort()
  }, [id])
  async function confirm() {
    if (!brief || busy) return
    setBusy(true)
    setError(undefined)
    try {
      const child = await api.handoff(id, instruction.trim() ? { prompt: instruction.trim() } : {})
      onComplete(child.id)
    } catch (reason) {
      setError(asError(reason, 'handoffError'))
      setBusy(false)
    }
  }
  return <section className="handoff-confirm" aria-label={t('confirmHandoff')}>
    <div className="row justify-between gap-2">
      <div>
        <h2>{t('handoff')}</h2>
        <small>{t('handoffHint')}</small>
      </div>
      <button type="button" onClick={onCancel} disabled={busy}>{t('cancel')}</button>
    </div>
    {error && <p role="alert" className="failed">{errorText(error)}</p>}
    {!brief && !error && <small role="status">{t('loadingBrief')}</small>}
    {brief && <>
      <div className="handoff-preview">
        {title && <p><b>{t('title')}</b> {title}</p>}
        <p><b>{t('status')}</b> {t(statusNames[brief.status])} · <b>{demo ? t('demoTurns') : t('observedTurns')}</b> {fmt.number(brief.observedTurns)}</p>
        <p><b>{t('modifiedFiles')}</b> {brief.changedFilePaths.length ? brief.changedFilePaths.join(', ') : t('noRecords')}
          {brief.changedFilePathsTruncated && ' …' + t('truncated')}</p>
        <h3>{t('replyExcerpt')}{brief.lastReplyExcerptTruncated && t('truncated')}</h3>
        <p>{brief.lastReplyExcerpt ?? t('noReply')}</p>
      </div>
      <label className="handoff-instruction">{t('optionalInstructions')}
        <textarea aria-label={t('handoffInstructions')} value={instruction} onChange={event => setInstruction(event.target.value)}
          maxLength={2000} rows={3} placeholder={t('instructionExample')} disabled={busy}/>
      </label>
      <button type="button" className="primary" onClick={() => void confirm()} disabled={busy}>
        {busy ? t('handingOff') : t('confirmTransfer')}
      </button>
    </>}
  </section>
}
