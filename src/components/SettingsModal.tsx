import { Download, RotateCcw, Trash2, Upload, X } from 'lucide-react'
import { useState } from 'react'
import type { PortfolioSettings, TargetLockMode } from '../types/portfolio'

interface SettingsModalProps {
  open: boolean
  settings: PortfolioSettings
  onClose: () => void
  onUpdateSettings: (patch: Partial<PortfolioSettings>) => void
  onExportBackup: () => Promise<void>
  onImportBackup: () => Promise<void>
  onRestoreSample: () => void
  onRequestClearPortfolio: () => void
}

export function SettingsModal({
  open,
  settings,
  onClose,
  onUpdateSettings,
  onExportBackup,
  onImportBackup,
  onRestoreSample,
  onRequestClearPortfolio,
}: SettingsModalProps) {
  const [confirmSample, setConfirmSample] = useState(false)
  const [busyAction, setBusyAction] = useState<'export' | 'import' | null>(null)

  if (!open) return null

  const handleExport = async () => {
    if (busyAction) return
    setBusyAction('export')
    try {
      await onExportBackup()
    } finally {
      setBusyAction(null)
    }
  }

  const handleImport = async () => {
    if (busyAction) return
    setBusyAction('import')
    try {
      await onImportBackup()
      onClose()
    } finally {
      setBusyAction(null)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Configurações da Carteira"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="surface-panel max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl p-6 shadow-2xl">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
              Configurações &amp; Dados Locais
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Persistência 100% local (IndexedDB) com diálogo nativo Windows (Tauri).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[var(--text-primary)]">
              Modo de Gestão de Metas (Trava de 100%)
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  {
                    id: 'auto_proportional',
                    label: 'Proporcional Automático',
                    desc: 'Rebalanceia os irmãos para fechar 100,00% exatos.',
                  },
                  {
                    id: 'manual',
                    label: 'Ajuste Manual',
                    desc: 'Permite editar livremente com alerta se ≠ 100%.',
                  },
                ] as Array<{ id: TargetLockMode; label: string; desc: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateSettings({ targetLockMode: opt.id })}
                  className={`rounded-xl border p-3 text-left transition ${
                    settings.targetLockMode === opt.id
                      ? 'border-emerald-500 bg-emerald-500/12'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    {opt.label}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                    {opt.desc}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-primary)]">
                Margem &ldquo;Na Meta&rdquo; (± %)
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                max="10"
                value={settings.onTargetTolerancePct}
                onChange={(e) => {
                  const v = Number(e.target.value)
                  if (Number.isFinite(v) && v >= 0 && v <= 10) {
                    onUpdateSettings({ onTargetTolerancePct: v })
                  }
                }}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 font-mono text-sm text-[var(--text-primary)] outline-none focus:border-emerald-500 tabular-nums"
              />
            </div>

            <div className="flex items-end pb-1">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={settings.sweepLeftoverCash}
                  onChange={(e) =>
                    onUpdateSettings({ sweepLeftoverCash: e.target.checked })
                  }
                  className="h-4 w-4 rounded accent-emerald-600"
                />
                <span>Aproveitar troco em cotas inteiras</span>
              </label>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--text-primary)]">
              Token gratuito brapi.dev (Opcional — B3)
            </label>
            <input
              type="text"
              value={settings.brapiToken}
              onChange={(e) => onUpdateSettings({ brapiToken: e.target.value })}
              placeholder="Cole seu token gratuito do brapi.dev (opcional)"
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-emerald-500"
            />
            <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
              Salvo apenas localmente no seu dispositivo para atualizar todos os ativos da B3 e FIIs.
            </p>
          </div>

          {/* Native Export / Import Backup JSON */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-3.5">
            <div className="text-xs font-semibold text-[var(--text-primary)]">
              Backup &amp; Portabilidade (JSON)
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
              Salve ou restaure toda a árvore, metas, quantidades, tickers de API e histórico de aportes usando o diálogo nativo do sistema.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                id="btn-settings-export-json"
                type="button"
                disabled={busyAction !== null}
                onClick={handleExport}
                className="flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:border-emerald-500/45 hover:bg-[var(--bg-surface-hover)] disabled:opacity-60"
              >
                <Download className="h-3.5 w-3.5 text-emerald-500" />
                <span>
                  {busyAction === 'export' ? 'Salvando...' : 'Exportar Carteira (.json)'}
                </span>
              </button>
              <button
                id="btn-settings-import-json"
                type="button"
                disabled={busyAction !== null}
                onClick={handleImport}
                className="flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:border-sky-500/45 hover:bg-[var(--bg-surface-hover)] disabled:opacity-60"
              >
                <Upload className="h-3.5 w-3.5 text-sky-400" />
                <span>
                  {busyAction === 'import' ? 'Importando...' : 'Importar Carteira (.json)'}
                </span>
              </button>
            </div>
          </div>

          {/* Reset & Clear Portfolio */}
          <div className="rounded-xl border border-rose-500/25 bg-rose-500/5 p-3.5">
            <div className="text-xs font-semibold text-[var(--text-primary)]">
              Gerenciar Carteira
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {!confirmSample ? (
                <button
                  type="button"
                  onClick={() => setConfirmSample(true)}
                  className="flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restaurar Carteira Inicial
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    onRestoreSample()
                    setConfirmSample(false)
                    onClose()
                  }}
                  className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500"
                >
                  Confirmar restauração inicial?
                </button>
              )}

              <button
                id="btn-clear-portfolio"
                type="button"
                onClick={() => {
                  onClose()
                  onRequestClearPortfolio()
                }}
                className="flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/12 px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-500/20 dark:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Limpar / Zerar Carteira
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
