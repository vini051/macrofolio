import { ArrowDownLeft, ArrowUpRight, Info, Pencil, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import {
  Decimal,
  d,
  formatBRL,
  formatUSD,
  formatUnits,
  parseLocaleNumber,
} from '../engine/decimal'
import { getFractionalPrecision } from '../engine/rebalanceEngine'
import { collectAllCategories, generateNodeId } from '../engine/treeEngine'
import type {
  AssetMarket,
  AssetNode,
  CategoryNode,
  CurrencyCode,
  PortfolioNode,
} from '../types/portfolio'

export type NodeModalState =
  | { open: false }
  | {
      open: true
      mode: 'add_category' | 'add_asset' | 'edit' | 'trade'
      parentId: string
      parentName: string
      node?: PortfolioNode
    }

interface NodeModalProps {
  state: NodeModalState
  root: CategoryNode
  usdBrlRate: number
  onClose: () => void
  onSubmitCategory: (payload: {
    mode: 'add' | 'edit'
    parentId: string
    nodeId?: string
    name: string
    tag: string
    targetPctLocal: number
  }) => void
  onSubmitAsset: (payload: {
    mode: 'add' | 'edit'
    parentId: string
    nodeId?: string
    asset: Omit<AssetNode, 'id' | 'type'>
  }) => void
  onSubmitTrade: (payload: {
    assetId: string
    direction: 'buy' | 'sell'
    deltaQuantity: number
    newQuantity: number
    tradePrice?: number
  }) => void
}

function inferDefaultsFromPath(path: string[]): {
  market: AssetMarket
  currency: CurrencyCode
  allowFractional: boolean
} {
  const joined = path.join(' ').toLowerCase()
  if (joined.includes('cripto') || joined.includes('crypto')) {
    return { market: 'CRYPTO', currency: 'USD', allowFractional: true }
  }
  if (
    joined.includes('exterior') ||
    joined.includes('eua') ||
    joined.includes('irlanda') ||
    joined.includes('usd')
  ) {
    return { market: 'US', currency: 'USD', allowFractional: true }
  }
  return { market: 'B3', currency: 'BRL', allowFractional: false }
}

export function NodeModal({
  state,
  root,
  usdBrlRate,
  onClose,
  onSubmitCategory,
  onSubmitAsset,
  onSubmitTrade,
}: NodeModalProps) {
  const isCategory =
    state.open &&
    (state.mode === 'add_category' ||
      (state.mode === 'edit' && state.node?.type === 'category'))

  const existingAsset =
    state.open && state.node?.type === 'asset' ? (state.node as AssetNode) : null

  const isEditingRoot = state.open && state.mode === 'edit' && state.node?.id === 'root'

  const allCategories = useMemo(() => collectAllCategories(root), [root])

  const [selectedParentId, setSelectedParentId] = useState<string>('root')
  const [assetTab, setAssetTab] = useState<'trade' | 'edit'>('edit')
  const [tradeDirection, setTradeDirection] = useState<'buy' | 'sell'>('buy')
  const [tradeQtyRaw, setTradeQtyRaw] = useState('')
  const [tradePriceRaw, setTradePriceRaw] = useState('')

  const [name, setName] = useState('')
  const [tag, setTag] = useState('')
  const [targetPct, setTargetPct] = useState('10')
  const [ticker, setTicker] = useState('')
  const [apiTicker, setApiTicker] = useState('')
  const [market, setMarket] = useState<AssetMarket>('B3')
  const [currency, setCurrency] = useState<CurrencyCode>('BRL')
  const [quantity, setQuantity] = useState('0')
  const [currentPrice, setCurrentPrice] = useState('0')
  const [allowFractional, setAllowFractional] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!state.open) return
    setError(null)
    setSelectedParentId(state.parentId)

    if ((state.mode === 'edit' || state.mode === 'trade') && state.node) {
      setName(state.node.name)
      setTag(state.node.tag ?? '')
      setTargetPct(String(state.node.targetPctLocal).replace('.', ','))
      if (state.node.type === 'asset') {
        setTicker(state.node.ticker)
        setApiTicker(state.node.apiTicker ?? '')
        setMarket(state.node.market)
        setCurrency(state.node.currency)
        setQuantity(String(state.node.quantity).replace('.', ','))
        setCurrentPrice(String(state.node.currentPrice).replace('.', ','))
        setAllowFractional(state.node.allowFractional)
        setAssetTab(state.mode === 'trade' ? 'trade' : 'edit')
        setTradeDirection('buy')
        setTradeQtyRaw('')
        setTradePriceRaw(String(state.node.currentPrice).replace('.', ','))
      }
    } else {
      const catEntry = allCategories.find((c) => c.id === state.parentId)
      const inferred = inferDefaultsFromPath(catEntry?.path ?? [])
      setAssetTab('edit')
      setName('')
      setTag('')
      setTargetPct(state.mode === 'add_category' ? '25' : '10')
      setTicker('')
      setApiTicker('')
      setMarket(inferred.market)
      setCurrency(inferred.currency)
      setAllowFractional(inferred.allowFractional)
      setQuantity('0')
      setCurrentPrice('10,00')
    }
  }, [state, allCategories])

  useEffect(() => {
    if (!state.open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state.open, onClose])

  if (!state.open) return null

  const handleParentSelectChange = (nextParentId: string) => {
    setSelectedParentId(nextParentId)
    if (state.mode === 'add_asset') {
      const catEntry = allCategories.find((c) => c.id === nextParentId)
      if (catEntry) {
        const inferred = inferDefaultsFromPath(catEntry.path)
        setMarket(inferred.market)
        setCurrency(inferred.currency)
        setAllowFractional(inferred.allowFractional)
      }
    }
  }

  const handleMarketChange = (nextMarket: AssetMarket) => {
    setMarket(nextMarket)
    if (nextMarket === 'B3') {
      setCurrency('BRL')
      setAllowFractional(false)
    } else {
      setCurrency('USD')
      setAllowFractional(true)
    }
  }

  const parsedTradeQty = parseLocaleNumber(tradeQtyRaw)
  const parsedTradePrice = parseLocaleNumber(tradePriceRaw)
  const tradePrec = existingAsset ? getFractionalPrecision(existingAsset) : 0
  const currentPosDec = existingAsset ? d(existingAsset.quantity) : new Decimal(0)
  const deltaDec = d(parsedTradeQty).toDecimalPlaces(
    tradePrec,
    existingAsset?.allowFractional ? Decimal.ROUND_HALF_UP : Decimal.ROUND_FLOOR,
  )
  const nextPosDec =
    tradeDirection === 'buy'
      ? currentPosDec.plus(deltaDec)
      : currentPosDec.minus(deltaDec)
  const tradeValueOriginal = deltaDec
    .times(d(parsedTradePrice > 0 ? parsedTradePrice : existingAsset?.currentPrice ?? 0))
    .toDecimalPlaces(2)
    .toNumber()
  const tradeValueBRL =
    existingAsset?.currency === 'USD'
      ? d(tradeValueOriginal).times(d(usdBrlRate)).toDecimalPlaces(2).toNumber()
      : tradeValueOriginal

  const handleTradeSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!existingAsset) return
    if (deltaDec.lte(0)) {
      setError('Informe uma quantidade movimentada maior que zero.')
      return
    }
    if (!existingAsset.allowFractional && !Number.isInteger(parsedTradeQty)) {
      setError('Este ativo utiliza cotas inteiras. Informe um número inteiro.')
      return
    }
    if (nextPosDec.lt(0)) {
      setError(
        `Venda excede a posição atual (${formatUnits(
          existingAsset.quantity,
          existingAsset.allowFractional,
          existingAsset.market,
        )}).`,
      )
      return
    }

    onSubmitTrade({
      assetId: existingAsset.id,
      direction: tradeDirection,
      deltaQuantity: deltaDec.toNumber(),
      newQuantity: nextPosDec.toDecimalPlaces(tradePrec).toNumber(),
      tradePrice: parsedTradePrice > 0 ? parsedTradePrice : undefined,
    })
    onClose()
  }

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const cleanName = name.trim()
    const parsedTarget = isEditingRoot ? 100 : parseLocaleNumber(targetPct)

    if (!cleanName) {
      setError('Informe um nome.')
      return
    }
    if (!isEditingRoot && (parsedTarget < 0 || parsedTarget > 100)) {
      setError('A porcentagem alvo deve estar entre 0% e 100%.')
      return
    }

    if (isCategory) {
      onSubmitCategory({
        mode: state.mode === 'edit' ? 'edit' : 'add',
        parentId: selectedParentId,
        nodeId: state.node?.id,
        name: cleanName,
        tag: tag.trim(),
        targetPctLocal: parsedTarget,
      })
      onClose()
      return
    }

    const cleanTicker = ticker.trim().toUpperCase()
    const cleanApiTicker = apiTicker.trim().toUpperCase() || undefined
    if (!cleanTicker) {
      setError('Informe o ticker de exibição (ex.: VWRA, SMH, ITUB3).')
      return
    }
    const parsedQty = parseLocaleNumber(quantity)
    const parsedPrice = parseLocaleNumber(currentPrice)
    if (parsedQty < 0) {
      setError('A quantidade não pode ser negativa.')
      return
    }
    if (parsedPrice < 0) {
      setError('O preço unitário não pode ser negativo.')
      return
    }

    const priceChanged = existingAsset
      ? Math.abs(existingAsset.currentPrice - parsedPrice) > 0.0001
      : true

    onSubmitAsset({
      mode: existingAsset ? 'edit' : 'add',
      parentId: selectedParentId,
      nodeId: state.node?.id,
      asset: {
        ticker: cleanTicker,
        apiTicker: cleanApiTicker,
        name: cleanName,
        tag: tag.trim() || undefined,
        market,
        currency,
        quantity: parsedQty,
        currentPrice: parsedPrice,
        allowFractional,
        targetPctLocal: parsedTarget,
        priceSource: priceChanged ? 'manual' : existingAsset?.priceSource ?? 'manual',
        priceUpdatedAt: priceChanged
          ? new Date().toISOString()
          : existingAsset?.priceUpdatedAt ?? new Date().toISOString(),
        priceError: priceChanged ? undefined : existingAsset?.priceError,
      },
    })
    onClose()
  }

  const title =
    state.mode === 'add_category'
      ? `Nova Categoria em "${state.parentName}"`
      : state.mode === 'add_asset'
        ? 'Adicionar Novo Ativo'
        : isCategory
          ? `Editar Categoria "${state.node?.name}"`
          : `${existingAsset?.ticker} — ${existingAsset?.name}`

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="surface-panel max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-[var(--text-primary)]">{title}</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {isCategory
                ? 'Agrupe ativos ou subcategorias em qualquer profundidade.'
                : existingAsset
                  ? 'Registre uma movimentação rápida (+/-) ou edite os dados cadastrais.'
                  : 'Escolha o grupo pai e informe os dados do ativo para consolidação automática.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {existingAsset && (
          <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-1">
            <button
              id="modal-tab-trade"
              type="button"
              onClick={() => {
                setAssetTab('trade')
                setError(null)
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
                assetTab === 'trade'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <ArrowDownLeft className="h-3.5 w-3.5" />
              <span>Registrar Compra / Venda</span>
            </button>
            <button
              id="modal-tab-edit"
              type="button"
              onClick={() => {
                setAssetTab('edit')
                setError(null)
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
                assetTab === 'edit'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Editar Cadastro</span>
            </button>
          </div>
        )}

        {existingAsset && assetTab === 'trade' ? (
          <form onSubmit={handleTradeSubmit} className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <button
                id="btn-trade-buy"
                type="button"
                onClick={() => {
                  setTradeDirection('buy')
                  setError(null)
                }}
                className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-bold transition ${
                  tradeDirection === 'buy'
                    ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                }`}
              >
                <ArrowDownLeft className="h-4 w-4" />
                <span>Compra (+)</span>
              </button>
              <button
                id="btn-trade-sell"
                type="button"
                onClick={() => {
                  setTradeDirection('sell')
                  setError(null)
                }}
                className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-bold transition ${
                  tradeDirection === 'sell'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                }`}
              >
                <ArrowUpRight className="h-4 w-4" />
                <span>Venda (-)</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                  Quantidade movimentada ({existingAsset.allowFractional ? 'un.' : 'cotas'}) *
                </label>
                <input
                  id="modal-trade-qty"
                  type="text"
                  inputMode="decimal"
                  placeholder={existingAsset.allowFractional ? 'Ex.: 0,25' : 'Ex.: 5'}
                  value={tradeQtyRaw}
                  onChange={(e) => setTradeQtyRaw(e.target.value)}
                  autoFocus
                  required
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 font-mono text-sm font-semibold text-[var(--text-primary)] outline-none focus:border-emerald-500 tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                  Preço unitário ({existingAsset.currency === 'USD' ? 'US$' : 'R$'})
                </label>
                <input
                  id="modal-trade-price"
                  type="text"
                  inputMode="decimal"
                  value={tradePriceRaw}
                  onChange={(e) => setTradePriceRaw(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 font-mono text-sm text-[var(--text-primary)] outline-none focus:border-emerald-500 tabular-nums"
                />
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Prévia Automática da Posição
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-sm tabular-nums">
                <div>
                  <span className="text-[var(--text-secondary)]">Posição atual: </span>
                  <strong className="text-[var(--text-primary)]">
                    {formatUnits(
                      existingAsset.quantity,
                      existingAsset.allowFractional,
                      existingAsset.market,
                    )}
                  </strong>
                  <span className="mx-2 text-emerald-500">→</span>
                  <span className="text-[var(--text-secondary)]">Nova posição: </span>
                  <strong
                    id="modal-trade-preview-next"
                    className={
                      nextPosDec.lt(0)
                        ? 'text-rose-500'
                        : tradeDirection === 'buy'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                    }
                  >
                    {nextPosDec.lt(0)
                      ? 'Inválida (< 0)'
                      : formatUnits(
                          nextPosDec.toNumber(),
                          existingAsset.allowFractional,
                          existingAsset.market,
                        )}
                  </strong>
                </div>
              </div>
              {deltaDec.gt(0) && (
                <div className="mt-1.5 font-mono text-xs text-[var(--text-secondary)] tabular-nums">
                  Volume estimado:{' '}
                  <strong className="text-[var(--text-primary)]">
                    {existingAsset.currency === 'USD'
                      ? `${formatUSD(tradeValueOriginal)} (${formatBRL(tradeValueBRL)})`
                      : formatBRL(tradeValueBRL)}
                  </strong>
                </div>
              )}
            </div>

            {error && (
              <p className="rounded-lg bg-rose-500/15 px-3 py-2 text-xs font-medium text-rose-500 dark:text-rose-300">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-[var(--border-strong)] px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
              >
                Cancelar
              </button>
              <button
                id="btn-modal-confirm-trade"
                type="submit"
                className={`rounded-lg px-4 py-2 text-xs font-semibold text-white transition ${
                  tradeDirection === 'buy'
                    ? 'bg-emerald-600 hover:bg-emerald-500'
                    : 'bg-amber-600 hover:bg-amber-500'
                }`}
              >
                {tradeDirection === 'buy' ? 'Confirmar Compra (+)' : 'Confirmar Venda (-)'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleEditSubmit} className="space-y-3.5">
            {/* Hierarchical Parent Group Selector when adding a new Asset or Category */}
            {(state.mode === 'add_asset' || state.mode === 'add_category') && (
              <div>
                <label
                  htmlFor="modal-parent-category"
                  className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]"
                >
                  Grupo / Ramo Pai *
                </label>
                <select
                  id="modal-parent-category"
                  value={selectedParentId}
                  onChange={(e) => handleParentSelectChange(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm font-medium text-[var(--text-primary)] outline-none focus:border-emerald-500"
                >
                  {allCategories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.path.length > 1 ? cat.path.slice(1).join(' › ') : cat.path[0]}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!isCategory && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                      Ticker de Exibição *
                    </label>
                    <input
                      id="modal-asset-ticker"
                      type="text"
                      value={ticker}
                      onChange={(e) => setTicker(e.target.value.toUpperCase())}
                      placeholder="Ex.: VWRA, SMH, ITUB3"
                      required
                      autoFocus={!existingAsset}
                      className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 font-mono text-sm font-semibold uppercase text-[var(--text-primary)] outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                      Ticker da API / Bolsa (opcional)
                    </label>
                    <input
                      id="modal-asset-api-ticker"
                      type="text"
                      value={apiTicker}
                      onChange={(e) => setApiTicker(e.target.value.toUpperCase())}
                      placeholder="Ex.: VWRA.L, SMH, ITUB3.SA"
                      className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 font-mono text-sm uppercase text-[var(--text-primary)] outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/70 px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-500" />
                  <span>
                    <strong>Dica Yahoo Finance:</strong> sem sufixo p/ EUA (NASDAQ/NYSE, ex.:{' '}
                    <code className="font-mono">SMH</code>),{' '}
                    <code className="font-mono">.L</code> p/ Londres/LSE (ex.:{' '}
                    <code className="font-mono">VWRA.L</code>,{' '}
                    <code className="font-mono">SMH.L</code>) e{' '}
                    <code className="font-mono">.SA</code> p/ B3. Se ficar em branco, inferimos automaticamente.
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                      Mercado / Bolsa
                    </label>
                    <select
                      id="modal-asset-market"
                      value={market}
                      onChange={(e) => handleMarketChange(e.target.value as AssetMarket)}
                      className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-emerald-500"
                    >
                      <option value="B3">B3 (Brasil)</option>
                      <option value="US">Exterior (EUA / Irlanda / LSE)</option>
                      <option value="CRYPTO">Cripto</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                      Moeda
                    </label>
                    <select
                      id="modal-asset-currency"
                      value={currency}
                      onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                      className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-emerald-500"
                    >
                      <option value="BRL">BRL (R$)</option>
                      <option value="USD">USD (US$)</option>
                    </select>
                  </div>
                </div>
              </>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  {isCategory ? 'Nome da Categoria *' : 'Nome do Ativo *'}
                </label>
                <input
                  id="modal-node-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={isCategory ? 'Ex.: Small Caps' : 'Ex.: Vanguard FTSE All-World'}
                  required
                  autoFocus={isCategory}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Setor / Tag
                </label>
                <input
                  id="modal-node-tag"
                  type="text"
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                  placeholder={isCategory ? 'Ex.: Crescimento' : 'Ex.: ETF Global'}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            {!isCategory && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    Quantidade Inicial ({allowFractional ? 'Fracionária' : 'Cotas Inteiras'})
                  </label>
                  <input
                    id="modal-asset-qty"
                    type="text"
                    inputMode="decimal"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 font-mono text-sm text-[var(--text-primary)] outline-none focus:border-emerald-500 tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    Preço Atual ({currency === 'USD' ? 'US$' : 'R$'})
                  </label>
                  <input
                    id="modal-asset-price"
                    type="text"
                    inputMode="decimal"
                    value={currentPrice}
                    onChange={(e) => setCurrentPrice(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 font-mono text-sm text-[var(--text-primary)] outline-none focus:border-emerald-500 tabular-nums"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-2">
              {!isEditingRoot && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    Porcentagem Alvo no Grupo (%)
                  </label>
                  <input
                    id="modal-node-target"
                    type="text"
                    inputMode="decimal"
                    value={targetPct}
                    onChange={(e) => setTargetPct(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 font-mono text-sm text-[var(--text-primary)] outline-none focus:border-emerald-500 tabular-nums"
                  />
                </div>
              )}

              {!isCategory && (
                <label className="mt-4 flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <input
                    id="modal-asset-fractional"
                    type="checkbox"
                    checked={allowFractional}
                    onChange={(e) => setAllowFractional(e.target.checked)}
                    className="h-4 w-4 rounded accent-emerald-600"
                  />
                  <span>Permitir compra fracionária (Cripto / EUA)</span>
                </label>
              )}
            </div>

            {error && (
              <p className="rounded-lg bg-rose-500/15 px-3 py-2 text-xs font-medium text-rose-500 dark:text-rose-300">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-[var(--border-strong)] px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)]"
              >
                Cancelar
              </button>
              <button
                id="btn-modal-save"
                type="submit"
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500"
              >
                {existingAsset || state.mode === 'edit' ? 'Salvar Alterações' : 'Adicionar à Carteira'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}

export function buildNewCategoryNode(
  name: string,
  tag: string,
  targetPctLocal: number,
): CategoryNode {
  return {
    id: generateNodeId('cat'),
    type: 'category',
    name,
    tag: tag || undefined,
    targetPctLocal,
    collapsed: false,
    children: [],
  }
}

export function buildNewAssetNode(asset: Omit<AssetNode, 'id' | 'type'>): AssetNode {
  return {
    id: generateNodeId('asset'),
    type: 'asset',
    ...asset,
  }
}
