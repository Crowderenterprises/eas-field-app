import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import '@fontsource/outfit/400.css'
import '@fontsource/outfit/500.css'
import '@fontsource/outfit/600.css'
import '@fontsource/outfit/700.css'
import { App } from './App.tsx'
import { installClientErrorCapture } from './clientErrors.ts'
import { DataProvider } from './data.tsx'
import { SignatureWatcher } from './signedNotice.tsx'
import { SessionProvider } from './session.tsx'
import { ThemeProvider } from './theme.tsx'
import './styles.css'

installClientErrorCapture()

const root = document.getElementById('root')
if (!root) throw new Error('Missing root')

createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <SessionProvider>
        <ThemeProvider>
          <DataProvider>
            <App />
            <SignatureWatcher />
          </DataProvider>
        </ThemeProvider>
      </SessionProvider>
    </BrowserRouter>
  </StrictMode>,
)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js')
  })
}
