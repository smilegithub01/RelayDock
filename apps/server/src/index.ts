import { serve } from '@hono/node-server'
import { cliProviders } from '@relaydock/protocol'
import { createApp } from './app.js'
import { demoEnv, startupEnv } from './config.js'

const env = process.argv.includes('--demo') ? demoEnv : startupEnv()
const { app, store, tick, shutdown } = createApp(undefined, env)
const names = { codex: 'Codex', antigravity: 'Antigravity', opencode: 'OpenCode' }
const { mode, enabled } = store.overview().resources
if (mode === 'demo') console.info('Demo mode · all providers use MockAdapter')
else for (const provider of cliProviders) {
  if (enabled[provider]) console.info(names[provider] + ' CLI enabled (local command execution)')
}
if (env.RELAYDOCK_TOKEN) console.info('API access token required')
else console.warn('No API access token configured. Local use only.')
const timer = setInterval(tick, 1000)
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: Number(env.RELAYDOCK_PORT) })
function close() {
  clearInterval(timer)
  shutdown()
  server.close()
  if ('closeAllConnections' in server) server.closeAllConnections()
}
process.once('SIGTERM', close)
process.once('SIGINT', close)
