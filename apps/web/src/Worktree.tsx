import { useI18n } from './i18n'
import { useLayoutEffect, useRef, useState } from 'react'
import { GitBranch } from 'lucide-react'
import { isTerminalStatus } from '@relaydock/protocol'
import type { TaskCardState, TaskWorktree, WorktreeInput } from '@relaydock/protocol'
import { api } from './feed'
import { useCommand } from './shared'

const states = {
  unchecked: 'treeUnchecked', clean: 'treeClean', dirty: 'treeDirty', removed: 'removedTree'
} as const

export function WorktreeSummary({ tree }: { tree: TaskWorktree }) {
  const { t } = useI18n()
  return <div className="worktree-summary" data-cleanup={tree.cleanup}>
    <div className="row flex-wrap gap-1"><GitBranch size={14}/>{t('worktree')} · {t(states[tree.cleanup])}</div>
    <code>{tree.branch}</code>
    <code>{tree.path}</code>
  </div>
}

export function WorktreePanel({ task, readOnly }: { task: TaskCardState; readOnly?: boolean }) {
  const { t } = useI18n()
  const panel = useRef<HTMLElement>(null)
  const [confirming, confirm] = useState(false)
  const { run, message, busy } = useCommand()
  const tree = task.worktree!
  const terminal = isTerminalStatus(task.status)
  const cleanable = task.status === 'completed' && tree.cleanup === 'clean'
  const demo = task.executor === 'mock'
  useLayoutEffect(() => {
    if (confirming || message) panel.current?.scrollIntoView?.({ block: 'nearest' })
  }, [confirming, message, tree.cleanup])
  function send(input: WorktreeInput) {
    confirm(false)
    void run(async () => {
      const result = await api.worktree(task.id, input)
      if (result.worktree?.cleanup === 'unchecked') return 'treeError'
      return input.action === 'check' ? 'checked' : 'cleaned'
    })
  }
  return <section ref={panel} className="evidence worktree-panel" aria-label={t('worktree')}>
    {demo && <small>{t('demoTree')}</small>}
    <WorktreeSummary tree={tree}/>
    {tree.cleanup === 'dirty' && <p>{t('dirtyHint')}</p>}
    {terminal && !demo && <p>
      {tree.baseRef && <>{t('compare')} <code>{tree.baseRef.replace(/^refs\/heads\//, '')}</code> · </>}
      {tree.mergeTree === null ? t('conflictUnknown') : tree.mergeTree ? t('noConflicts') : t('conflicts')}
      <small>{t('conflictHint')}</small>
    </p>}
    {!readOnly && terminal && tree.cleanup !== 'removed' && <div className="row flex-wrap gap-2">
      {cleanable && confirming ? <>
        <p>{t('cleanupHint')}</p>
        <button onClick={() => confirm(false)}>{t('cancel')}</button>
        <button className="stop" disabled={busy} onClick={() => send({ action: 'cleanup', confirm: true })}>{t('confirmRemove')}</button>
      </> : <>
        <button disabled={busy} onClick={() => send({ action: 'check' })}>{t('recheck')}</button>
        {cleanable && <button disabled={busy} onClick={() => confirm(true)}>{t('removeTree')}</button>}
      </>}
    </div>}
    {message && <small role="status">{message}</small>}
  </section>
}
