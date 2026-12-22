import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { AppErrorBoundary } from './components/AppErrorBoundary.tsx'
import { PrivacyProvider } from './context/PrivacyContext.tsx'
import './index.css'

const rootElement = document.getElementById('root')

if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <AppErrorBoundary>
        <PrivacyProvider>
          <App />
        </PrivacyProvider>
      </AppErrorBoundary>
    </StrictMode>,
  )
}
