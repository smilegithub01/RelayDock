import {
  createCipheriv, createECDH, createHash, createPrivateKey, createPublicKey, ECDH,
  generateKeyPairSync, hkdfSync, randomBytes, sign, type KeyObject
} from 'node:crypto'
import type { PushPayload, PushRegistration } from '@relaydock/protocol'

// Never turn a subscriber-supplied URL into a general-purpose HTTP destination.
export function pushEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 4096 || !URL.canParse(value)) return false
  const url = new URL(value)
  if (url.href !== value || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash || url.pathname === '/') return false
  return url.hostname === 'fcm.googleapis.com' || url.hostname === 'updates.push.services.mozilla.com' ||
    url.hostname.endsWith('.push.apple.com') || url.hostname.endsWith('.notify.windows.com')
}

export function registration(value: unknown): PushRegistration | undefined {
  if (!value || typeof value !== 'object' || !('endpoint' in value) || !('keys' in value)) return
  const { endpoint, keys } = value
  const notifyCompleted = 'notifyCompleted' in value ? value.notifyCompleted : undefined
  if (notifyCompleted !== undefined && typeof notifyCompleted !== 'boolean') return
  if (!pushEndpoint(endpoint) || !keys || typeof keys !== 'object' || !('p256dh' in keys) || !('auth' in keys)) return
  const { p256dh, auth } = keys
  if (typeof p256dh !== 'string' || typeof auth !== 'string' ||
      !/^[\w-]{87}$/.test(p256dh) || !/^[\w-]{22}$/.test(auth)) return
  try {
    const point = Buffer.from(p256dh, 'base64url')
    if (point[0] !== 4) return
    ECDH.convertKey(point, 'prime256v1')
  } catch { return }
  return { endpoint, keys: { p256dh, auth }, notifyCompleted }
}

export function vapidKey(saved?: string) {
  const key = saved ? createPrivateKey(saved) : generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey
  const { crv, x, y } = createPublicKey(key).export({ format: 'jwk' })
  if (crv !== 'P-256' || !x || !y) throw new Error('Invalid VAPID key')
  const publicKey = Buffer.concat([Buffer.of(4), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url')
  return { key, publicKey }
}

function encoded(value: object) {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

// RFC 8292: the audience is the push service origin, never the full capability URL.
function authorization({ key, publicKey }: { key: KeyObject; publicKey: string }, endpoint: string, subject: string) {
  const jwt = encoded({ typ: 'JWT', alg: 'ES256' }) + '.' + encoded({
    aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 3600, sub: subject
  })
  const signature = sign('sha256', Buffer.from(jwt), { key, dsaEncoding: 'ieee-p1363' })
  return `vapid t=${jwt}.${signature.toString('base64url')}, k=${publicKey}`
}

// RFC 8291 and RFC 8188: a fresh sender key and salt for each single-record message.
function encrypt({ p256dh, auth }: PushRegistration['keys'], message: PushPayload) {
  const sender = createECDH('prime256v1')
  const server = sender.generateKeys()
  const client = Buffer.from(p256dh, 'base64url')
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), client, server])
  const secret = hkdfSync('sha256', sender.computeSecret(client), Buffer.from(auth, 'base64url'), info, 32)
  const salt = randomBytes(16)
  const derive = (label: string, size: number) =>
    Buffer.from(hkdfSync('sha256', Buffer.from(secret), salt, 'Content-Encoding: ' + label + '\0', size))
  const cipher = createCipheriv('aes-128-gcm', derive('aes128gcm', 16), derive('nonce', 12))
  const header = Buffer.alloc(5)
  header.writeUInt32BE(4096)
  header[4] = server.length
  return Buffer.concat([salt, header, server, cipher.update(JSON.stringify(message)),
    cipher.update(Buffer.of(2)), cipher.final(), cipher.getAuthTag()])
}

export async function sendPush(device: PushRegistration, message: PushPayload,
  vapid: ReturnType<typeof vapidKey>, subject: string) {
  // Keep display text out of the unencrypted collapse topic.
  const topic = message.kind === 'test' ? message : { taskId: message.taskId, kind: message.kind }
  const response = await fetch(device.endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: authorization(vapid, device.endpoint, subject),
      'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm',
      TTL: '300', Urgency: 'high',
      Topic: createHash('sha256').update(JSON.stringify(topic)).digest('base64url').slice(0, 32)
    },
    body: encrypt(device.keys, message)
  })
  await response.body?.cancel()
  return response.status
}
