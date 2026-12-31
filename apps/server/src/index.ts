import { serve } from '@hono/node-server'
import { createApp } from './app.js'

const { app, tick } = createApp()
setInterval(tick, 1000)
serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 8787 })
