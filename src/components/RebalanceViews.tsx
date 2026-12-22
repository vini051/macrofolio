import {
  AlertTriangle,
  Anchor,
  ArrowUpRight,
  CheckCircle2,
  History,
  RotateCcw,
  Scale,
  ShoppingCart,
  TrendingUp,
  X,
} from 'lucide-react'
import { useState } from 'react'
import {
  MASK_BRL,
  MASK_DOTS,
  usePrivacy,
} from '../context/PrivacyContext'
import {
  Decimal,
  d,
  formatBRL,
  formatPct,
  formatUSD,
  parseLocaleNumber,
} from '../engine/decimal'
import { getFractionalPrecision } from '../engine/rebalanceEngine'
import type {
  ContributionRecord,
  ContributionSimulationResult,
  NaturalEquilibriumReport,
  ShoppingListItem,
} from '../types/portfolio'

interface ShoppingListCardProps {
  simulation: ContributionSimulationResult
  hasManualOverrides: boolean
  sweepLeftoverCash: boolean
  onToggleSweep: () => void
  onUpdateItemQuantity: (nodeId: string, nextQty: number) => void
  onResetManualOverrides: () => void
  onConfirmContribution: () => void
}

function EditableOrderCell({
  value,
  prefix = '',
  suffix = '',
  decimals = 2,
  masked = false,
  ariaLabel,
  onCommit,
}: {
  value: number
  prefix?: string
  suffix?: string
  decimals?: number
  masked?: boolean
  ariaLabel: string
  onCommit: (nextVal: number) => void
}) {
  const [focused, setFocused] = useState(false)
  const [draft, setDraft] = useState('')

  const formatted = value.toLocaleString('pt-BR', {
    minimumFractionDigits: decimals === 0 ? 0 : Math.min(2, decimals),
    maximumFractionDigits: decimals,
  })

  // Reveal numeric value only while actively focused/editing; mask when inactive in Privacy Mode
  const displayed = focused ? draft : masked ? MASK_DOTS : formatted

  return (
    <div className="inline-flex items-center justify-end gap-1">
      {prefix && (
        <span className="font-mono text-[10px] font-semibold text-[var(--text-muted)]">
          {prefix}
        </span>
      )}
      <input
        type="text"
        inputMode="decimal"
        aria-label={ariaLabel}
        value={displayed}
        onFocus={() => {
          setDraft(formatted)
          setFocused(true)
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setFocused(false)
          if (draft.trim() === formatted.trim()) return
          const parsed = parseLocaleNumber(draft)
          if (Number.isFinite(parsed) && parsed >= 0) {
            onCommit(parsed)
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            ;(e.target as HTMLInputElement).blur()
          } else if (e.key === 'Escape') {
            setDraft(formatted)
            setFocused(false)
            ;(e.target as HTMLInputElement).blur()
          }
        }}
        className="w-24 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-2 py-1 text-right font-mono text-xs font-semibold text-[var(--text-primary)] outline-none transition focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/30 tabular-nums"
      />
      {suffix && (
        <span className="text-[10px] text-[var(--text-secondary)]">{suffix}</span>
      )}
    </div>
  )
}

