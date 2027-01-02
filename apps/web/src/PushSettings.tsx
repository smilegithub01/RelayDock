import { useEffect, useState } from 'react'
import { Bell, Send } from 'lucide-react'
import { Link } from 'react-router'
import { completionPushesPerMinute } from '@relaydock/protocol'
import { api, ApiError } from './feed'
import { Panel } from './shared'

const labels = {
  loading: '正在检查', unsupported: '环境不支持', locked: '未启用认证', error: '状态未知',
  denied: '权限被拒绝', off: '未订阅', on: '已订阅',
}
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
  if (!p256dh || !auth) throw new Error('缺少订阅密钥')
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
  const [status, setStatus] = useState<Status>('loading')
  const [notifyCompleted, setNotifyCompleted] = useState(true)
  const [device, setDevice] = useState<Device>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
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
    setMessage('')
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
          setMessage('推送服务已接收测试请求，请查看设备通知。')
        }
      }
    } catch {
      setMessage(action === 'test' ? '测试推送失败，请检查订阅和网络。' : '未能完成操作，请检查权限和网络后重试。')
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
      <h2 className="grow">手机任务推送</h2>
      <span className={active ? 'added' : 'muted'} role="status">{busy ? '处理中…' : labels[status]}</span>
    </div>
    <p>开启后会提醒待审批、任务失败、疑似卡住和交接建议。审批仍需确认。</p>
    {(active || status === 'off') && <>
      <label className="row gap-2 switch">任务完成通知
        <input type="checkbox" role="switch" className="ml-auto" checked={notifyCompleted} disabled={busy}
          aria-describedby="completion-note" onChange={event => {
            if (active) void change('completion')
            else setNotifyCompleted(event.target.checked)
          }}/>
      </label>
      <p id="completion-note" className="muted">每分钟最多推送 {completionPushesPerMinute} 条完成通知。锁屏可能显示执行器和短标题，未单独命名时显示任务编号。</p>
    </>}
    <div className="row gap-2 flex-wrap">
      {status === 'error'
        ? <button onClick={() => { setStatus('loading'); retry(attempt + 1) }}>重新检查</button>
        : <button className={active ? '' : 'primary'} disabled={busy || (!active && status !== 'off')}
            onClick={() => void change(active ? 'disable' : 'enable')}>{active ? '关闭推送' : '开启推送'}</button>}
      <button disabled={busy || !active} onClick={() => void change('test')}><Send size={14}/>测试推送</button>
      <Link to="/inbox">查看待处理任务</Link>
    </div>
    <p className="muted">iOS 16.4 及以上需先在 Safari 中选择「分享 → 添加到主屏幕」，再从主屏幕打开并授权。</p>
    {status === 'denied' && <p role="alert">请在浏览器的站点设置或系统通知设置中允许 RelayDock 发送通知，然后刷新页面。</p>}
    {status === 'unsupported' && <p role="alert">请在支持 Web Push 的浏览器中通过 HTTPS 或 localhost 打开。</p>}
    {status === 'locked' && <p role="alert">需要在服务端设置 RELAYDOCK_TOKEN 并登录后才能订阅。</p>}
    {status === 'error' && <p role="alert">无法读取订阅状态，请检查网络与服务端配置。</p>}
    {message && <p role="status">{message}</p>}
  </Panel>
}
