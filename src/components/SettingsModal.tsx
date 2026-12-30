import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Moon,
  PlugZap,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { usePrivacy } from '../context/privacy'
import { parseLocaleNumber } from '../engine/decimal'
import type {
  GitHubVaultConfig,
  VaultSyncStatus,
} from '../services/githubVaultSync'
import type { SecureVaultKind } from '../storage/secureVault'
import type { PortfolioSettings, TargetLockMode } from '../types/portfolio'

export interface GitHubVaultSettingsBridge {
  config: GitHubVaultConfig
  githubToken: string
  syncStatus: VaultSyncStatus
  lastSyncedAt: string | null
  lastSyncedSha: string | null
  syncError: string | null
  onUpdateConfig: (patch: Partial<GitHubVaultConfig>) => void
  onSaveGithubToken: (token: string) => Promise<void>
  onTestConnection: (
    config: GitHubVaultConfig,
    token: string,
  ) => Promise<{ ok: boolean; message: string }>
  onManualPush: (configOverride?: GitHubVaultConfig, tokenOverride?: string) => Promise<void>
  onManualPull: (configOverride?: GitHubVaultConfig, tokenOverride?: string) => Promise<void>
}

export interface SettingsPanelContentProps {
  settings: PortfolioSettings
  brapiToken: string
  vaultKind: SecureVaultKind
  githubVault: GitHubVaultSettingsBridge
  onUpdateSettings: (patch: Partial<PortfolioSettings>) => void
  onSaveApiToken: (token: string) => Promise<void>
  onOpenIntegrations: () => void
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

const VAULT_BADGE_LABEL: Record<SecureVaultKind, string> = {
  windows: 'No Cofre Windows',
  android: 'No Cofre Android',
  web: 'Salvo isoladamente',
}

const VAULT_SECURITY_NOTE: Record<SecureVaultKind, string> = {
  windows:
    'Armazenado de forma criptografada no Gerenciador de Credenciais nativo do Windows. Nunca é exportado no backup .json nem apagado ao importar ou zerar a carteira.',
  android:
    'Armazenado de forma criptografada no Android Keystore nativo do dispositivo. Nunca é exportado no backup .json nem apagado ao importar ou zerar a carteira.',
  web: 'Isolado do estado da carteira no navegador e nunca incluído no backup .json nem apagado ao importar ou zerar a carteira.',
}

const SYNC_STATUS_BADGE: Record<
  VaultSyncStatus,
  { label: string; className: string }
> = {
  unconfigured: {
    label: 'Não configurado',
    className: 'bg-slate-500/15 text-[var(--text-muted)]',
  },
  syncing: {
    label: 'Sincronizando...',
    className: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
  },
  synced: {
    label: 'Sincronizado',
    className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  },
  ready_initial: {
    label: 'Pronto para 1º envio',
    className: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
  },
  pending_local: {
    label: 'Alterações pendentes',
    className: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
  },
  conflict: {
    label: 'Divergência pendente',
    className: 'bg-amber-500/20 text-amber-700 dark:text-amber-300',
  },
  error: {
    label: 'Erro de sync',
    className: 'bg-rose-500/15 text-rose-600 dark:text-rose-300',
  },
}

export function SettingsPanelContent({
  settings,
  brapiToken,
  vaultKind,
  githubVault,
  onUpdateSettings,
  onSaveApiToken,
  onOpenIntegrations,
  onExportBackup,
  onImportBackup,
  onRestoreSample,
  onRequestClearPortfolio,
  onAfterActionClose,
  mobileQuickControls,
}: SettingsPanelContentProps) {
  const { isPrivacyMode, togglePrivacyMode } = usePrivacy()
  const [confirmSample, setConfirmSample] = useState(false)
  const [busyAction, setBusyAction] = useState<
    'export' | 'import' | 'token' | 'gh_token' | 'gh_test' | 'gh_push' | 'gh_pull' | null
  >(null)
  const [tokenDraftOverride, setTokenDraftOverride] = useState<string | null>(null)
  const [showToken, setShowToken] = useState(false)
  const [ghTokenDraftOverride, setGhTokenDraftOverride] = useState<string | null>(null)
  const [showGhToken, setShowGhToken] = useState(false)
  const [ghTestResult, setGhTestResult] = useState<{ ok: boolean; message: string } | null>(
    null,
  )
  const [fxDraftOverride, setFxDraftOverride] = useState<string | null>(null)

  const tokenDraft = tokenDraftOverride ?? brapiToken
  const tokenDirty = tokenDraft.trim() !== brapiToken.trim()

  const ghTokenDraft = ghTokenDraftOverride ?? githubVault.githubToken
  const ghTokenDirty = ghTokenDraft.trim() !== githubVault.githubToken.trim()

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

  const handleSaveGithubToken = async () => {
    if (busyAction) return
    setBusyAction('gh_token')
    try {
      await githubVault.onSaveGithubToken(ghTokenDraft)
      setGhTokenDraftOverride(null)
      setGhTestResult(null)
    } finally {
      setBusyAction(null)
    }
  }

  const handleClearGithubToken = async () => {
    if (busyAction) return
    setBusyAction('gh_token')
    try {
      await githubVault.onSaveGithubToken('')
      setGhTokenDraftOverride(null)
      setShowGhToken(false)
      setGhTestResult(null)
    } finally {
      setBusyAction(null)
    }
  }

  const handleTestGithubConnection = async () => {
    if (busyAction) return
    setBusyAction('gh_test')
    setGhTestResult(null)
    try {
      if (ghTokenDirty && ghTokenDraft.trim()) {
        await githubVault.onSaveGithubToken(ghTokenDraft)
        setGhTokenDraftOverride(null)
      }
      const result = await githubVault.onTestConnection(
        githubVault.config,
        ghTokenDraft.trim() || githubVault.githubToken,
      )
      setGhTestResult(result)
    } finally {
      setBusyAction(null)
    }
  }

  const handleGithubManualPush = async () => {
    if (busyAction) return
    setBusyAction('gh_push')
    try {
      if (ghTokenDirty && ghTokenDraft.trim()) {
        await githubVault.onSaveGithubToken(ghTokenDraft)
        setGhTokenDraftOverride(null)
      }
      await githubVault.onManualPush(
        githubVault.config,
        ghTokenDraft.trim() || githubVault.githubToken,
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleGithubManualPull = async () => {
    if (busyAction) return
    setBusyAction('gh_pull')
    try {
      if (ghTokenDirty && ghTokenDraft.trim()) {
        await githubVault.onSaveGithubToken(ghTokenDraft)
        setGhTokenDraftOverride(null)
      }
      await githubVault.onManualPull(
        githubVault.config,
        ghTokenDraft.trim() || githubVault.githubToken,
      )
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

  const syncBadge = SYNC_STATUS_BADGE[githubVault.syncStatus]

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

      {/* Highlighted Custody Integrations Hub Card (B3, IBKR, Bitcoin) */}
      <div
        id="custody-integrations-card"
        className="rounded-xl border border-emerald-500/35 bg-gradient-to-br from-emerald-500/12 via-sky-500/6 to-amber-500/8 p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-primary)]">
              <Link2 className="h-4 w-4 shrink-0 text-emerald-500" />
              <span>Configurar Integrações (Corretoras &amp; Wallets)</span>
            </div>
            <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
              Importe e concilie posições da <strong className="text-[var(--text-primary)]">B3 (.xlsx/.csv)</strong>,{' '}
              <strong className="text-[var(--text-primary)]">Interactive Brokers (Flex API)</strong> e{' '}
              <strong className="text-[var(--text-primary)]">Bitcoin (Blockstream Green / zpub)</strong>{' '}
              com tabela de revisão segura Antes → Depois.
            </p>
          </div>

          <button
            id="btn-open-integrations-hub"
            type="button"
            onClick={() => {
              onAfterActionClose?.()
              onOpenIntegrations()
            }}
            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-500"
          >
            <span>Abrir Hub</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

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
              {VAULT_BADGE_LABEL[vaultKind]}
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
          {VAULT_SECURITY_NOTE[vaultKind]}
        </p>
      </div>

      {/* GitHub Vault Cloud Sync (Windows & Android) */}
      <div
        id="github-vault-settings"
        className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3.5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <Cloud className="h-4 w-4 text-sky-500" />
            <span>Sincronização GitHub Vault (Windows &amp; Android)</span>
          </div>
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${syncBadge.className}`}
          >
            {syncBadge.label}
          </span>
        </div>

        <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
          Sincronize a carteira diretamente com um repositório privado seu no GitHub (sem
          servidores intermediários). Use um Fine-Grained PAT com permissão mínima{' '}
          <strong className="font-semibold text-[var(--text-primary)]">
            Contents: Read and write
          </strong>
          .
        </p>

        <div className="space-y-2.5">
          <div>
            <label
              htmlFor="input-gh-vault-repo"
              className="mb-1 block text-[11px] font-semibold text-[var(--text-primary)]"
            >
              Repositório (owner/repo)
            </label>
            <input
              id="input-gh-vault-repo"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={githubVault.config.repoFullName}
              onChange={(e) => {
                setGhTestResult(null)
                githubVault.onUpdateConfig({ repoFullName: e.target.value })
              }}
              placeholder="usuario/macrofolio-vault"
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-sky-500"
            />
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="input-gh-vault-branch"
                className="mb-1 block text-[11px] font-semibold text-[var(--text-primary)]"
              >
                Branch
              </label>
              <input
                id="input-gh-vault-branch"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={githubVault.config.branch}
                onChange={(e) => {
                  setGhTestResult(null)
                  githubVault.onUpdateConfig({ branch: e.target.value })
                }}
                placeholder="main"
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-sky-500"
              />
            </div>

            <div>
              <label
                htmlFor="input-gh-vault-path"
                className="mb-1 block text-[11px] font-semibold text-[var(--text-primary)]"
              >
                Caminho do arquivo
              </label>
              <input
                id="input-gh-vault-path"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={githubVault.config.filePath}
                onChange={(e) => {
                  setGhTestResult(null)
                  githubVault.onUpdateConfig({ filePath: e.target.value })
                }}
                placeholder="macrofolio-vault.json"
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-sky-500"
              />
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label
                htmlFor="input-gh-vault-token"
                className="text-[11px] font-semibold text-[var(--text-primary)]"
              >
                Fine-Grained Token (PAT)
              </label>
              {githubVault.githubToken && (
                <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                  <ShieldCheck className="h-3 w-3" />
                  {VAULT_BADGE_LABEL[vaultKind]}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <input
                  id="input-gh-vault-token"
                  type={showGhToken ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  value={ghTokenDraft}
                  onChange={(e) => setGhTokenDraftOverride(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && ghTokenDirty) {
                      e.preventDefault()
                      void handleSaveGithubToken()
                    }
                  }}
                  placeholder="github_pat_..."
                  className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] py-1.5 pr-9 pl-3 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={() => setShowGhToken((prev) => !prev)}
                  title={showGhToken ? 'Ocultar token GitHub' : 'Mostrar token GitHub'}
                  aria-label={showGhToken ? 'Ocultar token GitHub' : 'Mostrar token GitHub'}
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                >
                  {showGhToken ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>

              <button
                id="btn-save-gh-token"
                type="button"
                disabled={busyAction !== null || !ghTokenDirty}
                onClick={handleSaveGithubToken}
                className="h-9 shrink-0 rounded-lg bg-sky-600 px-3 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busyAction === 'gh_token' ? 'Salvando...' : 'Salvar'}
              </button>

              {githubVault.githubToken && (
                <button
                  id="btn-delete-gh-token"
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleClearGithubToken}
                  title="Remover token GitHub do cofre"
                  className="flex h-9 shrink-0 items-center justify-center rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 text-rose-600 transition hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <label className="flex h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-3 text-xs text-[var(--text-primary)] transition hover:border-[var(--border-strong)]">
            <span className="flex items-center gap-2.5">
              <input
                id="chk-gh-autosync"
                type="checkbox"
                checked={githubVault.config.autoSyncEnabled}
                onChange={(e) =>
                  githubVault.onUpdateConfig({ autoSyncEnabled: e.target.checked })
                }
                className="h-4 w-4 shrink-0 rounded accent-sky-600"
              />
              <span className="font-semibold">Auto-Sync Inteligente</span>
            </span>
            <span className="text-[10px] text-[var(--text-muted)]">
              Check no boot + envio 15s após editar
            </span>
          </label>
        </div>

        {(githubVault.lastSyncedAt || githubVault.lastSyncedSha) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
            <span>
              Último sync:{' '}
              {githubVault.lastSyncedAt
                ? new Date(githubVault.lastSyncedAt).toLocaleString('pt-BR', {
                    day: '2-digit',
                    month: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : '—'}
            </span>
            {githubVault.lastSyncedSha && (
              <span className="font-mono">SHA {githubVault.lastSyncedSha.slice(0, 7)}</span>
            )}
          </div>
        )}

        {ghTestResult && (
          <div
            role="status"
            className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[11px] leading-snug ${
              ghTestResult.ok
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200'
                : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-200'
            }`}
          >
            {ghTestResult.ok ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
            ) : (
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-500" />
            )}
            <span>{ghTestResult.message}</span>
          </div>
        )}

        {!ghTestResult && githubVault.syncError && githubVault.syncStatus === 'error' && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-2 text-[11px] leading-snug text-rose-700 dark:text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-500" />
            <span>{githubVault.syncError}</span>
          </div>
        )}

        <div className="flex flex-wrap gap-2 pt-0.5">
          <button
            id="btn-gh-test-connection"
            type="button"
            disabled={busyAction !== null || githubVault.syncStatus === 'syncing'}
            onClick={handleTestGithubConnection}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:border-sky-500/45 hover:bg-[var(--bg-surface-hover)] disabled:opacity-60"
          >
            <PlugZap className="h-3.5 w-3.5 text-sky-500" />
            <span>{busyAction === 'gh_test' ? 'Testando...' : 'Testar Conexão'}</span>
          </button>

          <button
            id="btn-gh-manual-push"
            type="button"
            disabled={busyAction !== null || githubVault.syncStatus === 'syncing'}
            onClick={handleGithubManualPush}
            className="flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-500/20 disabled:opacity-60 dark:text-emerald-300"
          >
            <CloudUpload className="h-3.5 w-3.5" />
            <span>
              {busyAction === 'gh_push' ? 'Enviando...' : 'Enviar para Nuvem (Push)'}
            </span>
          </button>

          <button
            id="btn-gh-manual-pull"
            type="button"
            disabled={busyAction !== null || githubVault.syncStatus === 'syncing'}
            onClick={handleGithubManualPull}
            className="flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-700 transition hover:bg-sky-500/20 disabled:opacity-60 dark:text-sky-300"
          >
            <CloudDownload className="h-3.5 w-3.5" />
            <span>
              {busyAction === 'gh_pull' ? 'Baixando...' : 'Baixar da Nuvem (Pull)'}
            </span>
          </button>
        </div>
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

      {/* Discreet App Version & Build Footer */}
      <div className="flex flex-wrap items-center justify-center gap-1.5 border-t border-[var(--border-subtle)] pt-3 text-center text-[11px] text-[var(--text-muted)]">
        <span>MacroFolio</span>
        <span aria-hidden="true">·</span>
        <span id="app-version-label" className="font-mono">
          v{__APP_VERSION__}
        </span>
        <span aria-hidden="true">·</span>
        <span id="app-build-label" className="font-mono">
          build {__APP_BUILD__}
        </span>
      </div>
    </div>
  )
}

interface SettingsModalProps {
  open: boolean
  settings: PortfolioSettings
  brapiToken: string
  vaultKind: SecureVaultKind
  githubVault: GitHubVaultSettingsBridge
  onClose: () => void
  onUpdateSettings: (patch: Partial<PortfolioSettings>) => void
  onSaveApiToken: (token: string) => Promise<void>
  onOpenIntegrations: () => void
  onExportBackup: () => Promise<void>
  onImportBackup: () => Promise<void>
  onRestoreSample: () => void
  onRequestClearPortfolio: () => void
}

export function SettingsModal({
  open,
  settings,
  brapiToken,
  vaultKind,
  githubVault,
  onClose,
  onUpdateSettings,
  onSaveApiToken,
  onOpenIntegrations,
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
      <div className="surface-panel max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl p-6 shadow-2xl">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
              Configurações &amp; Dados Locais
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Persistência 100% local com cofre nativo de credenciais, GitHub Vault Sync e backup JSON.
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
          vaultKind={vaultKind}
          githubVault={githubVault}
          onUpdateSettings={onUpdateSettings}
          onSaveApiToken={onSaveApiToken}
          onOpenIntegrations={onOpenIntegrations}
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
