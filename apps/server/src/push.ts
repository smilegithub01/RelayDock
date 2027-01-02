import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { completionPushesPerMinute, handoffSuggested, inboxKind, isDispatchTitle, pushTitleLimit } from '@relaydock/protocol'
import type { InboxKind, PushPayload, PushRegistration, PushStatus, TaskCardState } from '@relaydock/protocol'
import { redactor } from './redact.js'
import type { EventStore } from './store.js'
import { saveSnapshot } from './snapshots.js'
import { compactTitle } from './taskQueries.js'
import { registration, sendPush, vapidKey } from './webPush.js'

function completionTitle(task: TaskCardState, redact: (text: string) => string) {
  // Most cards use the first prompt line as their title. Never copy that to a lock screen.
  const title = task.title.trim()
  if (task.explicitTitle !== true || !isDispatchTitle(title) || redact(title) !== title ||
      /[/\\@\p{Cf}]|\[redacted\]/iu.test(title)) return '任务 ' + task.id.slice(2, 10)
  return compactTitle(title, pushTitleLimit)
}

class Subscriptions {
  private readonly vapid: ReturnType<typeof vapidKey>
  private devices = new Map<string, PushRegistration>()
  private readonly completions = new Map<string, number[]>()

  constructor(private readonly path: string, private readonly subject: string) {
    if (!existsSync(path)) {
      this.vapid = vapidKey()
      this.save(this.devices)
      return
    }
    const saved = JSON.parse(readFileSync(path, 'utf8')) as { privateKey: string; devices: unknown[] }
    if (!saved.privateKey || !Array.isArray(saved.devices)) throw new Error('Invalid push storage')
    this.vapid = vapidKey(saved.privateKey)
    for (const item of saved.devices) {
      const device = registration(item)
      if (!device) throw new Error('Invalid stored subscription')
      this.devices.set(device.endpoint, device)
    }
  }

  get publicKey() { return this.vapid.publicKey }

  private save(devices: Map<string, PushRegistration>) {
    // Atomic mode-0600 replacement, without backups that could revive a removed subscription.
    saveSnapshot(this.path, {
      privateKey: this.vapid.key.export({ type: 'pkcs8', format: 'pem' }), devices: [...devices.values()]
    }, false)
    this.devices = devices
  }

  status(endpoint: string): PushStatus {
    const device = this.devices.get(endpoint)
    return device ? { subscribed: true, notifyCompleted: device.notifyCompleted ?? true } : { subscribed: false }
  }

  set(device: PushRegistration) {
    device.notifyCompleted ??= this.devices.get(device.endpoint)?.notifyCompleted ?? true
    this.save(new Map(this.devices).set(device.endpoint, device))
  }

  remove(endpoint: string) {
    const next = new Map(this.devices)
    if (next.delete(endpoint)) this.save(next)
    this.completions.delete(endpoint)
  }

  private async deliver(device: PushRegistration, payload: PushPayload) {
    try {
      const status = await sendPush(device, payload, this.vapid, this.subject)
      if ((status === 404 || status === 410) && this.devices.get(device.endpoint) === device)
        this.remove(device.endpoint)
      return status >= 200 && status < 300
    } catch {
      // A delivery failure must not interrupt the adapter or log a capability URL.
      return false
    }
  }

  test(endpoint: string) {
    const device = this.devices.get(endpoint)
    return device && this.deliver(device, { kind: 'test' })
  }

  notify(payload: PushPayload) {
    for (const device of this.devices.values()) {
      if (payload.kind === 'completed' || payload.kind === 'demo:completed') {
        if (device.notifyCompleted === false) continue
        // Reserve before async delivery. Drop excess completions without delaying blocking alerts.
        const now = Date.now()
        const recent = (this.completions.get(device.endpoint) ?? []).filter(ts => now - ts < 60_000)
        if (recent.length >= completionPushesPerMinute) continue
        this.completions.set(device.endpoint, [...recent, now])
      }
      void this.deliver(device, payload)
    }
  }
}

export function pushService(store: EventStore, env: NodeJS.ProcessEnv) {
  if (!env.RELAYDOCK_TOKEN || !env.RELAYDOCK_DATA_DIR) return
  const path = join(env.RELAYDOCK_DATA_DIR, 'relaydock-push.json')
  const subject = env.RELAYDOCK_VAPID_SUBJECT || 'https://github.com/smilegithub01/RelayDock'
  let subscriptions: Subscriptions | undefined
  function open() {
    if (!subscriptions) {
      try { subscriptions = new Subscriptions(path, subject) }
      catch { return undefined } // Never surface private snapshot parsing errors.
    }
    return subscriptions
  }
  if (existsSync(path)) open()

  // Remember the last turn per reason, even across a temporary queued follow-up.
  // Handoff is a single threshold crossing, not a reminder on every subsequent turn.
  const redact = redactor(env)
  const seen = new Map<string, Partial<Record<InboxKind | 'completed', number>>>()
  function observe(task: TaskCardState, restored = false) {
    const kind = inboxKind(task)
    const marks = seen.get(task.id) ?? {}
    const turn = task.turn.index
    const fresh = kind === 'handoff' ? marks.handoff === undefined : kind && marks[kind] !== turn
    const completed = task.status === 'completed' && (marks.completed ?? 0) < turn
    if (completed || (restored && task.turn.status === 'completed')) marks.completed = turn
    if (handoffSuggested(task)) marks.handoff ??= turn
    if (kind && kind !== 'handoff') marks[kind] = turn
    if (restored && (task.turn.status === 'needs_review' || task.turn.status === 'failed'))
      marks[task.turn.status] = turn
    seen.set(task.id, marks)
    if (restored || task.archived) return
    const demo = task.executor === 'mock'
    if (kind && fresh) subscriptions?.notify({ taskId: task.id, kind: demo ? `demo:${kind}` : kind })
    if (completed) subscriptions?.notify({
      taskId: task.id, kind: demo ? 'demo:completed' : 'completed',
      executor: task.executor, title: completionTitle(task, redact)
    })
  }
  for (const task of store.tasks()) observe(task, true)
  store.subscribe(event => {
    if (event.type === 'task.state') observe(event.payload)
  })
  return open
}
