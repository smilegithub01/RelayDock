import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { createLogger, defineConfig } from 'vite'

const proxy = { '/api': 'http://127.0.0.1:' + (process.env.RELAYDOCK_PORT ?? '8787') }
// Vite includes the request URL in upstream connection errors.
const logger = createLogger()
const logError = logger.error
logger.error = (message, options) => logError(message.replace(/([?&]token=)[^&\s]*/g, '$1[redacted]'), options)
export default defineConfig({
  customLogger: logger,
  plugins: [react(), tailwindcss()],
  server: { port: 5173, strictPort: true, proxy },
  preview: { port: 4173, strictPort: true, proxy },
})
