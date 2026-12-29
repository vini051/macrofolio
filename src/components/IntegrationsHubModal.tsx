import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Coins,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Globe,
  Info,
  KeyRound,
  Link2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { formatUnits } from '../engine/decimal'
import { collectAllCategories } from '../engine/treeEngine'
import { parseB3SpreadsheetBuffer } from '../services/b3Importer'
import {
  b3ReportToImportedPositions,
  btcResultToImportedPositions,
  buildCustodyDiffRows,
  fetchBitcoinOnChainBalance,
  fetchIbkrFlexPositions,
  ibkrResultToImportedPositions,
  splitBitcoinIdentifiers,
  type CustodyDiffRow,
  type CustodyIntegrationsConfig,
  type CustodyProvider,
} from '../services/custodyIntegrations'
import type { SecureVaultKind } from '../storage/secureVault'
import type { CategoryNode } from '../types/portfolio'

const VAULT_BADGE_LABEL: Record<SecureVaultKind, string> = {
  windows: 'No Cofre Windows',
  android: 'No Cofre Android',
  web: 'Salvo isoladamente',
}

interface DiffSessionState {
  provider: CustodyProvider
  sourceLabel: string
  subtitle?: string
  rows: CustodyDiffRow[]
}

interface IntegrationsHubModalProps {
  open: boolean
  root: CategoryNode
  vaultKind: SecureVaultKind
  ibkrToken: string
  config: CustodyIntegrationsConfig
  onClose: () => void
  onSaveIbkrToken: (token: string) => Promise<void>
  onUpdateConfig: (patch: Partial<CustodyIntegrationsConfig>) => Promise<void>
  onApplyDiffRows: (provider: CustodyProvider, rows: CustodyDiffRow[]) => void
}

function formatQtyForRow(qty: number, row: Pick<CustodyDiffRow, 'allowFractional' | 'market'>): string {
  if (row.market === 'CRYPTO') {
    return new Intl.NumberFormat('pt-BR', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 8,
    }).format(qty)
  }
  return formatUnits(qty, row.allowFractional, row.market)
}

function formatSignedDelta(
  delta: number,
  row: Pick<CustodyDiffRow, 'allowFractional' | 'market'>,
): string {
  if (Math.abs(delta) < 1e-8) return '0'
  const sign = delta > 0 ? '+' : '-'
  return `${sign}${formatQtyForRow(Math.abs(delta), row)}`
}

