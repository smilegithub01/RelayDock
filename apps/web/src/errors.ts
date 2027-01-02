import { messages, type MessageKey } from './messages'

// Keep server diagnostics available for recovery without matching translated copy.
const requestMessages = new Map([
  ['Verifier must use a different provider from its parent', '独立验收必须使用与父任务不同的执行器'],
  ['A read-only verifier cannot create a worktree', '只读验收不能创建工作树'],
  ['Access token required', '请输入访问令牌'],
  ['Remove the access token from the instruction', '请从指令中移除访问令牌'],
  ['Enter 1–2000 characters', '请输入 1 到 2000 个字符'],
  ['Merged prompt exceeds 2000 characters', '合并后的指令超过 2000 个字符'],
  ['Instruction is no longer queued', '该指令已不在队列中'],
  ['Provider is disabled', '执行器已停用'],
  ['CLI is disabled', 'CLI 已停用'],
  ['Task not found', '找不到任务'],
  ['Conversation unavailable', '会话不可用'],
  ['Action unavailable in this state', '当前状态下无法执行此操作'],
  ['Session expired. Start a new task with summary.', '会话已过期，请使用摘要新建任务。'],
  ['Workspace missing. Start fresh in a new task.', '工作目录不存在，请新建任务。'],
  ['Workspace missing. Choose an existing absolute directory.', '工作目录不存在，请指定已有目录的绝对路径。'],
  ['cwd must be an existing absolute directory', '请指定已有目录的绝对路径'],
  ['worktree requires a Git working directory with a commit', '请选择至少包含一次提交的 Git 工作目录'],
  ['Worktree path contains sensitive information', '工作树路径包含敏感信息'],
  ['Git worktree creation failed. Check repository locks, branch and path.', '无法创建工作树，请检查仓库锁、分支和路径。'],
  ['Worktree operation in progress', '正在操作工作树，请稍后重试'],
  ['Worktree removed', '工作树已清理'],
  ['Worktree identity changed', '工作树已发生变化，请重新检查'],
  ['Worktree action unavailable. Check the completed worktree first.', '请先检查已完成任务的工作树'],
  ['Another task is using this worktree', '其他任务正在使用此工作树'],
  ['Executor still active', '执行器仍在运行'],
  ['Uncommitted files found. Worktree retained.', '发现未提交的文件，已保留工作树。'],
  ['Unable to remove worktree. Check its path and Git status.', '无法移除工作树，请检查路径和 Git 状态。'],
  ['Internal error', '服务内部错误，请稍后重试']
])

export class RequestError extends Error {
  readonly english: string

  constructor(readonly reason: string, status?: number) {
    super(requestMessages.get(reason) ?? (reason || messages.requestFailed.zh + ' ' + (status ?? '—')))
    this.english = reason || messages.requestFailed.en + ' ' + (status ?? '—')
  }
}

export class UiError extends Error {
  constructor(readonly key: MessageKey, options?: ErrorOptions) {
    super(messages[key].zh, options)
  }
}

export function asError(value: unknown, fallback: MessageKey) {
  return value instanceof Error ? value : new UiError(fallback)
}
