import { useLayoutEffect, useRef, useState } from 'react'
import { GitBranch } from 'lucide-react'
import { isTerminalStatus } from '@relaydock/protocol'
import type { TaskCardState, TaskWorktree, WorktreeInput } from '@relaydock/protocol'
import { api } from './feed'
import { useCommand } from './shared'

const states = {
  unchecked: '已保留 · 待检查', clean: '已保留 · 干净', dirty: '已保留 · 有改动', removed: '已清理 · 保留分支'
}

export function WorktreeSummary({ tree }: { tree: TaskWorktree }) {
  return <div className="worktree-summary" data-cleanup={tree.cleanup}>
    <div className="row flex-wrap gap-1"><GitBranch size={14}/>Worktree · {states[tree.cleanup]}</div>
    <code>{tree.branch}</code>
    <code>{tree.path}</code>
  </div>
}

export function WorktreePanel({ task, readOnly }: { task: TaskCardState; readOnly?: boolean }) {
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
      if (result.worktree?.cleanup === 'unchecked') return '无法核实工作树，请检查路径和分支。'
      return input.action === 'check' ? '已重新检查' : '清理完成'
    })
  }
  return <section ref={panel} className="evidence worktree-panel" aria-label="Worktree">
    {demo && <small>Demo · 模拟工作树，不会操作文件</small>}
    <WorktreeSummary tree={tree}/>
    {tree.cleanup === 'dirty' && <p>请在上方路径处理未提交、未跟踪或被忽略的文件，再重新检查。</p>}
    {terminal && !demo && <p>
      {tree.baseRef && <>对比 <code>{tree.baseRef.replace(/^refs\/heads\//, '')}</code> · </>}
      {tree.mergeTree === null ? '文本冲突未验证' : tree.mergeTree ? '未发现文本冲突' : '发现文本冲突'}
      <small>仅检查已提交的内容，合并前仍需复核和测试。</small>
    </p>}
    {!readOnly && terminal && tree.cleanup !== 'removed' && <div className="row flex-wrap gap-2">
      {cleanable && confirming ? <>
        <p>确认移除工作树？将保留分支和提交，当前任务无法在原目录续跑。</p>
        <button onClick={() => confirm(false)}>取消</button>
        <button className="stop" disabled={busy} onClick={() => send({ action: 'cleanup', confirm: true })}>确认清理</button>
      </> : <>
        <button disabled={busy} onClick={() => send({ action: 'check' })}>重新检查</button>
        {cleanable && <button disabled={busy} onClick={() => confirm(true)}>清理工作树</button>}
      </>}
    </div>}
    {message && <small role="status">{message}</small>}
  </section>
}
