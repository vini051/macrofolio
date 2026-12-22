import { MASK_BRL, usePrivacy } from '../context/PrivacyContext'
import { formatBRL, formatMonetaryGap, formatPct, formatUSD } from '../engine/decimal'
import type { AllocationStatus } from '../types/portfolio'

interface AllocationProgressBarProps {
  actualPct: number
  targetPct: number
  diffValueBRL: number
  diffValueUSD?: number
  preferUSD?: boolean
  status: AllocationStatus
  /** Active simulated contribution for this node (used for coherent status badge) */
  allocatedBRL?: number
  compact?: boolean
  showRelativeText?: boolean
}

export function AllocationProgressBar({
  actualPct,
  targetPct,
  diffValueBRL,
  diffValueUSD,
  preferUSD = false,
  status,
  allocatedBRL = 0,
  compact = false,
  showRelativeText = false,
}: AllocationProgressBarProps) {
  const { isPrivacyMode, maskGap } = usePrivacy()

  const targetMarkerPos = targetPct > 0 ? 70 : 0
  const fillWidth =
    targetPct > 0
      ? Math.min(100, Math.max(0, (actualPct / targetPct) * 70))
      : actualPct > 0
        ? 100
        : 0

  const isBranchContributionOverride = status === 'above' && allocatedBRL > 0

  const barColor = isBranchContributionOverride
    ? 'bg-teal-500 dark:bg-teal-400'
    : status === 'above'
      ? 'bg-amber-500 dark:bg-amber-400'
      : status === 'below'
        ? 'bg-emerald-500 dark:bg-emerald-400'
        : 'bg-teal-500 dark:bg-teal-400'

  const badgeStyle = isBranchContributionOverride
    ? 'bg-teal-500/15 text-teal-700 dark:text-teal-300 ring-1 ring-teal-500/30'
    : status === 'above'
      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-1 ring-amber-500/30'
      : status === 'below'
        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/30'
        : 'bg-slate-500/15 text-slate-700 dark:text-slate-200 ring-1 ring-slate-400/30'

  const statusLabel = isBranchContributionOverride
    ? 'Aportar (Ramo)'
    : status === 'above'
      ? 'Acima'
      : status === 'below'
        ? 'Aportar'
        : 'Na meta'

  const gapText =
    status === 'on_target' && Math.abs(diffValueBRL) < 1
      ? 'Equilibrado'
      : maskGap(diffValueBRL, {
          diffUSD: diffValueUSD,
          preferUSD,
          compact,
        })

  const gapTooltip = isPrivacyMode
    ? `Atual ${formatPct(actualPct, 1)} de ${formatPct(targetPct, 1)}`
    : preferUSD && diffValueUSD !== undefined
      ? `${formatMonetaryGap(diffValueBRL, { diffUSD: diffValueUSD, preferUSD: true })} (${formatMonetaryGap(diffValueBRL)}) • Atual ${formatPct(actualPct, 1)} de ${formatPct(targetPct, 1)}`
      : `${formatMonetaryGap(diffValueBRL)} • Atual ${formatPct(actualPct, 1)} de ${formatPct(targetPct, 1)}`

  return (
    <div className={compact ? 'space-y-1' : 'space-y-1.5'}>
      <div className="flex items-center justify-between gap-1.5">
        <span
          title={
            isBranchContributionOverride
              ? 'Acima da meta interna, mas o grupo pai está abaixo da meta global; aporte alocado após equilibrar os irmãos defasados.'
              : gapTooltip
          }
          className={`inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ${badgeStyle}`}
        >
          {statusLabel}
        </span>
        <span
          className={`truncate font-mono text-[11px] font-medium tabular-nums ${
            isBranchContributionOverride
              ? 'text-teal-600 dark:text-teal-300'
              : status === 'above'
                ? 'text-amber-600 dark:text-amber-300'
                : status === 'below'
                  ? 'text-emerald-600 dark:text-emerald-300'
                  : 'text-[var(--text-secondary)]'
          }`}
          title={gapTooltip}
        >
          {gapText}
        </span>
      </div>

      {showRelativeText && (
        <div className="flex items-center justify-between font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
          <span>
            Atual {formatPct(actualPct, 1)} de {formatPct(targetPct, 1)}
          </span>
          {preferUSD && diffValueUSD !== undefined && Math.abs(diffValueBRL) >= 0.01 && (
            <span>
              ({diffValueBRL < 0 ? '-' : '+'}
              {isPrivacyMode ? MASK_BRL : formatBRL(Math.abs(diffValueBRL))})
            </span>
          )}
        </div>
      )}

      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
        <div
          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
          style={{ width: `${fillWidth}%` }}
        />
        {targetPct > 0 && (
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-slate-900/55 dark:bg-white/70"
            style={{ left: `${targetMarkerPos}%` }}
            title={
              isPrivacyMode
                ? `Meta: ${formatPct(targetPct)}`
                : `Meta: ${formatPct(targetPct)} (${preferUSD ? formatUSD(Math.abs(diffValueUSD ?? 0)) : formatBRL(Math.abs(diffValueBRL))})`
            }
          />
        )}
      </div>
    </div>
  )
}
