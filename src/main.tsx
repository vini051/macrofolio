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

  // Revela a janela nativa (criada com visible: false) no primeiro frame pintado pelo React
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    window.requestAnimationFrame(() => {
      void import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke('show_main_window'))
        .catch(() => {
          // O safety-net de 800ms em Rust garante exibição mesmo em erro transitório
        })
    })
  }
}
