import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, HashRouter } from 'react-router'
import { MotionConfig } from 'motion/react'
import { App } from './App'
import { standalone } from './feed'
import './style.css'
import './detail.css'
import './dashboard.css'
import './quotas.css'

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return
  const hadController = Boolean(navigator.serviceWorker.controller)
  let reloaded = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return
    reloaded = true
    window.location.reload()
  })
  void navigator.serviceWorker.register('/sw.js', { scope: '/' })
}

const Router = standalone ? HashRouter : BrowserRouter
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Router>
      <MotionConfig reducedMotion="user" transition={{ duration: 0.24, ease: 'easeOut' }}>
        <App/>
      </MotionConfig>
    </Router>
  </StrictMode>
)

if (!standalone) registerServiceWorker()
