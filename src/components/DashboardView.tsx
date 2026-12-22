import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  ChevronRight,
  Compass,
  Layers,
  PieChart as PieChartIcon,
  RotateCcw,
  Tag,
  TrendingUp,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  buildAssetClassDonutData,
  buildCurrencyExposureData,
  buildMacroDonutData,
  buildRealVsTargetData,
  buildSectorExposureData,
  buildTopDeviations,
  buildTopPositions,
  findComputedNodeById,
  getBreadcrumbTrail,
  type ComparisonScopeMode,
  type DonutSliceDatum,
  type RealVsTargetDatum,
  type SectorExposureDatum,
} from '../engine/analyticsEngine'
import { usePrivacy } from '../context/PrivacyContext'
import {
  formatBRL,
  formatPct,
  formatUSD,
} from '../engine/decimal'
import type { ComputedPortfolio, NaturalEquilibriumReport } from '../types/portfolio'

interface DashboardViewProps {
  portfolio: ComputedPortfolio
  equilibrium: NaturalEquilibriumReport
  theme: 'dark' | 'light'
  onJumpToRebalance: (suggestedAmountBRL?: number) => void
}

const CHART_PALETTE = [
  '#10b981',
  '#0ea5e9',
  '#f59e0b',
  '#14b8a6',
  '#94a3b8',
  '#06b6d4',
  '#84cc16',
  '#f97316',
  '#3b82f6',
  '#a8a29e',
]

interface TooltipPayloadEntry<T> {
  payload: T
}

