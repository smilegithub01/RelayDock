import type { MessageKey } from './messages'
import { useI18n } from './i18n'
import { useEffect, useState } from 'react'
import { Bell, Send } from 'lucide-react'
import { Link } from 'react-router'
import { completionPushesPerMinute } from '@relaydock/protocol'
import { api, ApiError } from './feed'
import { Panel } from './shared'

const labels = {
  loading: 'checking', unsupported: 'unsupported', locked: 'locked', error: 'unknownStatus',
  denied: 'denied', off: 'unsubscribed', on: 'subscribed',
} as const
type Status = keyof typeof labels
type Device = { manager: PushManager; publicKey: Uint8Array<ArrayBuffer>; subscription: PushSubscription | null }

function supported() {
  return window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

function matchesKey(device: Device) {
  const key = device.subscription?.options.applicationServerKey
  if (!key || key.byteLength !== device.publicKey.byteLength) return false
  return new Uint8Array(key).every((value, index) => value === device.publicKey[index])
}

async function statusOf(device: Device): Promise<{ status: Status; notifyCompleted?: boolean }> {
  if (Notification.permission === 'denied') return { status: 'denied' }
  if (!device.subscription || !matchesKey(device) || Notification.permission !== 'granted') return { status: 'off' }
  const { subscribed, notifyCompleted } = await api.pushStatus(device.subscription.endpoint)
  return { status: subscribed ? 'on' : 'off', notifyCompleted }
}

async function register(subscription: PushSubscription, notifyCompleted: boolean) {
  const { p256dh, auth } = subscription.toJSON().keys ?? {}
  if (!p256dh || !auth) throw new Error('Missing subscription keys')
  await api.subscribe({ endpoint: subscription.endpoint, keys: { p256dh, auth }, notifyCompleted })
}

async function enable(device: Device, notifyCompleted: boolean) {
  // Ask from the button gesture, after the worker and application key are ready.
  if (Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted') return
  if (device.subscription && !matchesKey(device)) await device.subscription.unsubscribe()
  const subscription = await device.manager.subscribe({ userVisibleOnly: true, applicationServerKey: device.publicKey })
  await register(subscription, notifyCompleted)
}

export function PushSettings() {
  const { t } = useI18n()
  const [status, setStatus] = useState<Status>('loading')
  const [notifyCompleted, setNotifyCompleted] = useState(true)
  const [device, setDevice] = useState<Device>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<MessageKey>()
  const [attempt, retry] = useState(0)

  useEffect(() => {
    if (!supported()) return setStatus('unsupported')
    if (Notification.permission === 'denied') return setStatus('denied')
    const controller = new AbortController()
    const { signal } = controller
    const timer = setTimeout(() => {
      controller.abort()
      setStatus('error')
    }, 10000)
    async function load() {
      const config = await api.pushConfig(signal)
      const raw = atob(config.publicKey.replaceAll('-', '+').replaceAll('_', '/'))
      const publicKey = Uint8Array.from(raw, char => char.charCodeAt(0))
      const { pushManager: manager } = await navigator.serviceWorker.ready
      const next = { manager, publicKey, subscription: await manager.getSubscription() }
      const state = await statusOf(next)
      if (!signal.aborted) {
        setDevice(next)
        setStatus(state.status)
        setNotifyCompleted(state.notifyCompleted ?? true)
      }
    }
    void load().catch(error => {
      if (!signal.aborted) setStatus(error instanceof ApiError && error.status === 403 ? 'locked' : 'error')
    }).finally(() => clearTimeout(timer))
    return () => { controller.abort(); clearTimeout(timer) }
  }, [attempt])

  async function change(action: 'enable' | 'disable' | 'test' | 'completion') {
    if (!device || busy) return
    setBusy(true)
    setMessage(undefined)
    try {
      if (action === 'enable') await enable(device, notifyCompleted)
      else if (device.subscription) {
        if (action === 'disable') {
          await api.unsubscribe(device.subscription.endpoint)
          await device.subscription.unsubscribe()
        } else if (action === 'completion') {
          await register(device.subscription, !notifyCompleted)
        } else {
          await api.testPush(device.subscription.endpoint)
          setMessage('pushSent')
        }
      }
    } catch {
      setMessage(action === 'test' ? 'pushTestError' : 'pushError')
    } finally {
      try {
        const next = { ...device, subscription: await device.manager.getSubscription() }
        setDevice(next)
        const state = await statusOf(next)
        setStatus(state.status)
        if (state.status === 'on') setNotifyCompleted(state.notifyCompleted ?? true)
      } catch { setStatus('error') }
      setBusy(false)
    }
  }

  const active = status === 'on'
  return <Panel className="push-settings mb-4">
    <div className="row gap-2 flex-wrap">
      <Bell size={17} aria-hidden="true"/>
      <h2 className="grow">{t('push')}</h2>
      <span className={active ? 'added' : 'muted'} role="status">{busy ? t('processing') : t(labels[status])}</span>
    </div>
    <p>{t('pushHint')}</p>
    {(active || status === 'off') && <>
      <label className="row gap-2 switch">{t('completionAlerts')}
        <input type="checkbox" role="switch" className="ml-auto" checked={notifyCompleted} disabled={busy}
          aria-describedby="completion-note" onChange={event => {
            if (active) void change('completion')
            else setNotifyCompleted(event.target.checked)
          }}/>
      </label>
      <p id="completion-note" className="muted">{t('completionHint', { limit: completionPushesPerMinute })}</p>
    </>}
    <div className="row gap-2 flex-wrap">
      {status === 'error'
        ? <button onClick={() => { setStatus('loading'); retry(attempt + 1) }}>{t('recheck')}</button>
        : <button className={active ? '' : 'primary'} disabled={busy || (!active && status !== 'off')}
            onClick={() => void change(active ? 'disable' : 'enable')}>{active ? t('disablePush') : t('enablePush')}</button>}
      <button disabled={busy || !active} onClick={() => void change('test')}><Send size={14}/>{t('testPush')}</button>
      <Link to="/inbox">{t('openInbox')}</Link>
    </div>
    <p className="muted">{t('iosPush')}</p>
    {status === 'denied' && <p role="alert">{t('allowPush')}</p>}
    {status === 'unsupported' && <p role="alert">{t('pushRequiresHttps')}</p>}
    {status === 'locked' && <p role="alert">{t('pushRequiresAuth')}</p>}
    {status === 'error' && <p role="alert">{t('pushStatusError')}</p>}
    {message && <p role="status">{t(message)}</p>}
  </Panel>
}
