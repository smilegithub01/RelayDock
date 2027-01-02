import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { MotionConfig } from 'motion/react'
import { App } from './App'
import './style.css'
import './detail.css'
import './dashboard.css'
import './quotas.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <MotionConfig reducedMotion="user" transition={{ duration: 0.24, ease: 'easeOut' }}>
        <App/>
      </MotionConfig>
    </BrowserRouter>
  </StrictMode>
)
