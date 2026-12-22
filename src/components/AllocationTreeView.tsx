import {
  AlertCircle,
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react'
import { useState } from 'react'
import { MASK_DOTS, usePrivacy } from '../context/PrivacyContext'
import {
  formatBRL,
  formatPct,
  formatUnits,
  parseLocaleNumber,
} from '../engine/decimal'
import type { AssetNode, ComputedNode, PortfolioNode } from '../types/portfolio'
import { AllocationProgressBar } from './AllocationProgressBar'

interface AllocationTreeViewProps {
  root: ComputedNode
  usdBrlRate: number
  nodeAllocationsBRL?: Record<string, number>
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

interface InlineNumberEditorProps {
  value: number
  suffix?: string
  prefix?: string
  decimals?: number
  masked?: boolean
  className?: string
  title?: string
  onCommit: (nextVal: number) => void
}

function InlineNumberEditor({
  value,
  suffix = '',
  prefix = '',
  decimals = 2,
  masked = false,
  className = '',
  title,
  onCommit,
}: InlineNumberEditorProps) {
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
          if (e.key === 'Enter') commit()
          if (e.key === 'Escape') setEditing(false)
        }}
        autoFocus
        onClick={(e) => e.stopPropagation()}
        className="w-20 rounded border border-emerald-500 bg-[var(--bg-surface)] px-1.5 py-0.5 text-right font-mono text-xs font-semibold text-[var(--text-primary)] outline-none tabular-nums"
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
      title={title ?? 'Clique para editar diretamente'}
      className={`cursor-text rounded px-1 py-0.5 transition hover:bg-emerald-500/15 hover:text-emerald-600 dark:hover:text-emerald-300 tabular-nums ${className}`}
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

function MarketBadge({ asset }: { asset: AssetNode }) {
  const styles =
    asset.market === 'B3'
      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
      : asset.market === 'US'
        ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30'
        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'

  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-bold tracking-tight ${styles}`}
    >
      {asset.ticker}
    </span>
  )
}

export function AllocationTreeView({
  root,
  usdBrlRate,
  nodeAllocationsBRL = {},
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
}: AllocationTreeViewProps) {
  const { isPrivacyMode, maskBRL, maskUSD } = usePrivacy()

  const renderNode = (
    item: ComputedNode,
    parentName: string,
    ancestorsHaveMoreSiblings: boolean[],
    isLastSibling: boolean,
  ) => {
    const isRoot = item.depth === 0
    const isCategory = item.node.type === 'category'
    const asset = item.node.type === 'asset' ? item.node : null
    const isUsdAsset = asset?.currency === 'USD'
    const isCollapsed = isCategory && Boolean(item.node.collapsed)
    const simulatedAlloc = nodeAllocationsBRL[item.node.id] ?? 0
    const isFlashed = asset && flashedAssetIds?.has(asset.id)

    return (
      <div key={item.node.id}>
        <div
          className={`group grid grid-cols-12 items-center gap-x-3 gap-y-2 border-b border-[var(--border-subtle)] px-3 py-2.5 transition-colors hover:bg-[var(--bg-surface-hover)]/75 sm:px-4 lg:grid-cols-[minmax(250px,1fr)_146px_96px_94px_206px_158px] ${
            isRoot
              ? 'bg-[var(--bg-surface-elevated)] font-semibold'
              : isCategory
                ? 'bg-[var(--bg-surface)]'
                : 'bg-[var(--bg-surface)]/55'
          } ${isFlashed ? 'animate-confirm-flash' : ''}`}
        >
          {/* Column 1: Hierarchy Name, Tree Lines & Metadata */}
          <div className="col-span-12 flex min-w-0 items-center lg:col-span-1">
            {!isRoot && (
              <div className="flex shrink-0 items-stretch self-stretch">
                {ancestorsHaveMoreSiblings.map((hasMore, idx) => (
                  <div key={idx} className="relative w-5 shrink-0">
                    {hasMore && (
                      <span className="absolute top-[-12px] bottom-[-12px] left-2.5 w-px bg-[var(--tree-line)]" />
                    )}
                  </div>
                ))}
                <div className="relative w-6 shrink-0">
                  <span
                    className={`absolute left-2.5 w-px bg-[var(--tree-line)] ${
                      isLastSibling ? 'top-[-12px] h-[calc(50%+12px)]' : 'top-[-12px] bottom-[-12px]'
                    }`}
                  />
                  <span className="absolute top-1/2 left-2.5 h-px w-3 bg-[var(--tree-line)]" />
                </div>
              </div>
            )}

            {isCategory ? (
              <button
                type="button"
                onClick={() => onToggleCollapse(item.node.id)}
                aria-label={isCollapsed ? 'Expandir categoria' : 'Recolher categoria'}
                className="mr-1.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] transition hover:bg-slate-500/20 hover:text-[var(--text-primary)]"
              >
                {isCollapsed ? (
                  <ChevronRight className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </button>
            ) : (
              <span className="mr-1.5 w-1 shrink-0" />
            )}

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {isCategory ? (
                  <>
                    {isCollapsed ? (
                      <Folder className="h-4 w-4 shrink-0 text-emerald-600/85 dark:text-emerald-400/85" />
                    ) : (
                      <FolderOpen className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    )}
                    <span
                      className={`truncate text-sm ${
                        isRoot
                          ? 'font-display font-bold text-[var(--text-primary)]'
                          : 'font-semibold text-[var(--text-primary)]'
                      }`}
                    >
                      {item.node.name}
                    </span>
                  </>
                ) : (
                  asset && (
                    <>
                      <MarketBadge asset={asset} />
                      <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                        {asset.name}
                      </span>
                    </>
                  )
                )}

                {item.node.tag && (
                  <span className="hidden rounded bg-slate-500/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] sm:inline-block">
                    {item.node.tag}
                  </span>
                )}

                {simulatedAlloc > 0 && !isRoot && (
                  <span
                    title="Valor sugerido pelo Simulador de Novo Aporte para este ramo/ativo"
                    className="inline-flex items-center gap-0.5 rounded-md bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums"
                  >
                    <Sparkles className="h-2.5 w-2.5" />+{maskBRL(simulatedAlloc)}
                  </span>
                )}
              </div>

              {/* Sub-row: Asset Qty (masked in privacy mode) x Unit Price (ALWAYS visible) */}
              {asset ? (
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--text-muted)]">
                  <span className="inline-flex items-center gap-0.5">
                    <InlineNumberEditor
                      value={asset.quantity}
                      decimals={asset.allowFractional ? (asset.market === 'CRYPTO' ? 6 : 5) : 0}
                      masked={isPrivacyMode}
                      title="Clique para editar a quantidade de cotas/ações"
                      className="font-mono text-[11px] font-semibold text-[var(--text-secondary)]"
                      onCommit={(q) => onInlineAssetEdit(asset.id, { quantity: q })}
                    />
                    <span>{asset.allowFractional ? 'un.' : 'cotas'}</span>
                  </span>
                  <span>×</span>
                  <span className="inline-flex items-center gap-1">
                    <InlineNumberEditor
                      value={asset.currentPrice}
                      prefix={isUsdAsset ? 'US$ ' : 'R$ '}
                      decimals={asset.market === 'CRYPTO' && asset.currentPrice < 10 ? 4 : 2}
                      title="Clique para editar preço manualmente (fallback offline)"
                      className={`font-mono text-[11px] font-semibold ${
                        isUsdAsset
                          ? 'text-sky-600 dark:text-sky-300'
                          : 'text-[var(--text-secondary)]'
                      }`}
                      onCommit={(p) => onInlineAssetEdit(asset.id, { currentPrice: p })}
                    />
                    {isUsdAsset && (
                      <span className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                        ({formatBRL(asset.currentPrice * usdBrlRate)})
                      </span>
                    )}
                  </span>

                  {asset.priceError && (
                    <span
                      title={asset.priceError}
                      className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-600 dark:text-amber-300"
                    >
                      <AlertCircle className="h-3 w-3" />
                      <span>Preço offline</span>
                    </span>
                  )}
                </div>
              ) : (
                isCategory &&
                !item.isChildrenSumValid && (
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-600 dark:text-rose-300 tabular-nums">
                      <AlertCircle className="h-3 w-3" />
                      Soma dos filhos: {formatPct(item.childrenTargetSum)} (
                      {item.childrenTargetSum < 100
                        ? `faltam +${formatPct(100 - item.childrenTargetSum)}`
                        : `sobram ${formatPct(item.childrenTargetSum - 100)}`}
                      )
                    </span>
                    <button
                      type="button"
                      onClick={() => onNormalizeCategory(item.node.id)}
                      className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white transition hover:bg-rose-500"
                    >
                      <Wand2 className="h-2.5 w-2.5" />
                      Normalizar 100%
                    </button>
                  </div>
                )
              )}
            </div>
          </div>

          {/* Column 2: Financial Value (USD primary for USD assets, BRL primary for BRL & Categories) */}
          <div className="col-span-4 text-right lg:col-span-1">
            {isUsdAsset ? (
              <>
                <div className="font-mono text-sm font-bold text-sky-600 dark:text-sky-300 tabular-nums">
                  {maskUSD(item.valueOriginal)}
                </div>
                <div className="font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                  {maskBRL(item.valueBRL)}
                </div>
              </>
            ) : (
              <>
                <div className="font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                  {maskBRL(item.valueBRL)}
                </div>
                {isCategory && item.isUsdDominant ? (
                  <div className="font-mono text-[11px] text-sky-600 dark:text-sky-300 tabular-nums">
                    {maskUSD(item.valueUSD)}
                  </div>
                ) : (
                  isCategory && (
                    <div className="text-[10px] text-[var(--text-muted)] tabular-nums">
                      {item.children.length}{' '}
                      {item.children.length === 1 ? 'item' : 'itens'}
                    </div>
                  )
                )}
              </>
            )}
          </div>

          {/* Column 3: Target Local / Global */}
          <div className="col-span-4 text-right lg:col-span-1">
            {isRoot ? (
              <span className="font-mono text-xs font-semibold text-[var(--text-primary)] tabular-nums">
                100,00%
              </span>
            ) : (
              <div>
                <InlineNumberEditor
                  value={item.targetPctLocal}
                  suffix="%"
                  decimals={2}
                  title="Meta no grupo pai (clique para editar)"
                  className="font-mono text-xs font-semibold text-[var(--text-primary)]"
                  onCommit={(val) => onInlineTargetChange(item.node.id, val)}
                />
                <div
                  className="cursor-help font-mono text-[10px] text-[var(--text-secondary)] tabular-nums"
                  title="Peso efetivo sobre 100% do patrimônio total"
                >
                  Global: {formatPct(item.targetPctGlobal)}
                </div>
              </div>
            )}
          </div>

          {/* Column 4: Actual Local / Global */}
          <div className="col-span-4 text-right lg:col-span-1">
            <div className="font-mono text-xs font-semibold text-[var(--text-primary)] tabular-nums">
              {formatPct(item.actualPctLocal)}
            </div>
            <div
              className="cursor-help font-mono text-[10px] text-[var(--text-secondary)] tabular-nums"
              title="Peso efetivo sobre 100% do patrimônio total"
            >
              Global: {formatPct(item.actualPctGlobal)}
            </div>
          </div>

          {/* Column 5: Progress & Intuitive Monetary Gap (no p.p.) */}
          <div className="col-span-7 lg:col-span-1">
            {isRoot ? (
              <div className="flex items-center justify-end gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                <span>
                  {item.isChildrenSumValid ? 'Raiz 100% válida' : 'Revisar metas'}
                </span>
              </div>
            ) : (
              <AllocationProgressBar
                actualPct={item.actualPctLocal}
                targetPct={item.targetPctLocal}
                diffValueBRL={item.diffLocalValueBRL}
                diffValueUSD={item.diffLocalValueUSD}
                preferUSD={Boolean(isUsdAsset)}
                status={item.status}
                allocatedBRL={simulatedAlloc}
              />
            )}
          </div>

          {/* Column 6: Contextual CRUD + Quick Trade Actions */}
          <div className="col-span-5 flex items-center justify-end gap-0.5 lg:col-span-1">
            {isCategory ? (
              <>
                <button
                  type="button"
                  onClick={() => onAddAsset(item.node.id, item.node.name)}
                  title={`Adicionar Ativo em ${item.node.name}`}
                  className="rounded-md p-1.5 text-[var(--text-secondary)] transition hover:bg-emerald-500/15 hover:text-emerald-600 dark:hover:text-emerald-300"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onAddCategory(item.node.id, item.node.name)}
                  title={`Adicionar Subcategoria em ${item.node.name}`}
                  className="rounded-md p-1.5 text-[var(--text-secondary)] transition hover:bg-emerald-500/15 hover:text-emerald-600 dark:hover:text-emerald-300"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                </button>
              </>
            ) : (
              asset && (
                <button
                  type="button"
                  onClick={() => onTradeAsset(asset, item.parentId ?? 'root', parentName)}
                  title={`Movimentar (+/-) Compra ou Venda de ${asset.ticker}`}
                  className="rounded-md p-1.5 text-emerald-600 transition hover:bg-emerald-500/15 dark:text-emerald-400"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                </button>
              )
            )}

            <button
              type="button"
              onClick={() =>
                onEditNode(item.node, item.parentId ?? 'root', parentName)
              }
              title={`Editar ${item.node.name}`}
              className="rounded-md p-1.5 text-[var(--text-secondary)] transition hover:bg-slate-500/20 hover:text-[var(--text-primary)]"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>

            {!isRoot && (
              <>
                <button
                  type="button"
                  onClick={() => onMoveNode(item.node)}
                  title={`Mover ${item.node.name} para outra categoria`}
                  className="rounded-md p-1.5 text-[var(--text-secondary)] transition hover:bg-slate-500/20 hover:text-[var(--text-primary)]"
                >
                  <FolderInput className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteNode(item.node)}
                  title={`Excluir ${item.node.name}`}
                  className="rounded-md p-1.5 text-[var(--text-secondary)] transition hover:bg-rose-500/15 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {isCategory && !isCollapsed && item.children.length > 0 && (
          <div>
            {item.children.map((child, idx) => {
              const childIsLast = idx === item.children.length - 1
              const nextAncestors = isRoot
                ? []
                : [...ancestorsHaveMoreSiblings, !isLastSibling]
              return renderNode(child, item.node.name, nextAncestors, childIsLast)
            })}
          </div>
        )}

        {isCategory && !isCollapsed && item.children.length === 0 && (
          <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/40 px-10 py-3 text-xs text-[var(--text-secondary)]">
            <span>Categoria vazia. </span>
            <button
              type="button"
              onClick={() => onAddAsset(item.node.id, item.node.name)}
              className="font-semibold text-emerald-600 hover:underline dark:text-emerald-400"
            >
              + Adicionar ativo
            </button>
            <span> ou </span>
            <button
              type="button"
              onClick={() => onAddCategory(item.node.id, item.node.name)}
              className="font-semibold text-emerald-600 hover:underline dark:text-emerald-400"
            >
              + criar subcategoria
            </button>
            <span>.</span>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="surface-panel overflow-hidden rounded-xl">
      <div className="hidden items-center gap-x-3 border-b border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] lg:grid lg:grid-cols-[minmax(250px,1fr)_146px_96px_94px_206px_158px]">
        <div>Estrutura Hierárquica / Ativo</div>
        <div className="text-right">Patrimônio</div>
        <div className="text-right">Alvo %</div>
        <div className="text-right">Atual %</div>
        <div>Status &amp; Diferença</div>
        <div className="text-right">Ações</div>
      </div>

      <div role="tree" aria-label="Lista Hierárquica de Macroalocação">
        {renderNode(root, root.node.name, [], true)}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-surface-elevated)]/65 px-4 py-2 text-[11px] text-[var(--text-secondary)]">
        <span>
          Dica: clique em <strong>Alvo %</strong>, <strong>quantidade</strong> ou <strong>preço</strong> para editar inline, ou use <strong>⇄</strong> para registrar compra/venda.
        </span>
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-emerald-500" /> Abaixo (aportar)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-teal-500" /> Na meta
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-amber-500" /> Acima do alvo
          </span>
        </div>
      </div>
    </div>
  )
}

export { formatUnits }