export function IntegrationsHubModal({
  open,
  root,
  vaultKind,
  ibkrToken,
  config,
  onClose,
  onSaveIbkrToken,
  onUpdateConfig,
  onApplyDiffRows,
}: IntegrationsHubModalProps) {
  const [activeTab, setActiveTab] = useState<CustodyProvider>('b3')
  const [ibkrTokenDraftOverride, setIbkrTokenDraftOverride] = useState<string | null>(null)
  const [showIbkrToken, setShowIbkrToken] = useState(false)
  const [ibkrQueryDraftOverride, setIbkrQueryDraftOverride] = useState<string | null>(null)
  const [btcDraftOverride, setBtcDraftOverride] = useState<string | null>(null)

  const [busyAction, setBusyAction] = useState<
    'b3' | 'ibkr_token' | 'ibkr_fetch' | 'btc_save' | 'btc_fetch' | null
  >(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [infoMessage, setInfoMessage] = useState<string | null>(null)
  const [diffSession, setDiffSession] = useState<DiffSessionState | null>(null)
  const [showUnchangedRows, setShowUnchangedRows] = useState(false)

  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const categories = useMemo(() => collectAllCategories(root), [root])

  if (!open) return null

  const ibkrTokenDraft = ibkrTokenDraftOverride ?? ibkrToken
  const ibkrTokenDirty = ibkrTokenDraft.trim() !== ibkrToken.trim()
  const ibkrQueryDraft = ibkrQueryDraftOverride ?? config.ibkrQueryId
  const btcDraft = btcDraftOverride ?? config.btcIdentifiersText
  const btcDirty = btcDraft.trim() !== config.btcIdentifiersText.trim()

  const resetMessages = () => {
    setErrorMessage(null)
    setInfoMessage(null)
  }

  const handleCloseModal = () => {
    if (busyAction !== null) return
    setDiffSession(null)
    resetMessages()
    onClose()
  }

  const handleSelectTab = (tab: CustodyProvider) => {
    if (busyAction !== null) return
    setActiveTab(tab)
    resetMessages()
  }

  // ---- B3 Handler ----
  const handleB3FileSelected = async (file: File | null) => {
    if (!file || busyAction !== null) return
    resetMessages()
    setBusyAction('b3')
    try {
      const buffer = await file.arrayBuffer()
      const report = parseB3SpreadsheetBuffer(buffer, file.name)
      if (report.positions.length === 0) {
        setErrorMessage(
          'Nenhuma posição de Ações, FIIs ou Empréstimo de Ativos (Doador) foi encontrada neste arquivo. Verifique se o arquivo é o relatório de Posição exportado da Área do Investidor B3 (.xlsx ou .csv).',
        )
        return
      }

      const imported = b3ReportToImportedPositions(report)
      const rows = buildCustodyDiffRows(root, imported)
      const subtitleParts: string[] = []
      if (report.detectedSections.length > 0) {
        subtitleParts.push(`Seções lidas: ${report.detectedSections.join(', ')}`)
      }
      if (report.ignoredTomadorRows > 0) {
        subtitleParts.push(
          `${report.ignoredTomadorRows} contrato(s) Tomador ignorado(s)`,
        )
      }

      await onUpdateConfig({ lastB3ImportAt: new Date().toISOString() })
      setShowUnchangedRows(rows.every((r) => !r.isDivergent))
      setDiffSession({
        provider: 'b3',
        sourceLabel: `B3 — ${file.name}`,
        subtitle: subtitleParts.join(' • ') || undefined,
        rows,
      })
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? `Falha ao ler arquivo da B3: ${err.message}`
          : 'Não foi possível processar o arquivo selecionado.',
      )
    } finally {
      setBusyAction(null)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

  // ---- IBKR Handlers ----
  const handleSaveIbkrCredentials = async () => {
    if (busyAction !== null) return
    resetMessages()
    setBusyAction('ibkr_token')
    try {
      await onSaveIbkrToken(ibkrTokenDraft)
      await onUpdateConfig({ ibkrQueryId: ibkrQueryDraft.trim() })
      setIbkrTokenDraftOverride(null)
      setIbkrQueryDraftOverride(null)
      setInfoMessage('Credenciais da Interactive Brokers salvas com segurança.')
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Falha ao salvar credenciais da IBKR.',
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleDeleteIbkrToken = async () => {
    if (busyAction !== null) return
    resetMessages()
    setBusyAction('ibkr_token')
    try {
      await onSaveIbkrToken('')
      setIbkrTokenDraftOverride(null)
      setShowIbkrToken(false)
      setInfoMessage('Flex Token da IBKR removido do cofre.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleFetchIbkr = async () => {
    if (busyAction !== null) return
    resetMessages()
    const effectiveToken = ibkrTokenDraft.trim()
    const effectiveQueryId = ibkrQueryDraft.trim()

    if (!effectiveToken) {
      setErrorMessage('Informe o Flex Token da Interactive Brokers antes de sincronizar.')
      return
    }
    if (!effectiveQueryId || !/^\d+$/.test(effectiveQueryId)) {
      setErrorMessage('Informe um Flex Query ID numérico válido da Interactive Brokers.')
      return
    }

    setBusyAction('ibkr_fetch')
    try {
      if (ibkrTokenDirty) {
        await onSaveIbkrToken(effectiveToken)
        setIbkrTokenDraftOverride(null)
      }
      if (effectiveQueryId !== config.ibkrQueryId.trim()) {
        await onUpdateConfig({ ibkrQueryId: effectiveQueryId })
        setIbkrQueryDraftOverride(null)
      }

      const result = await fetchIbkrFlexPositions(effectiveToken, effectiveQueryId)
      if (result.positions.length === 0) {
        setErrorMessage(
          'O Flex Query retornou 0 posições abertas. Verifique se a seção "Open Positions" está habilitada na sua Flex Query na IBKR.',
        )
        return
      }

      await onUpdateConfig({ lastIbkrSyncAt: new Date().toISOString() })
      const imported = ibkrResultToImportedPositions(result)
      const rows = buildCustodyDiffRows(root, imported)
      setShowUnchangedRows(rows.every((r) => !r.isDivergent))
      setDiffSession({
        provider: 'ibkr',
        sourceLabel: 'Interactive Brokers (Flex Web Service)',
        subtitle: result.statementDate
          ? `Extrato IBKR • Data-base: ${result.statementDate} • ${result.positions.length} posição(ões)`
          : `${result.positions.length} posição(ões) retornada(s)`,
        rows,
      })
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Erro ao consultar posições na Interactive Brokers.',
      )
    } finally {
      setBusyAction(null)
    }
  }

  // ---- Bitcoin On-Chain Handlers ----
  const handleSaveBtcIdentifiers = async () => {
    if (busyAction !== null) return
    resetMessages()
    setBusyAction('btc_save')
    try {
      await onUpdateConfig({ btcIdentifiersText: btcDraft.trim() })
      setBtcDraftOverride(null)
      setInfoMessage(
        'Endereços / chaves watch-only salvos localmente (isolados do backup JSON e GitHub Vault).',
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleFetchBtcBalance = async () => {
    if (busyAction !== null) return
    resetMessages()
    const identifiers = splitBitcoinIdentifiers(btcDraft)
    if (identifiers.length === 0) {
      setErrorMessage(
        'Informe ao menos um endereço Bitcoin (bc1q..., 1..., 3...) ou chave pública watch-only (zpub/xpub/wpkh).',
      )
      return
    }

    setBusyAction('btc_fetch')
    try {
      if (btcDirty) {
        await onUpdateConfig({ btcIdentifiersText: btcDraft.trim() })
        setBtcDraftOverride(null)
      }

      const result = await fetchBitcoinOnChainBalance(identifiers)
      await onUpdateConfig({ lastBtcSyncAt: new Date().toISOString() })
      const imported = btcResultToImportedPositions(result)
      const rows = buildCustodyDiffRows(root, imported)
      setShowUnchangedRows(true)
      setDiffSession({
        provider: 'bitcoin',
        sourceLabel: 'Bitcoin On-Chain (Blockstream Green / Watch-Only)',
        subtitle: `Provedor: ${result.providerUsed} • ${result.scannedAddresses} endereço(s) escaneado(s) • ${result.fundedAddresses} com saldo (${result.totalBtc.toFixed(8)} BTC)`,
        rows,
      })
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Falha ao consultar saldo Bitcoin on-chain.',
      )
    } finally {
      setBusyAction(null)
    }
  }

  // ---- Diff Table Interaction ----
  const toggleRowSelected = (rowKey: string) => {
    setDiffSession((prev) => {
      if (!prev) return null
      return {
        ...prev,
        rows: prev.rows.map((r) =>
          r.rowKey === rowKey ? { ...r, selected: !r.selected } : r,
        ),
      }
    })
  }

  const updateRowTargetCategory = (rowKey: string, targetCategoryId: string) => {
    setDiffSession((prev) => {
      if (!prev) return null
      return {
        ...prev,
        rows: prev.rows.map((r) =>
          r.rowKey === rowKey ? { ...r, targetCategoryId } : r,
        ),
      }
    })
  }

  const toggleAllActionable = (checked: boolean) => {
    setDiffSession((prev) => {
      if (!prev) return null
      return {
        ...prev,
        rows: prev.rows.map((r) => (r.isDivergent ? { ...r, selected: checked } : r)),
      }
    })
  }

  const handleApplySelected = () => {
    if (!diffSession) return
    const selectedActionable = diffSession.rows.filter((r) => r.selected && r.isDivergent)
    if (selectedActionable.length === 0) return

    onApplyDiffRows(diffSession.provider, diffSession.rows)
    setDiffSession(null)
    resetMessages()
    onClose()
  }

  const diffStats = diffSession
    ? {
        divergentExisting: diffSession.rows.filter((r) => r.isDivergent && !r.isNewAsset).length,
        newAssets: diffSession.rows.filter((r) => r.isNewAsset).length,
        unchanged: diffSession.rows.filter((r) => !r.isDivergent).length,
        selectedUpdates: diffSession.rows.filter((r) => r.selected && r.isDivergent && !r.isNewAsset)
          .length,
        selectedNew: diffSession.rows.filter((r) => r.selected && r.isNewAsset).length,
        totalSelected: diffSession.rows.filter((r) => r.selected && r.isDivergent).length,
      }
    : null

  const visibleDiffRows = diffSession
    ? showUnchangedRows
      ? diffSession.rows
      : diffSession.rows.filter((r) => r.isDivergent)
    : []

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Hub de Integrações de Custódia"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-xs sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleCloseModal()
      }}
    >
      <div className="surface-panel flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Link2 className="h-4 w-4 shrink-0 text-emerald-500" />
              <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                {diffSession
                  ? 'Revisão Segura de Custódia (Antes → Depois)'
                  : 'Configurar Integrações (Corretoras & Wallets)'}
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              {diffSession
                ? diffSession.sourceLabel
                : 'Concilie posições da B3, Interactive Brokers e Bitcoin sem sobrescrever nada às cegas.'}
            </p>
          </div>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={handleCloseModal}
            aria-label="Fechar Hub de Integrações"
            className="rounded-lg p-1.5 text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {diffSession && diffStats ? (
            <>
              {/* Diff Summary Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                    <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-amber-700 dark:text-amber-300">
                      {diffStats.divergentExisting} divergente(s)
                    </span>
                    <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-sky-700 dark:text-sky-300">
                      {diffStats.newAssets} novo(s) ativo(s)
                    </span>
                    <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-emerald-700 dark:text-emerald-300">
                      {diffStats.unchanged} igual(is)
                    </span>
                  </div>
                  {diffSession.subtitle && (
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      {diffSession.subtitle}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {diffStats.divergentExisting + diffStats.newAssets > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        toggleAllActionable(
                          diffStats.totalSelected <
                            diffStats.divergentExisting + diffStats.newAssets,
                        )
                      }
                      className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                    >
                      {diffStats.totalSelected <
                      diffStats.divergentExisting + diffStats.newAssets
                        ? 'Marcar divergentes'
                        : 'Desmarcar todos'}
                    </button>
                  )}

                  {diffStats.unchanged > 0 && (
                    <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                      <input
                        type="checkbox"
                        checked={showUnchangedRows}
                        onChange={(e) => setShowUnchangedRows(e.target.checked)}
                        className="h-3.5 w-3.5 rounded accent-emerald-600"
                      />
                      <span>Mostrar iguais ({diffStats.unchanged})</span>
                    </label>
                  )}
                </div>
              </div>

              <div className="flex items-start gap-2 rounded-xl border border-sky-500/25 bg-sky-500/8 px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-500" />
                <span>
                  Revise cada linha antes de aplicar. Desmarque qualquer ativo que não queira
                  alterar agora (ex.: compras em liquidação <strong className="text-[var(--text-primary)]">D+2</strong> na B3).
                </span>
              </div>

              {visibleDiffRows.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/8 px-4 py-8 text-center">
                  <CheckCircle2 className="h-8 w-8 text-emerald-500" />
                  <div className="mt-2 text-sm font-semibold text-[var(--text-primary)]">
                    Tudo já está 100% conciliado!
                  </div>
                  <p className="mt-1 max-w-md text-xs text-[var(--text-secondary)]">
                    Todas as posições encontradas coincidem exatamente com as quantidades atuais da
                    sua carteira.
                  </p>
                </div>
              ) : (
                <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)]">
                  {/* Desktop Table Header */}
                  <div className="hidden grid-cols-[28px_minmax(150px,1.4fr)_105px_105px_105px] items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-[10px] font-bold tracking-wide text-[var(--text-muted)] uppercase sm:grid">
                    <span />
                    <span>Ticker / Ativo</span>
                    <span className="text-right">Atual no App</span>
                    <span className="text-right">Encontrado</span>
                    <span className="text-right">Diferença</span>
                  </div>

                  <div className="divide-y divide-[var(--border-subtle)] bg-[var(--bg-surface)]">
                    {visibleDiffRows.map((row) => {
                      const deltaPositive = row.deltaQuantity > 1e-8
                      const deltaNegative = row.deltaQuantity < -1e-8
                      return (
                        <div
                          key={row.rowKey}
                          className={`px-3 py-2.5 transition ${
                            !row.isDivergent
                              ? 'opacity-65'
                              : row.selected
                                ? 'bg-emerald-500/[0.03]'
                                : 'opacity-75'
                          }`}
                        >
                          <div className="flex items-start gap-2.5 sm:grid sm:grid-cols-[28px_minmax(150px,1.4fr)_105px_105px_105px] sm:items-center sm:gap-2">
                            <div className="pt-0.5 sm:pt-0">
                              <input
                                type="checkbox"
                                checked={row.selected}
                                disabled={!row.isDivergent}
                                onChange={() => toggleRowSelected(row.rowKey)}
                                aria-label={`Selecionar ${row.ticker}`}
                                className="h-4 w-4 rounded accent-emerald-600 disabled:cursor-not-allowed disabled:opacity-40"
                              />
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-xs font-bold text-[var(--text-primary)]">
                                  {row.ticker}
                                </span>
                                {row.isNewAsset ? (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                                    <Sparkles className="h-2.5 w-2.5" />
                                    Novo ativo detectado
                                  </span>
                                ) : !row.isDivergent ? (
                                  <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                    Igual
                                  </span>
                                ) : null}
                              </div>

                              <div className="truncate text-[11px] text-[var(--text-secondary)]">
                                {row.name}
                                {row.matchedAssetPath && (
                                  <span className="text-[var(--text-muted)]">
                                    {' '}
                                    • {row.matchedAssetPath.slice(1).join(' › ')}
                                  </span>
                                )}
                              </div>

                              {row.detailNote && (
                                <div className="mt-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                                  {row.detailNote}
                                </div>
                              )}

                              {/* Category selector for newly detected assets */}
                              {row.isNewAsset && (
                                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                  <label
                                    htmlFor={`cat-select-${row.rowKey}`}
                                    className="text-[10px] font-semibold text-[var(--text-secondary)]"
                                  >
                                    Adicionar em:
                                  </label>
                                  <select
                                    id={`cat-select-${row.rowKey}`}
                                    value={row.targetCategoryId}
                                    disabled={!row.selected}
                                    onChange={(e) =>
                                      updateRowTargetCategory(row.rowKey, e.target.value)
                                    }
                                    className="max-w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] outline-none focus:border-emerald-500 disabled:opacity-50"
                                  >
                                    {categories.map((cat) => (
                                      <option key={cat.id} value={cat.id}>
                                        {cat.path.join(' › ')}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}

                              {/* Mobile compact quantities strip */}
                              <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[11px] sm:hidden tabular-nums">
                                <span className="text-[var(--text-muted)]">
                                  Atual: {formatQtyForRow(row.currentQuantity, row)}
                                </span>
                                <ArrowRight className="h-3 w-3 text-[var(--text-muted)]" />
                                <span className="font-semibold text-[var(--text-primary)]">
                                  {formatQtyForRow(row.foundQuantity, row)}
                                </span>
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                    deltaPositive
                                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                                      : deltaNegative
                                        ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                                        : 'bg-slate-500/15 text-[var(--text-muted)]'
                                  }`}
                                >
                                  {formatSignedDelta(row.deltaQuantity, row)}
                                </span>
                              </div>
                            </div>

                            {/* Desktop numeric columns */}
                            <div className="hidden text-right font-mono text-xs text-[var(--text-secondary)] sm:block tabular-nums">
                              {formatQtyForRow(row.currentQuantity, row)}
                            </div>
                            <div className="hidden text-right font-mono text-xs font-semibold text-[var(--text-primary)] sm:block tabular-nums">
                              {formatQtyForRow(row.foundQuantity, row)}
                            </div>
                            <div className="hidden text-right font-mono text-xs font-bold sm:block tabular-nums">
                              <span
                                className={
                                  deltaPositive
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : deltaNegative
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-[var(--text-muted)]'
                                }
                              >
                                {formatSignedDelta(row.deltaQuantity, row)}
                              </span>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              {/* Provider Selector Cards / Tabs */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {(
                  [
                    {
                      id: 'b3',
                      title: 'Brasil (B3)',
                      subtitle: 'Área do Investidor (.xlsx / .csv)',
                      icon: FileSpreadsheet,
                      activeBorder:
                        'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
                    },
                    {
                      id: 'ibkr',
                      title: 'Exterior (IBKR)',
                      subtitle: 'Interactive Brokers Flex API',
                      icon: Globe,
                      activeBorder:
                        'border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300',
                    },
                    {
                      id: 'bitcoin',
                      title: 'Bitcoin (On-Chain)',
                      subtitle: 'Blockstream Green / zpub',
                      icon: Coins,
                      activeBorder:
                        'border-amber-500 bg-amber-500/10 text-amber-700 dark:text-amber-300',
                    },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon
                  const isActive = activeTab === tab.id
                  return (
                    <button
                      key={tab.id}
                      id={`tab-integration-${tab.id}`}
                      type="button"
                      onClick={() => handleSelectTab(tab.id)}
                      className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                        isActive
                          ? tab.activeBorder
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-bold">{tab.title}</div>
                        <div className="mt-0.5 text-[10px] text-[var(--text-secondary)]">
                          {tab.subtitle}
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {infoMessage && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-700 dark:text-emerald-200"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                  <span>{infoMessage}</span>
                </div>
              )}

              {/* TAB 1: BRASIL B3 */}
              {activeTab === 'b3' && (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-4 space-y-4">
                  <div>
                    <h3 className="text-sm font-bold text-[var(--text-primary)]">
                      Importador Área do Investidor B3 (.xlsx e .csv)
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                      Exporte o relatório de <strong className="text-[var(--text-primary)]">Posição</strong> na
                      Área do Investidor da B3 e selecione o arquivo abaixo. O leitor processa
                      automaticamente múltiplas abas/tabelas:
                    </p>
                    <ul className="mt-2 space-y-1 text-[11px] text-[var(--text-secondary)]">
                      <li>
                        • <strong className="text-[var(--text-primary)]">Ações e FIIs:</strong> lê{' '}
                        <code className="rounded bg-[var(--bg-surface)] px-1 font-mono">
                          Código de Negociação
                        </code>{' '}
                        e soma quantidades consolidadas entre corretoras.
                      </li>
                      <li>
                        • <strong className="text-[var(--text-primary)]">Empréstimo de Ativos (Aluguel):</strong>{' '}
                        extrai o ticker de <code className="rounded bg-[var(--bg-surface)] px-1 font-mono">Produto</code>{' '}
                        (ex.: <code className="font-mono">KLBN3 - KLABIN S.A.</code>) e soma contratos{' '}
                        <strong className="text-emerald-600 dark:text-emerald-400">Doador</strong> à custódia livre
                        (ignorando <strong className="text-[var(--text-primary)]">Tomador</strong>).
                      </li>
                    </ul>
                  </div>

                  <input
                    ref={fileInputRef}
                    id="input-b3-file"
                    type="file"
                    accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0] ?? null
                      void handleB3FileSelected(file)
                    }}
                  />

                  <button
                    id="btn-b3-pick-file"
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => fileInputRef.current?.click()}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault()
                      const dropped = e.dataTransfer.files?.[0] ?? null
                      void handleB3FileSelected(dropped)
                    }}
                    className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-emerald-500/40 bg-emerald-500/5 px-4 py-8 text-center transition hover:border-emerald-500 hover:bg-emerald-500/10 disabled:opacity-60"
                  >
                    {busyAction === 'b3' ? (
                      <Loader2 className="h-7 w-7 animate-spin text-emerald-500" />
                    ) : (
                      <UploadCloud className="h-7 w-7 text-emerald-500" />
                    )}
                    <div className="text-xs font-bold text-[var(--text-primary)]">
                      {busyAction === 'b3'
                        ? 'Processando planilha da B3...'
                        : 'Clique para selecionar ou arraste o arquivo .xlsx / .csv da B3'}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      Processamento 100% local no dispositivo — abre tabela de revisão antes de alterar qualquer quantidade.
                    </div>
                  </button>
                </div>
              )}

              {/* TAB 2: EXTERIOR IBKR */}
              {activeTab === 'ibkr' && (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-4 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-[var(--text-primary)]">
                        Interactive Brokers — Flex Web Service (v3)
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                        Configure uma <strong className="text-[var(--text-primary)]">Activity Flex Query</strong>{' '}
                        com a seção <code className="rounded bg-[var(--bg-surface)] px-1 font-mono">Open Positions</code>{' '}
                        em formato XML no portal da IBKR. Tickers da bolsa de Londres (<code className="font-mono">LSE</code>/<code className="font-mono">LSEETF</code>)
                        são mapeados automaticamente com sufixo <code className="font-mono">.L</code>.
                      </p>
                    </div>
                    {ibkrToken && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                        <ShieldCheck className="h-3 w-3" />
                        {VAULT_BADGE_LABEL[vaultKind]}
                      </span>
                    )}
                  </div>

                  <div className="space-y-3">
                    <div>
                      <label
                        htmlFor="input-ibkr-token"
                        className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]"
                      >
                        <KeyRound className="h-3.5 w-3.5 text-sky-500" />
                        <span>IBKR Flex Token</span>
                      </label>
                      <div className="flex items-center gap-1.5">
                        <div className="relative flex-1">
                          <input
                            id="input-ibkr-token"
                            type={showIbkrToken ? 'text' : 'password'}
                            autoComplete="off"
                            spellCheck={false}
                            value={ibkrTokenDraft}
                            onChange={(e) => setIbkrTokenDraftOverride(e.target.value)}
                            placeholder="Cole o token do Flex Web Service"
                            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] py-2 pr-9 pl-3 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-sky-500"
                          />
                          <button
                            type="button"
                            onClick={() => setShowIbkrToken((prev) => !prev)}
                            title={showIbkrToken ? 'Ocultar token IBKR' : 'Mostrar token IBKR'}
                            aria-label={showIbkrToken ? 'Ocultar token IBKR' : 'Mostrar token IBKR'}
                            className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                          >
                            {showIbkrToken ? (
                              <EyeOff className="h-3.5 w-3.5" />
                            ) : (
                              <Eye className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>

                        {ibkrToken && (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleDeleteIbkrToken()}
                            title="Remover Flex Token do cofre"
                            className="flex h-10 shrink-0 items-center justify-center rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 text-rose-600 transition hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="input-ibkr-query-id"
                        className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                      >
                        Flex Query ID
                      </label>
                      <input
                        id="input-ibkr-query-id"
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        spellCheck={false}
                        value={ibkrQueryDraft}
                        onChange={(e) => setIbkrQueryDraftOverride(e.target.value)}
                        placeholder="Ex.: 1234567"
                        className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-sky-500"
                      />
                    </div>
                  </div>

                  <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    O Flex Token é armazenado no cofre nativo criptografado e o Query ID fica salvo
                    apenas localmente neste dispositivo — nunca são incluídos em backups JSON nem no{' '}
                    <code className="font-mono">macrofolio-vault.json</code>.
                  </p>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      id="btn-ibkr-save"
                      type="button"
                      disabled={
                        busyAction !== null ||
                        (!ibkrTokenDirty && ibkrQueryDraft.trim() === config.ibkrQueryId.trim())
                      }
                      onClick={() => void handleSaveIbkrCredentials()}
                      className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
                    >
                      {busyAction === 'ibkr_token' ? 'Salvando...' : 'Salvar Credenciais'}
                    </button>

                    <button
                      id="btn-ibkr-fetch"
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleFetchIbkr()}
                      className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:opacity-60"
                    >
                      {busyAction === 'ibkr_fetch' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {busyAction === 'ibkr_fetch'
                          ? 'Consultando IBKR Flex...'
                          : 'Buscar Posições IBKR'}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 3: BITCOIN BLOCKSTREAM GREEN ON-CHAIN */}
              {activeTab === 'bitcoin' && (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-4 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-[var(--text-primary)]">
                        Bitcoin — Blockstream Green &amp; Watch-Only On-Chain
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                        Informe um ou mais endereços Bitcoin (<code className="font-mono">bc1q...</code>,{' '}
                        <code className="font-mono">1...</code>, <code className="font-mono">3...</code>) ou sua
                        chave pública estendida Single-sig (<code className="font-mono">zpub...</code>,{' '}
                        <code className="font-mono">xpub...</code> ou <code className="font-mono">wpkh(...)</code>).
                        O app deriva endereços externos (<code className="font-mono">0/i</code>) e de troco (
                        <code className="font-mono">1/i</code>) com gap limit 20 localmente via Rust e consulta{' '}
                        <code className="font-mono">blockstream.info</code> (fallback <code className="font-mono">mempool.space</code>).
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                      <ShieldCheck className="h-3 w-3" />
                      Watch-Only
                    </span>
                  </div>

                  <div>
                    <label
                      htmlFor="input-btc-identifiers"
                      className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                    >
                      Endereços Bitcoin ou Chave Pública Estendida (um por linha ou separados por vírgula)
                    </label>
                    <textarea
                      id="input-btc-identifiers"
                      rows={4}
                      spellCheck={false}
                      value={btcDraft}
                      onChange={(e) => setBtcDraftOverride(e.target.value)}
                      placeholder={`bc1q...\nzpub6...\nwpkh([fingerprint/84'/0'/0']xpub.../0/*)`}
                      className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-amber-500"
                    />
                    <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                      Nunca informe seed phrase nem chaves privadas (<code className="font-mono">xprv/zprv</code>).
                      Os endereços/zpub ficam salvos apenas localmente e nunca são enviados ao backup JSON ou GitHub Vault.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      id="btn-btc-save"
                      type="button"
                      disabled={busyAction !== null || !btcDirty}
                      onClick={() => void handleSaveBtcIdentifiers()}
                      className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
                    >
                      {busyAction === 'btc_save' ? 'Salvando...' : 'Salvar Watch-Only'}
                    </button>

                    <button
                      id="btn-btc-fetch"
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleFetchBtcBalance()}
                      className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-amber-500 disabled:opacity-60"
                    >
                      {busyAction === 'btc_fetch' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {busyAction === 'btc_fetch'
                          ? 'Consultando Blockchain...'
                          : 'Consultar Saldo On-Chain'}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        {diffSession && diffStats && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-5 py-3">
            <div className="text-xs text-[var(--text-secondary)]">
              <strong className="font-semibold text-[var(--text-primary)]">
                {diffStats.totalSelected}
              </strong>{' '}
              alteração(ões) selecionada(s)
              {diffStats.totalSelected > 0 && (
                <span>
                  {' '}
                  ({diffStats.selectedUpdates} atualização(ões), {diffStats.selectedNew} novo(s))
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setDiffSession(null)
                  resetMessages()
                }}
                className="flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Voltar</span>
              </button>

              <button
                id="btn-apply-custody-diff"
                type="button"
                disabled={diffStats.totalSelected === 0}
                onClick={handleApplySelected}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Aplicar Selecionados</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
