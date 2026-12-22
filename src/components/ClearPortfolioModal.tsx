import { AlertTriangle, Download, Trash2, X } from 'lucide-react'
import { useEffect } from 'react'

interface ClearPortfolioModalProps {
  open: boolean
  assetCount: number
  onClose: () => void
  onExportBackup: () => void
  onConfirmClear: () => void
}

export function ClearPortfolioModal({
  open,
  assetCount,
  onClose,
  onExportBackup,
  onConfirmClear,
}: ClearPortfolioModalProps) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Confirmar limpeza da carteira"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="surface-panel w-full max-w-md rounded-2xl border-rose-500/35 p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-500">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                Limpar e Começar do Zero?
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Ação destrutiva — remove {assetCount} ativos e toda a estrutura atual.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 rounded-xl border border-amber-500/25 bg-amber-500/10 p-3.5 text-xs text-amber-700 dark:text-amber-200">
          <p className="font-semibold">Recomendação antes de zerar:</p>
          <p className="mt-1 text-[11px] leading-relaxed">
            Exporte um backup em <code className="font-mono font-bold">.json</code> para guardar suas metas, quantidades e histórico de aportes com segurança no seu computador.
          </p>
          <button
            id="btn-clear-modal-export"
            type="button"
            onClick={onExportBackup}
            className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)]"
          >
            <Download className="h-3.5 w-3.5 text-emerald-500" />
            <span>Exportar Backup (.json) Agora</span>
          </button>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            id="btn-clear-modal-cancel"
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--border-strong)] px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)]"
          >
            Cancelar
          </button>
          <button
            id="btn-clear-modal-confirm"
            type="button"
            onClick={() => {
              onConfirmClear()
              onClose()
            }}
            className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Sim, Limpar Carteira</span>
          </button>
        </div>
      </div>
    </div>
  )
}
