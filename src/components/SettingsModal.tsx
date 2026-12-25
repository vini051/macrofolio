import {
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Moon,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { usePrivacy } from '../context/PrivacyContext'
import { parseLocaleNumber } from '../engine/decimal'
import type { PortfolioSettings, TargetLockMode } from '../types/portfolio'

export interface SettingsPanelContentProps {
  settings: PortfolioSettings
  brapiToken: string
  isDesktopVault: boolean
  onUpdateSettings: (patch: Partial<PortfolioSettings>) => void
  onSaveApiToken: (token: string) => Promise<void>
  onExportBackup: () => Promise<void>
  onImportBackup: () => Promise<void>
  onRestoreSample: () => void
  onRequestClearPortfolio: () => void
  /** Optional callback invoked after import/restore/clear in modal mode */
  onAfterActionClose?: () => void
  /** Extra quick controls shown when rendered inline inside the Mobile Ajustes tab */
  mobileQuickControls?: {
    usdBrlRate: number
    isSyncingQuotes: boolean
    onSyncQuotes: () => void
    onManualUsdBrlChange: (rate: number) => void
  }
}

export function SettingsPanelContent({
  settings,
  brapiToken,
  isDesktopVault,
  onUpdateSettings,
  onSaveApiToken,
  onExportBackup,
  onImportBackup,
  onRestoreSample,
  onRequestClearPortfolio,
  onAfterActionClose,
  mobileQuickControls,
}: SettingsPanelContentProps) {
  const { isPrivacyMode, togglePrivacyMode } = usePrivacy()
  const [confirmSample, setConfirmSample] = useState(false)
  const [busyAction, setBusyAction] = useState<'export' | 'import' | 'token' | null>(null)
  const [tokenDraftOverride, setTokenDraftOverride] = useState<string | null>(null)
  const [showToken, setShowToken] = useState(false)
  const [fxDraftOverride, setFxDraftOverride] = useState<string | null>(null)

  const tokenDraft = tokenDraftOverride ?? brapiToken
  const tokenDirty = tokenDraft.trim() !== brapiToken.trim()

  const handleSaveToken = async () => {
    if (busyAction) return
    setBusyAction('token')
    try {
      await onSaveApiToken(tokenDraft)
      setTokenDraftOverride(null)
    } finally {
      setBusyAction(null)
    }
  }

  const handleClearToken = async () => {
    if (busyAction) return
    setBusyAction('token')
    try {
      await onSaveApiToken('')
      setTokenDraftOverride(null)
      setShowToken(false)
    } finally {
      setBusyAction(null)
    }
  }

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
      onAfterActionClose?.()
    } finally {
      setBusyAction(null)
    }
  }

  const handleCommitMobileFx = () => {
    if (!mobileQuickControls || fxDraftOverride === null) return
    const parsed = parseLocaleNumber(fxDraftOverride)
    if (parsed > 0 && parsed < 100) {
      mobileQuickControls.onManualUsdBrlChange(Number(parsed.toFixed(4)))
    }
    setFxDraftOverride(null)
  }

  return (
    <div className="space-y-5">
      {/* Mobile Quick Controls: Privacy Mode, Theme, FX Rate & Quotes Sync */}
      {mobileQuickControls && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-3.5 space-y-3">
          <div className="text-xs font-semibold text-[var(--text-primary)]">
            Preferências Rápidas &amp; Privacidade
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              id="btn-mobile-settings-privacy"
              type="button"
              onClick={togglePrivacyMode}
              className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-left text-xs font-semibold transition ${
                isPrivacyMode
                  ? 'border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
              }`}
            >
              <span className="flex items-center gap-2">
                {isPrivacyMode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                <span>Privacidade</span>
              </span>
              <span className="font-mono text-[10px] uppercase">
                {isPrivacyMode ? 'ON' : 'OFF'}
              </span>
            </button>

            <button
              id="btn-mobile-settings-theme"
              type="button"
              onClick={() =>
                onUpdateSettings({
                  theme: settings.theme === 'dark' ? 'light' : 'dark',
                })
              }
              className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-left text-xs font-semibold text-[var(--text-primary)] transition"
            >
              <span className="flex items-center gap-2">
                {settings.theme === 'dark' ? (
                  <Moon className="h-4 w-4 text-sky-400" />
                ) : (
                  <Sun className="h-4 w-4 text-amber-500" />
                )}
                <span>Tema</span>
              </span>
              <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                {settings.theme === 'dark' ? 'Escuro' : 'Claro'}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex flex-1 items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">USD/BRL</span>
              <input
                type="text"
                inputMode="decimal"
                value={
                  fxDraftOverride ??
                  mobileQuickControls.usdBrlRate.toFixed(2).replace('.', ',')
                }
                onFocus={(e) => setFxDraftOverride(e.target.value)}
                onChange={(e) => setFxDraftOverride(e.target.value)}
                onBlur={handleCommitMobileFx}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCommitMobileFx()
                }}
                className="w-full bg-transparent text-right font-mono text-xs font-semibold text-sky-600 outline-none dark:text-sky-300 tabular-nums"
              />
            </div>

            <button
              type="button"
              onClick={mobileQuickControls.onSyncQuotes}
              disabled={mobileQuickControls.isSyncingQuotes}
              className="flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${
                  mobileQuickControls.isSyncingQuotes ? 'animate-spin' : ''
                }`}
              />
              <span>{mobileQuickControls.isSyncingQuotes ? 'Atualizando...' : 'Cotações'}</span>
            </button>
          </div>
        </div>
      )}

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

      <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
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
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 font-mono text-sm text-[var(--text-primary)] outline-none focus:border-emerald-500 tabular-nums"
          />
        </div>

        <label className="flex h-10 w-full cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-3 text-xs text-[var(--text-secondary)] transition hover:border-[var(--border-strong)]">
          <input
            type="checkbox"
            checked={settings.sweepLeftoverCash}
            onChange={(e) =>
              onUpdateSettings({ sweepLeftoverCash: e.target.checked })
            }
            className="h-4 w-4 shrink-0 rounded accent-emerald-600"
          />
          <span className="leading-none">Aproveitar troco em cotas inteiras</span>
        </label>
      </div>

      {/* Secure Vault API Token */}
      <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3.5">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <label
            htmlFor="input-brapi-token"
            className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]"
          >
            <KeyRound className="h-3.5 w-3.5 text-emerald-500" />
            <span>Token gratuito brapi.dev (Opcional — B3)</span>
          </label>
          {brapiToken && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="h-3 w-3" />
              {isDesktopVault ? 'No Cofre Windows' : 'Salvo isoladamente'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <input
              id="input-brapi-token"
              type={showToken ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              value={tokenDraft}
              onChange={(e) => setTokenDraftOverride(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && tokenDirty) {
                  e.preventDefault()
                  void handleSaveToken()
                }
              }}
              placeholder="Cole seu token gratuito do brapi.dev (opcional)"
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] py-2 pr-9 pl-3 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-emerald-500"
            />
            <button
              type="button"
              onClick={() => setShowToken((prev) => !prev)}
              title={showToken ? 'Ocultar token' : 'Mostrar token'}
              aria-label={showToken ? 'Ocultar token' : 'Mostrar token'}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              {showToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>

          <button
            id="btn-save-brapi-token"
            type="button"
            disabled={busyAction !== null || !tokenDirty}
            onClick={handleSaveToken}
            className="shrink-0 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyAction === 'token' ? 'Salvando...' : 'Salvar'}
          </button>

          {brapiToken && (
            <button
              id="btn-delete-brapi-token"
              type="button"
              disabled={busyAction !== null}
              onClick={handleClearToken}
              title="Remover token do cofre"
              className="shrink-0 rounded-lg border border-rose-500/35 bg-rose-500/10 p-2 text-rose-600 transition hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
          {isDesktopVault
            ? 'Armazenado de forma criptografada no Gerenciador de Credenciais nativo do Windows. Nunca é exportado no backup .json nem apagado ao importar ou zerar a carteira.'
            : 'Isolado do estado da carteira no dispositivo e nunca incluído no backup .json nem apagado ao importar ou zerar a carteira.'}
        </p>
      </div>

      {/* Native Export / Import Backup JSON */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-3.5">
        <div className="text-xs font-semibold text-[var(--text-primary)]">
          Backup &amp; Portabilidade (JSON)
        </div>
        <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
          Salve ou restaure toda a árvore, metas, quantidades, tickers de API e histórico de aportes (sem incluir credenciais privadas).
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            id="btn-settings-export-json"
            type="button"
            disabled={busyAction !== null}
            onClick={handleExport}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:border-emerald-500/45 hover:bg-[var(--bg-surface-hover)] disabled:opacity-60"
          >
            <Upload className="h-3.5 w-3.5 text-emerald-500" />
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
            <Download className="h-3.5 w-3.5 text-sky-400" />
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
                onAfterActionClose?.()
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
              onAfterActionClose?.()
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
  )
}

interface SettingsModalProps {
  open: boolean
  settings: PortfolioSettings
  brapiToken: string
  isDesktopVault: boolean
  onClose: () => void
  onUpdateSettings: (patch: Partial<PortfolioSettings>) => void
  onSaveApiToken: (token: string) => Promise<void>
  onExportBackup: () => Promise<void>
  onImportBackup: () => Promise<void>
  onRestoreSample: () => void
  onRequestClearPortfolio: () => void
}

export function SettingsModal({
  open,
  settings,
  brapiToken,
  isDesktopVault,
  onClose,
  onUpdateSettings,
  onSaveApiToken,
  onExportBackup,
  onImportBackup,
  onRestoreSample,
  onRequestClearPortfolio,
}: SettingsModalProps) {
  if (!open) return null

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
              Persistência 100% local com cofre nativo de credenciais e backup JSON seguro.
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

        <SettingsPanelContent
          settings={settings}
          brapiToken={brapiToken}
          isDesktopVault={isDesktopVault}
          onUpdateSettings={onUpdateSettings}
          onSaveApiToken={onSaveApiToken}
          onExportBackup={onExportBackup}
          onImportBackup={onImportBackup}
          onRestoreSample={onRestoreSample}
          onRequestClearPortfolio={onRequestClearPortfolio}
          onAfterActionClose={onClose}
        />
      </div>
    </div>
  )
}
