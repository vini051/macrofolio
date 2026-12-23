import {
  AlertTriangle,
  ChevronsDownUp,
  ChevronsUpDown,
  FolderPlus,
  History,
  LayoutGrid,
  ListTree,
  Network,
  Plus,
  Scale,
  Wand2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AllocationGraphView } from './components/AllocationGraphView'
import { AllocationMapView } from './components/AllocationMapView'
import { AllocationTreeView } from './components/AllocationTreeView'
import { ClearPortfolioModal } from './components/ClearPortfolioModal'
import { ContributionBar } from './components/ContributionBar'
import { DashboardView } from './components/DashboardView'
import { MoveNodeModal } from './components/MoveNodeModal'
import {
  NodeModal,
  buildNewAssetNode,
  buildNewCategoryNode,
  type NodeModalState,
} from './components/NodeModal'
import {
  ContributionHistoryView,
  NaturalEquilibriumView,
  ShoppingListCard,
} from './components/RebalanceViews'
import { SettingsModal } from './components/SettingsModal'
import { TopHeader, type PrimarySection } from './components/TopHeader'
import {
  createEmptyRoot,
  createSamplePortfolioState,
  createSampleRoot,
} from './data/seedPortfolio'
import { formatBRL, formatPct, formatUnits, parseLocaleNumber } from './engine/decimal'
import {
  applyManualOverridesToSimulation,
  applyShoppingListToTree,
  calculateNaturalEquilibrium,
  simulateContribution,
} from './engine/rebalanceEngine'
import {
  addChildNode,
  collectAllCategories,
  computePortfolio,
  deleteNodeById,
  moveNodeToParent,
  normalizeChildrenTargets,
  setAllCollapsed,
  toggleNodeCollapse,
  updateNodeData,
  updateNodeTargetPct,
} from './engine/treeEngine'
import { syncAllMarketQuotes } from './services/marketData'
import {
  exportPortfolioBackupJSON,
  importPortfolioBackupInteractive,
  isTauriRuntime,
  loadPortfolioState,
  sanitizePersistedState,
  sanitizeSettings,
  sanitizeUIState,
  savePortfolioState,
} from './storage/portfolioDb'
import { getSecureApiToken, saveSecureApiToken } from './storage/secureVault'
import type {
  AssetNode,
  ContributionRecord,
  PersistedPortfolioState,
  PersistedUIState,
  PortfolioNode,
  PortfolioSettings,
} from './types/portfolio'

interface ToastMessage {
  id: number
  tone: 'success' | 'info' | 'warning'
  text: string
}