export function ShoppingListCard({
  simulation,
  hasManualOverrides,
  sweepLeftoverCash,
  onToggleSweep,
  onUpdateItemQuantity,
  onResetManualOverrides,
  onConfirmContribution,
}: ShoppingListCardProps) {
  const { isPrivacyMode, maskBRL } = usePrivacy()
  const activeCount = simulation.shoppingList.filter((i) => i.quantityToBuy > 0).length
  const overBudget = simulation.leftoverBRL < -0.01

  const handleEditByValue = (item: ShoppingListItem, newValueNative: number) => {
    const price = d(item.currentPriceOriginal)
    if (price.lte(0)) return
    const prec = getFractionalPrecision({
      allowFractional: item.allowFractional,
      market: item.market,
    })
    const nextQty = item.allowFractional
      ? d(newValueNative).div(price).toDecimalPlaces(prec, Decimal.ROUND_HALF_UP).toNumber()
      : d(newValueNative).div(price).floor().toNumber()
    onUpdateItemQuantity(item.nodeId, Math.max(0, nextQty))
  }

  return (
    <section
      id="shopping-list-panel"
      aria-label="Lista de Compras Sugerida e Editável"
      className="surface-panel overflow-hidden rounded-xl border-emerald-500/35"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-emerald-500/10 px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white">
            <ShoppingCart className="h-4 w-4" />
          </div>
          <div>
            <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
              Lista de Compras Editável — Orçamento {maskBRL(simulation.inputAmountBRL)}
            </h2>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Ajuste quantidades ou valores diretamente na tabela • Patrimônio projetado:{' '}
              <strong className="font-mono text-[var(--text-primary)] tabular-nums">
                {maskBRL(simulation.projectedTotalBRL)}
              </strong>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {hasManualOverrides && (
            <button
              id="btn-reset-shopping-overrides"
              type="button"
              onClick={onResetManualOverrides}
              className="flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Restaurar Sugestão</span>
            </button>
          )}

          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={sweepLeftoverCash}
              onChange={onToggleSweep}
              className="h-3.5 w-3.5 rounded accent-emerald-600"
            />
            <span>Aproveitar troco em cotas inteiras</span>
          </label>

          <button
            id="btn-confirm-contribution-main"
            type="button"
            onClick={onConfirmContribution}
            disabled={activeCount === 0}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>Confirmar Aporte ({maskBRL(simulation.effectiveTotalBRL)})</span>
          </button>
        </div>
      </div>

      {simulation.shoppingList.length === 0 ? (
        <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
          Nenhum ativo elegível encontrado para o valor informado ({maskBRL(simulation.inputAmountBRL)}).
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                <th className="px-4 py-2.5">Ativo &amp; Caminho</th>
                <th className="px-3 py-2.5 text-right">Preço Atual</th>
                <th className="px-3 py-2.5 text-right">Sugerido</th>
                <th className="px-3 py-2.5 text-right">Qtd a Comprar (Editável)</th>
                <th className="px-3 py-2.5 text-right">Valor Ordem (Editável)</th>
                <th className="px-3 py-2.5 text-right">Global: Atual → Pós</th>
                <th className="px-3 py-2.5 text-center">Zerar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {simulation.shoppingList.map((item) => {
                const isUsd = item.currency === 'USD'
                const isZeroed = item.quantityToBuy <= 0
                return (
                  <tr
                    key={item.nodeId}
                    className={`transition-colors hover:bg-[var(--bg-surface-hover)]/65 ${
                      isZeroed ? 'opacity-55' : ''
                    }`}
                  >
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-bold ${
                            item.market === 'B3'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : item.market === 'US'
                                ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {item.ticker}
                        </span>
                        <div>
                          <div className="font-semibold text-[var(--text-primary)]">
                            {item.name}
                          </div>
                          <div className="text-[10px] text-[var(--text-secondary)]">
                            {item.pathNames.join(' › ')}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Unit Market Price — ALWAYS visible in Privacy Mode */}
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {isUsd ? (
                        <>
                          <div className="font-semibold text-sky-600 dark:text-sky-300">
                            {formatUSD(item.currentPriceOriginal)}
                          </div>
                          <div className="text-[10px] text-[var(--text-secondary)]">
                            {formatBRL(item.currentPriceBRL)}
                          </div>
                        </>
                      ) : (
                        <div className="text-[var(--text-primary)]">
                          {formatBRL(item.currentPriceBRL)}
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-2.5 text-right font-mono text-[var(--text-secondary)] tabular-nums">
                      {maskBRL(item.suggestedBRL)}
                    </td>

                    <td className="px-3 py-2.5 text-right">
                      <EditableOrderCell
                        value={item.quantityToBuy}
                        decimals={
                          item.allowFractional ? (item.market === 'CRYPTO' ? 6 : 5) : 0
                        }
                        masked={isPrivacyMode}
                        suffix={item.allowFractional ? 'un.' : 'cotas'}
                        ariaLabel={`Quantidade a comprar de ${item.ticker}`}
                        onCommit={(qty) => onUpdateItemQuantity(item.nodeId, qty)}
                      />
                    </td>

                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      <EditableOrderCell
                        value={isUsd ? item.effectiveCostOriginal : item.effectiveCostBRL}
                        prefix={isUsd ? 'US$' : 'R$'}
                        decimals={2}
                        masked={isPrivacyMode}
                        ariaLabel={`Valor da ordem de ${item.ticker}`}
                        onCommit={(val) => handleEditByValue(item, val)}
                      />
                      {isUsd && (
                        <div className="mt-0.5 text-[10px] text-[var(--text-secondary)]">
                          {maskBRL(item.effectiveCostBRL)}
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      <span className="text-[var(--text-secondary)]">
                        {formatPct(item.actualPctGlobal, 1)}
                      </span>
                      <span className="mx-1 text-emerald-500">→</span>
                      <span className="font-semibold text-emerald-600 dark:text-emerald-300">
                        {formatPct(item.projectedPctGlobal, 1)}
                      </span>
                      <div className="text-[10px] text-[var(--text-muted)]">
                        meta {formatPct(item.targetPctGlobal, 1)}
                      </div>
                    </td>

                    <td className="px-3 py-2.5 text-center">
                      <button
                        type="button"
                        onClick={() => onUpdateItemQuantity(item.nodeId, 0)}
                        disabled={isZeroed}
                        title={`Zerar compra de ${item.ticker} nesta ordem`}
                        className="rounded-md p-1 text-[var(--text-secondary)] transition hover:bg-rose-500/15 hover:text-rose-400 disabled:opacity-30"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] font-semibold">
                <td colSpan={3} className="px-4 py-2.5 text-[var(--text-secondary)]">
                  Resumo da Ordem ({activeCount}{' '}
                  {activeCount === 1 ? 'ativo ativo' : 'ativos ativos'})
                </td>
                <td className="px-3 py-2.5 text-right text-[11px]">
                  {overBudget ? (
                    <span className="font-mono font-semibold text-amber-600 dark:text-amber-300 tabular-nums">
                      Acima do orçamento: +
                      {isPrivacyMode ? MASK_BRL : formatBRL(Math.abs(simulation.leftoverBRL))}
                    </span>
                  ) : (
                    <span className="text-[var(--text-secondary)]">
                      Troco:{' '}
                      <span className="font-mono text-[var(--text-primary)] tabular-nums">
                        {maskBRL(simulation.leftoverBRL)}
                      </span>
                    </span>
                  )}
                </td>
                <td className="px-3 py-2.5 text-right font-mono text-sm font-bold text-emerald-600 dark:text-emerald-300 tabular-nums">
                  {maskBRL(simulation.effectiveTotalBRL)}
                </td>
                <td
                  colSpan={2}
                  className="px-3 py-2.5 text-right font-mono text-[11px] text-[var(--text-secondary)] tabular-nums"
                >
                  {formatPct(
                    simulation.inputAmountBRL > 0
                      ? (simulation.effectiveTotalBRL / simulation.inputAmountBRL) * 100
                      : 0,
                    1,
                  )}{' '}
                  do orçamento
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  )
}

interface NaturalEquilibriumViewProps {
  report: NaturalEquilibriumReport
  isTreeValid: boolean
  onApplyNeededAsContribution: (amountBRL: number) => void
}

export function NaturalEquilibriumView({
  report,
  isTreeValid,
  onApplyNeededAsContribution,
}: NaturalEquilibriumViewProps) {
  const { isPrivacyMode, maskBRL, maskUSD, maskUnits } = usePrivacy()

  if (!isTreeValid) {
    return (
      <div className="surface-panel rounded-xl p-8 text-center">
        <AlertTriangle className="mx-auto mb-2 h-8 w-8 text-rose-500" />
        <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
          Diagnóstico bloqueado por metas inconsistentes
        </h2>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Ajuste as categorias cuja soma dos filhos difere de 100% para habilitar o cálculo.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div className="surface-panel rounded-xl p-4">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
            <Scale className="h-4 w-4 text-emerald-500" />
            <span>Capital Total p/ Equilíbrio Natural</span>
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-emerald-600 dark:text-emerald-300 tabular-nums">
            {maskBRL(report.totalCapitalNeededBRL)}
          </div>
          <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
            Aporte necessário sem vendas para levar todos os ativos à meta exata.
          </p>
          {report.totalCapitalNeededBRL > 0 && (
            <button
              type="button"
              onClick={() => onApplyNeededAsContribution(report.totalCapitalNeededBRL)}
              className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 hover:underline dark:text-emerald-300"
            >
              <span>Simular este aporte no topo</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="surface-panel rounded-xl p-4">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
            <TrendingUp className="h-4 w-4 text-sky-400" />
            <span>Patrimônio no Equilíbrio (T*)</span>
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-[var(--text-primary)] tabular-nums">
            {maskBRL(report.equilibriumTotalBRL)}
          </div>
          <p className="mt-1 font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
            Atual: {maskBRL(report.currentTotalBRL)} → +{maskBRL(report.totalCapitalNeededBRL)}
          </p>
        </div>

        <div className="surface-panel rounded-xl p-4">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
            <Anchor className="h-4 w-4 text-amber-400" />
            <span>Ativo Âncora (Mais Sobrealocado)</span>
          </div>
          {report.bottleneckAsset ? (
            <>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-mono text-xl font-bold text-amber-600 dark:text-amber-300">
                  {report.bottleneckAsset.ticker}
                </span>
                <span className="truncate text-xs font-medium text-[var(--text-secondary)]">
                  {report.bottleneckAsset.name}
                </span>
              </div>
              <p className="mt-1 font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                Atual {formatPct(report.bottleneckAsset.actualPctGlobal, 1)} de{' '}
                {formatPct(report.bottleneckAsset.targetPctGlobal, 1)} (
                {(report.bottleneckAsset.overweightRatio * 100).toFixed(0)}% da meta)
              </p>
            </>
          ) : (
            <p className="mt-2 text-xs text-[var(--text-secondary)]">
              Carteira sem ativos ou perfeitamente equilibrada.
            </p>
          )}
        </div>
      </div>

      <div className="surface-panel overflow-hidden rounded-xl">
        <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-4 py-3">
          <h3 className="font-display text-sm font-bold text-[var(--text-primary)]">
            Diagnóstico de Equilíbrio Natural por Ativo (Buy &amp; Hold)
          </h3>
          <p className="text-[11px] text-[var(--text-secondary)]">
            Quanto falta aportar em cada ativo defasado para igualar o ativo âncora sem realizar vendas.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/70 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                <th className="px-4 py-2.5">Ativo &amp; Ramo</th>
                <th className="px-3 py-2.5 text-right">Saldo Atual</th>
                <th className="px-3 py-2.5 text-right">Atual / Meta Global</th>
                <th className="px-3 py-2.5 text-right">Diferença s/ Atual</th>
                <th className="px-3 py-2.5 text-right">Falta p/ Equilíbrio</th>
                <th className="px-4 py-2.5 text-right">Qtd Necessária</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {report.assets.map((row) => {
                const isUsd = row.currency === 'USD'
                return (
                  <tr
                    key={row.nodeId}
                    className="transition-colors hover:bg-[var(--bg-surface-hover)]/65"
                  >
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-slate-500/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-[var(--text-primary)]">
                          {row.ticker}
                        </span>
                        <div>
                          <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                            <span>{row.name}</span>
                            {row.isBottleneck && (
                              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-300">
                                Âncora
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-[var(--text-secondary)]">
                            {row.pathNames.join(' › ')}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {isUsd && row.currentValueOriginal !== undefined ? (
                        <>
                          <div className="font-semibold text-sky-600 dark:text-sky-300">
                            {maskUSD(row.currentValueOriginal)}
                          </div>
                          <div className="text-[10px] text-[var(--text-secondary)]">
                            {maskBRL(row.currentValueBRL)}
                          </div>
                        </>
                      ) : (
                        <div className="text-[var(--text-primary)]">
                          {maskBRL(row.currentValueBRL)}
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {formatPct(row.actualPctGlobal, 1)}
                      </span>
                      <span className="text-[var(--text-secondary)]">
                        {' '}
                        de {formatPct(row.targetPctGlobal, 1)}
                      </span>
                    </td>

                    <td
                      className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                        row.gapCurrentTotalBRL > 0
                          ? 'text-emerald-600 dark:text-emerald-300'
                          : row.gapCurrentTotalBRL < 0
                            ? 'text-amber-600 dark:text-amber-300'
                            : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {row.gapCurrentTotalBRL > 0
                        ? `Faltam ${maskBRL(row.gapCurrentTotalBRL)}`
                        : row.gapCurrentTotalBRL < 0
                          ? `Excesso ${isPrivacyMode ? MASK_BRL : formatBRL(Math.abs(row.gapCurrentTotalBRL))}`
                          : 'Na meta'}
                    </td>

                    <td className="px-3 py-2.5 text-right font-mono font-bold tabular-nums">
                      {row.neededBRL > 0 ? (
                        <div>
                          {isUsd && row.neededUSD !== undefined ? (
                            <>
                              <div className="text-sky-600 dark:text-sky-300">
                                +{maskUSD(row.neededUSD)}
                              </div>
                              <div className="text-[10px] font-medium text-emerald-600 dark:text-emerald-300">
                                +{maskBRL(row.neededBRL)}
                              </div>
                            </>
                          ) : (
                            <span className="text-emerald-600 dark:text-emerald-300">
                              +{maskBRL(row.neededBRL)}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-[var(--text-muted)]">
                          {isPrivacyMode ? MASK_BRL : 'R$ 0,00'}
                        </span>
                      )}
                    </td>

                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {row.neededBRL > 0 && row.neededUnitsPractical ? (
                        <span className="font-semibold text-[var(--text-primary)]">
                          +
                          {maskUnits(
                            row.neededUnitsPractical,
                            Boolean(row.allowFractional),
                            row.market,
                          )}{' '}
                          {row.allowFractional ? 'un.' : 'cotas'}
                        </span>
                      ) : (
                        <span className="text-[var(--text-muted)]">—</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {report.categories.length > 0 && (
        <div className="surface-panel overflow-hidden rounded-xl">
          <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-4 py-3">
            <h3 className="font-display text-sm font-bold text-[var(--text-primary)]">
              Defasagem Consolidada por Categoria / Ramo
            </h3>
          </div>
          <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
            {report.categories.map((cat) => (
              <div
                key={cat.nodeId}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/70 p-3.5"
              >
                <div className="text-[10px] font-medium text-[var(--text-secondary)]">
                  {cat.pathNames.join(' › ')}
                </div>
                <div className="mt-1 flex items-baseline justify-between">
                  <span className="text-sm font-semibold text-[var(--text-primary)]">
                    {cat.name}
                  </span>
                  <span className="font-mono text-xs font-bold text-emerald-600 dark:text-emerald-300 tabular-nums">
                    +{maskBRL(cat.neededBRL)}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                  <span>Atual: {maskBRL(cat.currentValueBRL)}</span>
                  <span>
                    {formatPct(cat.actualPctGlobal, 1)} de {formatPct(cat.targetPctGlobal, 1)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

interface ContributionHistoryViewProps {
  history: ContributionRecord[]
}

export function ContributionHistoryView({ history }: ContributionHistoryViewProps) {
  const { isPrivacyMode, maskBRL } = usePrivacy()

  if (history.length === 0) {
    return (
      <div className="surface-panel rounded-xl p-10 text-center">
        <History className="mx-auto mb-2 h-7 w-7 text-[var(--text-secondary)]" />
        <h3 className="font-display text-sm font-bold text-[var(--text-primary)]">
          Nenhum aporte confirmado ainda
        </h3>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Use o Simulador de Novo Aporte no topo e clique em &ldquo;Confirmar Aporte&rdquo; para registrar suas compras localmente.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {history.map((record) => (
        <div key={record.id} className="surface-panel rounded-xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
            <div>
              <div className="text-xs font-bold text-[var(--text-primary)]">
                Aporte em{' '}
                {new Date(record.createdAt).toLocaleString('pt-BR', {
                  dateStyle: 'short',
                  timeStyle: 'short',
                })}
              </div>
              <div className="font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                Câmbio: R$ {record.usdBrlRate.toFixed(2).replace('.', ',')} • Orçamento:{' '}
                {maskBRL(record.requestedBRL)} • Troco: {maskBRL(record.leftoverBRL)}
              </div>
            </div>
            <div className="font-mono text-sm font-bold text-emerald-600 dark:text-emerald-300 tabular-nums">
              +{maskBRL(record.investedBRL)}
            </div>
          </div>

          <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {record.items.map((item) => (
              <div
                key={`${record.id}-${item.nodeId}`}
                className="flex items-center justify-between rounded-lg bg-[var(--bg-surface-elevated)] px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-mono font-bold text-[var(--text-primary)]">
                    {item.ticker}
                  </span>
                  <span className="ml-1.5 font-mono text-[11px] text-emerald-600 dark:text-emerald-300 tabular-nums">
                    +
                    {isPrivacyMode
                      ? MASK_DOTS
                      : item.quantityBought.toLocaleString('pt-BR', {
                          maximumFractionDigits: 6,
                        })}
                  </span>
                </div>
                <span className="font-mono font-semibold text-[var(--text-secondary)] tabular-nums">
                  {maskBRL(item.costBRL)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
