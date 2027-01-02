import type { MessageKey } from './messages'
import { inboxKind, type InboxKind } from '@relaydock/protocol'
import type { TaskCardState } from '@relaydock/protocol'

export { inboxKind, type InboxKind }

export interface InboxItem {
  task: TaskCardState
  kind: InboxKind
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

export const inboxKindLabels: Record<InboxKind, MessageKey> = {
  needs_review: 'reviewNeeded',
  failed: 'failed',
  suspected_stuck: 'stuck',
  handoff: 'handoffSuggested',
}

export function relativeTime(date: string, now: string) {
  const seconds = Math.max(0, Math.floor((Date.parse(now) - Date.parse(date)) / 1000))
  if (seconds < 60) return seconds + 's'
  if (seconds < 3600) return Math.floor(seconds / 60) + 'm'
  if (seconds < 86400) return Math.floor(seconds / 3600) + 'h'
  return Math.floor(seconds / 86400) + 'd'
}
