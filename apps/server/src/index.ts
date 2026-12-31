import { serve } from '@hono/node-server'
import { createApp } from './app.js'

const { app, tick } = createApp()
if (process.env.RELAYDOCK_TOKEN) console.info('API access token required')
else console.warn('No API access token configured. Local use only.')
setInterval(tick, 1000)
serve({ fetch: app.fetch, hostname: '127.0.0.1', port: Number(process.env.RELAYDOCK_PORT ?? 8787) })
