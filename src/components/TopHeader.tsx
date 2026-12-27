import {
  BarChart3,
  Eye,
  EyeOff,
  GitBranch,
  Lock,
  Moon,
  RefreshCw,
  Settings,
  Sun,
  Unlock,
} from 'lucide-react'
import { useState } from 'react'
import { usePrivacy } from '../context/privacy'
import { MaskedValue } from '../context/PrivacyContext'
import { formatBRL, parseLocaleNumber } from '../engine/decimal'
import type { VaultSyncStatus } from '../services/githubVaultSync'
import type { PriceSource, TargetLockMode } from '../types/portfolio'
import { CloudSyncButton } from './CloudSyncButton'

export type PrimarySection = 'portfolio' | 'dashboard'

interface TopHeaderProps {
  activeSection: PrimarySection
  onSelectSection: (section: PrimarySection) => void
  totalValueBRL: number
  usdBrlRate: number
  usdBrlSource: PriceSource
  lastQuotesUpdatedAt?: string
  isSyncingQuotes: boolean
  syncStatus: VaultSyncStatus
  lastSyncedAt: string | null
  syncError: string | null
  targetLockMode: TargetLockMode
  theme: 'dark' | 'light'
  leafCount: number
  isTreeValid: boolean
  onSyncQuotes: () => void
  onCloudSyncClick: () => void
  onManualUsdBrlChange: (rate: number) => void
  onToggleTargetLockMode: () => void
  onToggleTheme: () => void
  onOpenSettings: () => void
}

function formatTimeShort(iso?: string): string {
  if (!iso) return 'Offline-first'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Offline-first'
  return `Cotações ${date.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  })}`
}

