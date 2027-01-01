import { isTerminalStatus } from '@relaydock/protocol'
import type { TaskCardState, TaskWaitResult } from '@relaydock/protocol'
import type { EventStore } from './store.js'

function summary({ id, status, updatedAt }: TaskCardState, timedOut: boolean): TaskWaitResult {
  return { id, status, updatedAt, timedOut }
}

export function waitForTask(store: EventStore, task: TaskCardState, timeoutMs: number, signal: AbortSignal) {
  if (isTerminalStatus(task.status)) return summary(task, false)
  if (signal.aborted) return

  return new Promise<TaskWaitResult | undefined>(resolve => {
    const finish = (result?: TaskWaitResult) => {
      clearTimeout(timer)
      unsubscribe()
      signal.removeEventListener('abort', abort)
      resolve(result)
    }
    const abort = () => finish()
    const timer = setTimeout(() => finish(summary(store.detail(task.id)!.task, true)), timeoutMs)
    const unsubscribe = store.subscribe(event => {
      if (event.type !== 'task.state' || event.payload.id !== task.id) return
      // An intermediate turn can complete just before a pending follow-up is queued.
      if (isTerminalStatus(event.payload.status) && !event.payload.pending.length)
        finish(summary(event.payload, false))
    })
    signal.addEventListener('abort', abort, { once: true })
  })
}
