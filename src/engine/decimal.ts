import Decimal from 'decimal.js'

Decimal.set({
  precision: 20,
  rounding: Decimal.ROUND_HALF_UP,
})

export { Decimal }

export function d(value: number | string | Decimal): Decimal {
  if (value instanceof Decimal) return value
  if (typeof value === 'number' && !Number.isFinite(value)) return new Decimal(0)
  try {
    return new Decimal(value)
  } catch {
    return new Decimal(0)
  }
}

export function round2(value: Decimal | number): number {
  return d(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber()
}

export function round4(value: Decimal | number): number {
  return d(value).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber()
}

export function roundN(value: Decimal | number, places: number): number {
  return d(value).toDecimalPlaces(places, Decimal.ROUND_HALF_UP).toNumber()
}

const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const usdNumberFormatter = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

export function formatBRL(value: number): string {
  return brlFormatter.format(Number.isFinite(value) ? value : 0)
}

export function formatUSD(value: number): string {
  const safe = Number.isFinite(value) ? value : 0
  const sign = safe < 0 ? '-' : ''
  return `${sign}US$ ${usdNumberFormatter.format(Math.abs(safe))}`
}

export function formatPct(value: number, decimals = 2): string {
  const safe = Number.isFinite(value) ? value : 0
  return `${safe.toLocaleString('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}%`
}

/**
 * Formats an intuitive monetary target difference (replacing "p.p."):
 * - Negative diff -> "Faltam R$ 450,00" (or "Faltam US$ 80,00")
 * - Positive diff -> "Excesso de R$ 210,00" (or "Excesso de US$ 35,00")
 * - Near zero     -> "Na meta"
 */
export function formatMonetaryGap(
  diffBRL: number,
  options: {
    diffUSD?: number
    preferUSD?: boolean
    compact?: boolean
  } = {},
): string {
  const absBRL = Math.abs(Number.isFinite(diffBRL) ? diffBRL : 0)
  if (absBRL < 0.01) return 'Na meta'

  const useUSD = Boolean(options.preferUSD && options.diffUSD !== undefined)
  const formattedAbs = useUSD
    ? formatUSD(Math.abs(options.diffUSD ?? 0))
    : formatBRL(absBRL)

  if (diffBRL < 0) {
    return options.compact ? `Faltam ${formattedAbs}` : `Faltam ${formattedAbs}`
  }
  return options.compact ? `Excesso ${formattedAbs}` : `Excesso de ${formattedAbs}`
}

export function formatUnits(quantity: number, allowFractional: boolean, market?: string): string {
  const safe = Number.isFinite(quantity) ? quantity : 0
  if (!allowFractional) {
    return Math.round(safe).toLocaleString('pt-BR')
  }
  const maxFrac = market === 'CRYPTO' ? 6 : 5
  return safe.toLocaleString('pt-BR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxFrac,
  })
}

/**
 * Parses a localized numeric input string (supports both "2.500,50" pt-BR and "2500.50" en-US).
 */
export function parseLocaleNumber(raw: string): number {
  const cleaned = raw.trim().replace(/(US\$|R\$|[$\s%])/gi, '')
  if (!cleaned) return 0

  const hasComma = cleaned.includes(',')
  const hasDot = cleaned.includes('.')

  let normalized = cleaned
  if (hasComma && hasDot) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.')
    } else {
      normalized = cleaned.replace(/,/g, '')
    }
  } else if (hasComma) {
    normalized = cleaned.replace(',', '.')
  }

  const parsed = Number(normalized)
  return Number.isFinite(parsed) ? parsed : 0
}
