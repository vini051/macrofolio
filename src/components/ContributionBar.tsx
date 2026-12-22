import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Coins,
  ShoppingCart,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { MASK_BRL, MASK_DOTS, usePrivacy } from '../context/PrivacyContext'
import { formatBRL, parseLocaleNumber } from '../engine/decimal'
import type { ContributionSimulationResult } from '../types/portfolio'

interface ContributionBarProps {
  rawInput: string
  onRawInputChange: (val: string) => void
  simulation: ContributionSimulationResult | null
  isTreeValid: boolean
  sweepLeftoverCash: boolean
  onToggleSweep: () => void
  showShoppingPanel: boolean
  onToggleShoppingPanel: () => void
  onConfirmContribution: () => void
}

const PRESETS = [1000, 2500, 5000, 10000]

export function ContributionBar({
  rawInput,
  onRawInputChange,
  simulation,
  isTreeValid,
  sweepLeftoverCash,
  onToggleSweep,
  showShoppingPanel,
  onToggleShoppingPanel,
  onConfirmContribution,
}: ContributionBarProps) {
  const { isPrivacyMode, maskBRL } = usePrivacy()
  const [inputFocused, setInputFocused] = useState(false)

  const numericAmount = parseLocaleNumber(rawInput)
  const hasExecutableBuys =
    simulation !== null &&
    simulation.shoppingList.some((item) => item.quantityToBuy > 0)

  const handleSelectPreset = (amount: number) => {
    onRawInputChange(amount.toFixed(2).replace('.', ','))
  }

  const displayedInput =
    isPrivacyMode && !inputFocused && rawInput.trim().length > 0 ? MASK_DOTS : rawInput

  return (
    <section
      aria-label="Simulador de Novo Aporte"
      className="surface-panel rounded-xl px-4 py-2.5 sm:px-5"
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Left: Input + Presets */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
              <Coins className="h-4 w-4" />
            </div>
            <div>
              <label
                htmlFor="contribution-input"
                className="block text-xs font-semibold text-[var(--text-primary)]"
              >
                Simulador de Novo Aporte
              </label>
              <span className="block text-[11px] text-[var(--text-muted)]">
                Buy &amp; Hold • Rebalanceamento sem vendas
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:ml-2">
            <div className="relative flex items-center">
              <span className="pointer-events-none absolute left-3 text-xs font-semibold text-[var(--text-muted)]">
                R$
              </span>
              <input
                id="contribution-input"
                type="text"
                inputMode="decimal"
                placeholder="2.500,00"
                value={displayedInput}
                onFocus={() => setInputFocused(true)}
                onBlur={() => setInputFocused(false)}
                onChange={(e) => onRawInputChange(e.target.value)}
                className="w-40 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] py-2 pl-9 pr-8 font-mono text-sm font-semibold text-[var(--text-primary)] outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 tabular-nums"
              />
              {rawInput && (
                <button
                  type="button"
                  onClick={() => onRawInputChange('')}
                  aria-label="Limpar valor do aporte"
                  className="absolute right-2 rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1">
              {PRESETS.map((preset) => {
                const isActive = Math.abs(numericAmount - preset) < 0.01
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => handleSelectPreset(preset)}
                    className={`rounded-md px-2 py-1.5 font-mono text-[11px] font-medium transition tabular-nums ${
                      isActive
                        ? 'bg-emerald-600 text-white dark:bg-emerald-500/25 dark:text-emerald-300 dark:ring-1 dark:ring-emerald-500/40'
                        : 'border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    +{(preset / 1000).toLocaleString('pt-BR')}k
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {/* Right: Live Result Summary + Action CTA */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3 lg:justify-end lg:border-t-0 lg:pt-0">
          {!isTreeValid ? (
            <div className="flex items-center gap-2 rounded-lg bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Ajuste as categorias com soma ≠ 100% para habilitar o simulador.</span>
            </div>
          ) : simulation && numericAmount > 0 ? (
            <>
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <div>
                  <span className="block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    Alocação Efetiva
                  </span>
                  <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {maskBRL(simulation.effectiveTotalBRL)}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    {simulation.leftoverBRL < -0.01 ? 'Excede Orç.' : 'Troco / Caixa'}
                  </span>
                  <span
                    className={`font-mono font-medium tabular-nums ${
                      simulation.leftoverBRL < -0.01
                        ? 'text-amber-600 dark:text-amber-300'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {simulation.leftoverBRL < -0.01
                      ? `+${isPrivacyMode ? MASK_BRL : formatBRL(Math.abs(simulation.leftoverBRL))}`
                      : maskBRL(simulation.leftoverBRL)}
                  </span>
                </div>
                <label className="hidden cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-secondary)] xl:flex">
                  <input
                    type="checkbox"
                    checked={sweepLeftoverCash}
                    onChange={onToggleSweep}
                    className="h-3.5 w-3.5 rounded accent-emerald-600"
                  />
                  <span>Otimizar troco</span>
                </label>
              </div>

              <div className="flex items-center gap-2">
                <button
                  id="btn-toggle-shopping-list"
                  type="button"
                  onClick={onToggleShoppingPanel}
                  className="flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)]"
                >
                  <ShoppingCart className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    {showShoppingPanel ? 'Ocultar Lista' : 'Lista de Compras'} (
                    {simulation.shoppingList.filter((i) => i.quantityToBuy > 0).length})
                  </span>
                </button>

                <button
                  id="btn-confirm-contribution-quick"
                  type="button"
                  onClick={onConfirmContribution}
                  disabled={!hasExecutableBuys}
                  className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Confirmar Aporte</span>
                </button>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
              <ArrowRight className="h-3.5 w-3.5" />
              <span>Informe um valor acima para gerar a lista de compras hierárquica</span>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
