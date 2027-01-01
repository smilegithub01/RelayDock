import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { createLogger, defineConfig } from 'vite'
import { loadConfig } from '../server/src/config.js'

const { env } = loadConfig()
const proxy = { '/api': 'http://127.0.0.1:' + env.RELAYDOCK_PORT }
// Vite includes the request URL in upstream connection errors.
const logger = createLogger()
const logError = logger.error
logger.error = (message, options) => logError(message.replace(/([?&]token=)[^&\s]*/g, '$1[redacted]'), options)
export default defineConfig({
  customLogger: logger,
  plugins: [react(), tailwindcss()],
  server: { port: 5173, strictPort: true, proxy },
  preview: { port: Number(env.RELAYDOCK_WEB_PORT), strictPort: true, proxy },
})
