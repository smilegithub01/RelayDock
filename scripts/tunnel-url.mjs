import { execFileSync } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'

const log = process.env.RELAYDOCK_TUNNEL_LOG || '/tmp/relaydock-tunnel.log'
const state = process.env.RELAYDOCK_TUNNEL_URL_FILE || join(homedir(), '.config/relaydock/tunnel-url')
const webhook = process.env.RELAYDOCK_WEBHOOK_URL
const urls = /(?:^|[\s|="'(])(?:https:\/\/)?([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com)(?=$|[\s|/"'),])/gi

async function latestDomain() {
  let domain
  const lines = createInterface({ input: createReadStream(log), crlfDelay: Infinity })
  for await (const line of lines) {
    // An appended log can contain a previous tunnel and a failed new attempt.
    if (/Requesting new quick Tunnel|Your quick Tunnel has been created|Tunnel server stopped/i.test(line))
      domain = undefined
    for (const match of line.matchAll(urls)) {
      const host = match[1].toLowerCase()
      if (host !== 'api.trycloudflare.com') domain = host
    }
  }
  return domain
}

const domain = await latestDomain().catch(() => undefined)
if (!domain) {
  console.warn('Warning: 隧道域名未确认')
} else {
  const url = 'https://' + domain
  await mkdir(dirname(state), { recursive: true, mode: 0o700 })
  const temp = state + '.' + process.pid
  await writeFile(temp, url + '\n', { mode: 0o600, flag: 'wx' })
  await rename(temp, state)
  console.log(url)
  if (webhook) {
    try {
      const commit = process.argv[2] || execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
      const response = await fetch(webhook, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain, commit, time: new Date().toISOString() })
      })
      if (!response.ok) throw new Error()
    } catch {
      console.warn('Warning: tunnel webhook delivery failed.')
    }
  }
}
