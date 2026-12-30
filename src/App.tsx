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
import { flushSync } from 'react-dom'
import { AllocationGraphView } from './components/AllocationGraphView'
import { AllocationMapView } from './components/AllocationMapView'
import { AllocationTreeView } from './components/AllocationTreeView'
import { ClearPortfolioModal } from './components/ClearPortfolioModal'
import { ContributionBar } from './components/ContributionBar'
import { DashboardView } from './components/DashboardView'
import { IntegrationsHubModal } from './components/IntegrationsHubModal'
import {
  MobileBottomNav,
  MobileFabSpeedDial,
  MobileHeader,
  type MobileTab,
} from './components/MobileNavigation'
import { MoveNodeModal } from './components/MoveNodeModal'
import { NodeModal, type NodeModalState } from './components/NodeModal'
import {
  ContributionHistoryView,
  NaturalEquilibriumView,
  ShoppingListCard,
} from './components/RebalanceViews'
import {
  SettingsModal,
  SettingsPanelContent,
  type GitHubVaultSettingsBridge,
} from './components/SettingsModal'
import { SyncConflictModal } from './components/SyncConflictModal'
import { TopHeader, type PrimarySection } from './components/TopHeader'
import {
  createEmptyRoot,
  createSamplePortfolioState,
  createSampleRoot,
} from './data/seedPortfolio'
import { formatBRL, formatPct, formatUnits, parseLocaleNumber } from './engine/decimal'
import { buildNewAssetNode, buildNewCategoryNode } from './engine/nodeBuilders'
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
import {
  applyCustodyDiffToTree,
  loadIntegrationsConfigAsync,
  loadIntegrationsConfigSync,
  saveIntegrationsConfig,
  type CustodyDiffRow,
  type CustodyIntegrationsConfig,
  type CustodyProvider,
} from './services/custodyIntegrations'
import {
  AUTO_PUSH_DEBOUNCE_MS,
  computePortfolioDataFingerprint,
  isVaultConfigured,
  loadGitHubVaultMeta,
  loadGitHubVaultMetaAsync,
  performAutoPush,
  performManualPull,
  performManualPush,
  performSmartSync,
  performStartupSyncCheck,
  performTestVaultConnection,
  saveGitHubVaultMeta,
  saveGitHubVaultMetaAsync,
  snoozeSyncConflict,
  summarizePortfolioVersion,
  type GitHubVaultConfig,
  type GitHubVaultSyncMetadata,
  type SyncConflictInfo,
  type SyncOperationOutcome,
  type VaultSyncStatus,
} from './services/githubVaultSync'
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
import {
  getSecureApiToken,
  getSecureGithubToken,
  getSecureIbkrToken,
  getSecureVaultKind,
  saveSecureApiToken,
  saveSecureGithubToken,
  saveSecureIbkrToken,
} from './storage/secureVault'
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

const MOBILE_GRAPH_HINT_KEY = 'macrofolio_mobile_graph_hint_dismissed_v1'

function readMobileHintDismissed(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false
    return localStorage.getItem(MOBILE_GRAPH_HINT_KEY) === 'true'
  } catch {
    return false
  }
}

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false
    }
    return window.matchMedia('(max-width: 767px)').matches
  })

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mediaQuery = window.matchMedia('(max-width: 767px)')
    const handleChange = (event: MediaQueryListEvent) => {
      setIsMobile(event.matches)
    }

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleChange)
      return () => mediaQuery.removeEventListener('change', handleChange)
    }

    mediaQuery.addListener(handleChange)
    return () => mediaQuery.removeListener(handleChange)
  }, [])

  return isMobile
}

