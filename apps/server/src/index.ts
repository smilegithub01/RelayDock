import { serve } from '@hono/node-server'
import { createApp } from './app.js'

const { app, tick, shutdown } = createApp()
console.info(process.env.RELAYDOCK_CODEX === '1'
  ? 'Codex CLI enabled without sandbox. Seeds and other providers use MockAdapter.'
  : 'MockAdapter enabled for all providers.')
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
