import {
  Background,
  BackgroundVariant,
  Handle,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import {
  AlertCircle,
  ArrowDownUp,
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Map as MapIcon,
  Maximize2,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { createContext, memo, useContext, useMemo, useState } from 'react'
import { MASK_DOTS, usePrivacy } from '../context/PrivacyContext'
import {
  formatBRL,
  formatPct,
  parseLocaleNumber,
} from '../engine/decimal'
import {
  buildPortfolioGraphLayout,
  type GraphOrientation,
  type PortfolioFlowNode,
} from '../engine/graphLayout'
import {
  MAX_GRAPH_ZOOM,
  MIN_GRAPH_ZOOM,
  sanitizeGraphViewport,
} from '../storage/portfolioDb'
import type {
  AssetNode,
  ComputedNode,
  GraphViewportState,
  PortfolioNode,
} from '../types/portfolio'
import { AllocationProgressBar } from './AllocationProgressBar'

export interface AllocationGraphViewProps {
  root: ComputedNode
  usdBrlRate: number
  theme: 'dark' | 'light'
  orientation: GraphOrientation
  savedViewport: GraphViewportState | null
  showMiniMap: boolean
  nodeAllocationsBRL?: Record<string, number>
  flashedAssetIds?: Set<string>
  onOrientationChange: (next: GraphOrientation) => void
  onViewportChange: (viewport: GraphViewportState) => void
  onToggleMiniMap: () => void
  onToggleCollapse: (nodeId: string) => void
  onExpandAll: () => void
  onCollapseAll: () => void
  onInlineTargetChange: (nodeId: string, nextTargetPct: number) => void
  onInlineAssetEdit: (
    assetId: string,
    patch: { quantity?: number; currentPrice?: number },
  ) => void
  onNormalizeCategory: (categoryId: string) => void
  onAddCategory: (parentId: string, parentName: string) => void
  onAddAsset: (parentId: string, parentName: string) => void
  onEditNode: (node: PortfolioNode, parentId: string, parentName: string) => void
  onTradeAsset: (asset: AssetNode, parentId: string, parentName: string) => void
  onMoveNode: (node: PortfolioNode) => void
  onDeleteNode: (node: PortfolioNode) => void
}

interface GraphActionsContextValue {
  usdBrlRate: number
  flashedAssetIds?: Set<string>
  onToggleCollapse: (nodeId: string) => void
  onInlineTargetChange: (nodeId: string, nextTargetPct: number) => void
  onInlineAssetEdit: (
    assetId: string,
    patch: { quantity?: number; currentPrice?: number },
  ) => void
  onNormalizeCategory: (categoryId: string) => void
  onAddCategory: (parentId: string, parentName: string) => void
  onAddAsset: (parentId: string, parentName: string) => void
  onEditNode: (node: PortfolioNode, parentId: string, parentName: string) => void
  onTradeAsset: (asset: AssetNode, parentId: string, parentName: string) => void
  onMoveNode: (node: PortfolioNode) => void
  onDeleteNode: (node: PortfolioNode) => void
}

const GraphActionsContext = createContext<GraphActionsContextValue | null>(null)

function GraphInlineEditor({
  value,
  prefix = '',
  suffix = '',
  decimals = 2,
  masked = false,
  title,
  className = '',
  onCommit,
}: {
  value: number
  prefix?: string
  suffix?: string
  decimals?: number
  masked?: boolean
  title?: string
  className?: string
  onCommit: (nextVal: number) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')

  const start = () => {
    setDraft(
      value.toLocaleString('pt-BR', {
        minimumFractionDigits: 0,
        maximumFractionDigits: decimals,
      }),
    )
    setEditing(true)
  }

  const commit = () => {
    const parsed = parseLocaleNumber(draft)
    if (Number.isFinite(parsed) && parsed >= 0) {
      onCommit(parsed)
    }
    setEditing(false)
  }

  if (editing) {
    return (
      <input
        type="text"
        inputMode="decimal"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') commit()
          if (e.key === 'Escape') setEditing(false)
        }}
        onClick={(e) => e.stopPropagation()}
        autoFocus
        className="nodrag nopan w-16 rounded border border-emerald-500 bg-[var(--bg-surface)] px-1 py-0.5 text-right font-mono text-[11px] font-semibold text-[var(--text-primary)] outline-none tabular-nums"
      />
    )
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        start()
      }}
      title={title ?? 'Clique para editar inline'}
      className={`nodrag nopan cursor-text rounded px-1 py-0.5 transition hover:bg-emerald-500/15 hover:text-emerald-600 dark:hover:text-emerald-300 tabular-nums ${className}`}
    >
      {prefix}
      {masked
        ? MASK_DOTS
        : value.toLocaleString('pt-BR', {
            minimumFractionDigits: decimals === 0 ? 0 : Math.min(2, decimals),
            maximumFractionDigits: decimals,
          })}
      {suffix}
    </button>
  )
}