export function App() {
  const isMobile = useIsMobile()
  const [state, setState] = useState<PersistedPortfolioState>(() =>
    createSamplePortfolioState(),
  )
  const [hydrated, setHydrated] = useState(false)
  const [brapiToken, setBrapiToken] = useState<string>('')
  const [githubToken, setGithubToken] = useState<string>('')
  const [ibkrToken, setIbkrToken] = useState<string>('')
  const [integrationsConfig, setIntegrationsConfig] = useState<CustodyIntegrationsConfig>(() =>
    loadIntegrationsConfigSync(),
  )
  const [syncMeta, setSyncMeta] = useState<GitHubVaultSyncMetadata>(() => loadGitHubVaultMeta())
  const [syncStatus, setSyncStatus] = useState<VaultSyncStatus>('unconfigured')
  const [syncError, setSyncError] = useState<string | null>(null)
  const [conflictInfo, setConflictInfo] = useState<SyncConflictInfo | null>(null)
  const [conflictModalOpen, setConflictModalOpen] = useState<boolean>(false)
  const [conflictBusyAction, setConflictBusyAction] = useState<'pull' | 'push' | null>(null)
  const [activeSection, setActiveSection] = useState<PrimarySection>('portfolio')
  const [mobileTab, setMobileTab] = useState<MobileTab>('portfolio')
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false)
  const [fabOpen, setFabOpen] = useState<boolean>(false)
  const [mobileHintDismissed, setMobileHintDismissed] = useState<boolean>(readMobileHintDismissed)
  const [mobileContribSubtab, setMobileContribSubtab] = useState<'simulator' | 'history'>(
    'simulator',
  )
  const [contributionInput, setContributionInput] = useState<string>('2.500,00')
  const [showShoppingPanel, setShowShoppingPanel] = useState<boolean>(false)
  const [shoppingOverrideEntry, setShoppingOverrideEntry] = useState<{
    key: string
    overrides: Record<string, number>
  }>({ key: '', overrides: {} })
  const shoppingOverrideKey = `${contributionInput}|${String(state.settings.sweepLeftoverCash)}`
  const shoppingOverrides = useMemo(
    () =>
      shoppingOverrideEntry.key === shoppingOverrideKey ? shoppingOverrideEntry.overrides : {},
    [shoppingOverrideEntry, shoppingOverrideKey],
  )
  const setShoppingOverrides = useCallback(
    (
      next:
        | Record<string, number>
        | ((prev: Record<string, number>) => Record<string, number>),
    ) => {
      setShoppingOverrideEntry((curr) => {
        const base = curr.key === shoppingOverrideKey ? curr.overrides : {}
        return {
          key: shoppingOverrideKey,
          overrides: typeof next === 'function' ? next(base) : next,
        }
      })
    },
    [shoppingOverrideKey],
  )
  const [isSyncingQuotes, setIsSyncingQuotes] = useState<boolean>(false)
  const [nodeModal, setNodeModal] = useState<NodeModalState>({ open: false })
  const [movingNode, setMovingNode] = useState<PortfolioNode | null>(null)
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false)
  const [integrationsOpen, setIntegrationsOpen] = useState<boolean>(false)
  const [clearModalOpen, setClearModalOpen] = useState<boolean>(false)
  const [toast, setToast] = useState<ToastMessage | null>(null)
  const [flashedAssetIds, setFlashedAssetIds] = useState<Set<string>>(new Set())

  const latestStateRef = useRef<PersistedPortfolioState>(state)
  const syncMetaRef = useRef<GitHubVaultSyncMetadata>(syncMeta)
  const githubTokenRef = useRef<string>(githubToken)
  const integrationsConfigRef = useRef<CustodyIntegrationsConfig>(integrationsConfig)
  const syncStatusRef = useRef<VaultSyncStatus>(syncStatus)
  const conflictSnoozedRef = useRef<boolean>(false)
  const syncInFlightRef = useRef<boolean>(false)
  const autoPushTimerRef = useRef<number | null>(null)
  const lastCleanFingerprintRef = useRef<string | null>(null)
  const saveTimerRef = useRef<number | null>(null)
  const hasPendingSaveRef = useRef<boolean>(false)
  const skipNextAutoSaveRef = useRef<boolean>(true)
  const isClosingRef = useRef<boolean>(false)

  useEffect(() => {
    latestStateRef.current = state
  }, [state])

  useEffect(() => {
    syncMetaRef.current = syncMeta
  }, [syncMeta])

  useEffect(() => {
    githubTokenRef.current = githubToken
  }, [githubToken])

  useEffect(() => {
    integrationsConfigRef.current = integrationsConfig
  }, [integrationsConfig])

  useEffect(() => {
    syncStatusRef.current = syncStatus
  }, [syncStatus])

  const activeTab = state.uiState.activeTab
  const effectiveMobilePortfolioView: 'graph' | 'tree' | 'map' =
    activeTab === 'tree' || activeTab === 'map' ? activeTab : 'graph'
  const showMobileGraphHint =
    isMobile &&
    mobileTab === 'portfolio' &&
    effectiveMobilePortfolioView === 'graph' &&
    !mobileHintDismissed &&
    !mobileMenuOpen

  const dismissMobileGraphHint = useCallback(() => {
    setMobileHintDismissed(true)
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(MOBILE_GRAPH_HINT_KEY, 'true')
      }
    } catch {
      // Ignore storage quota/privacy errors
    }
  }, [])

  const showToast = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    const id = Date.now()
    setToast({ id, tone, text })
    window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev))
    }, 5200)
  }, [])

  const clearAutoPushTimer = useCallback(() => {
    if (autoPushTimerRef.current !== null) {
      window.clearTimeout(autoPushTimerRef.current)
      autoPushTimerRef.current = null
    }
  }, [])

  const commitSyncMeta = useCallback((nextMeta: GitHubVaultSyncMetadata) => {
    syncMetaRef.current = nextMeta
    setSyncMeta(nextMeta)
    saveGitHubVaultMeta(nextMeta)
  }, [])

  const applySyncOutcome = useCallback(
    (
      outcome: SyncOperationOutcome,
      options?: {
        openConflictModal?: boolean
        notifyPull?: boolean
        notifyPush?: boolean
        notifyUpToDate?: boolean
        notifyError?: boolean
      },
    ) => {
      let effectiveMeta = outcome.nextMeta
      let effectiveStatus = outcome.status

      if (outcome.appliedState) {
        const appliedFp = computePortfolioDataFingerprint(outcome.appliedState)
        lastCleanFingerprintRef.current = appliedFp
        latestStateRef.current = outcome.appliedState
        setState(outcome.appliedState)
        setShoppingOverrideEntry({ key: '', overrides: {} })
      } else if (outcome.kind === 'pushed') {
        const pushedFp = effectiveMeta.lastSyncedFingerprint
        const liveFp = computePortfolioDataFingerprint(latestStateRef.current)
        if (pushedFp && liveFp === pushedFp) {
          lastCleanFingerprintRef.current = pushedFp
        } else {
          // User edited again while PUT was in flight: preserve pending dirty flag
          effectiveMeta = { ...effectiveMeta, isDirty: true }
          effectiveStatus = 'pending_local'
        }
      } else if (outcome.kind === 'up_to_date' && effectiveMeta.lastSyncedFingerprint) {
        const liveFp = computePortfolioDataFingerprint(latestStateRef.current)
        if (liveFp === effectiveMeta.lastSyncedFingerprint) {
          lastCleanFingerprintRef.current = effectiveMeta.lastSyncedFingerprint
        }
      }

      if (outcome.conflictSnoozed !== undefined) {
        conflictSnoozedRef.current = outcome.conflictSnoozed
      }

      commitSyncMeta(effectiveMeta)
      syncStatusRef.current = effectiveStatus
      setSyncStatus(effectiveStatus)
      setSyncError(outcome.kind === 'error' ? (outcome.message ?? null) : null)

      if (outcome.conflict) {
        setConflictInfo(outcome.conflict)
        if (options?.openConflictModal !== false && !conflictSnoozedRef.current) {
          setSettingsOpen(false)
          setConflictModalOpen(true)
        }
      } else if (outcome.kind === 'pulled' || outcome.kind === 'pushed' || outcome.kind === 'up_to_date') {
        setConflictInfo(null)
        setConflictModalOpen(false)
      }

      if (outcome.kind === 'pulled' && options?.notifyPull !== false) {
        showToast(outcome.message ?? 'Carteira sincronizada do GitHub', 'success')
      } else if (outcome.kind === 'pushed' && options?.notifyPush) {
        showToast(outcome.message ?? 'Carteira sincronizada e salva no GitHub!', 'success')
      } else if (outcome.kind === 'up_to_date' && options?.notifyUpToDate) {
        showToast(outcome.message ?? 'Carteira já está sincronizada com o GitHub.', 'info')
      } else if (outcome.kind === 'ready_initial' && options?.notifyUpToDate) {
        showToast(outcome.message ?? 'Pronto para 1º envio ao GitHub.', 'info')
      } else if (outcome.kind === 'error' && options?.notifyError) {
        showToast(outcome.message ?? 'Erro ao sincronizar com o GitHub.', 'warning')
      }
    },
    [commitSyncMeta, showToast],
  )

  const runAutoPushBackground = useCallback(async () => {
    clearAutoPushTimer()
    if (isClosingRef.current || syncInFlightRef.current) return

    const currentMeta = syncMetaRef.current
    const token = githubTokenRef.current
    if (
      !isVaultConfigured(currentMeta.config, token) ||
      !currentMeta.config.autoSyncEnabled ||
      conflictSnoozedRef.current ||
      syncStatusRef.current === 'conflict'
    ) {
      return
    }

    const currentFp = computePortfolioDataFingerprint(latestStateRef.current)
    const dirtyNow =
      currentMeta.isDirty ||
      (lastCleanFingerprintRef.current !== null && currentFp !== lastCleanFingerprintRef.current)
    if (!dirtyNow) return

    const metaToPush: GitHubVaultSyncMetadata = currentMeta.isDirty
      ? currentMeta
      : {
          ...currentMeta,
          isDirty: true,
          localModifiedAt: new Date().toISOString(),
        }
    if (!currentMeta.isDirty) {
      commitSyncMeta(metaToPush)
    }

    syncInFlightRef.current = true
    syncStatusRef.current = 'syncing'
    setSyncStatus('syncing')
    try {
      const outcome = await performAutoPush({
        meta: metaToPush,
        token,
        localState: latestStateRef.current,
        conflictSnoozed: conflictSnoozedRef.current,
      })
      applySyncOutcome(outcome, {
        openConflictModal: true,
        notifyPull: false,
        notifyPush: false,
        notifyError: false,
      })
    } finally {
      syncInFlightRef.current = false
    }
  }, [applySyncOutcome, clearAutoPushTimer, commitSyncMeta])

  const scheduleAutoPush = useCallback(() => {
    clearAutoPushTimer()
    if (isClosingRef.current) return
    const currentMeta = syncMetaRef.current
    const token = githubTokenRef.current
    if (
      !isVaultConfigured(currentMeta.config, token) ||
      !currentMeta.config.autoSyncEnabled ||
      conflictSnoozedRef.current ||
      syncStatusRef.current === 'conflict'
    ) {
      return
    }
    autoPushTimerRef.current = window.setTimeout(() => {
      autoPushTimerRef.current = null
      void runAutoPushBackground()
    }, AUTO_PUSH_DEBOUNCE_MS)
  }, [clearAutoPushTimer, runAutoPushBackground])

  const handleSnoozeConflict = useCallback(() => {
    const snoozed = snoozeSyncConflict(syncMetaRef.current)
    conflictSnoozedRef.current = snoozed.conflictSnoozed
    syncStatusRef.current = snoozed.status
    setSyncStatus(snoozed.status)
    setConflictModalOpen(false)
    clearAutoPushTimer()
    showToast(
      'Divergência adiada nesta sessão. Clique no ícone de nuvem âmbar quando quiser resolver.',
      'info',
    )
  }, [clearAutoPushTimer, showToast])

  // Desarma o watchdog HTML (4s) e revela a janela principal UMA única vez após mount efetivo de App.tsx
  useEffect(() => {
    const win = window as unknown as {
      __APP_MOUNTED__?: boolean
      __DISARM_BOOT_WATCHDOG__?: () => void
    }
    win.__APP_MOUNTED__ = true
    win.__DISARM_BOOT_WATCHDOG__?.()

    if (!isTauriRuntime()) return

    const rafId = window.requestAnimationFrame(() => {
      void import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke('show_main_window'))
        .catch(() => {
          // O safety-net de 2.5s em Rust garante exibição mesmo em erro transitório
        })
    })

    return () => {
      window.cancelAnimationFrame(rafId)
    }
  }, [])

  // Fluxo limpo de encerramento no Desktop (`macrofolio://before-close`):
  // bloqueia novas escritas/rede, conclui flush pendente sem IndexedDB e confirma ao backend Rust.
  useEffect(() => {
    if (!isTauriRuntime()) return

    let active = true
    let unlistenFn: (() => void) | null = null

    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen('macrofolio://before-close', async () => {
          isClosingRef.current = true
          clearAutoPushTimer()

          try {
            if (hasPendingSaveRef.current || saveTimerRef.current !== null) {
              if (saveTimerRef.current !== null) {
                window.clearTimeout(saveTimerRef.current)
                saveTimerRef.current = null
              }
              hasPendingSaveRef.current = false
              await savePortfolioState(latestStateRef.current, { skipIndexedDB: true })
            }
          } catch {
            // Nunca bloqueia o encerramento limpo da janela caso o flush em disco falhe
          } finally {
            try {
              const { invoke } = await import('@tauri-apps/api/core')
              await invoke('confirm_close_ready')
            } catch {
              // O timeout de 350ms em Rust garante prosseguimento mesmo se IPC falhar
            }
          }
        }),
      )
      .then((unlisten) => {
        if (!active) {
          unlisten()
        } else {
          unlistenFn = unlisten
        }
      })
      .catch(() => {
        // Ignore se event API não estiver disponível fora do runtime Tauri
      })

    return () => {
      active = false
      unlistenFn?.()
    }
  }, [clearAutoPushTimer])

  // Hidratação local imediata + Startup Check não bloqueante do GitHub Vault em background
  useEffect(() => {
    let active = true
    ;(async () => {
      let initialState = createSamplePortfolioState()
      let loadedGhToken = ''
      let loadedMeta = loadGitHubVaultMeta()

      try {
        const [
          loaded,
          savedBrapiToken,
          savedGithubToken,
          savedIbkrToken,
          persistedVaultMeta,
          persistedIntegrationsConfig,
        ] = await Promise.all([
          loadPortfolioState(),
          getSecureApiToken(),
          getSecureGithubToken(),
          getSecureIbkrToken(),
          loadGitHubVaultMetaAsync(),
          loadIntegrationsConfigAsync(),
        ])
        if (!active) return
        initialState = sanitizePersistedState(loaded)
        loadedGhToken = savedGithubToken
        loadedMeta = persistedVaultMeta
        latestStateRef.current = initialState
        setState(initialState)
        setBrapiToken(savedBrapiToken)
        setGithubToken(savedGithubToken)
        setIbkrToken(savedIbkrToken)
        integrationsConfigRef.current = persistedIntegrationsConfig
        setIntegrationsConfig(persistedIntegrationsConfig)
        githubTokenRef.current = savedGithubToken
      } catch {
        if (!active) return
        latestStateRef.current = initialState
        setState(initialState)
      } finally {
        if (active) {
          const initialFp = computePortfolioDataFingerprint(initialState)
          lastCleanFingerprintRef.current = loadedMeta.isDirty
            ? (loadedMeta.lastSyncedFingerprint ?? null)
            : initialFp
          commitSyncMeta(loadedMeta)

          const configured = isVaultConfigured(loadedMeta.config, loadedGhToken)
          const initialStatus: VaultSyncStatus = !configured
            ? 'unconfigured'
            : loadedMeta.isDirty
              ? 'pending_local'
              : loadedMeta.lastSyncedSha
                ? 'synced'
                : 'ready_initial'
          syncStatusRef.current = initialStatus
          setSyncStatus(initialStatus)
          setHydrated(true)
        }
      }

      if (!active) return
      if (isVaultConfigured(loadedMeta.config, loadedGhToken) && loadedMeta.config.autoSyncEnabled) {
        if (syncInFlightRef.current) return
        syncInFlightRef.current = true
        syncStatusRef.current = 'syncing'
        setSyncStatus('syncing')
        try {
          const outcome = await performStartupSyncCheck({
            meta: loadedMeta,
            token: loadedGhToken,
            localState: initialState,
            conflictSnoozed: conflictSnoozedRef.current,
          })
          if (!active) return
          applySyncOutcome(outcome, {
            openConflictModal: true,
            notifyPull: true,
            notifyPush: false,
            notifyError: false,
          })
          if (outcome.kind === 'pending_push') {
            scheduleAutoPush()
          }
        } finally {
          syncInFlightRef.current = false
        }
      }
    })()

    return () => {
      active = false
      clearAutoPushTimer()
    }
  }, [applySyncOutcome, clearAutoPushTimer, commitSyncMeta, scheduleAutoPush])

  // Detecta exclusivamente edições reais nos dados da carteira (ignora pan/zoom, abas, collapse, tema e API quotes)
  useEffect(() => {
    if (!hydrated) return
    const timer = window.setTimeout(() => {
      const currentFp = computePortfolioDataFingerprint(latestStateRef.current)
      if (lastCleanFingerprintRef.current === null) {
        lastCleanFingerprintRef.current = currentFp
        return
      }
      if (currentFp === lastCleanFingerprintRef.current) {
        return
      }

      const currentMeta = syncMetaRef.current
      const nowIso = new Date().toISOString()
      const nextMeta: GitHubVaultSyncMetadata = {
        ...currentMeta,
        isDirty: true,
        localModifiedAt: nowIso,
      }
      commitSyncMeta(nextMeta)

      if (
        isVaultConfigured(nextMeta.config, githubTokenRef.current) &&
        syncStatusRef.current !== 'conflict' &&
        syncStatusRef.current !== 'syncing'
      ) {
        syncStatusRef.current = 'pending_local'
        setSyncStatus('pending_local')
      }

      scheduleAutoPush()
    }, 150)

    return () => {
      window.clearTimeout(timer)
    }
  }, [state, hydrated, commitSyncMeta, scheduleAutoPush])

  // Dispara auto-push imediato em background ao minimizar/trocar de app (visibilitychange === 'hidden')
  // sem jamais bloquear ou atrasar o evento CloseRequested no Windows.
  useEffect(() => {
    const handleVisibilityHiddenPush = () => {
      if (isClosingRef.current) return
      if (document.visibilityState === 'hidden') {
        void runAutoPushBackground()
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityHiddenPush)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityHiddenPush)
    }
  }, [runAutoPushBackground])

  const handleSaveApiToken = useCallback(
    async (rawToken: string) => {
      const trimmed = rawToken.trim()
      try {
        await saveSecureApiToken(trimmed)
        setBrapiToken(trimmed)
        const vaultKind = getSecureVaultKind()
        showToast(
          trimmed
            ? vaultKind === 'windows'
              ? 'Token salvo no Gerenciador de Credenciais do Windows!'
              : vaultKind === 'android'
                ? 'Token salvo com criptografia no Android Keystore!'
                : 'Token salvo com segurança no armazenamento isolado local.'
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

  const handleSaveIbkrToken = useCallback(
    async (rawToken: string) => {
      const trimmed = rawToken.trim()
      try {
        await saveSecureIbkrToken(trimmed)
        setIbkrToken(trimmed)
        const vaultKind = getSecureVaultKind()
        showToast(
          trimmed
            ? vaultKind === 'windows'
              ? 'Flex Token IBKR salvo no Gerenciador de Credenciais do Windows!'
              : vaultKind === 'android'
                ? 'Flex Token IBKR salvo com criptografia no Android Keystore!'
                : 'Flex Token IBKR salvo com segurança no armazenamento isolado local.'
            : 'Flex Token IBKR removido do cofre de credenciais.',
          'success',
        )
      } catch (err) {
        showToast(
          err instanceof Error
            ? `Falha ao salvar token IBKR no cofre: ${err.message}`
            : 'Não foi possível salvar o token IBKR no cofre.',
          'warning',
        )
        throw err
      }
    },
    [showToast],
  )

  const handleUpdateIntegrationsConfig = useCallback(
    async (patch: Partial<CustodyIntegrationsConfig>) => {
      const next: CustodyIntegrationsConfig = {
        ...integrationsConfigRef.current,
        ...patch,
      }
      integrationsConfigRef.current = next
      setIntegrationsConfig(next)
      await saveIntegrationsConfig(next)
    },
    [],
  )

  const handleApplyCustodyDiff = useCallback(
    (provider: CustodyProvider, rows: CustodyDiffRow[]) => {
      const applied = applyCustodyDiffToTree(
        latestStateRef.current.root,
        rows,
        latestStateRef.current.settings.targetLockMode,
      )
      if (applied.updatedCount === 0 && applied.addedCount === 0) return

      setState((prev) => ({
        ...prev,
        root: applied.nextRoot,
      }))
      setShoppingOverrideEntry({ key: '', overrides: {} })

      if (applied.affectedAssetIds.length > 0) {
        setFlashedAssetIds(new Set(applied.affectedAssetIds))
        window.setTimeout(() => setFlashedAssetIds(new Set()), 2200)
      }

      const providerLabel =
        provider === 'b3'
          ? 'B3'
          : provider === 'ibkr'
            ? 'Interactive Brokers'
            : 'Bitcoin On-Chain'
      const parts: string[] = []
      if (applied.updatedCount > 0) {
        parts.push(
          `${applied.updatedCount} ${applied.updatedCount === 1 ? 'posição atualizada' : 'posições atualizadas'}`,
        )
      }
      if (applied.addedCount > 0) {
        parts.push(
          `${applied.addedCount} ${applied.addedCount === 1 ? 'novo ativo adicionado' : 'novos ativos adicionados'}`,
        )
      }
      showToast(`Custódia ${providerLabel} aplicada: ${parts.join(' e ')}.`, 'success')
    },
    [showToast],
  )

  const handleSaveGithubToken = useCallback(
    async (rawToken: string) => {
      const trimmed = rawToken.trim()
      try {
        await saveSecureGithubToken(trimmed)
        await saveGitHubVaultMetaAsync(syncMetaRef.current)
        githubTokenRef.current = trimmed
        setGithubToken(trimmed)

        const configured = isVaultConfigured(syncMetaRef.current.config, trimmed)
        const nextStatus: VaultSyncStatus = !configured
          ? 'unconfigured'
          : syncMetaRef.current.isDirty
            ? 'pending_local'
            : syncMetaRef.current.lastSyncedSha
              ? 'synced'
              : 'ready_initial'
        syncStatusRef.current = nextStatus
        setSyncStatus(nextStatus)
        setSyncError(null)

        const vaultKind = getSecureVaultKind()
        showToast(
          trimmed
            ? vaultKind === 'windows'
              ? 'Token GitHub Vault salvo no Gerenciador de Credenciais do Windows!'
              : vaultKind === 'android'
                ? 'Token GitHub Vault salvo com criptografia no Android Keystore!'
                : 'Token GitHub Vault salvo com segurança no armazenamento isolado local.'
            : 'Token GitHub Vault removido do cofre de credenciais.',
          'success',
        )
      } catch (err) {
        showToast(
          err instanceof Error
            ? `Falha ao salvar token GitHub no cofre: ${err.message}`
            : 'Não foi possível salvar o token GitHub no cofre.',
          'warning',
        )
      }
    },
    [showToast],
  )

  const handleUpdateGitHubVaultConfig = useCallback(
    (patch: Partial<GitHubVaultConfig>) => {
      const prev = syncMetaRef.current
      const nextConfig: GitHubVaultConfig = {
        ...prev.config,
        ...patch,
      }
      const targetChanged =
        (patch.repoFullName !== undefined &&
          patch.repoFullName.trim() !== prev.config.repoFullName.trim()) ||
        (patch.branch !== undefined && patch.branch.trim() !== prev.config.branch.trim()) ||
        (patch.filePath !== undefined && patch.filePath.trim() !== prev.config.filePath.trim())

      const nextMeta: GitHubVaultSyncMetadata = targetChanged
        ? {
            ...prev,
            config: nextConfig,
            lastSyncedSha: null,
            lastSyncedAt: null,
            lastSyncedFingerprint: null,
          }
        : {
            ...prev,
            config: nextConfig,
          }

      commitSyncMeta(nextMeta)
      if (targetChanged) {
        conflictSnoozedRef.current = false
        setConflictInfo(null)
        setConflictModalOpen(false)
        clearAutoPushTimer()
      }

      const configured = isVaultConfigured(nextConfig, githubTokenRef.current)
      const nextStatus: VaultSyncStatus = !configured
        ? 'unconfigured'
        : nextMeta.isDirty
          ? 'pending_local'
          : nextMeta.lastSyncedSha
            ? 'synced'
            : 'ready_initial'
      syncStatusRef.current = nextStatus
      setSyncStatus(nextStatus)
      setSyncError(null)
    },
    [clearAutoPushTimer, commitSyncMeta],
  )

  const handleTestGitHubConnection = useCallback(
    async (config: GitHubVaultConfig, token: string) => {
      const updatedMeta: GitHubVaultSyncMetadata = {
        ...syncMetaRef.current,
        config,
      }
      commitSyncMeta(updatedMeta)
      await saveGitHubVaultMetaAsync(updatedMeta)

      const result = await performTestVaultConnection({ config, token })
      if (result.ok) {
        const nextStatus: VaultSyncStatus = result.fileExists
          ? syncMetaRef.current.lastSyncedSha === result.sha
            ? syncMetaRef.current.isDirty
              ? 'pending_local'
              : 'synced'
            : syncStatusRef.current === 'unconfigured'
              ? 'pending_local'
              : syncStatusRef.current
          : 'ready_initial'
        syncStatusRef.current = nextStatus
        setSyncStatus(nextStatus)
        setSyncError(null)
      }
      return { ok: result.ok, message: result.message }
    },
    [commitSyncMeta],
  )

  const handleManualGitHubPush = useCallback(
    async (configOverride?: GitHubVaultConfig, tokenOverride?: string) => {
      if (syncInFlightRef.current) return
      clearAutoPushTimer()
      const meta = configOverride
        ? { ...syncMetaRef.current, config: configOverride }
        : syncMetaRef.current
      commitSyncMeta(meta)
      await saveGitHubVaultMetaAsync(meta)
      const token = (tokenOverride ?? githubTokenRef.current).trim()

      syncInFlightRef.current = true
      syncStatusRef.current = 'syncing'
      setSyncStatus('syncing')
      try {
        const outcome = await performManualPush({
          meta,
          token,
          localState: latestStateRef.current,
        })
        if (outcome.kind === 'conflict') {
          conflictSnoozedRef.current = false
        }
        applySyncOutcome(outcome, {
          openConflictModal: true,
          notifyPush: true,
          notifyUpToDate: true,
          notifyError: true,
        })
        await saveGitHubVaultMetaAsync(syncMetaRef.current)
      } finally {
        syncInFlightRef.current = false
      }
    },
    [applySyncOutcome, clearAutoPushTimer, commitSyncMeta],
  )

  const handleManualGitHubPull = useCallback(
    async (configOverride?: GitHubVaultConfig, tokenOverride?: string) => {
      if (syncInFlightRef.current) return
      clearAutoPushTimer()
      const meta = configOverride
        ? { ...syncMetaRef.current, config: configOverride }
        : syncMetaRef.current
      commitSyncMeta(meta)
      await saveGitHubVaultMetaAsync(meta)
      const token = (tokenOverride ?? githubTokenRef.current).trim()

      syncInFlightRef.current = true
      syncStatusRef.current = 'syncing'
      setSyncStatus('syncing')
      try {
        const outcome = await performManualPull({
          meta,
          token,
          localState: latestStateRef.current,
          forceReplaceLocal: false,
        })
        if (outcome.kind === 'conflict') {
          conflictSnoozedRef.current = false
        }
        applySyncOutcome(outcome, {
          openConflictModal: true,
          notifyPull: true,
          notifyUpToDate: true,
          notifyError: true,
        })
        await saveGitHubVaultMetaAsync(syncMetaRef.current)
      } finally {
        syncInFlightRef.current = false
      }
    },
    [applySyncOutcome, clearAutoPushTimer, commitSyncMeta],
  )

  const handleCloudSyncClick = useCallback(() => {
    const currentMeta = syncMetaRef.current
    const token = githubTokenRef.current

    if (!isVaultConfigured(currentMeta.config, token)) {
      if (isMobile) {
        setMobileTab('settings')
      } else {
        setSettingsOpen(true)
      }
      window.setTimeout(() => {
        document
          .getElementById('github-vault-settings')
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }, 120)
      return
    }

    if (syncStatusRef.current === 'conflict' && conflictInfo) {
      // Refresh local summary with any edits made while conflict was snoozed
      setConflictInfo((prev) => {
        if (!prev) return prev
        const localUpdatedAt =
          syncMetaRef.current.localModifiedAt ??
          syncMetaRef.current.lastSyncedAt ??
          latestStateRef.current.lastQuotesUpdatedAt ??
          null
        return {
          ...prev,
          local: summarizePortfolioVersion(
            latestStateRef.current,
            localUpdatedAt,
            syncMetaRef.current.lastSyncedSha,
          ),
        }
      })
      setConflictModalOpen(true)
      return
    }

    if (syncInFlightRef.current) return
    clearAutoPushTimer()
    conflictSnoozedRef.current = false
    syncInFlightRef.current = true
    syncStatusRef.current = 'syncing'
    setSyncStatus('syncing')
    void performSmartSync({
      meta: currentMeta,
      token,
      localState: latestStateRef.current,
    })
      .then((outcome) => {
        applySyncOutcome(outcome, {
          openConflictModal: true,
          notifyPull: true,
          notifyPush: true,
          notifyUpToDate: true,
          notifyError: true,
        })
      })
      .finally(() => {
        syncInFlightRef.current = false
      })
  }, [applySyncOutcome, clearAutoPushTimer, conflictInfo, isMobile])

  const handleResolveConflictPull = useCallback(async () => {
    if (syncInFlightRef.current) return
    clearAutoPushTimer()
    setConflictBusyAction('pull')
    syncInFlightRef.current = true
    syncStatusRef.current = 'syncing'
    setSyncStatus('syncing')
    try {
      const outcome = await performManualPull({
        meta: syncMetaRef.current,
        token: githubTokenRef.current,
        localState: latestStateRef.current,
        forceReplaceLocal: true,
      })
      applySyncOutcome(outcome, {
        openConflictModal: false,
        notifyPull: true,
        notifyError: true,
      })
    } finally {
      syncInFlightRef.current = false
      setConflictBusyAction(null)
    }
  }, [applySyncOutcome, clearAutoPushTimer])

  const handleResolveConflictPush = useCallback(async () => {
    if (!conflictInfo || syncInFlightRef.current) return
    clearAutoPushTimer()
    setConflictBusyAction('push')
    syncInFlightRef.current = true
    syncStatusRef.current = 'syncing'
    setSyncStatus('syncing')
    try {
      const outcome = await performManualPush({
        meta: syncMetaRef.current,
        token: githubTokenRef.current,
        localState: latestStateRef.current,
        forceRemoteSha: conflictInfo.remoteSha,
      })
      applySyncOutcome(outcome, {
        openConflictModal: true,
        notifyPush: true,
        notifyError: true,
      })
    } finally {
      syncInFlightRef.current = false
      setConflictBusyAction(null)
    }
  }, [applySyncOutcome, clearAutoPushTimer, conflictInfo])

  const githubVaultBridge: GitHubVaultSettingsBridge = {
    config: syncMeta.config,
    githubToken,
    syncStatus,
    lastSyncedAt: syncMeta.lastSyncedAt,
    lastSyncedSha: syncMeta.lastSyncedSha,
    syncError,
    onUpdateConfig: handleUpdateGitHubVaultConfig,
    onSaveGithubToken: handleSaveGithubToken,
    onTestConnection: handleTestGitHubConnection,
    onManualPush: handleManualGitHubPush,
    onManualPull: handleManualGitHubPull,
  }

  // Interceptação do botão "Voltar" nativo do Android (popstate / backbutton):
  // fecha o overlay/menu/modal/balão atual ou retorna à aba Carteira em vez de fechar o app abruptamente.
  const overlayHistoryActiveRef = useRef<boolean>(false)
  const ignoringPopRef = useRef<boolean>(false)
  const overlaySnapshotRef = useRef({
    conflictModalOpen,
    clearModalOpen,
    integrationsOpen,
    nodeModalOpen: nodeModal.open,
    movingNodeOpen: Boolean(movingNode),
    settingsOpen,
    fabOpen,
    mobileMenuOpen,
    showMobileGraphHint,
    isMobile,
    mobileTab,
  })

  useEffect(() => {
    overlaySnapshotRef.current = {
      conflictModalOpen,
      clearModalOpen,
      integrationsOpen,
      nodeModalOpen: nodeModal.open,
      movingNodeOpen: Boolean(movingNode),
      settingsOpen,
      fabOpen,
      mobileMenuOpen,
      showMobileGraphHint,
      isMobile,
      mobileTab,
    }
  }, [
    conflictModalOpen,
    clearModalOpen,
    integrationsOpen,
    nodeModal.open,
    movingNode,
    settingsOpen,
    fabOpen,
    mobileMenuOpen,
    showMobileGraphHint,
    isMobile,
    mobileTab,
  ])

  const hasInterceptableOverlay = Boolean(
    conflictModalOpen ||
      clearModalOpen ||
      integrationsOpen ||
      nodeModal.open ||
      movingNode ||
      settingsOpen ||
      fabOpen ||
      mobileMenuOpen ||
      showMobileGraphHint ||
      (isMobile && mobileTab !== 'portfolio'),
  )

  useEffect(() => {
    if (typeof window === 'undefined' || !window.history?.pushState) return

    if (hasInterceptableOverlay && !overlayHistoryActiveRef.current) {
      overlayHistoryActiveRef.current = true
      try {
        window.history.pushState({ macrofolioOverlay: true }, '')
      } catch {
        overlayHistoryActiveRef.current = false
      }
    } else if (!hasInterceptableOverlay && overlayHistoryActiveRef.current) {
      overlayHistoryActiveRef.current = false
      const currentState = window.history.state as { macrofolioOverlay?: boolean } | null
      if (currentState?.macrofolioOverlay === true) {
        ignoringPopRef.current = true
        window.history.back()
      }
    }
  }, [hasInterceptableOverlay])

  useEffect(() => {
    if (typeof window === 'undefined') return

    const closeTopmostOverlay = (): { closed: boolean; hasRemaining: boolean } => {
      const snap = overlaySnapshotRef.current
      const activeCount =
        Number(snap.conflictModalOpen) +
        Number(snap.clearModalOpen) +
        Number(snap.integrationsOpen) +
        Number(snap.nodeModalOpen) +
        Number(snap.movingNodeOpen) +
        Number(snap.settingsOpen) +
        Number(snap.fabOpen) +
        Number(snap.mobileMenuOpen) +
        Number(snap.showMobileGraphHint) +
        Number(snap.isMobile && snap.mobileTab !== 'portfolio')

      if (activeCount === 0) {
        return { closed: false, hasRemaining: false }
      }

      if (snap.conflictModalOpen) {
        handleSnoozeConflict()
      } else if (snap.clearModalOpen) {
        setClearModalOpen(false)
      } else if (snap.integrationsOpen) {
        setIntegrationsOpen(false)
      } else if (snap.nodeModalOpen) {
        setNodeModal({ open: false })
      } else if (snap.movingNodeOpen) {
        setMovingNode(null)
      } else if (snap.settingsOpen) {
        setSettingsOpen(false)
      } else if (snap.fabOpen) {
        setFabOpen(false)
      } else if (snap.mobileMenuOpen) {
        setMobileMenuOpen(false)
      } else if (snap.showMobileGraphHint) {
        dismissMobileGraphHint()
      } else if (snap.isMobile && snap.mobileTab !== 'portfolio') {
        setMobileTab('portfolio')
      }

      return { closed: true, hasRemaining: activeCount > 1 }
    }

    const handlePopState = () => {
      if (ignoringPopRef.current) {
        ignoringPopRef.current = false
        return
      }
      if (!overlayHistoryActiveRef.current) return

      const { closed, hasRemaining } = closeTopmostOverlay()
      if (closed && hasRemaining) {
        overlayHistoryActiveRef.current = true
        try {
          window.history.pushState({ macrofolioOverlay: true }, '')
        } catch {
          overlayHistoryActiveRef.current = false
        }
      } else {
        overlayHistoryActiveRef.current = false
      }
    }

    const handleNativeBackButton = (event: Event) => {
      const { closed } = closeTopmostOverlay()
      if (closed) {
        event.preventDefault()
      }
    }

    window.addEventListener('popstate', handlePopState)
    document.addEventListener('backbutton', handleNativeBackButton)
    return () => {
      window.removeEventListener('popstate', handlePopState)
      document.removeEventListener('backbutton', handleNativeBackButton)
    }
  }, [dismissMobileGraphHint, handleSnoozeConflict])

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
    if (!hydrated || isClosingRef.current) return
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
      if (isClosingRef.current) return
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

  const themeTransitionTimerRef = useRef<number | null>(null)

  useEffect(() => {
    const rootEl = document.documentElement
    if (state.settings.theme === 'dark') {
      rootEl.classList.add('dark')
    } else {
      rootEl.classList.remove('dark')
    }
  }, [state.settings.theme])

  useEffect(() => {
    return () => {
      if (themeTransitionTimerRef.current !== null) {
        window.clearTimeout(themeTransitionTimerRef.current)
        themeTransitionTimerRef.current = null
      }
      document.documentElement.classList.remove('theme-transitioning')
    }
  }, [])

  const updateSettings = useCallback((patch: Partial<PortfolioSettings>) => {
    const nextTheme = patch.theme
    const currentTheme = latestStateRef.current.settings.theme
    const isThemeSwitch = nextTheme !== undefined && nextTheme !== currentTheme

    if (!isThemeSwitch) {
      setState((prev) => ({
        ...prev,
        settings: sanitizeSettings({ ...prev.settings, ...patch }),
      }))
      return
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const rootEl = document.documentElement
    const applyStateAndDom = () => {
      rootEl.classList.toggle('dark', nextTheme === 'dark')
      flushSync(() => {
        setState((prev) => ({
          ...prev,
          settings: sanitizeSettings({ ...prev.settings, ...patch }),
        }))
      })
    }

    if (prefersReducedMotion) {
      applyStateAndDom()
      return
    }

    const docWithViewTransition = document as Document & {
      startViewTransition?: (updateCallback: () => void) => unknown
    }

    if (typeof docWithViewTransition.startViewTransition === 'function') {
      try {
        docWithViewTransition.startViewTransition(applyStateAndDom)
        return
      } catch {
        // Fallback to temporary CSS transition class below
      }
    }

    if (themeTransitionTimerRef.current !== null) {
      window.clearTimeout(themeTransitionTimerRef.current)
    }
    rootEl.classList.add('theme-transitioning')
    rootEl.classList.toggle('dark', nextTheme === 'dark')
    setState((prev) => ({
      ...prev,
      settings: sanitizeSettings({ ...prev.settings, ...patch }),
    }))
    themeTransitionTimerRef.current = window.setTimeout(() => {
      rootEl.classList.remove('theme-transitioning')
      themeTransitionTimerRef.current = null
    }, 300)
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

  // Native Tauri Save As / Android Downloads / Web Share / File System / Blob Export
  const handleExportBackup = async () => {
    try {
      const result = await exportPortfolioBackupJSON(state)
      if (result.cancelled) return
      if (result.saved) {
        if (result.method === 'tauri_android_download' && result.filePath) {
          showToast(`Backup salvo na pasta do dispositivo: ${result.filePath}`, 'success')
        } else if (result.method === 'web_share' && result.filePath) {
          showToast(`Backup "${result.filePath}" compartilhado com sucesso!`, 'success')
        } else {
          showToast(
            result.filePath
              ? `Backup salvo com sucesso em: ${result.filePath}`
              : 'Backup JSON exportado com sucesso!',
            'success',
          )
        }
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

  const handleManualUsdBrlChange = (rate: number) => {
    setState((prev) => ({
      ...prev,
      usdBrlRate: rate,
      usdBrlSource: 'manual',
      usdBrlUpdatedAt: new Date().toISOString(),
    }))
  }

  const handleOpenRootCategoryModal = () => {
    setNodeModal({
      open: true,
      mode: 'add_category',
      parentId: 'root',
      parentName: state.root.name,
    })
  }

  const renderContributionBar = () => (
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
  )

  const renderShoppingList = () =>
    simulation ? (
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
    ) : null

  const renderGraphView = () => (
    <AllocationGraphView
      root={computed.root}
      usdBrlRate={state.usdBrlRate}
      theme={state.settings.theme}
      orientation={state.uiState.graphOrientation}
      savedViewport={state.uiState.graphViewport}
      showMiniMap={state.uiState.showMiniMap}
      nodeAllocationsBRL={simulation?.nodeAllocationsBRL}
      flashedAssetIds={flashedAssetIds}
      onOrientationChange={(graphOrientation) => updateUIState({ graphOrientation })}
      onViewportChange={(graphViewport) => updateUIState({ graphViewport })}
      onToggleMiniMap={() => updateUIState({ showMiniMap: !state.uiState.showMiniMap })}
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
  )

  const renderTreeView = () => (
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
  )

  const renderMapView = () => (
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
  )

  const isGraphFullBleed = isMobile
    ? mobileTab === 'portfolio' && effectiveMobilePortfolioView === 'graph'
    : activeSection === 'portfolio' && activeTab === 'graph'

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <MobileHeader
        totalValueBRL={computed.totalValueBRL}
        leafCount={computed.leafCount}
        isTreeValid={computed.isValid}
        activeView={effectiveMobilePortfolioView}
        menuOpen={mobileMenuOpen}
        showGraphHint={showMobileGraphHint}
        isSyncingQuotes={isSyncingQuotes}
        syncStatus={syncStatus}
        lastSyncedAt={syncMeta.lastSyncedAt}
        syncError={syncError}
        onToggleMenu={() => {
          setFabOpen(false)
          setMobileMenuOpen((open) => !open)
        }}
        onCloseMenu={() => setMobileMenuOpen(false)}
        onSelectPortfolioView={(view) => {
          updateUIState({ activeTab: view })
          setMobileTab('portfolio')
        }}
        onSyncQuotes={handleSyncQuotes}
        onCloudSyncClick={handleCloudSyncClick}
        onDismissGraphHint={dismissMobileGraphHint}
      />

      <TopHeader
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        totalValueBRL={computed.totalValueBRL}
        usdBrlRate={state.usdBrlRate}
        usdBrlSource={state.usdBrlSource}
        lastQuotesUpdatedAt={state.lastQuotesUpdatedAt}
        isSyncingQuotes={isSyncingQuotes}
        syncStatus={syncStatus}
        lastSyncedAt={syncMeta.lastSyncedAt}
        syncError={syncError}
        targetLockMode={state.settings.targetLockMode}
        theme={state.settings.theme}
        leafCount={computed.leafCount}
        isTreeValid={computed.isValid}
        onSyncQuotes={handleSyncQuotes}
        onCloudSyncClick={handleCloudSyncClick}
        onManualUsdBrlChange={handleManualUsdBrlChange}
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
        className={`mx-auto flex w-full max-w-[2400px] flex-1 flex-col px-3 sm:px-6 ${
          isGraphFullBleed
            ? 'gap-2 pt-2 pb-[calc(4.75rem+env(safe-area-inset-bottom))] md:gap-2.5 md:py-2.5'
            : 'gap-3.5 pt-3 pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:gap-4 md:py-4'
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

        {isMobile ? (
          <>
            {mobileTab === 'portfolio' && (
              <>
                {effectiveMobilePortfolioView === 'graph' ? (
                  <section
                    id="graph-workspace-shell"
                    className="surface-panel flex flex-1 flex-col overflow-hidden rounded-xl"
                  >
                    {renderGraphView()}
                  </section>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--text-secondary)]">
                        {effectiveMobilePortfolioView === 'tree'
                          ? 'Lista Hierárquica'
                          : 'Mapa Aninhado'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setState((prev) => ({
                              ...prev,
                              root: setAllCollapsed(prev.root, false),
                            }))
                          }
                          className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)]"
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
                          className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)]"
                        >
                          <ChevronsDownUp className="h-3.5 w-3.5" />
                          <span>Recolher</span>
                        </button>
                      </div>
                    </div>

                    {effectiveMobilePortfolioView === 'tree'
                      ? renderTreeView()
                      : renderMapView()}
                  </>
                )}
              </>
            )}

            {mobileTab === 'contributions' && (
              <div className="flex flex-col gap-3.5">
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-1">
                  <button
                    type="button"
                    onClick={() => setMobileContribSubtab('simulator')}
                    className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                      mobileContribSubtab === 'simulator'
                        ? 'bg-emerald-600 text-white shadow-xs dark:bg-emerald-500/20 dark:text-emerald-300 dark:ring-1 dark:ring-emerald-500/35'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    <Scale className="h-3.5 w-3.5" />
                    <span>Simulador &amp; Equilíbrio</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileContribSubtab('history')}
                    className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                      mobileContribSubtab === 'history'
                        ? 'bg-emerald-600 text-white shadow-xs dark:bg-emerald-500/20 dark:text-emerald-300 dark:ring-1 dark:ring-emerald-500/35'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    <History className="h-3.5 w-3.5" />
                    <span>Histórico ({state.history.length})</span>
                  </button>
                </div>

                {mobileContribSubtab === 'simulator' ? (
                  <>
                    {renderContributionBar()}
                    {showShoppingPanel && renderShoppingList()}
                    <NaturalEquilibriumView
                      report={equilibrium}
                      isTreeValid={computed.isValid}
                      onApplyNeededAsContribution={(amountBRL) => {
                        setContributionInput(amountBRL.toFixed(2).replace('.', ','))
                        setShowShoppingPanel(true)
                        window.scrollTo({ top: 0, behavior: 'smooth' })
                      }}
                    />
                  </>
                ) : (
                  <ContributionHistoryView history={state.history} />
                )}
              </div>
            )}

            {mobileTab === 'dashboard' && (
              <DashboardView
                portfolio={computed}
                equilibrium={equilibrium}
                theme={state.settings.theme}
                onJumpToRebalance={(suggestedAmountBRL) => {
                  if (suggestedAmountBRL && suggestedAmountBRL > 0) {
                    setContributionInput(suggestedAmountBRL.toFixed(2).replace('.', ','))
                  }
                  setShowShoppingPanel(true)
                  setMobileContribSubtab('simulator')
                  setMobileTab('contributions')
                }}
              />
            )}

            {mobileTab === 'settings' && (
              <section
                aria-label="Ajustes e Dados Locais"
                className="surface-panel rounded-2xl p-4"
              >
                <div className="mb-4">
                  <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                    Ajustes &amp; Dados Locais
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Privacidade, tema, cotações, GitHub Vault Sync, token brapi.dev e backup JSON.
                  </p>
                </div>
                <SettingsPanelContent
                  settings={state.settings}
                  brapiToken={brapiToken}
                  vaultKind={getSecureVaultKind()}
                  githubVault={githubVaultBridge}
                  onUpdateSettings={updateSettings}
                  onSaveApiToken={handleSaveApiToken}
                  onOpenIntegrations={() => setIntegrationsOpen(true)}
                  onExportBackup={handleExportBackup}
                  onImportBackup={handleImportBackup}
                  onRestoreSample={handleRestoreSample}
                  onRequestClearPortfolio={() => setClearModalOpen(true)}
                  mobileQuickControls={{
                    usdBrlRate: state.usdBrlRate,
                    isSyncingQuotes,
                    onSyncQuotes: handleSyncQuotes,
                    onManualUsdBrlChange: handleManualUsdBrlChange,
                  }}
                />
              </section>
            )}
          </>
        ) : activeSection === 'dashboard' ? (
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
            {renderContributionBar()}

            {/* Editable Shopping List sits smoothly right below ContributionBar, ABOVE the coupled Workspace Toolbar + Graph */}
            {(activeTab === 'graph' || activeTab === 'tree' || activeTab === 'map') &&
              showShoppingPanel &&
              renderShoppingList()}

            {/* Visually Coupled Graph Container: Segmented Control Toolbar + Canvas with Zero Gap */}
            {activeTab === 'graph' ? (
              <section
                id="graph-workspace-shell"
                className="surface-panel flex flex-1 flex-col overflow-hidden rounded-xl"
              >
                {renderWorkspaceToolbar(true)}
                {renderGraphView()}
              </section>
            ) : (
              <>
                {renderWorkspaceToolbar(false)}

                {activeTab === 'tree' && renderTreeView()}

                {activeTab === 'map' && renderMapView()}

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

      {/* Mobile FAB Speed Dial (Carteira tab only) */}
      {isMobile && mobileTab === 'portfolio' && (
        <MobileFabSpeedDial
          open={fabOpen}
          onToggle={() => {
            if (showMobileGraphHint) dismissMobileGraphHint()
            setMobileMenuOpen(false)
            setFabOpen((open) => !open)
          }}
          onClose={() => setFabOpen(false)}
          onAddCategory={handleOpenRootCategoryModal}
          onAddAsset={handleOpenQuickAddAsset}
        />
      )}

      {/* Mobile Fixed Bottom Navigation Bar */}
      <MobileBottomNav
        activeTab={mobileTab}
        onSelectTab={(nextTab) => {
          setMobileMenuOpen(false)
          setFabOpen(false)
          if (nextTab === 'contributions' && simulation) {
            setShowShoppingPanel(true)
          }
          setMobileTab(nextTab)
        }}
      />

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
        vaultKind={getSecureVaultKind()}
        githubVault={githubVaultBridge}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={updateSettings}
        onSaveApiToken={handleSaveApiToken}
        onOpenIntegrations={() => setIntegrationsOpen(true)}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
        onRestoreSample={handleRestoreSample}
        onRequestClearPortfolio={() => setClearModalOpen(true)}
      />

      <IntegrationsHubModal
        open={integrationsOpen}
        root={state.root}
        vaultKind={getSecureVaultKind()}
        ibkrToken={ibkrToken}
        config={integrationsConfig}
        onClose={() => setIntegrationsOpen(false)}
        onSaveIbkrToken={handleSaveIbkrToken}
        onUpdateConfig={handleUpdateIntegrationsConfig}
        onApplyDiffRows={handleApplyCustodyDiff}
      />

      <ClearPortfolioModal
        open={clearModalOpen}
        assetCount={computed.leafCount}
        onClose={() => setClearModalOpen(false)}
        onExportBackup={handleExportBackup}
        onConfirmClear={handleClearPortfolio}
      />

      <SyncConflictModal
        conflict={conflictModalOpen ? conflictInfo : null}
        busyAction={conflictBusyAction}
        onPullRemote={handleResolveConflictPull}
        onPushLocal={handleResolveConflictPush}
        onSnooze={handleSnoozeConflict}
      />

      {toast && (
        <div
          role="status"
          className={`fixed right-3 left-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 rounded-xl border px-4 py-3 text-xs font-semibold shadow-xl backdrop-blur-md md:right-5 md:bottom-5 md:left-auto md:max-w-md ${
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
