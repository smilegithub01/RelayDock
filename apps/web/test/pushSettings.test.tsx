import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import type { PushRegistration } from '@relaydock/protocol'
import { api } from '../src/feed.js'
import { PushSettings } from '../src/PushSettings.js'

test('completion switch defaults on, saves to the current subscription and recovers the saved value on failure', async t => {
  const { window } = new JSDOM('<div id="root"></div>', { url: 'http://localhost' })
  const { document } = window
  const Notification = { permission: 'granted' }
  const key = Uint8Array.of(1, 2, 3)
  const endpoint = 'https://example.org/device'
  const subscription = {
    endpoint, options: { applicationServerKey: key.buffer },
    toJSON: () => ({ keys: { p256dh: 'test', auth: 'test' } })
  }
  const pushManager = { getSubscription: async () => subscription }
  Object.assign(navigator, { serviceWorker: { ready: Promise.resolve({ pushManager }) } })
  Object.assign(window, { isSecureContext: true, Notification, PushManager: {} })
  Object.assign(globalThis, { window, document, Notification, IS_REACT_ACT_ENVIRONMENT: true })
  let notifyCompleted: boolean | undefined
  t.mock.method(api, 'pushConfig', async () => ({ publicKey: Buffer.from(key).toString('base64url') }))
  t.mock.method(api, 'pushStatus', async () => ({ subscribed: true, notifyCompleted }))
  const save = t.mock.method(api, 'subscribe', async (input: PushRegistration) => {
    assert.equal(input.endpoint, endpoint)
    notifyCompleted = input.notifyCompleted
    return { subscribed: true }
  })
  const root = createRoot(document.getElementById('root')!)
  t.after(() => act(() => root.unmount()))
  const render = (key: string) => act(async () => {
    root.render(<MemoryRouter><PushSettings key={key}/></MemoryRouter>)
  })
  const toggle = () => document.querySelector<HTMLInputElement>('[role=switch]')!
  await render('first')
  assert.equal(toggle().checked, true)
  await act(async () => toggle().click())
  assert.equal(notifyCompleted, false)
  await render('reload')
  assert.equal(toggle().checked, false)
  save.mock.mockImplementationOnce(async () => { throw new Error('offline') })
  await act(async () => toggle().click())
  assert.equal(toggle().checked, false)
  assert.match(document.body.textContent, /未能完成操作/)
  await act(async () => toggle().click())
  assert.equal(notifyCompleted, true)
  assert.equal(toggle().checked, true)
  assert.match(document.body.textContent, /已订阅/)
})