const PortfolioGraphNode = memo(function PortfolioGraphNode({
  data,
}: NodeProps<PortfolioFlowNode>) {
  const ctx = useContext(GraphActionsContext)
  const { isPrivacyMode, maskBRL, maskUSD } = usePrivacy()
  if (!ctx) return null

  const { computed, parentName, orientation, allocatedBRL, hiddenDescendantCount } = data
  const isRoot = computed.depth === 0
  const isCategory = computed.node.type === 'category'
  const asset = computed.node.type === 'asset' ? (computed.node as AssetNode) : null
  const isUsdAsset = asset?.currency === 'USD'
  const isCollapsed = isCategory && Boolean(computed.node.collapsed)
  const isHorizontal = orientation === 'horizontal'
  const isFlashed = asset && ctx.flashedAssetIds?.has(asset.id)

  const handleClass =
    '!h-2.5 !w-2.5 !border-2 !border-[var(--bg-surface)] !bg-emerald-500/85 dark:!bg-emerald-400/85'

  const cardSurface = isRoot
    ? 'border-emerald-500/40 bg-[var(--bg-surface-elevated)] shadow-md'
    : !computed.isChildrenSumValid
      ? 'border-rose-500/50 bg-[var(--bg-surface)] shadow-sm'
      : allocatedBRL > 0
        ? 'border-emerald-500/45 bg-[var(--bg-surface)] shadow-sm'
        : 'border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-sm'

  return (
    <div
      className={`w-[276px] rounded-xl border p-3 transition-shadow hover:shadow-md ${cardSurface} ${
        isFlashed ? 'animate-confirm-flash' : ''
      }`}
    >
      {!isRoot && (
        <Handle
          type="target"
          position={isHorizontal ? Position.Left : Position.Top}
          className={handleClass}
        />
      )}

      {isCategory && computed.children.length > 0 && (
        <Handle
          type="source"
          position={isHorizontal ? Position.Right : Position.Bottom}
          className={handleClass}
        />
      )}

      {/* Header Row */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {isCategory ? (
              <>
                {isCollapsed ? (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-emerald-600/85 dark:text-emerald-400/85" />
                ) : (
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                )}
                <span
                  className={`truncate text-xs ${
                    isRoot
                      ? 'font-display font-bold text-[var(--text-primary)]'
                      : 'font-bold text-[var(--text-primary)]'
                  }`}
                  title={computed.node.name}
                >
                  {computed.node.name}
                </span>
              </>
            ) : (
              asset && (
                <>
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                      asset.market === 'B3'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : asset.market === 'US'
                          ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {asset.ticker}
                  </span>
                  <span
                    className="truncate text-xs font-semibold text-[var(--text-primary)]"
                    title={asset.name}
                  >
                    {asset.name}
                  </span>
                </>
              )
            )}
          </div>

          {computed.node.tag && (
            <span className="mt-0.5 block truncate text-[10px] font-medium text-[var(--text-muted)]">
              {computed.node.tag}
            </span>
          )}
        </div>

        {isCategory && computed.children.length > 0 && !isRoot && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              ctx.onToggleCollapse(computed.node.id)
            }}
            title={isCollapsed ? 'Expandir ramificação' : 'Recolher ramificação'}
            className="nodrag nopan flex shrink-0 items-center gap-0.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)] transition hover:border-emerald-500/50 hover:text-[var(--text-primary)]"
          >
            {isCollapsed ? (
              <>
                <ChevronRight className="h-3 w-3" />
                <span className="font-mono tabular-nums">+{hiddenDescendantCount}</span>
              </>
            ) : (
              <ChevronDown className="h-3 w-3" />
            )}
          </button>
        )}
      </div>

      {/* Financial Value Row: US$ Primary for USD Assets, BRL Primary for BRL & Categories */}
      <div className="mt-2 flex items-baseline justify-between gap-2">
        {isUsdAsset ? (
          <>
            <div className="font-mono text-sm font-bold text-sky-600 dark:text-sky-300 tabular-nums">
              {maskUSD(computed.valueOriginal)}
            </div>
            <div className="font-mono text-[11px] font-medium text-[var(--text-secondary)] tabular-nums">
              {maskBRL(computed.valueBRL)}
            </div>
          </>
        ) : (
          <>
            <div className="font-mono text-sm font-bold text-[var(--text-primary)] tabular-nums">
              {maskBRL(computed.valueBRL)}
            </div>
            {isCategory && computed.isUsdDominant ? (
              <div className="font-mono text-[10px] font-semibold text-sky-600 dark:text-sky-300 tabular-nums">
                {maskUSD(computed.valueUSD)}
              </div>
            ) : (
              isCategory && (
                <div className="font-mono text-[10px] text-[var(--text-secondary)] tabular-nums">
                  {computed.children.length}{' '}
                  {computed.children.length === 1 ? 'filho' : 'filhos'}
                </div>
              )
            )}
          </>
        )}
      </div>

      {/* Inline Quantity (masked in privacy mode) & Unit Price (ALWAYS visible) */}
      {asset && (
        <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-[var(--text-secondary)]">
          <GraphInlineEditor
            value={asset.quantity}
            decimals={asset.allowFractional ? (asset.market === 'CRYPTO' ? 6 : 5) : 0}
            masked={isPrivacyMode}
            title="Clique para editar quantidade inline"
            className="font-mono text-[10px] font-semibold text-[var(--text-primary)]"
            onCommit={(q) => ctx.onInlineAssetEdit(asset.id, { quantity: q })}
          />
          <span className="text-[var(--text-muted)]">
            {asset.allowFractional ? 'un.' : 'cotas'} ×
          </span>
          <GraphInlineEditor
            value={asset.currentPrice}
            prefix={isUsdAsset ? 'US$ ' : 'R$ '}
            decimals={asset.market === 'CRYPTO' && asset.currentPrice < 10 ? 4 : 2}
            title="Clique para editar preço unitário inline"
            className={`font-mono text-[10px] font-semibold ${
              isUsdAsset
                ? 'text-sky-600 dark:text-sky-300'
                : 'text-[var(--text-primary)]'
            }`}
            onCommit={(p) => ctx.onInlineAssetEdit(asset.id, { currentPrice: p })}
          />
          {isUsdAsset && (
            <span className="font-mono text-[var(--text-muted)] tabular-nums">
              ({formatBRL(asset.currentPrice * ctx.usdBrlRate)})
            </span>
          )}
        </div>
      )}

      {/* Target % vs Actual % + Intuitive Monetary Gap Progress Bar */}
      {!isRoot ? (
        <div className="mt-2 space-y-1.5 border-t border-[var(--border-subtle)] pt-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-0.5 text-[var(--text-secondary)]">
              <span>Alvo:</span>
              <GraphInlineEditor
                value={computed.targetPctLocal}
                suffix="%"
                decimals={2}
                title="Clique para editar % Alvo no grupo"
                className="font-mono text-[11px] font-bold text-[var(--text-primary)]"
                onCommit={(val) => ctx.onInlineTargetChange(computed.node.id, val)}
              />
            </div>
            <div className="font-mono tabular-nums">
              <span className="text-[var(--text-secondary)]">Atual: </span>
              <span className="font-semibold text-[var(--text-primary)]">
                {formatPct(computed.actualPctLocal, 1)}
              </span>
            </div>
          </div>

          <AllocationProgressBar
            actualPct={computed.actualPctLocal}
            targetPct={computed.targetPctLocal}
            diffValueBRL={computed.diffLocalValueBRL}
            diffValueUSD={computed.diffLocalValueUSD}
            preferUSD={Boolean(isUsdAsset)}
            status={computed.status}
            allocatedBRL={allocatedBRL}
            compact
          />
        </div>
      ) : (
        <div className="mt-2 flex items-center justify-between border-t border-[var(--border-subtle)] pt-2 text-[11px]">
          <span className="text-[var(--text-secondary)]">Meta Raiz: 100,00%</span>
          <span
            className={`font-semibold ${
              computed.isChildrenSumValid
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-400'
            }`}
          >
            {computed.isChildrenSumValid ? 'Válida' : 'Revisar soma'}
          </span>
        </div>
      )}

      {isCategory && !computed.isChildrenSumValid && (
        <div className="mt-2 flex items-center justify-between gap-1.5 rounded-lg bg-rose-500/15 px-2 py-1 text-[10px] font-semibold text-rose-600 dark:text-rose-300">
          <span className="inline-flex items-center gap-1 tabular-nums">
            <AlertCircle className="h-3 w-3 shrink-0" />
            Soma: {formatPct(computed.childrenTargetSum)}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              ctx.onNormalizeCategory(computed.node.id)
            }}
            className="nodrag nopan inline-flex items-center gap-0.5 rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-500"
          >
            <Wand2 className="h-2.5 w-2.5" />
            100%
          </button>
        </div>
      )}

      {allocatedBRL > 0 && !isRoot && (
        <div className="mt-2 flex items-center justify-between rounded-lg bg-emerald-500/15 px-2 py-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
          <span className="inline-flex items-center gap-1">
            <Sparkles className="h-3 w-3" />
            Aporte Sugerido
          </span>
          <span className="font-mono font-bold">+{maskBRL(allocatedBRL)}</span>
        </div>
      )}

      {/* Footer: High-Contrast Global Weight + Quick Actions */}
      <div className="nodrag nopan mt-2 flex items-center justify-between border-t border-[var(--border-subtle)] pt-1.5">
        <span
          className={`font-mono text-[10px] font-medium text-[var(--text-secondary)] tabular-nums${
            isRoot ? '' : ' cursor-help'
          }`}
          title={isRoot ? undefined : 'Peso efetivo sobre 100% do patrimônio total'}
        >
          {isRoot
            ? 'Raiz Consolidada'
            : `Global: ${formatPct(computed.actualPctGlobal, 1)} / ${formatPct(
                computed.targetPctGlobal,
                1,
              )}`}
        </span>

        <div className="flex items-center gap-0.5">
          {isCategory ? (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  ctx.onAddAsset(computed.node.id, computed.node.name)
                }}
                title={`Adicionar Ativo em ${computed.node.name}`}
                className="rounded p-1 text-[var(--text-secondary)] transition hover:bg-emerald-500/15 hover:text-emerald-600 dark:hover:text-emerald-300"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  ctx.onAddCategory(computed.node.id, computed.node.name)
                }}
                title={`Adicionar Subcategoria em ${computed.node.name}`}
                className="rounded p-1 text-[var(--text-secondary)] transition hover:bg-emerald-500/15 hover:text-emerald-600 dark:hover:text-emerald-300"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
            </>
          ) : (
            asset && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  ctx.onTradeAsset(asset, computed.parentId ?? 'root', parentName)
                }}
                title={`Movimentar (+/-) Compra ou Venda de ${asset.ticker}`}
                className="rounded p-1 text-emerald-600 transition hover:bg-emerald-500/15 dark:text-emerald-400"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
              </button>
            )
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              ctx.onEditNode(computed.node, computed.parentId ?? 'root', parentName)
            }}
            title={`Editar ${computed.node.name}`}
            className="rounded p-1 text-[var(--text-secondary)] transition hover:bg-slate-500/20 hover:text-[var(--text-primary)]"
          >
            <Pencil className="h-3 w-3" />
          </button>

          {!isRoot && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  ctx.onMoveNode(computed.node)
                }}
                title={`Mover ${computed.node.name}`}
                className="rounded p-1 text-[var(--text-secondary)] transition hover:bg-slate-500/20 hover:text-[var(--text-primary)]"
              >
                <FolderInput className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  ctx.onDeleteNode(computed.node)
                }}
                title={`Excluir ${computed.node.name}`}
                className="rounded p-1 text-[var(--text-secondary)] transition hover:bg-rose-500/15 hover:text-rose-400"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
})

