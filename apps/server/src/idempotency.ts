// Private to the checkpoint. Neither the key nor the expiry belongs on the event stream.
export interface Receipt {
  key: string
  expiresAt: number
}

const ttl = 24 * 60 * 60 * 1000

export class Idempotency {
  private readonly accepted = new Map<string, { id: string; expiresAt: number }>()
  private readonly byTask = new Map<string, Receipt[]>()
  private readonly pending = new Map<string, { id: string; done: Promise<void> }>()

  restore(id: string, receipts: Receipt[] = []) {
    const active = receipts.filter(receipt => receipt.expiresAt > Date.now())
    if (active.length) this.byTask.set(id, active)
    for (const { key, expiresAt } of active) this.accepted.set(key, { id, expiresAt })
  }

  forTask(id: string) {
    return this.byTask.get(id)?.filter(receipt => receipt.expiresAt > Date.now()) ?? []
  }

  // Hold the first queued snapshot until it can include the matching receipt.
  submitting(id: string) {
    return Array.from(this.pending.values()).some(request => request.id === id)
  }

  async run(key: string, id: string, operation: (id: string) => Promise<void>, commit: (id: string) => void) {
    const previous = this.accepted.get(key)
    if (previous && previous.expiresAt > Date.now()) return { id: previous.id, deduplicated: true }
    const pending = this.pending.get(key)
    if (pending) {
      await pending.done
      return { id: pending.id, deduplicated: true }
    }

    // Reserve before even synchronous adapter events or async directory/model lookups.
    const done = Promise.resolve().then(() => operation(id)).then(() => {
      this.restore(id, [...this.forTask(id), { key, expiresAt: Date.now() + ttl }])
      commit(id)
    })
    this.pending.set(key, { id, done })
    try {
      await done
      return { id, deduplicated: false }
    } finally {
      this.pending.delete(key)
    }
  }
}
