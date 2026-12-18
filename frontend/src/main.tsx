import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// Enable :active CSS states on iOS / iPadOS Safari (including Safari 12)
if (typeof document !== 'undefined') {
  document.addEventListener('touchstart', () => {}, { passive: true })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
