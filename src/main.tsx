import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/figtree'
import '@fontsource/gabarito/600.css'
import '@fontsource/gabarito/700.css'
import './app/styles.css'
import App from './App'

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)

// Service worker: production only, and only where allowed (not in sandboxed previews).
if (import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext && window.top === window.self) {
  navigator.serviceWorker.register('./sw.js').catch(() => { /* optional */ })
}
