import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { createLogger, defineConfig } from 'vite'
import { demoEnv, loadConfig } from '../server/src/config.js'

// Vite includes the request URL in upstream connection errors.
const logger = createLogger()
const logError = logger.error
logger.error = (message, options) => logError(message.replace(/([?&]token=)[^&\s]*/g, '$1[redacted]'), options)
export default defineConfig(({ mode }) => {
  const standalone = mode === 'static-demo'
  const env = standalone || mode === 'demo' ? demoEnv : loadConfig().env
  const proxy = { '/api': 'http://127.0.0.1:' + env.RELAYDOCK_PORT }
  return {
    base: standalone ? './' : '/',
    customLogger: logger,
    plugins: [react(), tailwindcss()],
    build: {
      outDir: standalone ? 'demo/dist' : 'dist',
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (/\/node_modules\/(react|react-dom|react-router|lucide-react)\//.test(id)) return 'framework'
          }
        }
      }
    },
    server: { port: 5173, strictPort: true, proxy },
    preview: { port: Number(env.RELAYDOCK_WEB_PORT), strictPort: true, proxy },
  }
})