const NODE_TYPES = {
  portfolioNode: PortfolioGraphNode,
}

function AllocationGraphCanvas(props: AllocationGraphViewProps) {
  const {
    root,
    usdBrlRate,
    theme,
    orientation,
    savedViewport,
    showMiniMap,
    nodeAllocationsBRL = {},
    flashedAssetIds,
    onOrientationChange,
    onViewportChange,
    onToggleMiniMap,
    onToggleCollapse,
    onExpandAll,
    onCollapseAll,
    onInlineTargetChange,
    onInlineAssetEdit,
    onNormalizeCategory,
    onAddCategory,
    onAddAsset,
    onEditNode,
    onTradeAsset,
    onMoveNode,
    onDeleteNode,
  } = props

  const { fitView, zoomIn, zoomOut, getViewport } = useReactFlow()
  const { isPrivacyMode } = usePrivacy()
  const isDark = theme === 'dark'

  const { nodes, edges } = useMemo(
    () =>
      buildPortfolioGraphLayout(
        root,
        orientation,
        nodeAllocationsBRL,
        isDark,
        isPrivacyMode,
      ),
    [root, orientation, nodeAllocationsBRL, isDark, isPrivacyMode],
  )

  const contextValue = useMemo<GraphActionsContextValue>(
    () => ({
      usdBrlRate,
      flashedAssetIds,
      onToggleCollapse,
      onInlineTargetChange,
      onInlineAssetEdit,
      onNormalizeCategory,
      onAddCategory,
      onAddAsset,
      onEditNode,
      onTradeAsset,
      onMoveNode,
      onDeleteNode,
    }),
    [
      usdBrlRate,
      flashedAssetIds,
      onToggleCollapse,
      onInlineTargetChange,
      onInlineAssetEdit,
      onNormalizeCategory,
      onAddCategory,
      onAddAsset,
      onEditNode,
      onTradeAsset,
      onMoveNode,
      onDeleteNode,
    ],
  )

  const safeSavedViewport = useMemo(
    () => sanitizeGraphViewport(savedViewport),
    [savedViewport],
  )

  const emitSafeViewport = (viewport: GraphViewportState | null | undefined) => {
    const sanitized = sanitizeGraphViewport(viewport)
    if (sanitized) {
      onViewportChange(sanitized)
    }
  }

  const handleExplicitCenter = () => {
    fitView({ padding: 0.08, duration: 280 })
    window.setTimeout(() => {
      try {
        emitSafeViewport(getViewport())
      } catch {
        // Ignore transient viewport read errors
      }
    }, 320)
  }

  const canvasBg = isDark ? '#090d16' : '#f8fafc'
  const dotColor = isDark ? '#1e293b' : '#cbd5e1'
  const panelSurfaceClass = isDark
    ? 'border-white/15 bg-[#11161f]/95 text-slate-100'
    : 'border-slate-200 bg-white/95 text-slate-800'

  return (
    <GraphActionsContext.Provider value={contextValue}>
      <div
        id="portfolio-graph-canvas"
        style={{ backgroundColor: canvasBg }}
        className="relative flex-1 min-h-[calc(100dvh-165px)] w-full overflow-hidden md:min-h-[540px]"
      >
        <div className="absolute inset-0">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={true}
            panOnDrag={true}
            zoomOnPinch={true}
            defaultViewport={safeSavedViewport ?? undefined}
            fitView={!safeSavedViewport}
            fitViewOptions={{ padding: 0.08 }}
            onMoveEnd={(_, viewport) => emitSafeViewport(viewport)}
            minZoom={MIN_GRAPH_ZOOM}
            maxZoom={MAX_GRAPH_ZOOM}
            proOptions={{ hideAttribution: true }}
            style={{ backgroundColor: canvasBg, width: '100%', height: '100%' }}
          >
          <Background
            variant={BackgroundVariant.Dots}
            bgColor={canvasBg}
            gap={22}
            size={1.4}
            color={dotColor}
          />

          {/* Floating Canvas Controls (Top-Left) */}
          <Panel position="top-left">
            <div
              className={`flex flex-wrap items-center gap-1.5 rounded-xl border p-1.5 shadow-lg backdrop-blur-md ${panelSurfaceClass}`}
            >
              <button
                id="btn-graph-zoom-in"
                type="button"
                onClick={() => {
                  zoomIn({ duration: 200 })
                  window.setTimeout(() => {
                    try {
                      emitSafeViewport(getViewport())
                    } catch {
                      // Ignore transient viewport read errors
                    }
                  }, 240)
                }}
                title="Aumentar zoom"
                className="rounded-lg p-1.5 text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              <button
                id="btn-graph-zoom-out"
                type="button"
                onClick={() => {
                  zoomOut({ duration: 200 })
                  window.setTimeout(() => {
                    try {
                      emitSafeViewport(getViewport())
                    } catch {
                      // Ignore transient viewport read errors
                    }
                  }, 240)
                }}
                title="Diminuir zoom"
                className="rounded-lg p-1.5 text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <button
                id="btn-graph-fit-view"
                type="button"
                onClick={handleExplicitCenter}
                title="Centralizar / Ajustar visualização"
                className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Centralizar</span>
              </button>

              <div className="mx-0.5 h-5 w-px bg-[var(--border-subtle)]" />

              <button
                id="btn-graph-orientation"
                type="button"
                onClick={() => {
                  onOrientationChange(
                    orientation === 'horizontal' ? 'vertical' : 'horizontal',
                  )
                  window.setTimeout(() => {
                    fitView({ padding: 0.08, duration: 260 })
                    window.setTimeout(() => {
                      try {
                        emitSafeViewport(getViewport())
                      } catch {
                        // Ignore transient viewport read errors
                      }
                    }, 300)
                  }, 40)
                }}
                title="Alternar orientação do grafo (Horizontal ↔ Vertical)"
                className="flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-500/25 dark:text-emerald-300"
              >
                {orientation === 'horizontal' ? (
                  <>
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    <span>Horizontal</span>
                  </>
                ) : (
                  <>
                    <ArrowDownUp className="h-3.5 w-3.5" />
                    <span>Vertical</span>
                  </>
                )}
              </button>

              <div className="mx-0.5 h-5 w-px bg-[var(--border-subtle)]" />

              <button
                id="btn-graph-expand-all"
                type="button"
                onClick={onExpandAll}
                title="Expandir todos os níveis"
                className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <ChevronsUpDown className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Expandir</span>
              </button>
              <button
                id="btn-graph-collapse-all"
                type="button"
                onClick={onCollapseAll}
                title="Recolher ramificações"
                className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <ChevronsDownUp className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Recolher</span>
              </button>

              <div className="mx-0.5 h-5 w-px bg-[var(--border-subtle)]" />

              <button
                id="btn-graph-minimap"
                type="button"
                onClick={onToggleMiniMap}
                title="Exibir ou ocultar o Minimapa"
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                  showMiniMap
                    ? isDark
                      ? 'bg-slate-500/20 text-slate-100'
                      : 'bg-slate-200/80 text-slate-900'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <MapIcon className="h-3.5 w-3.5" />
                <span>Minimapa: {showMiniMap ? 'On' : 'Off'}</span>
              </button>
            </div>
          </Panel>

          {/* Compact Semantic Legend (Bottom-Left) */}
          <Panel position="bottom-left">
            <div
              className={`hidden items-center gap-3 rounded-xl border px-3 py-1.5 text-[11px] shadow-sm backdrop-blur-md lg:flex ${panelSurfaceClass}`}
            >
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-500" /> Aportar / Fluxo
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-teal-500" /> Na meta
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-amber-500" /> Acima do alvo
              </span>
              <span className="border-l border-[var(--border-subtle)] pl-3 text-[var(--text-muted)]">
                Arraste para mover • Scroll para zoom
              </span>
            </div>
          </Panel>

          {/* Optional Interactive MiniMap (Bottom-Right) */}
          {showMiniMap && (
            <MiniMap
              pannable
              zoomable
              position="bottom-right"
              bgColor={isDark ? '#11161f' : '#ffffff'}
              maskColor={isDark ? 'rgba(9, 13, 22, 0.72)' : 'rgba(203, 213, 225, 0.58)'}
              style={{
                backgroundColor: isDark ? '#11161f' : '#ffffff',
                border: isDark
                  ? '1px solid rgba(255, 255, 255, 0.16)'
                  : '1px solid rgba(15, 23, 42, 0.14)',
                borderRadius: '12px',
              }}
              className="hidden md:block !shadow-lg"
              nodeColor={(node) => {
                const payload = node.data as PortfolioFlowNode['data'] | undefined
                if (!payload) return '#64748b'
                if (payload.computed.depth === 0) return '#059669'
                if (!payload.computed.isChildrenSumValid) return '#f43f5e'
                if (payload.allocatedBRL > 0 || payload.computed.status === 'below') {
                  return '#10b981'
                }
                if (payload.computed.status === 'above') return '#f59e0b'
                return '#14b8a6'
              }}
            />
          )}
          </ReactFlow>
        </div>
      </div>
    </GraphActionsContext.Provider>
  )
}

export function AllocationGraphView(props: AllocationGraphViewProps) {
  return (
    <ReactFlowProvider>
      <AllocationGraphCanvas {...props} />
    </ReactFlowProvider>
  )
}