export function App() {
  const [state, setState] = useState<PersistedPortfolioState>(() =>
    createSamplePortfolioState(),
  )
  const [hydrated, setHydrated] = useState(false)
  const [brapiToken, setBrapiToken] = useState<string>('')
  const [activeSection, setActiveSection] = useState<PrimarySection>('portfolio')
  const [contributionInput, setContributionInput] = useState<string>('2.500,00')
  const [showShoppingPanel, setShowShoppingPanel] = useState<boolean>(false)
  const [shoppingOverrides, setShoppingOverrides] = useState<Record<string, number>>({})
  const [isSyncingQuotes, setIsSyncingQuotes] = useState<boolean>(false)
  const [nodeModal, setNodeModal] = useState<NodeModalState>({ open: false })
  const [movingNode, setMovingNode] = useState<PortfolioNode | null>(null)
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false)
  const [clearModalOpen, setClearModalOpen] = useState<boolean>(false)
  const [toast, setToast] = useState<ToastMessage | null>(null)
  const [flashedAssetIds, setFlashedAssetIds] = useState<Set<string>>(new Set())

  const activeTab = state.uiState.activeTab

  const showToast = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    const id = Date.now()
    setToast({ id, tone, text })
    window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev))
    }, 5200)
  }, [])

  // Desarma o watchdog HTML (4s), exibe a janela principal (se ainda oculta) e notifica o watchdog Rust (3.5s)
  useEffect(() => {
    const win = window as unknown as {
      __APP_MOUNTED__?: boolean
      __DISARM_BOOT_WATCHDOG__?: () => void
    }
    win.__APP_MOUNTED__ = true
    win.__DISARM_BOOT_WATCHDOG__?.()

    if (isTauriRuntime()) {
      void import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke('show_main_window'))
        .catch(() => {
          // Ignore if command is unavailable in non-Tauri environments
        })
    }
  }, [])

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const [loaded, savedToken] = await Promise.all([
          loadPortfolioState(),
          getSecureApiToken(),
        ])
        if (!active) return
        setState(sanitizePersistedState(loaded))
        setBrapiToken(savedToken)
      } catch {
        if (!active) return
        setState(createSamplePortfolioState())
      } finally {
        if (active) {
          setHydrated(true)
        }
      }
    })()
    return () => {
      active = false
    }
  }, [])

  const handleSaveApiToken = useCallback(
    async (rawToken: string) => {
      const trimmed = rawToken.trim()
      try {
        await saveSecureApiToken(trimmed)
        setBrapiToken(trimmed)
        showToast(
          trimmed
            ? isTauriRuntime()
              ? 'Token salvo no Gerenciador de Credenciais do Windows!'
              : 'Token salvo com segurança em chave isolada local.'
            : 'Token removido do cofre de credenciais.',
          'success',
        )
      } catch (err) {
        showToast(
          err instanceof Error
            ? `Falha ao salvar token no cofre: ${err.message}`
            : 'Não foi possível salvar o token no cofre de credenciais.',
          'warning',
        )
      }
    },
    [showToast],
  )

  const latestStateRef = useRef<PersistedPortfolioState>(state)
  const saveTimerRef = useRef<number | null>(null)
  const hasPendingSaveRef = useRef<boolean>(false)
  const skipNextAutoSaveRef = useRef<boolean>(true)

  useEffect(() => {
    latestStateRef.current = state
  }, [state])

  const flushPendingSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    if (!hasPendingSaveRef.current) return
    hasPendingSaveRef.current = false
    // No fechamento da janela, grava apenas em disco (Rust) + localStorage sem abrir nova transação IndexedDB no EBWebView
    void savePortfolioState(latestStateRef.current, { skipIndexedDB: true }).catch(() => {
      // Never propagate unhandled storage rejections to the UI thread
    })
  }, [])

  // Persistência automática com debounce de 1 segundo (arquivo físico + IndexedDB + localStorage)
  useEffect(() => {
    if (!hydrated) return
    if (skipNextAutoSaveRef.current) {
      skipNextAutoSaveRef.current = false
      return
    }

    hasPendingSaveRef.current = true
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
    }

    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null
      hasPendingSaveRef.current = false
      void savePortfolioState(latestStateRef.current).catch(() => {
        // Never propagate unhandled storage rejections to the UI thread
      })
    }, 1000)

    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
    }
  }, [state, hydrated])

  // Garante gravação imediata caso a janela feche antes de completar o debounce de 1s
  useEffect(() => {
    const handleBeforeUnload = () => {
      flushPendingSave()
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    window.addEventListener('pagehide', handleBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
      window.removeEventListener('pagehide', handleBeforeUnload)
    }
  }, [flushPendingSave])

  // Recuperação suave de renderização GPU após Alt+Tab / retorno de foco no WebView2 (Windows)
  useEffect(() => {
    let outerRaf: number | null = null
    let innerRaf: number | null = null

    const triggerSoftRepaint = () => {
      if (document.hidden) return
      if (outerRaf !== null) window.cancelAnimationFrame(outerRaf)
      if (innerRaf !== null) window.cancelAnimationFrame(innerRaf)

      outerRaf = window.requestAnimationFrame(() => {
        outerRaf = null
        const rootEl = document.documentElement
        const graphEl = document.getElementById('portfolio-graph-canvas')

        // Nudge leve de camada GPU sem alterar layout, zoom ou pan do React Flow
        rootEl.style.transform = 'translateZ(0)'
        if (graphEl) {
          graphEl.style.transform = 'translateZ(0)'
        }
        window.dispatchEvent(new Event('resize'))

        innerRaf = window.requestAnimationFrame(() => {
          innerRaf = null
          rootEl.style.transform = ''
          if (graphEl) {
            graphEl.style.transform = ''
          }
        })
      })
    }

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        triggerSoftRepaint()
      }
    }

    window.addEventListener('focus', triggerSoftRepaint)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      window.removeEventListener('focus', triggerSoftRepaint)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      if (outerRaf !== null) window.cancelAnimationFrame(outerRaf)
      if (innerRaf !== null) window.cancelAnimationFrame(innerRaf)
    }
  }, [])

  // Higiene de aplicativo desktop: bloqueia menu de contexto fora de campos editáveis e F5 acidental,
  // mantendo Ctrl+Shift+R como atalho seguro para recarregamento visual da interface.
  useEffect(() => {
    const handleContextMenu = (event: MouseEvent) => {
      const target = event.target
      const isEditable =
        target instanceof HTMLElement &&
        Boolean(
          target.closest(
            'input, textarea, [contenteditable="true"], [contenteditable=""]',
          ),
        )
      if (!isEditable) {
        event.preventDefault()
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase()
      const hasPrimaryMod = event.ctrlKey || event.metaKey

      // Bloqueia F5 acidental (com ou sem modificadores)
      if (key === 'f5') {
        event.preventDefault()
        return
      }

      // Bloqueia Ctrl+R acidental; permite Ctrl+Shift+R como recarregamento seguro com flush de estado
      if (hasPrimaryMod && key === 'r') {
        event.preventDefault()
        if (event.shiftKey) {
          flushPendingSave()
          window.location.reload()
        }
      }
    }

    document.addEventListener('contextmenu', handleContextMenu)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('contextmenu', handleContextMenu)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [flushPendingSave])

  useEffect(() => {
    const rootEl = document.documentElement
    if (state.settings.theme === 'dark') {
      rootEl.classList.add('dark')
    } else {
      rootEl.classList.remove('dark')
    }
  }, [state.settings.theme])

  const updateSettings = useCallback((patch: Partial<PortfolioSettings>) => {
    setState((prev) => ({
      ...prev,
      settings: sanitizeSettings({ ...prev.settings, ...patch }),
    }))
  }, [])

  const updateUIState = useCallback((patch: Partial<PersistedUIState>) => {
    setState((prev) => ({
      ...prev,
      uiState: sanitizeUIState({ ...prev.uiState, ...patch }),
    }))
  }, [])

  const computed = useMemo(() => {
    try {
      return computePortfolio(
        state.root,
        state.usdBrlRate,
        state.settings.onTargetTolerancePct,
      )
    } catch {
      const fallback = createSamplePortfolioState()
      return computePortfolio(
        fallback.root,
        fallback.usdBrlRate,
        fallback.settings.onTargetTolerancePct,
      )
    }
  }, [state.root, state.usdBrlRate, state.settings.onTargetTolerancePct])

  const equilibrium = useMemo(
    () => calculateNaturalEquilibrium(computed),
    [computed],
  )

  const contributionAmount = parseLocaleNumber(contributionInput)
  const baseSimulation = useMemo(() => {
    if (!computed.isValid || contributionAmount <= 0 || computed.leafCount === 0) {
      return null
    }
    return simulateContribution(computed, contributionAmount, {
      sweepLeftoverCash: state.settings.sweepLeftoverCash,
    })
  }, [computed, contributionAmount, state.settings.sweepLeftoverCash])

  const simulation = useMemo(() => {
    if (!baseSimulation) return null
    return applyManualOverridesToSimulation(computed, baseSimulation, shoppingOverrides)
  }, [computed, baseSimulation, shoppingOverrides])

  const hasManualShoppingOverrides = Object.keys(shoppingOverrides).length > 0

  useEffect(() => {
    setShoppingOverrides({})
  }, [contributionInput, state.settings.sweepLeftoverCash])

  const handleSyncQuotes = async () => {
    if (isSyncingQuotes) return
    setIsSyncingQuotes(true)
    try {
      const summary = await syncAllMarketQuotes(
        state.root,
        state.usdBrlRate,
        brapiToken,
      )
      setState((prev) => ({
        ...prev,
        root: summary.updatedRoot,
        usdBrlRate: summary.usdBrlRate,
        usdBrlSource: summary.usdBrlUpdated ? 'api' : prev.usdBrlSource,
        usdBrlUpdatedAt: summary.usdBrlUpdated ? summary.syncedAt : prev.usdBrlUpdatedAt,
        lastQuotesUpdatedAt: summary.syncedAt,
      }))

      if (summary.updatedCount > 0 && summary.failedCount === 0) {
        showToast(
          `Cotações atualizadas (${summary.updatedCount}/${summary.totalAssets}) • USD/BRL R$ ${summary.usdBrlRate
            .toFixed(2)
            .replace('.', ',')}`,
          'success',
        )
      } else if (summary.updatedCount > 0 || summary.usdBrlUpdated) {
        showToast(
          `${summary.updatedCount}/${summary.totalAssets} ativos atualizados${
            summary.usdBrlUpdated ? ` • Câmbio via ${summary.usdBrlProvider}` : ''
          }. ${summary.failedCount} em fallback manual.`,
          'info',
        )
      } else {
        showToast(
          'APIs externas indisponíveis ou restritas no navegador. Edite preços manualmente clicando no valor.',
          'warning',
        )
      }
    } catch {
      showToast('Erro ao consultar cotações online. Mantendo preços locais.', 'warning')
    } finally {
      setIsSyncingQuotes(false)
    }
  }

  const handleConfirmContribution = () => {
    if (!simulation || !computed.isValid) return
    const executedItems = simulation.shoppingList.filter((i) => i.quantityToBuy > 0)
    if (executedItems.length === 0) return

    const nextRoot = applyShoppingListToTree(state.root, executedItems)
    const record: ContributionRecord = {
      id: `ap-${Date.now()}`,
      createdAt: new Date().toISOString(),
      usdBrlRate: state.usdBrlRate,
      requestedBRL: simulation.inputAmountBRL,
      investedBRL: simulation.effectiveTotalBRL,
      leftoverBRL: simulation.leftoverBRL,
      items: executedItems.map((i) => ({
        nodeId: i.nodeId,
        ticker: i.ticker,
        name: i.name,
        quantityBought: i.quantityToBuy,
        unitPriceOriginal: i.currentPriceOriginal,
        currency: i.currency,
        costBRL: i.effectiveCostBRL,
      })),
    }

    setState((prev) => ({
      ...prev,
      root: nextRoot,
      history: [record, ...prev.history],
    }))

    const ids = new Set(executedItems.map((i) => i.nodeId))
    setFlashedAssetIds(ids)
    window.setTimeout(() => setFlashedAssetIds(new Set()), 1500)

    setShoppingOverrides({})
    setContributionInput('')
    setShowShoppingPanel(false)
    showToast(
      `Aporte de ${formatBRL(simulation.effectiveTotalBRL)} confirmado em ${executedItems.length} ${
        executedItems.length === 1 ? 'ativo' : 'ativos'
      }!`,
      'success',
    )
  }

  // Native Tauri Save As / Web File System / Blob Export
  const handleExportBackup = async () => {
    try {
      const result = await exportPortfolioBackupJSON(state)
      if (result.cancelled) return
      if (result.saved) {
        showToast(
          result.filePath
            ? `Backup salvo com sucesso em: ${result.filePath}`
            : 'Backup JSON exportado com sucesso!',
          'success',
        )
      }
    } catch (err) {
      showToast(
        err instanceof Error
          ? `Falha ao exportar backup: ${err.message}`
          : 'Erro ao salvar o arquivo de backup JSON.',
        'warning',
      )
    }
  }

  // Native Tauri Open File / Web File Input Import
  const handleImportBackup = async () => {
    try {
      const result = await importPortfolioBackupInteractive()
      if (result.cancelled || !result.state) return
      setState(result.state)
      setShoppingOverrides({})
      showToast(
        result.fileName
          ? `Backup "${result.fileName}" restaurado com sucesso!`
          : 'Backup JSON importado com sucesso!',
        'success',
      )
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Falha ao importar o arquivo JSON.',
        'warning',
      )
    }
  }

  const handleOpenQuickAddAsset = () => {
    const categories = collectAllCategories(state.root)
    // Prefer first leaf-level category (depth >= 2) if available, else first subcategory, else root
    const preferred =
      categories.find((c) => c.path.length >= 3) ??
      categories.find((c) => c.id !== 'root') ??
      categories[0]
    setNodeModal({
      open: true,
      mode: 'add_asset',
      parentId: preferred?.id ?? 'root',
      parentName: preferred?.name ?? state.root.name,
    })
  }

  const handleInlineTargetChange = useCallback((nodeId: string, nextTargetPct: number) => {
    setState((prev) => ({
      ...prev,
      root: updateNodeTargetPct(
        prev.root,
        nodeId,
        nextTargetPct,
        prev.settings.targetLockMode,
      ),
    }))
  }, [])

  const handleInlineAssetEdit = useCallback(
    (assetId: string, patch: { quantity?: number; currentPrice?: number }) => {
      setState((prev) => ({
        ...prev,
        root: updateNodeData(
          prev.root,
          assetId,
          (node) => {
            if (node.type !== 'asset') return node
            const priceUpdated = patch.currentPrice !== undefined
            return {
              ...node,
              quantity: patch.quantity ?? node.quantity,
              currentPrice: patch.currentPrice ?? node.currentPrice,
              priceSource: priceUpdated ? 'manual' : node.priceSource,
              priceUpdatedAt: priceUpdated ? new Date().toISOString() : node.priceUpdatedAt,
              priceError: priceUpdated ? undefined : node.priceError,
            }
          },
          prev.settings.targetLockMode,
        ),
      }))
    },
    [],
  )

  const handleTradeAsset = useCallback(
    (asset: AssetNode, parentId: string, parentName: string) => {
      setNodeModal({
        open: true,
        mode: 'trade',
        parentId,
        parentName,
        node: asset,
      })
    },
    [],
  )

  const handleDeleteNode = useCallback(
    (node: PortfolioNode) => {
      const label = node.type === 'asset' ? `${node.ticker} (${node.name})` : node.name
      const extra =
        node.type === 'category' && node.children.length > 0
          ? ` e todos os seus ${node.children.length} itens filhos`
          : ''
      if (!window.confirm(`Deseja excluir "${label}"${extra}?`)) return

      setState((prev) => ({
        ...prev,
        root: deleteNodeById(prev.root, node.id, prev.settings.targetLockMode),
      }))
      showToast(`"${node.name}" removido da carteira.`, 'info')
    },
    [showToast],
  )

  const handleClearPortfolio = () => {
    setState((prev) => ({
      ...prev,
      root: createEmptyRoot(),
    }))
    setShoppingOverrides({})
    setContributionInput('')
    setShowShoppingPanel(false)
    showToast('Carteira limpa. Pronto para montar sua estrutura do zero!', 'info')
  }

  const handleRestoreSample = () => {
    setState((prev) => ({
      ...prev,
      root: createSampleRoot(),
    }))
    setShoppingOverrides({})
    setContributionInput('2.500,00')
    showToast('Carteira inicial restaurada!', 'success')
  }

  const workspaceTabs = [
    { id: 'graph', label: 'Árvore em Grafo', icon: Network },
    { id: 'tree', label: 'Lista Hierárquica', icon: ListTree },
    { id: 'map', label: 'Mapa Aninhado', icon: LayoutGrid },
    { id: 'equilibrium', label: 'Equilíbrio Natural', icon: Scale },
    { id: 'history', label: `Histórico (${state.history.length})`, icon: History },
  ] as const

  const renderWorkspaceToolbar = (embedded: boolean) => (
    <div
      className={`flex flex-wrap items-center justify-between gap-2.5 ${
        embedded
          ? 'border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5'
          : ''
      }`}
    >
      {/* Compact Visible Segmented Control (1-click switching) */}
      <nav
        aria-label="Modos de Visualização"
        className="inline-flex flex-wrap items-center gap-0.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-1"
      >
        {workspaceTabs.map((tab) => {
          const Icon = tab.icon
          const isActive = activeTab === tab.id
          return (
            <button
              key={tab.id}
              id={`tab-${tab.id}`}
              type="button"
              onClick={() => updateUIState({ activeTab: tab.id })}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                isActive
                  ? 'bg-emerald-600 text-white shadow-xs dark:bg-emerald-500/20 dark:text-emerald-300 dark:ring-1 dark:ring-emerald-500/35'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </button>
          )
        })}
      </nav>

      {/* Right CRUD Actions (+ Novo Ativo & + Categoria Macro; Limpar lives exclusively in Settings) */}
      <div className="flex flex-wrap items-center gap-2">
        {(activeTab === 'graph' || activeTab === 'tree' || activeTab === 'map') && (
          <>
            {(activeTab === 'tree' || activeTab === 'map') && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setState((prev) => ({
                      ...prev,
                      root: setAllCollapsed(prev.root, false),
                    }))
                  }
                  className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                >
                  <ChevronsUpDown className="h-3.5 w-3.5" />
                  <span>Expandir</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setState((prev) => ({
                      ...prev,
                      root: setAllCollapsed(prev.root, true),
                    }))
                  }
                  className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                >
                  <ChevronsDownUp className="h-3.5 w-3.5" />
                  <span>Recolher</span>
                </button>
              </>
            )}

            <button
              id="btn-add-root-category"
              type="button"
              onClick={() =>
                setNodeModal({
                  open: true,
                  mode: 'add_category',
                  parentId: 'root',
                  parentName: state.root.name,
                })
              }
              className="flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:border-emerald-500/45 hover:bg-[var(--bg-surface-hover)]"
            >
              <FolderPlus className="h-3.5 w-3.5 text-emerald-500" />
              <span>Nova Categoria</span>
            </button>

            <button
              id="btn-add-global-asset"
              type="button"
              onClick={handleOpenQuickAddAsset}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-500"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Novo Ativo</span>
            </button>
          </>
        )}
      </div>
    </div>
  )

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <TopHeader
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        totalValueBRL={computed.totalValueBRL}
        usdBrlRate={state.usdBrlRate}
        usdBrlSource={state.usdBrlSource}
        lastQuotesUpdatedAt={state.lastQuotesUpdatedAt}
        isSyncingQuotes={isSyncingQuotes}
        targetLockMode={state.settings.targetLockMode}
        theme={state.settings.theme}
        leafCount={computed.leafCount}
        isTreeValid={computed.isValid}
        onSyncQuotes={handleSyncQuotes}
        onManualUsdBrlChange={(rate) =>
          setState((prev) => ({
            ...prev,
            usdBrlRate: rate,
            usdBrlSource: 'manual',
            usdBrlUpdatedAt: new Date().toISOString(),
          }))
        }
        onToggleTargetLockMode={() =>
          updateSettings({
            targetLockMode:
              state.settings.targetLockMode === 'auto_proportional'
                ? 'manual'
                : 'auto_proportional',
          })
        }
        onToggleTheme={() =>
          updateSettings({
            theme: state.settings.theme === 'dark' ? 'light' : 'dark',
          })
        }
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <main
        className={`mx-auto flex w-full max-w-[2400px] flex-1 flex-col px-4 sm:px-6 ${
          activeSection === 'portfolio' && activeTab === 'graph'
            ? 'gap-2.5 py-2.5'
            : 'gap-4 py-4'
        }`}
      >
        {/* Global Validation Alert Banner */}
        {!computed.isValid && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-200"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
              <div>
                <div className="font-semibold">
                  Cálculos de rebalanceamento pausados — {computed.issues.length}{' '}
                  {computed.issues.length === 1 ? 'nível não fecha' : 'níveis não fecham'} em 100,00%:
                </div>
                <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] tabular-nums">
                  {computed.issues.map((issue) => (
                    <li key={issue.nodeId}>
                      <strong>{issue.pathNames.join(' › ')}</strong>: {formatPct(issue.currentSum)}{' '}
                      (
                      {issue.deltaTo100 > 0
                        ? `faltam +${formatPct(issue.deltaTo100)}`
                        : `sobram ${formatPct(Math.abs(issue.deltaTo100))}`}
                      )
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setState((prev) => {
                  let nextRoot = prev.root
                  for (const issue of computed.issues) {
                    nextRoot = normalizeChildrenTargets(nextRoot, issue.nodeId)
                  }
                  return { ...prev, root: nextRoot }
                })
                showToast('Todas as metas foram normalizadas para 100,00%!', 'success')
              }}
              className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500"
            >
              <Wand2 className="h-3.5 w-3.5" />
              Normalizar Todos para 100%
            </button>
          </div>
        )}

        {activeSection === 'dashboard' ? (
          <DashboardView
            portfolio={computed}
            equilibrium={equilibrium}
            theme={state.settings.theme}
            onJumpToRebalance={(suggestedAmountBRL) => {
              if (suggestedAmountBRL && suggestedAmountBRL > 0) {
                setContributionInput(suggestedAmountBRL.toFixed(2).replace('.', ','))
              }
              setShowShoppingPanel(true)
              updateUIState({ activeTab: 'graph' })
              setActiveSection('portfolio')
            }}
          />
        ) : (
          <>
            {/* Top New Contribution Simulator Bar */}
            <ContributionBar
              rawInput={contributionInput}
              onRawInputChange={(val) => setContributionInput(val)}
              simulation={simulation}
              isTreeValid={computed.isValid}
              sweepLeftoverCash={state.settings.sweepLeftoverCash}
              onToggleSweep={() =>
                updateSettings({ sweepLeftoverCash: !state.settings.sweepLeftoverCash })
              }
              showShoppingPanel={showShoppingPanel}
              onToggleShoppingPanel={() => setShowShoppingPanel((s) => !s)}
              onConfirmContribution={handleConfirmContribution}
            />

            {/* Editable Shopping List sits smoothly right below ContributionBar, ABOVE the coupled Workspace Toolbar + Graph */}
            {(activeTab === 'graph' || activeTab === 'tree' || activeTab === 'map') &&
              showShoppingPanel &&
              simulation && (
                <ShoppingListCard
                  simulation={simulation}
                  hasManualOverrides={hasManualShoppingOverrides}
                  sweepLeftoverCash={state.settings.sweepLeftoverCash}
                  onToggleSweep={() =>
                    updateSettings({
                      sweepLeftoverCash: !state.settings.sweepLeftoverCash,
                    })
                  }
                  onUpdateItemQuantity={(nodeId, nextQty) =>
                    setShoppingOverrides((prev) => ({
                      ...prev,
                      [nodeId]: nextQty,
                    }))
                  }
                  onResetManualOverrides={() => setShoppingOverrides({})}
                  onConfirmContribution={handleConfirmContribution}
                />
              )}

            {/* Visually Coupled Graph Container: Segmented Control Toolbar + Canvas with Zero Gap */}
            {activeTab === 'graph' ? (
              <section
                id="graph-workspace-shell"
                className="surface-panel flex flex-1 flex-col overflow-hidden rounded-xl"
              >
                {renderWorkspaceToolbar(true)}
                <AllocationGraphView
                  root={computed.root}
                  usdBrlRate={state.usdBrlRate}
                  theme={state.settings.theme}
                  orientation={state.uiState.graphOrientation}
                  savedViewport={state.uiState.graphViewport}
                  showMiniMap={state.uiState.showMiniMap}
                  nodeAllocationsBRL={simulation?.nodeAllocationsBRL}
                  flashedAssetIds={flashedAssetIds}
                  onOrientationChange={(graphOrientation) =>
                    updateUIState({ graphOrientation })
                  }
                  onViewportChange={(graphViewport) =>
                    updateUIState({ graphViewport })
                  }
                  onToggleMiniMap={() =>
                    updateUIState({ showMiniMap: !state.uiState.showMiniMap })
                  }
                  onToggleCollapse={(nodeId) =>
                    setState((prev) => ({
                      ...prev,
                      root: toggleNodeCollapse(prev.root, nodeId),
                    }))
                  }
                  onExpandAll={() =>
                    setState((prev) => ({
                      ...prev,
                      root: setAllCollapsed(prev.root, false),
                    }))
                  }
                  onCollapseAll={() =>
                    setState((prev) => ({
                      ...prev,
                      root: setAllCollapsed(prev.root, true),
                    }))
                  }
                  onInlineTargetChange={handleInlineTargetChange}
                  onInlineAssetEdit={handleInlineAssetEdit}
                  onNormalizeCategory={(catId) =>
                    setState((prev) => ({
                      ...prev,
                      root: normalizeChildrenTargets(prev.root, catId),
                    }))
                  }
                  onAddCategory={(parentId, parentName) =>
                    setNodeModal({
                      open: true,
                      mode: 'add_category',
                      parentId,
                      parentName,
                    })
                  }
                  onAddAsset={(parentId, parentName) =>
                    setNodeModal({
                      open: true,
                      mode: 'add_asset',
                      parentId,
                      parentName,
                    })
                  }
                  onEditNode={(node, parentId, parentName) =>
                    setNodeModal({
                      open: true,
                      mode: 'edit',
                      parentId,
                      parentName,
                      node,
                    })
                  }
                  onTradeAsset={handleTradeAsset}
                  onMoveNode={(node) => setMovingNode(node)}
                  onDeleteNode={handleDeleteNode}
                />
              </section>
            ) : (
              <>
                {renderWorkspaceToolbar(false)}

                {activeTab === 'tree' && (
                  <AllocationTreeView
                    root={computed.root}
                    usdBrlRate={state.usdBrlRate}
                    nodeAllocationsBRL={simulation?.nodeAllocationsBRL}
                    flashedAssetIds={flashedAssetIds}
                    onToggleCollapse={(nodeId) =>
                      setState((prev) => ({
                        ...prev,
                        root: toggleNodeCollapse(prev.root, nodeId),
                      }))
                    }
                    onInlineTargetChange={handleInlineTargetChange}
                    onInlineAssetEdit={handleInlineAssetEdit}
                    onNormalizeCategory={(catId) =>
                      setState((prev) => ({
                        ...prev,
                        root: normalizeChildrenTargets(prev.root, catId),
                      }))
                    }
                    onAddCategory={(parentId, parentName) =>
                      setNodeModal({
                        open: true,
                        mode: 'add_category',
                        parentId,
                        parentName,
                      })
                    }
                    onAddAsset={(parentId, parentName) =>
                      setNodeModal({
                        open: true,
                        mode: 'add_asset',
                        parentId,
                        parentName,
                      })
                    }
                    onEditNode={(node, parentId, parentName) =>
                      setNodeModal({
                        open: true,
                        mode: 'edit',
                        parentId,
                        parentName,
                        node,
                      })
                    }
                    onTradeAsset={handleTradeAsset}
                    onMoveNode={(node) => setMovingNode(node)}
                    onDeleteNode={handleDeleteNode}
                  />
                )}

                {activeTab === 'map' && (
                  <AllocationMapView
                    root={computed.root}
                    usdBrlRate={state.usdBrlRate}
                    nodeAllocationsBRL={simulation?.nodeAllocationsBRL}
                    onToggleCollapse={(nodeId) =>
                      setState((prev) => ({
                        ...prev,
                        root: toggleNodeCollapse(prev.root, nodeId),
                      }))
                    }
                    onNormalizeCategory={(catId) =>
                      setState((prev) => ({
                        ...prev,
                        root: normalizeChildrenTargets(prev.root, catId),
                      }))
                    }
                    onAddCategory={(parentId, parentName) =>
                      setNodeModal({
                        open: true,
                        mode: 'add_category',
                        parentId,
                        parentName,
                      })
                    }
                    onAddAsset={(parentId, parentName) =>
                      setNodeModal({
                        open: true,
                        mode: 'add_asset',
                        parentId,
                        parentName,
                      })
                    }
                    onEditNode={(node, parentId, parentName) =>
                      setNodeModal({
                        open: true,
                        mode: 'edit',
                        parentId,
                        parentName,
                        node,
                      })
                    }
                    onTradeAsset={handleTradeAsset}
                    onMoveNode={(node) => setMovingNode(node)}
                    onDeleteNode={handleDeleteNode}
                  />
                )}

                {activeTab === 'equilibrium' && (
                  <NaturalEquilibriumView
                    report={equilibrium}
                    isTreeValid={computed.isValid}
                    onApplyNeededAsContribution={(amountBRL) => {
                      setContributionInput(amountBRL.toFixed(2).replace('.', ','))
                      setShowShoppingPanel(true)
                      updateUIState({ activeTab: 'graph' })
                    }}
                  />
                )}

                {activeTab === 'history' && (
                  <ContributionHistoryView history={state.history} />
                )}
              </>
            )}
          </>
        )}
      </main>

      {/* Modals */}
      <NodeModal
        state={nodeModal}
        root={state.root}
        usdBrlRate={state.usdBrlRate}
        onClose={() => setNodeModal({ open: false })}
        onSubmitCategory={({ mode, parentId, nodeId, name, tag, targetPctLocal }) => {
          setState((prev) => {
            if (mode === 'add') {
              const cat = buildNewCategoryNode(name, tag, targetPctLocal)
              return {
                ...prev,
                root: addChildNode(
                  prev.root,
                  parentId,
                  cat,
                  prev.settings.targetLockMode,
                ),
              }
            }
            if (!nodeId) return prev
            return {
              ...prev,
              root: updateNodeData(
                prev.root,
                nodeId,
                (node) => ({
                  ...node,
                  name,
                  tag: tag || undefined,
                  targetPctLocal: node.id === 'root' ? 100 : targetPctLocal,
                }),
                prev.settings.targetLockMode,
              ),
            }
          })
          showToast(
            mode === 'add'
              ? `Categoria "${name}" adicionada.`
              : `Categoria "${name}" atualizada.`,
            'success',
          )
        }}
        onSubmitAsset={({ mode, parentId, nodeId, asset }) => {
          setState((prev) => {
            if (mode === 'add') {
              const created = buildNewAssetNode(asset)
              return {
                ...prev,
                root: addChildNode(
                  prev.root,
                  parentId,
                  created,
                  prev.settings.targetLockMode,
                ),
              }
            }
            if (!nodeId) return prev
            return {
              ...prev,
              root: updateNodeData(
                prev.root,
                nodeId,
                (node) => (node.type === 'asset' ? { ...node, ...asset } : node),
                prev.settings.targetLockMode,
              ),
            }
          })
          showToast(
            mode === 'add'
              ? `Ativo ${asset.ticker} adicionado à carteira.`
              : `Ativo ${asset.ticker} atualizado.`,
            'success',
          )
        }}
        onSubmitTrade={({ assetId, direction, deltaQuantity, newQuantity, tradePrice }) => {
          let tradedLabel = ''
          setState((prev) => ({
            ...prev,
            root: updateNodeData(
              prev.root,
              assetId,
              (node) => {
                if (node.type !== 'asset') return node
                tradedLabel = `${node.ticker} (${direction === 'buy' ? '+' : '-'}${formatUnits(
                  deltaQuantity,
                  node.allowFractional,
                  node.market,
                )} → ${formatUnits(newQuantity, node.allowFractional, node.market)})`
                const priceChanged =
                  tradePrice !== undefined && Math.abs(tradePrice - node.currentPrice) > 0.0001
                return {
                  ...node,
                  quantity: newQuantity,
                  currentPrice: priceChanged ? tradePrice : node.currentPrice,
                  priceSource: priceChanged ? 'manual' : node.priceSource,
                  priceUpdatedAt: priceChanged ? new Date().toISOString() : node.priceUpdatedAt,
                }
              },
              prev.settings.targetLockMode,
            ),
          }))
          setFlashedAssetIds(new Set([assetId]))
          window.setTimeout(() => setFlashedAssetIds(new Set()), 1500)
          showToast(
            `${direction === 'buy' ? 'Compra' : 'Venda'} registrada: ${tradedLabel}`,
            'success',
          )
        }}
      />

      <MoveNodeModal
        root={state.root}
        node={movingNode}
        onClose={() => setMovingNode(null)}
        onMove={(nodeId, newParentId) => {
          setState((prev) => ({
            ...prev,
            root: moveNodeToParent(
              prev.root,
              nodeId,
              newParentId,
              prev.settings.targetLockMode,
            ),
          }))
          showToast('Item movido com sucesso na hierarquia!', 'success')
        }}
      />

      <SettingsModal
        open={settingsOpen}
        settings={state.settings}
        brapiToken={brapiToken}
        isDesktopVault={isTauriRuntime()}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={updateSettings}
        onSaveApiToken={handleSaveApiToken}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
        onRestoreSample={handleRestoreSample}
        onRequestClearPortfolio={() => setClearModalOpen(true)}
      />

      <ClearPortfolioModal
        open={clearModalOpen}
        assetCount={computed.leafCount}
        onClose={() => setClearModalOpen(false)}
        onExportBackup={handleExportBackup}
        onConfirmClear={handleClearPortfolio}
      />

      {toast && (
        <div
          role="status"
          className={`fixed right-5 bottom-5 z-50 max-w-md rounded-xl border px-4 py-3 text-xs font-semibold shadow-xl backdrop-blur-md ${
            toast.tone === 'success'
              ? 'border-emerald-500/45 bg-emerald-950/92 text-emerald-200'
              : toast.tone === 'warning'
                ? 'border-amber-500/45 bg-amber-950/92 text-amber-200'
                : 'border-slate-500/45 bg-slate-900/95 text-slate-100'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  )
}

export default App
