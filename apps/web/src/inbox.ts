import { handoffSuggested } from '@relaydock/protocol'
import type { TaskCardState } from '@relaydock/protocol'

export type InboxKind = 'needs_review' | 'failed' | 'suspected_stuck' | 'handoff'

export interface InboxItem {
  task: TaskCardState
  kind: InboxKind
}

/**
 * A task gets one row. The order keeps an approval request actionable when a
 * task also carries a stale failure, stall, or handoff signal.
 */
export function inboxKind(task: TaskCardState): InboxKind | undefined {
  if (task.status === 'needs_review') return 'needs_review'
  if (task.status === 'failed') return 'failed'
  if (task.suspectedStuck) return 'suspected_stuck'
  if (handoffSuggested(task)) return 'handoff'
}

export function inboxItems(tasks: TaskCardState[]): InboxItem[] {
  return tasks.flatMap(task => {
    const kind = inboxKind(task)
    return kind ? [{ task, kind }] : []
  }).toSorted((a, b) => b.task.updatedAt.localeCompare(a.task.updatedAt))
}

export function inboxCount(tasks: TaskCardState[]) {
  return inboxItems(tasks).length
}

export const inboxKindLabels: Record<InboxKind, string> = {
  needs_review: '待审批',
  failed: '失败',
  suspected_stuck: '卡住',
  handoff: '交接建议',
}

export function relativeTime(date: string, now: string) {
  const seconds = Math.max(0, Math.floor((Date.parse(now) - Date.parse(date)) / 1000))
  if (seconds < 60) return seconds + 's'
  if (seconds < 3600) return Math.floor(seconds / 60) + 'm'
  if (seconds < 86400) return Math.floor(seconds / 3600) + 'h'
  return Math.floor(seconds / 86400) + 'd'
}