export function TopHeader({
  activeSection,
  onSelectSection,
  totalValueBRL,
  usdBrlRate,
  usdBrlSource,
  lastQuotesUpdatedAt,
  isSyncingQuotes,
  syncStatus,
  lastSyncedAt,
  syncError,
  targetLockMode,
  theme,
  leafCount,
  isTreeValid,
  onSyncQuotes,
  onCloudSyncClick,
  onManualUsdBrlChange,
  onToggleTargetLockMode,
  onToggleTheme,
  onOpenSettings,
}: TopHeaderProps) {
  const [editingFx, setEditingFx] = useState(false)
  const [fxDraft, setFxDraft] = useState(usdBrlRate.toFixed(2).replace('.', ','))
  const { isPrivacyMode, togglePrivacyMode } = usePrivacy()

  const handleOpenFxEdit = () => {
    setFxDraft(usdBrlRate.toFixed(2).replace('.', ','))
    setEditingFx(true)
  }

  const handleSaveFx = () => {
    const parsed = parseLocaleNumber(fxDraft)
    if (parsed > 0 && parsed < 100) {
      onManualUsdBrlChange(Number(parsed.toFixed(4)))
    }
    setEditingFx(false)
  }

  return (
    <header className="sticky top-0 z-30 hidden border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md md:block">
      <div className="mx-auto flex w-full max-w-[2400px] flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 sm:px-6">
        {/* Brand + Total Wealth + Primary Navigation */}
        <div className="flex flex-wrap items-center gap-3.5">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-sm dark:bg-emerald-500/20 dark:text-emerald-300 dark:ring-1 dark:ring-emerald-500/35">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                className="h-4 w-4"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 3v6" />
                <path d="M5 15v-2a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v2" />
                <rect x="9" y="2" width="6" height="4" rx="1" />
                <rect x="2" y="15" width="6" height="5" rx="1" />
                <rect x="16" y="15" width="6" height="5" rx="1" />
                <rect x="9" y="15" width="6" height="5" rx="1" />
              </svg>
            </div>
            <div>
              <h1 className="font-display text-sm font-bold tracking-tight text-[var(--text-primary)] leading-tight">
                MacroFolio
              </h1>
              <span className="block font-mono text-[10px] font-medium text-[var(--text-secondary)] tabular-nums">
                {leafCount} ativos • Local
              </span>
            </div>
          </div>

          <div className="hidden h-7 w-px bg-[var(--border-subtle)] sm:block" />

          <div>
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Patrimônio Total
            </span>
            <div className="flex items-center gap-2">
              <span
                id="total-portfolio-value"
                className="tabular-nums font-display text-base font-bold tracking-tight text-[var(--text-primary)] sm:text-lg"
              >
                <MaskedValue value={formatBRL(totalValueBRL)} currency="BRL" />
              </span>
              {!isTreeValid && (
                <span className="rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-500 dark:text-rose-300">
                  Metas ≠ 100%
                </span>
              )}
            </div>
          </div>

          <div className="hidden h-7 w-px bg-[var(--border-subtle)] lg:block" />

          <nav
            aria-label="Navegação Principal"
            className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-0.5"
          >
            <button
              id="nav-primary-portfolio"
              type="button"
              onClick={() => onSelectSection('portfolio')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                activeSection === 'portfolio'
                  ? 'bg-emerald-600 text-white shadow-xs dark:bg-emerald-500/20 dark:text-emerald-300'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <GitBranch className="h-3.5 w-3.5" />
              <span>Árvore &amp; Rebalanceamento</span>
            </button>

            <button
              id="nav-primary-dashboard"
              type="button"
              onClick={() => onSelectSection('dashboard')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                activeSection === 'dashboard'
                  ? 'bg-emerald-600 text-white shadow-xs dark:bg-emerald-500/20 dark:text-emerald-300'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span>Dashboard &amp; Raio-X</span>
            </button>
          </nav>
        </div>

        {/* Clean Right Controls (Export/Import/Clear moved exclusively to Settings) */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            {editingFx ? (
              <div className="flex items-center gap-1 rounded-lg border border-emerald-500/50 bg-[var(--bg-surface-elevated)] px-2 py-1">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">USD</span>
                <input
                  id="fx-manual-input"
                  type="text"
                  value={fxDraft}
                  onChange={(e) => setFxDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveFx()
                    if (e.key === 'Escape') setEditingFx(false)
                  }}
                  onBlur={handleSaveFx}
                  autoFocus
                  className="w-14 bg-transparent text-right font-mono text-xs font-semibold text-[var(--text-primary)] outline-none tabular-nums"
                />
              </div>
            ) : (
              <button
                id="btn-edit-fx"
                type="button"
                onClick={handleOpenFxEdit}
                title="Clique para ajustar manualmente o câmbio USD/BRL"
                className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-2.5 py-1.5 text-xs transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]"
              >
                <span className="font-medium text-[var(--text-secondary)]">USD</span>
                <span className="font-mono font-semibold text-sky-600 dark:text-sky-300 tabular-nums">
                  R$ {usdBrlRate.toFixed(2).replace('.', ',')}
                </span>
                {usdBrlSource === 'manual' && (
                  <span className="rounded bg-amber-500/15 px-1 text-[10px] font-medium text-amber-600 dark:text-amber-300">
                    manual
                  </span>
                )}
              </button>
            )}
          </div>

          <button
            id="btn-sync-quotes"
            type="button"
            onClick={onSyncQuotes}
            disabled={isSyncingQuotes}
            title={formatTimeShort(lastQuotesUpdatedAt)}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:border-emerald-500/45 hover:bg-[var(--bg-surface-hover)] disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 ${
                isSyncingQuotes ? 'animate-spin' : ''
              }`}
            />
            <span>{isSyncingQuotes ? 'Atualizando...' : 'Atualizar Cotações'}</span>
          </button>

          <CloudSyncButton
            status={syncStatus}
            lastSyncedAt={lastSyncedAt}
            lastError={syncError}
            onClick={onCloudSyncClick}
          />

          <button
            id="btn-toggle-lock-mode"
            type="button"
            onClick={onToggleTargetLockMode}
            title={
              targetLockMode === 'auto_proportional'
                ? 'Trava 100% Automática: rebalanceia irmãos proporcionalmente.'
                : 'Modo Manual: edite livremente com alerta se a soma ≠ 100%.'
            }
            className={`flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              targetLockMode === 'auto_proportional'
                ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                : 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300'
            }`}
          >
            {targetLockMode === 'auto_proportional' ? (
              <Lock className="h-3.5 w-3.5" />
            ) : (
              <Unlock className="h-3.5 w-3.5" />
            )}
            <span className="hidden xl:inline">
              {targetLockMode === 'auto_proportional' ? 'Trava 100%' : 'Manual'}
            </span>
          </button>

          <button
            id="btn-toggle-privacy"
            type="button"
            onClick={togglePrivacyMode}
            aria-pressed={isPrivacyMode}
            title={isPrivacyMode ? 'Mostrar valores' : 'Ocultar valores'}
            className={`rounded-lg border p-1.5 transition ${
              isPrivacyMode
                ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
            }`}
          >
            {isPrivacyMode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>

          <button
            id="btn-toggle-theme"
            type="button"
            onClick={onToggleTheme}
            title={theme === 'dark' ? 'Alternar para Modo Claro' : 'Alternar para Modo Escuro'}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-1.5 text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            id="btn-open-settings"
            type="button"
            onClick={onOpenSettings}
            title="Configurações, Backup JSON e Gerenciamento da Carteira"
            className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <Settings className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Configurações</span>
          </button>
        </div>
      </div>
    </header>
  )
}
