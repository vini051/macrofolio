import { Component, type ErrorInfo, type ReactNode } from 'react'
import { clearPersistedStorage } from '../storage/portfolioDb'

interface AppErrorBoundaryProps {
  children: ReactNode
}

interface AppErrorBoundaryState {
  hasError: boolean
  errorMessage: string
  isResetting: boolean
}

export class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
    isResetting: false,
  }

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error?.message || 'Erro inesperado ao renderizar a interface.',
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[MacroFolio] Erro capturado pelo ErrorBoundary:', error, info)
  }

  private handleReload = () => {
    window.location.reload()
  }

  private handleResetAndReload = async () => {
    this.setState({ isResetting: true })
    try {
      await clearPersistedStorage()
    } finally {
      window.location.reload()
    }
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-[#090d16] p-6 text-slate-100">
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#11161f] p-6 shadow-2xl">
          <h1 className="text-lg font-semibold text-white">
            Não foi possível carregar o MacroFolio
          </h1>
          <p className="mt-2 text-sm text-slate-300">
            Um estado salvo corrompido ou erro inesperado interrompeu a renderização da tela.
            Você pode recarregar o aplicativo ou restaurar o estado padrão com segurança.
          </p>
          {this.state.errorMessage && (
            <pre className="mt-3 max-h-28 overflow-auto rounded-lg bg-black/40 p-3 text-xs text-rose-300">
              {this.state.errorMessage}
            </pre>
          )}
          <div className="mt-5 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={this.handleReload}
              disabled={this.state.isResetting}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-emerald-500 disabled:opacity-50"
            >
              Recarregar aplicativo
            </button>
            <button
              type="button"
              onClick={this.handleResetAndReload}
              disabled={this.state.isResetting}
              className="rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-slate-200 transition hover:bg-white/10 disabled:opacity-50"
            >
              {this.state.isResetting ? 'Restaurando...' : 'Restaurar estado padrão'}
            </button>
          </div>
        </div>
      </div>
    )
  }
}
