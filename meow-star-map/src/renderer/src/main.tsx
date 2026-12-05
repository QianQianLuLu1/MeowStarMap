import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { initTheme } from '@shared/theme/theme-controller'
import { applyGlassMode } from './theme/glass-support'
import './index.css'

initTheme()
applyGlassMode()

const root = document.getElementById('root')
if (!root) throw new Error('缺少 #root 挂载点')

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>
)