function RealVsTargetTooltip({
  active,
  payload,
}: {
  active?: boolean
  payload?: Array<TooltipPayloadEntry<RealVsTargetDatum>>
}) {
  const { maskBRL, maskUSD, maskGap } = usePrivacy()
  if (!active || !payload || payload.length === 0) return null
  const item = payload[0].payload
  return (
    <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs shadow-xl">
      <div className="font-display font-bold text-[var(--text-primary)]">{item.name}</div>
      <div className="text-[10px] text-[var(--text-secondary)]">{item.pathLabel}</div>
      <div className="mt-2 space-y-1 font-mono tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="text-[var(--text-secondary)]">Valor Atual:</span>
          <span className="font-semibold text-[var(--text-primary)]">
            {item.isUsdDominant
              ? `${maskUSD(item.valueUSD)} (${maskBRL(item.valueBRL)})`
              : maskBRL(item.valueBRL)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-[var(--text-secondary)]">Progresso:</span>
          <span className="font-semibold text-[var(--text-primary)]">
            Atual {formatPct(item.actualPct, 1)} de {formatPct(item.targetPct, 1)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4 border-t border-[var(--border-subtle)] pt-1">
          <span className="text-[var(--text-secondary)]">Diferença:</span>
          <span
            className={`font-semibold ${
              item.status === 'above'
                ? 'text-amber-600 dark:text-amber-300'
                : item.status === 'below'
                  ? 'text-emerald-600 dark:text-emerald-300'
                  : 'text-[var(--text-secondary)]'
            }`}
          >
            {maskGap(item.diffValueBRL, {
              diffUSD: item.diffValueUSD,
              preferUSD: item.isUsdDominant,
            })}
          </span>
        </div>
      </div>
      {item.isDrillable && (
        <div className="mt-1.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-300">
          Clique na barra para detalhar este ramo →
        </div>
      )}
    </div>
  )
}

function DonutTooltip({
  active,
  payload,
}: {
  active?: boolean
  payload?: Array<TooltipPayloadEntry<DonutSliceDatum>>
}) {
  const { maskBRL, maskUSD } = usePrivacy()
  if (!active || !payload || payload.length === 0) return null
  const slice = payload[0].payload
  return (
    <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs shadow-xl">
      <div className="font-display font-bold text-[var(--text-primary)]">{slice.name}</div>
      <div className="mt-1.5 space-y-0.5 font-mono tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="text-[var(--text-secondary)]">Patrimônio:</span>
          <span className="font-semibold text-[var(--text-primary)]">
            {maskBRL(slice.valueBRL)}
          </span>
        </div>
        {slice.isUsdDominant && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-[var(--text-secondary)]">Em Dólar:</span>
            <span className="font-semibold text-sky-600 dark:text-sky-300">
              {maskUSD(slice.valueUSD)}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between gap-4">
          <span className="text-[var(--text-secondary)]">Peso Atual:</span>
          <span className="font-semibold text-emerald-600 dark:text-emerald-300">
            {formatPct(slice.pct, 1)} de {formatPct(slice.targetPct, 1)}
          </span>
        </div>
      </div>
    </div>
  )
}

export function DashboardView({
  portfolio,
  equilibrium,
  theme,
  onJumpToRebalance,
}: DashboardViewProps) {
  const [focusCategoryId, setFocusCategoryId] = useState<string>('root')
  const [comparisonMode, setComparisonMode] = useState<ComparisonScopeMode>('drilldown')
  const [selectedSector, setSelectedSector] = useState<string | null>(null)
  const { maskBRL, maskUSD, maskUnits } = usePrivacy()

  const isDark = theme === 'dark'
  const axisTickColor = isDark ? '#cbd5e1' : '#334155'
  const gridStroke = isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.08)'
  const targetBarColor = isDark ? '#475569' : '#cbd5e1'

  const scopeNode = useMemo(
    () => findComputedNodeById(portfolio.root, focusCategoryId) ?? portfolio.root,
    [portfolio.root, focusCategoryId],
  )

  const breadcrumbs = useMemo(
    () => getBreadcrumbTrail(portfolio.root, scopeNode.node.id),
    [portfolio.root, scopeNode.node.id],
  )

  const realVsTargetData = useMemo(
    () => buildRealVsTargetData(portfolio.root, comparisonMode, scopeNode.node.id),
    [portfolio.root, comparisonMode, scopeNode.node.id],
  )

  const macroDonutData = useMemo(
    () => buildMacroDonutData(portfolio.root),
    [portfolio.root],
  )

  const classDonutData = useMemo(
    () => buildAssetClassDonutData(portfolio.root),
    [portfolio.root],
  )

  const sectorData = useMemo(
    () => buildSectorExposureData(scopeNode),
    [scopeNode],
  )

  const activeSectorObj = useMemo(
    () =>
      selectedSector
        ? sectorData.find((s) => s.sector === selectedSector) ?? null
        : null,
    [sectorData, selectedSector],
  )

  useEffect(() => {
    if (selectedSector && !sectorData.some((s) => s.sector === selectedSector)) {
      setSelectedSector(null)
    }
  }, [sectorData, selectedSector])

  const handleToggleSector = (sectorName: string) => {
    setSelectedSector((prev) => (prev === sectorName ? null : sectorName))
  }

  const currencyData = useMemo(
    () => buildCurrencyExposureData(scopeNode),
    [scopeNode],
  )

  const topPositions = useMemo(
    () => buildTopPositions(scopeNode, 10),
    [scopeNode],
  )

  const { underweight, overweight } = useMemo(
    () => buildTopDeviations(portfolio, equilibrium, scopeNode, 5),
    [portfolio, equilibrium, scopeNode],
  )

  const topPriority = underweight[0] ?? null
  const isScoped = scopeNode.node.id !== 'root'

  const handleDrillDown = (nodeId: string, isDrillable: boolean) => {
    if (!isDrillable) return
    setFocusCategoryId(nodeId)
    setComparisonMode('drilldown')
  }

  if (portfolio.leafCount === 0) {
    return (
      <div className="surface-panel rounded-2xl p-12 text-center">
        <BarChart3 className="mx-auto mb-3 h-9 w-9 text-[var(--text-muted)]" />
        <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
          Sem ativos para análise no Raio-X
        </h2>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Adicione categorias e ativos na aba &ldquo;Árvore &amp; Rebalanceamento&rdquo; para visualizar gráficos e exposições.
        </p>
        <button
          type="button"
          onClick={() => onJumpToRebalance()}
          className="mt-4 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
        >
          Ir para Árvore &amp; Rebalanceamento
        </button>
      </div>
    )
  }

  const usdExposure = currencyData.find((c) => c.currency === 'USD')
  const brlExposure = currencyData.find((c) => c.currency === 'BRL')

  return (
    <div id="dashboard-view" className="space-y-4">
      {/* Drill-down Breadcrumb & Scope Controls */}
      <section className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <Compass className="mr-1 h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          <span className="font-medium text-[var(--text-secondary)]">Escopo de Análise:</span>
          {breadcrumbs.map((crumb, idx) => {
            const isLast = idx === breadcrumbs.length - 1
            return (
              <div key={crumb.id} className="flex items-center gap-1">
                {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />}
                <button
                  type="button"
                  onClick={() => {
                    setFocusCategoryId(crumb.id)
                    setComparisonMode('drilldown')
                  }}
                  className={`rounded-md px-2 py-1 font-semibold transition ${
                    isLast
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {crumb.name}
                </button>
              </div>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isScoped && (
            <button
              id="btn-reset-drilldown"
              type="button"
              onClick={() => {
                setFocusCategoryId('root')
                setComparisonMode('drilldown')
              }}
              className="flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Ver Carteira Completa</span>
            </button>
          )}
          <span className="rounded-lg bg-[var(--bg-surface-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-secondary)] tabular-nums">
            Escopo:{' '}
            <strong className="text-[var(--text-primary)]">
              {maskBRL(scopeNode.valueBRL)}
            </strong>{' '}
            ({formatPct(scopeNode.actualPctGlobal, 1)} do total)
          </span>
        </div>
      </section>

      {/* Executive KPI Summary Strip */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="surface-panel rounded-xl p-4">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Patrimônio {isScoped ? `(${scopeNode.node.name})` : 'Total'}
          </span>
          <div className="mt-1.5 font-mono text-xl font-bold text-[var(--text-primary)] tabular-nums">
            {maskBRL(scopeNode.valueBRL)}
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-secondary)] tabular-nums">
            {scopeNode.isUsdDominant
              ? `${maskUSD(scopeNode.valueUSD)} • Meta ${formatPct(scopeNode.targetPctGlobal, 1)}`
              : `${portfolio.leafCount} ativos • ${portfolio.categoryCount - 1} categorias`}
          </div>
        </div>

        <div className="surface-panel rounded-xl p-4">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Exposição Cambial
          </span>
          <div className="mt-1.5 flex items-baseline gap-3 font-mono text-sm font-bold tabular-nums">
            <span className="text-emerald-600 dark:text-emerald-300">
              BRL {formatPct(brlExposure?.pct ?? 0, 1)}
            </span>
            <span className="text-[var(--text-muted)]">/</span>
            <span className="text-sky-600 dark:text-sky-300">
              USD {formatPct(usdExposure?.pct ?? 0, 1)}
            </span>
          </div>
          <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div
              className="h-full bg-emerald-500 transition-all"
              style={{ width: `${brlExposure?.pct ?? 0}%` }}
            />
            <div
              className="h-full bg-sky-500 transition-all"
              style={{ width: `${usdExposure?.pct ?? 0}%` }}
            />
          </div>
        </div>

        <div className="surface-panel rounded-xl p-4">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Maior Concentração Setorial
          </span>
          {sectorData[0] ? (
            <>
              <div className="mt-1.5 truncate font-display text-base font-bold text-[var(--text-primary)]">
                {sectorData[0].sector}
              </div>
              <div className="mt-1 font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                {formatPct(sectorData[0].pct, 1)} ({maskBRL(sectorData[0].valueBRL)}) •{' '}
                {sectorData.length} setores
              </div>
            </>
          ) : (
            <div className="mt-2 text-xs text-[var(--text-secondary)]">—</div>
          )}
        </div>

        <div className="surface-panel rounded-xl p-4">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Prioridade de Aporte
          </span>
          {topPriority ? (
            <>
              <div className="mt-1.5 flex items-baseline justify-between gap-2">
                <span className="font-mono text-base font-bold text-emerald-600 dark:text-emerald-300">
                  {topPriority.ticker}
                </span>
                <span className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-300 tabular-nums">
                  Faltam{' '}
                  {topPriority.currency === 'USD'
                    ? maskUSD(topPriority.gapCurrentTotalUSD)
                    : maskBRL(topPriority.gapCurrentTotalBRL)}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px]">
                <span className="truncate font-mono text-[var(--text-secondary)] tabular-nums">
                  Atual {formatPct(topPriority.actualPctGlobal, 1)} de{' '}
                  {formatPct(topPriority.targetPctGlobal, 1)}
                </span>
                <button
                  type="button"
                  onClick={() => onJumpToRebalance()}
                  className="shrink-0 font-semibold text-emerald-600 hover:underline dark:text-emerald-300"
                >
                  Aportar →
                </button>
              </div>
            </>
          ) : (
            <div className="mt-2 text-xs text-emerald-600 dark:text-emerald-300">
              Escopo equilibrado na meta!
            </div>
          )}
        </div>
      </section>

      {/* Chart 1: Real vs Target Grouped Bar Chart */}
      <section className="surface-panel rounded-xl p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
                Alocação Real vs. Alvo (%)
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
              {comparisonMode === 'drilldown'
                ? `Filhos diretos de "${scopeNode.node.name}" (% dentro do grupo). Clique em uma categoria para detalhar.`
                : comparisonMode === 'level1'
                  ? 'Comparação macro de Nível 1 (% global da carteira). Clique em uma barra para detalhar.'
                  : comparisonMode === 'level2'
                    ? 'Comparação por Classe de Ativos (% global da carteira).'
                    : `Todos os ativos em "${scopeNode.node.name}" (% global da carteira).`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-1 text-[11px]">
            {(
              [
                { id: 'drilldown', label: 'Drill-down' },
                { id: 'level1', label: 'Nível 1 (Macro)' },
                { id: 'level2', label: 'Nível 2 (Classes)' },
                { id: 'leaves', label: 'Ativos' },
              ] as Array<{ id: ComparisonScopeMode; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                id={`chart-mode-${opt.id}`}
                type="button"
                onClick={() => setComparisonMode(opt.id)}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  comparisonMode === opt.id
                    ? 'bg-emerald-600 text-white dark:bg-emerald-500/20 dark:text-emerald-300'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mb-2 flex flex-wrap items-center justify-end gap-4 text-[11px] text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500" /> Real (na meta / abaixo)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-amber-500" /> Real (acima do alvo)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-xs"
              style={{ backgroundColor: targetBarColor }}
            />{' '}
            Meta (%)
          </span>
        </div>

        <div className="h-[300px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={realVsTargetData}
              margin={{ top: 10, right: 16, left: 0, bottom: 8 }}
              barGap={4}
            >
              <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
              <XAxis
                dataKey="shortLabel"
                tick={{ fill: axisTickColor, fontSize: 11, fontWeight: 500 }}
                axisLine={{ stroke: gridStroke }}
                tickLine={false}
              />
              <YAxis
                unit="%"
                tick={{ fill: axisTickColor, fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                width={46}
              />
              <Tooltip
                cursor={{
                  fill: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.04)',
                }}
                content={<RealVsTargetTooltip />}
              />
              <Bar
                dataKey="actualPct"
                name="Real (%)"
                radius={[5, 5, 0, 0]}
                maxBarSize={38}
                onClick={(barData) => {
                  const payload = barData?.payload as RealVsTargetDatum | undefined
                  if (payload?.isDrillable) {
                    handleDrillDown(payload.id, true)
                  }
                }}
              >
                {realVsTargetData.map((entry) => (
                  <Cell
                    key={entry.id}
                    cursor={entry.isDrillable ? 'pointer' : 'default'}
                    fill={
                      entry.status === 'above'
                        ? '#f59e0b'
                        : entry.status === 'below'
                          ? '#10b981'
                          : '#14b8a6'
                    }
                  />
                ))}
              </Bar>
              <Bar
                dataKey="targetPct"
                name="Meta (%)"
                fill={targetBarColor}
                radius={[5, 5, 0, 0]}
                maxBarSize={38}
                onClick={(barData) => {
                  const payload = barData?.payload as RealVsTargetDatum | undefined
                  if (payload?.isDrillable) {
                    handleDrillDown(payload.id, true)
                  }
                }}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Chart Row 2: Macro & Asset Class Donuts */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="surface-panel rounded-xl p-4 sm:p-5">
          <div className="mb-3">
            <div className="flex items-center gap-2">
              <PieChartIcon className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
                Distribuição por Localidade / Macro
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
              Nível 1 da árvore em R$ e % — clique para filtrar o dashboard
            </p>
          </div>

          <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-[210px_1fr]">
            <div className="relative h-[200px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={macroDonutData}
                    dataKey="valueBRL"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={56}
                    outerRadius={84}
                    paddingAngle={2}
                    stroke="none"
                    onClick={(slice) => {
                      const payload = slice?.payload as DonutSliceDatum | undefined
                      if (payload?.isDrillable) handleDrillDown(payload.id, true)
                    }}
                  >
                    {macroDonutData.map((entry, idx) => (
                      <Cell
                        key={entry.id}
                        cursor={entry.isDrillable ? 'pointer' : 'default'}
                        fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
                      />
                    ))}
                  </Pie>
                  <Tooltip content={<DonutTooltip />} />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
                  Total
                </span>
                <span className="font-mono text-xs font-bold text-[var(--text-primary)] tabular-nums">
                  {maskBRL(portfolio.totalValueBRL)}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              {macroDonutData.map((slice, idx) => (
                <button
                  key={slice.id}
                  type="button"
                  onClick={() => handleDrillDown(slice.id, slice.isDrillable)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition ${
                    focusCategoryId === slice.id
                      ? 'border-emerald-500/45 bg-emerald-500/12'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/70 hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-xs"
                      style={{ backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length] }}
                    />
                    <span className="truncate font-semibold text-[var(--text-primary)]">
                      {slice.name}
                    </span>
                  </div>
                  <div className="shrink-0 text-right font-mono tabular-nums">
                    <div className="font-semibold text-[var(--text-primary)]">
                      {maskBRL(slice.valueBRL)}
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)]">
                      {formatPct(slice.pct, 1)} de {formatPct(slice.targetPct, 1)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="surface-panel rounded-xl p-4 sm:p-5">
          <div className="mb-3">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
                Distribuição por Classe de Ativos
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
              Subclasses (Ações BR, FIIs, EUA Stocks, EUA REITs, Cripto)
            </p>
          </div>

          <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-[210px_1fr]">
            <div className="relative h-[200px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={classDonutData}
                    dataKey="valueBRL"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={56}
                    outerRadius={84}
                    paddingAngle={2}
                    stroke="none"
                    onClick={(slice) => {
                      const payload = slice?.payload as DonutSliceDatum | undefined
                      if (payload?.isDrillable) handleDrillDown(payload.id, true)
                    }}
                  >
                    {classDonutData.map((entry, idx) => (
                      <Cell
                        key={entry.id}
                        cursor={entry.isDrillable ? 'pointer' : 'default'}
                        fill={CHART_PALETTE[(idx + 2) % CHART_PALETTE.length]}
                      />
                    ))}
                  </Pie>
                  <Tooltip content={<DonutTooltip />} />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
                  Classes
                </span>
                <span className="font-mono text-sm font-bold text-[var(--text-primary)] tabular-nums">
                  {classDonutData.length}
                </span>
              </div>
            </div>

            <div className="max-h-[260px] space-y-2 overflow-y-auto pr-1">
              {classDonutData.map((slice, idx) => (
                <button
                  key={slice.id}
                  type="button"
                  onClick={() => handleDrillDown(slice.id, slice.isDrillable)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition ${
                    focusCategoryId === slice.id
                      ? 'border-emerald-500/45 bg-emerald-500/12'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/70 hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-xs"
                      style={{
                        backgroundColor: CHART_PALETTE[(idx + 2) % CHART_PALETTE.length],
                      }}
                    />
                    <span className="truncate font-semibold text-[var(--text-primary)]">
                      {slice.name}
                    </span>
                  </div>
                  <div className="shrink-0 text-right font-mono tabular-nums">
                    <div className="font-semibold text-[var(--text-primary)]">
                      {maskBRL(slice.valueBRL)}
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)]">
                      {formatPct(slice.pct, 1)} de {formatPct(slice.targetPct, 1)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Chart Row 3: Interactive Sector Exposure */}
      <section className="surface-panel rounded-xl p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Tag className="h-4 w-4 text-teal-600 dark:text-teal-400" />
              <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
                Exposição por Setor / Tag {isScoped ? `(${scopeNode.node.name})` : ''}
              </h2>
              {activeSectorObj && (
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  Filtro: {activeSectorObj.sector} ({activeSectorObj.assetCount}{' '}
                  {activeSectorObj.assetCount === 1 ? 'ativo' : 'ativos'})
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
              {activeSectorObj
                ? 'Exibindo ativos detalhados do setor selecionado. Clique na mesma barra ou no fundo do gráfico para limpar.'
                : 'Clique em qualquer barra ou card de setor para filtrar os ativos que compõem aquele setor.'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {activeSectorObj && (
              <button
                id="btn-clear-sector-filter"
                type="button"
                onClick={() => setSelectedSector(null)}
                className="flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/12 px-2.5 py-1 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-300"
              >
                <X className="h-3.5 w-3.5" />
                <span>Mostrar todos</span>
              </button>
            )}
            <span className="font-mono text-xs text-[var(--text-secondary)] tabular-nums">
              {sectorData.length} {sectorData.length === 1 ? 'setor' : 'setores'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div
            id="sector-bar-chart-container"
            className="h-[320px] lg:col-span-7"
            onClick={(e) => {
              // Clear filter if user clicked empty SVG canvas outside any bar rectangle
              const target = e.target as Element | null
              if (
                selectedSector &&
                target &&
                !target.closest('.recharts-bar-rectangle')
              ) {
                setSelectedSector(null)
              }
            }}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={sectorData}
                layout="vertical"
                margin={{ top: 4, right: 24, left: 8, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} horizontal={false} />
                <XAxis
                  type="number"
                  unit="%"
                  tick={{ fill: axisTickColor, fontSize: 11 }}
                  axisLine={{ stroke: gridStroke }}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="sector"
                  width={136}
                  tick={{ fill: axisTickColor, fontSize: 11, fontWeight: 500 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{
                    fill: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.04)',
                  }}
                  formatter={(value) => [formatPct(Number(value), 1), 'Exposição']}
                  contentStyle={{
                    backgroundColor: isDark ? '#11161f' : '#ffffff',
                    borderColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.16)',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: isDark ? '#f8fafc' : '#0f172a',
                  }}
                />
                <Bar
                  dataKey="pct"
                  radius={[0, 5, 5, 0]}
                  maxBarSize={20}
                  onClick={(barData) => {
                    const payload = barData?.payload as SectorExposureDatum | undefined
                    if (payload?.sector) {
                      handleToggleSector(payload.sector)
                    }
                  }}
                >
                  {sectorData.map((entry, idx) => {
                    const isSelected = selectedSector === entry.sector
                    const dimmed = selectedSector !== null && !isSelected
                    return (
                      <Cell
                        key={entry.sector}
                        cursor="pointer"
                        fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
                        fillOpacity={dimmed ? 0.25 : 1}
                        stroke={isSelected ? (isDark ? '#f8fafc' : '#0f172a') : 'none'}
                        strokeWidth={isSelected ? 1.5 : 0}
                      />
                    )
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div
            id="sector-detail-panel"
            className="max-h-[320px] space-y-2 overflow-y-auto pr-1 lg:col-span-5"
          >
            {activeSectorObj ? (
              <>
                <div className="flex items-center justify-between rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs">
                  <div>
                    <div className="font-display font-bold text-[var(--text-primary)]">
                      {activeSectorObj.sector}
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)]">
                      {activeSectorObj.assetCount}{' '}
                      {activeSectorObj.assetCount === 1 ? 'ativo' : 'ativos'} •{' '}
                      {formatPct(activeSectorObj.pct, 1)} do escopo
                    </div>
                  </div>
                  <div className="font-mono text-sm font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                    {maskBRL(activeSectorObj.valueBRL)}
                  </div>
                </div>

                {activeSectorObj.assets.map((asset) => {
                  const isUsd = asset.currency === 'USD'
                  return (
                    <div
                      key={asset.id}
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/80 px-3 py-2.5 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-bold ${
                                asset.market === 'B3'
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : asset.market === 'US'
                                    ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              {asset.ticker}
                            </span>
                            <span className="truncate font-semibold text-[var(--text-primary)]">
                              {asset.name}
                            </span>
                          </div>
                          {/* Quantity masked in Privacy Mode, Unit Price ALWAYS visible */}
                          <div className="mt-1 font-mono text-[10px] text-[var(--text-secondary)] tabular-nums">
                            {maskUnits(asset.quantity, asset.allowFractional, asset.market)}{' '}
                            {asset.allowFractional ? 'un.' : 'cotas'} ×{' '}
                            {isUsd ? formatUSD(asset.currentPrice) : formatBRL(asset.currentPrice)}
                          </div>
                        </div>

                        <div className="shrink-0 text-right font-mono tabular-nums">
                          {isUsd ? (
                            <>
                              <div className="font-bold text-sky-600 dark:text-sky-300">
                                {maskUSD(asset.valueOriginal)}
                              </div>
                              <div className="text-[10px] text-[var(--text-secondary)]">
                                {maskBRL(asset.valueBRL)}
                              </div>
                            </>
                          ) : (
                            <div className="font-bold text-[var(--text-primary)]">
                              {maskBRL(asset.valueBRL)}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="mt-2 flex items-center justify-between border-t border-[var(--border-subtle)] pt-1.5 font-mono text-[10px] text-[var(--text-secondary)] tabular-nums">
                        <span>
                          No setor:{' '}
                          <strong className="text-[var(--text-primary)]">
                            {formatPct(asset.pctOfSector, 1)}
                          </strong>
                        </span>
                        <span>
                          Na carteira:{' '}
                          <strong className="text-[var(--text-primary)]">
                            {formatPct(asset.pctOfPortfolio, 1)}
                          </strong>
                        </span>
                      </div>
                    </div>
                  )
                })}
              </>
            ) : (
              sectorData.map((sec, idx) => (
                <button
                  key={sec.sector}
                  type="button"
                  onClick={() => handleToggleSector(sec.sector)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/70 px-3 py-2 text-left text-xs transition hover:border-emerald-500/45 hover:bg-[var(--bg-surface-hover)]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-xs"
                        style={{ backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length] }}
                      />
                      <span className="truncate font-semibold text-[var(--text-primary)]">
                        {sec.sector}
                      </span>
                    </div>
                    <div className="shrink-0 font-mono font-semibold text-[var(--text-primary)] tabular-nums">
                      {maskBRL(sec.valueBRL)}{' '}
                      <span className="font-normal text-[var(--text-secondary)]">
                        ({formatPct(sec.pct, 1)})
                      </span>
                    </div>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {sec.tickers.map((t) => (
                      <span
                        key={t}
                        className="rounded bg-slate-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-secondary)]"
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      </section>

      {/* Row 4: Top 10 Largest Positions & Largest Monetary Deviations */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="surface-panel overflow-hidden rounded-xl">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-4 py-3">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
                Top {Math.min(10, topPositions.length)} Maiores Posições
              </h2>
            </div>
            <span className="text-[11px] text-[var(--text-secondary)]">Por peso financeiro</span>
          </div>

          <div className="divide-y divide-[var(--border-subtle)]">
            {topPositions.map((pos, idx) => (
              <div
                key={pos.id}
                className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs transition hover:bg-[var(--bg-surface-hover)]/65"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="w-5 shrink-0 font-mono text-[11px] font-semibold text-[var(--text-secondary)] tabular-nums">
                    #{idx + 1}
                  </span>
                  <span className="shrink-0 rounded bg-slate-500/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-[var(--text-primary)]">
                    {pos.ticker}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[var(--text-primary)]">
                      {pos.name}
                    </div>
                    <div className="truncate text-[10px] text-[var(--text-secondary)]">
                      {pos.pathLabel}
                      {pos.tag ? ` • ${pos.tag}` : ''}
                    </div>
                  </div>
                </div>

                <div className="shrink-0 text-right font-mono tabular-nums">
                  {pos.currency === 'USD' ? (
                    <>
                      <div className="font-semibold text-sky-600 dark:text-sky-300">
                        {maskUSD(pos.valueOriginal)}
                      </div>
                      <div className="text-[10px] text-[var(--text-secondary)]">
                        {maskBRL(pos.valueBRL)} • {formatPct(pos.actualPctGlobal, 1)} de{' '}
                        {formatPct(pos.targetPctGlobal, 1)}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="font-semibold text-[var(--text-primary)]">
                        {maskBRL(pos.valueBRL)}
                      </div>
                      <div className="text-[10px] text-[var(--text-secondary)]">
                        Atual {formatPct(pos.actualPctGlobal, 1)} de{' '}
                        {formatPct(pos.targetPctGlobal, 1)}
                      </div>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="surface-panel flex flex-col overflow-hidden rounded-xl">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-4 py-3">
            <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
              Maiores Desvios da Meta Global
            </h2>
            <button
              type="button"
              onClick={() => onJumpToRebalance()}
              className="text-xs font-semibold text-emerald-600 hover:underline dark:text-emerald-300"
            >
              Simular Aporte →
            </button>
          </div>

          <div className="grid flex-1 grid-cols-1 divide-y divide-[var(--border-subtle)]">
            <div className="p-4">
              <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-300">
                <ArrowDownRight className="h-4 w-4" />
                <span>Mais Abaixo da Meta (Prioridade de Aporte)</span>
              </div>
              {underweight.length === 0 ? (
                <p className="text-xs text-[var(--text-secondary)]">
                  Nenhum ativo abaixo da meta neste escopo.
                </p>
              ) : (
                <div className="space-y-2">
                  {underweight.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/8 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-[var(--text-primary)]">
                            {item.ticker}
                          </span>
                          <span className="truncate text-[var(--text-secondary)]">
                            {item.name}
                          </span>
                        </div>
                        <div className="font-mono text-[10px] text-[var(--text-secondary)] tabular-nums">
                          Atual {formatPct(item.actualPctGlobal, 1)} de{' '}
                          {formatPct(item.targetPctGlobal, 1)}
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono tabular-nums">
                        <div className="font-bold text-emerald-600 dark:text-emerald-300">
                          Faltam{' '}
                          {item.currency === 'USD'
                            ? maskUSD(item.gapCurrentTotalUSD)
                            : maskBRL(item.gapCurrentTotalBRL)}
                        </div>
                        <div className="text-[10px] text-[var(--text-secondary)]">
                          {item.currency === 'USD'
                            ? `${maskBRL(item.gapCurrentTotalBRL)} • Eq. ${maskBRL(item.neededEquilibriumBRL)}`
                            : `Equilíbrio: +${maskBRL(item.neededEquilibriumBRL)}`}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-4">
              <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-300">
                <ArrowUpRight className="h-4 w-4" />
                <span>Mais Acima da Meta (Sobrealocados — Aguardar Aportes)</span>
              </div>
              {overweight.length === 0 ? (
                <p className="text-xs text-[var(--text-secondary)]">
                  Nenhum ativo acima da meta neste escopo.
                </p>
              ) : (
                <div className="space-y-2">
                  {overweight.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/25 bg-amber-500/8 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-[var(--text-primary)]">
                            {item.ticker}
                          </span>
                          <span className="truncate text-[var(--text-secondary)]">
                            {item.name}
                          </span>
                        </div>
                        <div className="font-mono text-[10px] text-[var(--text-secondary)] tabular-nums">
                          Atual {formatPct(item.actualPctGlobal, 1)} de{' '}
                          {formatPct(item.targetPctGlobal, 1)}
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono tabular-nums">
                        <div className="font-bold text-amber-600 dark:text-amber-300">
                          Excesso de{' '}
                          {item.currency === 'USD'
                            ? maskUSD(Math.abs(item.gapCurrentTotalUSD))
                            : maskBRL(Math.abs(item.gapCurrentTotalBRL))}
                        </div>
                        {item.currency === 'USD' && (
                          <div className="text-[10px] text-[var(--text-secondary)]">
                            ({maskBRL(Math.abs(item.gapCurrentTotalBRL))})
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
