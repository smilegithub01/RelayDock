// Private to the checkpoint. Neither the key nor the expiry belongs on the event stream.
export interface Receipt {
  key: string
  expiresAt: number
}

const ttl = 24 * 60 * 60 * 1000

export class Idempotency {
  private readonly accepted = new Map<string, string>()
  private readonly byTask = new Map<string, Receipt[]>()
  private nextSweep = Infinity
  private readonly pending = new Map<string, { id: string; done: Promise<void> }>()

  restore(id: string, receipts: Receipt[] = []) {
    const now = Date.now()
    for (const receipt of receipts) {
      if (receipt.expiresAt <= now) continue
      const items = this.byTask.get(id) ?? []
      items.push(receipt)
      this.byTask.set(id, items)
      this.accepted.set(receipt.key, id)
      this.nextSweep = Math.min(this.nextSweep, receipt.expiresAt)
    }
  }

  // Forget expired keys even on tasks that never receive another command.
  sweep() {
    const now = Date.now()
    if (now < this.nextSweep) return
    this.nextSweep = Infinity
    for (const [id, receipts] of this.byTask) {
      const active = receipts.filter(({ key, expiresAt }) => {
        if (expiresAt <= now) {
          this.accepted.delete(key)
          return false
        }
        this.nextSweep = Math.min(this.nextSweep, expiresAt)
        return true
      })
      if (active.length) this.byTask.set(id, active)
      else this.byTask.delete(id)
    }
  }

  forTask(id: string) {
    return this.byTask.get(id) ?? []
  }

  // Hold the first queued snapshot until it can include the matching receipt.
  submitting(id: string) {
    for (const request of this.pending.values()) if (request.id === id) return true
    return false
  }

  async run(key: string, id: string, operation: (id: string) => Promise<void>, commit: (id: string) => void) {
    this.sweep()
    const previous = this.accepted.get(key)
    if (previous) return { id: previous, deduplicated: true }
    const pending = this.pending.get(key)
    if (pending) {
      await pending.done
      return { id: pending.id, deduplicated: true }
    }

    // Reserve before even synchronous adapter events or async directory/model lookups.
    const done = Promise.resolve().then(() => operation(id)).then(() => {
      this.restore(id, [{ key, expiresAt: Date.now() + ttl }])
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
