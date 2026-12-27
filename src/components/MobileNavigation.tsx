import {
  BarChart3,
  Check,
  Cloud,
  Coins,
  Eye,
  EyeOff,
  FolderPlus,
  LayoutGrid,
  ListTree,
  Menu,
  Network,
  Plus,
  RefreshCw,
  Settings,
  Wallet,
  X,
} from 'lucide-react'
import { usePrivacy } from '../context/privacy'
import { MaskedValue } from '../context/PrivacyContext'
import { formatBRL } from '../engine/decimal'
import type { VaultSyncStatus } from '../services/githubVaultSync'
import type { ActiveWorkspaceTab } from '../types/portfolio'

export type MobileTab = 'portfolio' | 'contributions' | 'dashboard' | 'settings'

interface MobileHeaderProps {
  totalValueBRL: number
  leafCount: number
  isTreeValid: boolean
  activeView: ActiveWorkspaceTab
  menuOpen: boolean
  showGraphHint: boolean
  isSyncingQuotes: boolean
  syncStatus: VaultSyncStatus
  lastSyncedAt: string | null
  syncError: string | null
  onToggleMenu: () => void
  onCloseMenu: () => void
  onSelectPortfolioView: (view: 'graph' | 'tree' | 'map') => void
  onSyncQuotes: () => void
  onCloudSyncClick: () => void
  onDismissGraphHint: () => void
}

const PORTFOLIO_VIEW_OPTIONS: Array<{
  id: 'graph' | 'tree' | 'map'
  label: string
  subtitle: string
  icon: typeof Network
}> = [
  {
    id: 'graph',
    label: 'Árvore em Grafo',
    subtitle: 'Fluxo visual interativo',
    icon: Network,
  },
  {
    id: 'tree',
    label: 'Lista Hierárquica',
    subtitle: 'Ideal para leitura no celular',
    icon: ListTree,
  },
  {
    id: 'map',
    label: 'Mapa Aninhado',
    subtitle: 'Blocos agrupados por classe',
    icon: LayoutGrid,
  },
]

const MOBILE_SYNC_STATUS_LABEL: Record<VaultSyncStatus, string> = {
  unconfigured: 'Configurar',
  syncing: 'Sincronizando',
  synced: 'OK',
  ready_initial: '1º Envio',
  pending_local: 'Pendente',
  conflict: 'Conflito',
  error: 'Erro',
}

