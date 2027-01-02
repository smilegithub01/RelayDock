import { awaitingFollowUp, isTerminalStatus, pendingTurn } from '@relaydock/protocol'
import type { SteerInput, TaskCardState, TaskStatus } from '@relaydock/protocol'

export function setStatus(card: TaskCardState, status: TaskStatus) {
  const now = new Date().toISOString()
  card.status = status
  if (status === 'stopped') card.blockedBy = []
  card.turn = { ...card.turn, status }
  // A merged follow-up counts once, when it actually starts. Neither a
  // cancelled queue entry nor resuming the same paused turn adds a start.
  if (status !== 'queued' && status !== 'stopped' && !card.turn.startedAt) {
    card.turn.startedAt = now
    card.observedTurns++
  }
  if (['completed', 'failed', 'stopped'].includes(status)) card.turn.finishedAt ??= now
}

// A queued follow-up is a single editable batch. Never mutate previously emitted arrays.
export function changePending(card: TaskCardState, input: SteerInput) {
  const waiting = awaitingFollowUp(card)
  if ('cancel' in input) {
    card.pending = card.pending.filter(item => !input.cancel.includes(item.id))
    if (waiting && !card.pending.length) {
      card.status = card.turn.status
      card.paused = false
      delete card.queuePosition
      return 'dequeue'
    }
  } else {
    card.pending = [...card.pending, { id: crypto.randomUUID(), instruction: input.instruction }]
    if (isTerminalStatus(card.status)) {
      card.status = 'queued'
      return 'enqueue'
    }
  }
  return 'update'
}

export function startFollowUp(card: TaskCardState) {
  delete card.interrupted
  card.turn = pendingTurn(card)
  card.pending = []
  card.stepCurrent = 0
  delete card.stepLabel
  delete card.queuePosition
}
