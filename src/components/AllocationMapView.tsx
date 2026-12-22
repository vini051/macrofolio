import {
  AlertCircle,
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  FolderInput,
  FolderPlus,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react'
import { usePrivacy } from '../context/PrivacyContext'
import { formatBRL, formatPct, formatUSD } from '../engine/decimal'
import type { AssetNode, ComputedNode, PortfolioNode } from '../types/portfolio'
import { AllocationProgressBar } from './AllocationProgressBar'

interface AllocationMapViewProps {
  root: ComputedNode
  usdBrlRate: number
  nodeAllocationsBRL?: Record<string, number>
  onToggleCollapse: (nodeId: string) => void
  onNormalizeCategory: (categoryId: string) => void
  onAddCategory: (parentId: string, parentName: string) => void
  onAddAsset: (parentId: string, parentName: string) => void
  onEditNode: (node: PortfolioNode, parentId: string, parentName: string) => void
  onTradeAsset: (asset: AssetNode, parentId: string, parentName: string) => void
  onMoveNode: (node: PortfolioNode) => void
  onDeleteNode: (node: PortfolioNode) => void
}

export function AllocationMapView({
  root,
  usdBrlRate,
  nodeAllocationsBRL = {},
  onToggleCollapse,
  onNormalizeCategory,
  onAddCategory,
  onAddAsset,
  onEditNode,
  onTradeAsset,
  onMoveNode,
  onDeleteNode,
}: AllocationMapViewProps) {
  const { maskBRL, maskUSD, maskUnits } = usePrivacy()

  const renderAssetTile = (item: ComputedNode, parentName: string) => {
    const asset = item.node as AssetNode
    const isUsd = asset.currency === 'USD'
    const simulatedAlloc = nodeAllocationsBRL[asset.id] ?? 0

    return (
      <div
        key={asset.id}
        className="flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 transition hover:border-[var(--border-strong)]"
      >
        <div>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span
                  className={`rounded-md px-1.5 py-0.5 font-mono text-xs font-bold ${
                    asset.market === 'B3'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : asset.market === 'US'
                        ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {asset.ticker}
                </span>
                {asset.tag && (
                  <span className="truncate text-[10px] text-[var(--text-secondary)]">
                    {asset.tag}
                  </span>
                )}
              </div>
              <p className="mt-1 truncate text-xs font-semibold text-[var(--text-primary)]">
                {asset.name}
              </p>
            </div>

            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => onTradeAsset(asset, item.parentId ?? 'root', parentName)}
                title="Movimentar (+/-) Compra ou Venda"
                className="rounded p-1 text-emerald-600 hover:bg-emerald-500/15 dark:text-emerald-400"
              >
                <ArrowLeftRight className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => onEditNode(asset, item.parentId ?? 'root', parentName)}
                title="Editar ativo"
                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <Pencil className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => onMoveNode(asset)}
                title="Mover ativo"
                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <FolderInput className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => onDeleteNode(asset)}
                title="Excluir ativo"
                className="rounded p-1 text-[var(--text-secondary)] hover:bg-rose-500/15 hover:text-rose-400"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div>
              {isUsd ? (
                <>
                  <div className="font-mono text-sm font-bold text-sky-600 dark:text-sky-300 tabular-nums">
                    {maskUSD(item.valueOriginal)}
                  </div>
                  <div className="font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                    {maskBRL(item.valueBRL)}
                  </div>
                </>
              ) : (
                <div className="font-mono text-sm font-bold text-[var(--text-primary)] tabular-nums">
                  {maskBRL(item.valueBRL)}
                </div>
              )}
              <div className="mt-0.5 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                {maskUnits(asset.quantity, asset.allowFractional, asset.market)} ×{' '}
                {isUsd
                  ? `${formatUSD(asset.currentPrice)} (${formatBRL(
                      asset.currentPrice * usdBrlRate,
                    )})`
                  : formatBRL(asset.currentPrice)}
              </div>
            </div>

            <div className="text-right font-mono text-[11px] tabular-nums">
              <div className="font-semibold text-[var(--text-primary)]">
                {formatPct(item.actualPctLocal, 1)}{' '}
                <span className="font-normal text-[var(--text-muted)]">
                  de {formatPct(item.targetPctLocal, 1)}
                </span>
              </div>
              <div
                className="cursor-help text-[10px] text-[var(--text-secondary)]"
                title="Peso efetivo sobre 100% do patrimônio total"
              >
                Global: {formatPct(item.actualPctGlobal, 1)} / {formatPct(item.targetPctGlobal, 1)}
              </div>
            </div>
          </div>
        </div>

        <div className="mt-3 space-y-2">
          <AllocationProgressBar
            actualPct={item.actualPctLocal}
            targetPct={item.targetPctLocal}
            diffValueBRL={item.diffLocalValueBRL}
            diffValueUSD={item.diffLocalValueUSD}
            preferUSD={isUsd}
            status={item.status}
            allocatedBRL={simulatedAlloc}
            compact
          />
          {simulatedAlloc > 0 && (
            <div className="flex items-center justify-between rounded-md bg-emerald-500/15 px-2 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Sparkles className="h-3 w-3" />
                Aporte sugerido
              </span>
              <span className="font-mono">+{maskBRL(simulatedAlloc)}</span>
            </div>
          )}
        </div>
      </div>
    )
  }

  const renderCategoryContainer = (item: ComputedNode, parentName: string) => {
    const isCollapsed = item.node.type === 'category' && Boolean(item.node.collapsed)
    const simulatedAlloc = nodeAllocationsBRL[item.node.id] ?? 0
    const childCategories = item.children.filter((c) => c.node.type === 'category')
    const childAssets = item.children.filter((c) => c.node.type === 'asset')

    return (
      <div
        key={item.node.id}
        className={`rounded-2xl border border-[var(--border-subtle)] p-4 ${
          item.depth === 1 ? 'surface-panel' : 'bg-[var(--bg-surface-elevated)]/75'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onToggleCollapse(item.node.id)}
                className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
              >
                {isCollapsed ? (
                  <ChevronRight className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </button>
              <h3 className="font-display text-sm font-bold text-[var(--text-primary)]">
                {item.node.name}
              </h3>
              {item.node.tag && (
                <span className="rounded bg-slate-500/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                  {item.node.tag}
                </span>
              )}
              {simulatedAlloc > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                  <Sparkles className="h-2.5 w-2.5" />+{maskBRL(simulatedAlloc)}
                </span>
              )}
            </div>

            {!item.isChildrenSumValid && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-600 dark:text-rose-300 tabular-nums">
                  <AlertCircle className="h-3 w-3" />
                  Soma dos filhos: {formatPct(item.childrenTargetSum)}
                </span>
                <button
                  type="button"
                  onClick={() => onNormalizeCategory(item.node.id)}
                  className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-500"
                >
                  <Wand2 className="h-2.5 w-2.5" />
                  Normalizar 100%
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className="font-mono text-sm font-bold text-[var(--text-primary)] tabular-nums">
                {maskBRL(item.valueBRL)}
                {item.isUsdDominant && (
                  <span className="ml-1.5 text-xs font-semibold text-sky-600 dark:text-sky-300">
                    ({maskUSD(item.valueUSD)})
                  </span>
                )}
              </div>
              <div className="font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                Atual {formatPct(item.actualPctLocal, 1)} de {formatPct(item.targetPctLocal, 1)} •{' '}
                <span
                  className="cursor-help"
                  title="Peso efetivo sobre 100% do patrimônio total"
                >
                  Global: {formatPct(item.actualPctGlobal, 1)} / {formatPct(item.targetPctGlobal, 1)}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => onAddAsset(item.node.id, item.node.name)}
                title="Adicionar ativo"
                className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-emerald-500/15 hover:text-emerald-600 dark:hover:text-emerald-300"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onAddCategory(item.node.id, item.node.name)}
                title="Adicionar subcategoria"
                className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-emerald-500/15 hover:text-emerald-600 dark:hover:text-emerald-300"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onEditNode(item.node, item.parentId ?? 'root', parentName)}
                title="Editar categoria"
                className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onMoveNode(item.node)}
                title="Mover categoria"
                className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <FolderInput className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onDeleteNode(item.node)}
                title="Excluir categoria"
                className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-rose-500/15 hover:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        <div className="mt-3">
          <AllocationProgressBar
            actualPct={item.actualPctLocal}
            targetPct={item.targetPctLocal}
            diffValueBRL={item.diffLocalValueBRL}
            diffValueUSD={item.diffLocalValueUSD}
            preferUSD={item.isUsdDominant}
            status={item.status}
            allocatedBRL={simulatedAlloc}
          />
        </div>

        {!isCollapsed && (
          <div className="mt-4 space-y-3">
            {childCategories.length > 0 && (
              <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                {childCategories.map((sub) => renderCategoryContainer(sub, item.node.name))}
              </div>
            )}

            {childAssets.length > 0 && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {childAssets.map((leaf) => renderAssetTile(leaf, item.node.name))}
              </div>
            )}

            {item.children.length === 0 && (
              <div className="rounded-xl border border-dashed border-[var(--border-strong)] p-4 text-center text-xs text-[var(--text-secondary)]">
                Categoria vazia — adicione ativos ou subcategorias acima.
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  const macroColors = [
    'bg-emerald-500',
    'bg-sky-500',
    'bg-amber-500',
    'bg-teal-500',
    'bg-slate-400',
  ]

  return (
    <div className="space-y-4">
      {root.children.length > 0 && (
        <div className="surface-panel rounded-xl p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[var(--text-primary)]">
              Distribuição Macro Atual vs Alvo
            </span>
            <div className="flex flex-wrap items-center gap-3">
              {root.children.map((child, idx) => (
                <span key={child.node.id} className="inline-flex items-center gap-1.5 tabular-nums">
                  <span
                    className={`h-2.5 w-2.5 rounded-xs ${
                      macroColors[idx % macroColors.length]
                    }`}
                  />
                  <span className="font-medium text-[var(--text-primary)]">
                    {child.node.name}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                    {formatPct(child.actualPctGlobal, 1)} (alvo {formatPct(child.targetPctGlobal, 1)})
                  </span>
                </span>
              ))}
            </div>
          </div>

          <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            {root.children.map((child, idx) => (
              <div
                key={child.node.id}
                style={{ width: `${Math.max(0, child.actualPctGlobal)}%` }}
                title={`${child.node.name}: ${formatPct(child.actualPctGlobal)} (${maskBRL(
                  child.valueBRL,
                )})`}
                className={`h-full transition-all duration-300 ${
                  macroColors[idx % macroColors.length]
                }`}
              />
            ))}
          </div>
        </div>
      )}

      {root.children.length === 0 ? (
        <div className="surface-panel rounded-2xl p-10 text-center">
          <p className="text-sm font-medium text-[var(--text-secondary)]">
            Sua carteira está vazia. Comece adicionando categorias macro (ex.: Brasil, Exterior, Cripto).
          </p>
          <button
            type="button"
            onClick={() => onAddCategory('root', root.node.name)}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
          >
            <FolderPlus className="h-4 w-4" />
            Criar Primeira Categoria
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {root.children.map((child) =>
            child.node.type === 'category'
              ? renderCategoryContainer(child, root.node.name)
              : renderAssetTile(child, root.node.name),
          )}
        </div>
      )}
    </div>
  )
}