function buildMobileSyncTitle(
  status: VaultSyncStatus,
  lastSyncedAt: string | null,
  syncError: string | null,
): string {
  if (status === 'error' && syncError) return `Erro de sincronização: ${syncError}`
  if (status === 'synced' && lastSyncedAt) {
    const d = new Date(lastSyncedAt)
    if (!Number.isNaN(d.getTime())) {
      return `Sincronizado às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
    }
  }
  return `GitHub Vault Sync (${MOBILE_SYNC_STATUS_LABEL[status]})`
}

export function MobileHeader({
  totalValueBRL,
  leafCount,
  isTreeValid,
  activeView,
  menuOpen,
  showGraphHint,
  isSyncingQuotes,
  syncStatus,
  lastSyncedAt,
  syncError,
  onToggleMenu,
  onCloseMenu,
  onSelectPortfolioView,
  onSyncQuotes,
  onCloudSyncClick,
  onDismissGraphHint,
}: MobileHeaderProps) {
  const { isPrivacyMode, togglePrivacyMode } = usePrivacy()

  return (
    <>
      {/* Transparent click-outside backdrop for either the Hint Tooltip or the Hamburger Popover */}
      {(showGraphHint || menuOpen) && (
        <div
          aria-hidden="true"
          onClick={() => {
            if (menuOpen) onCloseMenu()
            if (showGraphHint) onDismissGraphHint()
          }}
          className="fixed inset-0 z-[44] bg-transparent md:hidden"
        />
      )}

      <header
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
        className="sticky top-0 z-[45] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md md:hidden"
      >
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
          {/* Left: Compact Brand + Total Wealth */}
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-sm dark:bg-emerald-500/20 dark:text-emerald-300 dark:ring-1 dark:ring-emerald-500/35">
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
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-display text-xs font-bold tracking-tight text-[var(--text-primary)]">
                  MacroFolio
                </span>
                <span className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                  • {leafCount} ativos
                </span>
                {!isTreeValid && (
                  <span className="rounded bg-rose-500/15 px-1 py-0.5 text-[9px] font-semibold text-rose-500 dark:text-rose-300">
                    ≠100%
                  </span>
                )}
              </div>
              <div className="truncate font-display text-base font-bold leading-tight text-[var(--text-primary)] tabular-nums">
                <MaskedValue value={formatBRL(totalValueBRL)} currency="BRL" />
              </div>
            </div>
          </div>

          {/* Right: 1-tap Atualizar Cotações + Mini Hamburger Menu Trigger + Dismissible Tooltip + Popover */}
          <div className="relative flex shrink-0 items-center gap-1.5">
            <button
              id="btn-mobile-sync-quotes"
              type="button"
              disabled={isSyncingQuotes}
              title="Atualizar Cotações"
              aria-label="Atualizar Cotações"
              onClick={() => {
                if (menuOpen) onCloseMenu()
                if (showGraphHint) onDismissGraphHint()
                onSyncQuotes()
              }}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-emerald-600 transition hover:border-emerald-500/45 active:scale-95 disabled:opacity-60 dark:text-emerald-400"
            >
              <RefreshCw
                className={`h-4 w-4 ${isSyncingQuotes ? 'animate-spin' : ''}`}
              />
            </button>

            <button
              id="btn-mobile-menu"
              type="button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="Abrir menu de visualização e ações"
              onClick={() => {
                if (showGraphHint) onDismissGraphHint()
                onToggleMenu()
              }}
              className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
                menuOpen
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-[var(--text-primary)] active:scale-95'
              }`}
            >
              {menuOpen ? <X className="h-4.5 w-4.5" /> : <Menu className="h-4.5 w-4.5" />}
            </button>

            {/* First-time Dismissible Tooltip pointing directly to the Hamburger Icon */}
            {showGraphHint && !menuOpen && (
              <div
                id="mobile-graph-hint-tooltip"
                role="tooltip"
                className="absolute top-full right-0 z-50 mt-2.5 w-64 rounded-xl border border-emerald-500/45 bg-[#111827] p-3 text-left text-xs text-slate-100 shadow-2xl ring-1 ring-emerald-500/20"
              >
                {/* Upward arrow pointing straight at the hamburger button */}
                <span
                  aria-hidden="true"
                  className="absolute -top-1.5 right-3.5 h-3 w-3 rotate-45 border-t border-l border-emerald-500/45 bg-[#111827]"
                />
                <div className="relative flex items-start gap-2">
                  <p className="flex-1 leading-snug font-medium text-slate-100">
                    Está vendo no mobile? A visualização hierárquica pode ser melhor!
                  </p>
                  <button
                    id="btn-dismiss-mobile-hint"
                    type="button"
                    aria-label="Fechar dica"
                    onClick={onDismissGraphHint}
                    className="-mr-1 -mt-1 shrink-0 rounded-md p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Clean Hamburger Popover */}
            {menuOpen && (
              <div
                id="mobile-header-popover"
                role="menu"
                aria-label="Visualizações e ações rápidas"
                className="surface-panel absolute top-full right-0 z-50 mt-2 w-64 overflow-hidden rounded-2xl border border-[var(--border-strong)] p-2 shadow-2xl"
              >
                <div className="px-2.5 py-1.5 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                  Visualização da Carteira
                </div>
                <div className="space-y-1">
                  {PORTFOLIO_VIEW_OPTIONS.map((opt) => {
                    const Icon = opt.icon
                    const isActive = activeView === opt.id
                    return (
                      <button
                        key={opt.id}
                        id={`mobile-view-${opt.id}`}
                        type="button"
                        role="menuitemradio"
                        aria-checked={isActive}
                        onClick={() => {
                          onSelectPortfolioView(opt.id)
                          onCloseMenu()
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                          isActive
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold leading-tight">{opt.label}</div>
                          <div className="text-[10px] text-[var(--text-secondary)]">
                            {opt.subtitle}
                          </div>
                        </div>
                        {isActive && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />}
                      </button>
                    )
                  })}
                </div>

                <div className="my-2 h-px bg-[var(--border-subtle)]" />

                <div className="px-2.5 py-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                  Ações Rápidas
                </div>
                <div className="space-y-1">
                  <button
                    id="mobile-menu-cloud-sync"
                    type="button"
                    role="menuitem"
                    disabled={syncStatus === 'syncing'}
                    title={buildMobileSyncTitle(syncStatus, lastSyncedAt, syncError)}
                    onClick={() => {
                      onCloseMenu()
                      onCloudSyncClick()
                    }}
                    className="flex w-full items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)] disabled:opacity-60"
                  >
                    <span className="flex items-center gap-2.5">
                      <Cloud
                        className={`h-4 w-4 shrink-0 ${
                          syncStatus === 'conflict'
                            ? 'text-amber-500'
                            : syncStatus === 'synced'
                              ? 'text-emerald-500'
                              : syncStatus === 'error'
                                ? 'text-rose-500'
                                : syncStatus === 'syncing' ||
                                    syncStatus === 'pending_local' ||
                                    syncStatus === 'ready_initial'
                                  ? 'text-sky-500'
                                  : 'text-[var(--text-secondary)]'
                        }`}
                      />
                      <span>GitHub Vault Sync</span>
                    </span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                        syncStatus === 'conflict'
                          ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300'
                          : syncStatus === 'synced'
                            ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300'
                            : syncStatus === 'error'
                              ? 'bg-rose-500/20 text-rose-600 dark:text-rose-300'
                              : syncStatus === 'pending_local' ||
                                  syncStatus === 'syncing' ||
                                  syncStatus === 'ready_initial'
                                ? 'bg-sky-500/20 text-sky-600 dark:text-sky-300'
                                : 'bg-slate-500/15 text-[var(--text-muted)]'
                      }`}
                    >
                      {MOBILE_SYNC_STATUS_LABEL[syncStatus]}
                    </span>
                  </button>

                  <button
                    id="mobile-menu-privacy"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      togglePrivacyMode()
                      onCloseMenu()
                    }}
                    className="flex w-full items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)]"
                  >
                    <span className="flex items-center gap-2.5">
                      {isPrivacyMode ? (
                        <EyeOff className="h-4 w-4 shrink-0 text-emerald-500" />
                      ) : (
                        <Eye className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
                      )}
                      <span>Modo Privacidade</span>
                    </span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                        isPrivacyMode
                          ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300'
                          : 'bg-slate-500/15 text-[var(--text-muted)]'
                      }`}
                    >
                      {isPrivacyMode ? 'ON' : 'OFF'}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>
    </>
  )
}

interface MobileBottomNavProps {
  activeTab: MobileTab
  onSelectTab: (tab: MobileTab) => void
}

const BOTTOM_NAV_ITEMS: Array<{
  id: MobileTab
  label: string
  icon: typeof Wallet
}> = [
  { id: 'portfolio', label: 'Carteira', icon: Wallet },
  { id: 'contributions', label: 'Aportes', icon: Coins },
  { id: 'dashboard', label: 'Dashboard', icon: BarChart3 },
  { id: 'settings', label: 'Ajustes', icon: Settings },
]

export function MobileBottomNav({ activeTab, onSelectTab }: MobileBottomNavProps) {
  return (
    <nav
      aria-label="Navegação Mobile"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md md:hidden"
    >
      <div className="grid h-16 grid-cols-4 items-center px-1">
        {BOTTOM_NAV_ITEMS.map((item) => {
          const Icon = item.icon
          const isActive = activeTab === item.id
          return (
            <button
              key={item.id}
              id={`mobile-nav-${item.id}`}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-1 rounded-xl py-1.5 transition active:scale-95 ${
                isActive
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <span
                className={`flex h-7 w-12 items-center justify-center rounded-full transition ${
                  isActive ? 'bg-emerald-500/15' : 'bg-transparent'
                }`}
              >
                <Icon className="h-4.5 w-4.5" />
              </span>
              <span className="text-[11px] font-semibold leading-none">{item.label}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}

interface MobileFabSpeedDialProps {
  open: boolean
  onToggle: () => void
  onClose: () => void
  onAddCategory: () => void
  onAddAsset: () => void
}

export function MobileFabSpeedDial({
  open,
  onToggle,
  onClose,
  onAddCategory,
  onAddAsset,
}: MobileFabSpeedDialProps) {
  return (
    <>
      {open && (
        <div
          aria-hidden="true"
          onClick={onClose}
          className="fixed inset-0 z-30 bg-black/40 backdrop-blur-[1px] md:hidden"
        />
      )}

      <div
        style={{ bottom: 'calc(4.75rem + env(safe-area-inset-bottom))' }}
        className="fixed right-4 z-40 flex flex-col items-end gap-2.5 md:hidden"
      >
        {open && (
          <div className="flex flex-col items-end gap-2.5 pb-1">
            <button
              id="btn-mobile-fab-add-category"
              type="button"
              onClick={() => {
                onClose()
                onAddCategory()
              }}
              className="flex items-center gap-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs font-semibold text-[var(--text-primary)] shadow-xl transition active:scale-95"
            >
              <FolderPlus className="h-4 w-4 text-emerald-500" />
              <span>Nova Categoria</span>
            </button>

            <button
              id="btn-mobile-fab-add-asset"
              type="button"
              onClick={() => {
                onClose()
                onAddAsset()
              }}
              className="flex items-center gap-2 rounded-full bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xl transition hover:bg-emerald-500 active:scale-95"
            >
              <Plus className="h-4 w-4" />
              <span>Novo Ativo</span>
            </button>
          </div>
        )}

        <button
          id="btn-mobile-fab-toggle"
          type="button"
          aria-expanded={open}
          aria-label={open ? 'Fechar ações de criação' : 'Adicionar ativo ou categoria'}
          onClick={onToggle}
          className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-600 text-white shadow-xl shadow-emerald-950/40 ring-2 ring-emerald-400/25 transition hover:bg-emerald-500 active:scale-95"
        >
          <Plus
            className={`h-6 w-6 transition-transform duration-200 ${
              open ? 'rotate-45' : 'rotate-0'
            }`}
          />
        </button>
      </div>
    </>
  )
}
