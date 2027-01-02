import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { cliProviders } from '@relaydock/protocol'
import { createApp } from './app.js'
import { demoEnv, startupEnv } from './config.js'

const env = process.argv.includes('--demo') ? demoEnv : startupEnv()
const container = process.argv.includes('--container')
const serveWeb = container || process.argv.includes('--serve-web')
if (serveWeb && !env.RELAYDOCK_TOKEN) throw new Error('Set RELAYDOCK_TOKEN before serving the built dashboard.')
const { app, store, tick, shutdown } = createApp(undefined, env)
if (serveWeb) {
  // Only browser navigations fall back to the SPA. Keep API and asset errors intact.
  const root = fileURLToPath(new URL('../../web/dist/', import.meta.url))
  const index = serveStatic({ root, path: 'index.html' })
  app.get('/api/*', c => c.notFound())
  app.get('*', serveStatic({ root }))
  app.get('*', async (c, next) => c.req.header('Accept')?.includes('text/html') ? index(c, next) : c.notFound())
}
const names = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', opencode: 'OpenCode' }
const { mode, enabled } = store.overview().resources
if (mode === 'demo') console.info('Demo mode · all providers use MockAdapter')
else for (const provider of cliProviders) {
  if (enabled[provider]) console.info(names[provider] + ' CLI enabled (local command execution)')
}
if (env.RELAYDOCK_TOKEN) console.info('API access token required')
else console.warn('No API access token configured. Local use only.')
const timer = setInterval(tick, 1000)
const hostname = container ? '0.0.0.0' : '127.0.0.1'
const server = serve({ fetch: app.fetch, hostname, port: Number(env.RELAYDOCK_PORT) })
function close() {
  clearInterval(timer)
  shutdown()
  server.close()
  if ('closeAllConnections' in server) server.closeAllConnections()
}
process.once('SIGTERM', close)
process.once('SIGINT', close)
