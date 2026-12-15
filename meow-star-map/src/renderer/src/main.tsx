import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { initTheme } from '@shared/theme/theme-controller'
import { initMotion, MotionProvider } from '@plugins/core-ui/motion'
import { applyGlassMode, hasHardwareAcceleration } from './theme/glass-support'
import './index.css'
import './theme/motion.css'

initTheme()
applyGlassMode()
const disposeMotion = initMotion(hasHardwareAcceleration())
if (import.meta.hot) import.meta.hot.dispose(disposeMotion)

const root = document.getElementById('root')
if (!root) throw new Error('缺少 #root 挂载点')

createRoot(root).render(
  <StrictMode>
    <MotionProvider>
      <App />
    </MotionProvider>
  </StrictMode>
)
