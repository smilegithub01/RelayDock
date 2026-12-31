import { homedir } from 'node:os'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import { cliProviders } from '@relaydock/protocol'
import { createApp } from './app.js'

const { app, store, tick, shutdown } = createApp(undefined, {
  ...process.env,
  RELAYDOCK_DATA_DIR: process.env.RELAYDOCK_DATA_DIR || join(homedir(), '.local/share/relaydock')
})
const names = { codex: 'Codex', antigravity: 'Antigravity', opencode: 'OpenCode' }
for (const provider of cliProviders) {
  const live = store.overview().resources.providerQuotas[provider].executor !== 'mock'
  console.info(names[provider] + (live ? ' CLI enabled (local command execution)' : ' via MockAdapter'))
}
console.info('Seeds, Claude Code, Local Ollama and Mock use MockAdapter.')
if (process.env.RELAYDOCK_TOKEN) console.info('API access token required')
else console.warn('No API access token configured. Local use only.')
const timer = setInterval(tick, 1000)
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: Number(process.env.RELAYDOCK_PORT ?? 8787) })
function close() {
  clearInterval(timer)
  shutdown()
  server.close()
  if ('closeAllConnections' in server) server.closeAllConnections()
}
process.once('SIGTERM', close)
process.once('SIGINT', close)
