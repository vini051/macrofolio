import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  formatBRL,
  formatMonetaryGap,
  formatUSD,
  formatUnits,
} from '../engine/decimal'

const PRIVACY_STORAGE_KEY = 'macrofolio_privacy_mode'

export const MASK_DOTS = '•••••'
export const MASK_BRL = `R$ ${MASK_DOTS}`
export const MASK_USD = `US$ ${MASK_DOTS}`

export function formatMaybeMaskedBRL(value: number, isPrivacyMode: boolean): string {
  return isPrivacyMode ? MASK_BRL : formatBRL(value)
}

export function formatMaybeMaskedUSD(value: number, isPrivacyMode: boolean): string {
  return isPrivacyMode ? MASK_USD : formatUSD(value)
}

export function formatMaybeMaskedUnits(
  quantity: number,
  allowFractional: boolean,
  isPrivacyMode: boolean,
  market?: string,
): string {
  return isPrivacyMode ? MASK_DOTS : formatUnits(quantity, allowFractional, market)
}

export function formatMaybeMaskedGap(
  diffBRL: number,
  isPrivacyMode: boolean,
  options: {
    diffUSD?: number
    preferUSD?: boolean
    compact?: boolean
  } = {},
): string {
  if (!isPrivacyMode) {
    return formatMonetaryGap(diffBRL, options)
  }
  const absBRL = Math.abs(Number.isFinite(diffBRL) ? diffBRL : 0)
  if (absBRL < 0.01) return 'Na meta'
  const maskedMoney = options.preferUSD ? MASK_USD : MASK_BRL
  if (diffBRL < 0) return `Faltam ${maskedMoney}`
  return options.compact ? `Excesso ${maskedMoney}` : `Excesso de ${maskedMoney}`
}

interface PrivacyContextValue {
  isPrivacyMode: boolean
  togglePrivacyMode: () => void
  setPrivacyMode: (next: boolean) => void
  maskBRL: (value: number) => string
  maskUSD: (value: number) => string
  maskUnits: (quantity: number, allowFractional: boolean, market?: string) => string
  maskGap: (
    diffBRL: number,
    options?: { diffUSD?: number; preferUSD?: boolean; compact?: boolean },
  ) => string
}

const PrivacyContext = createContext<PrivacyContextValue | null>(null)

function readInitialPrivacyMode(): boolean {
  try {
    return localStorage.getItem(PRIVACY_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

export function PrivacyProvider({ children }: { children: ReactNode }) {
  const [isPrivacyMode, setIsPrivacyMode] = useState<boolean>(readInitialPrivacyMode)

  useEffect(() => {
    try {
      localStorage.setItem(PRIVACY_STORAGE_KEY, String(isPrivacyMode))
    } catch {
      // Ignore storage errors
    }
  }, [isPrivacyMode])

  const togglePrivacyMode = useCallback(() => {
    setIsPrivacyMode((prev) => !prev)
  }, [])

  const value = useMemo<PrivacyContextValue>(
    () => ({
      isPrivacyMode,
      togglePrivacyMode,
      setPrivacyMode: setIsPrivacyMode,
      maskBRL: (val) => formatMaybeMaskedBRL(val, isPrivacyMode),
      maskUSD: (val) => formatMaybeMaskedUSD(val, isPrivacyMode),
      maskUnits: (qty, frac, market) =>
        formatMaybeMaskedUnits(qty, frac, isPrivacyMode, market),
      maskGap: (diffBRL, opts) => formatMaybeMaskedGap(diffBRL, isPrivacyMode, opts),
    }),
    [isPrivacyMode, togglePrivacyMode],
  )

  return <PrivacyContext.Provider value={value}>{children}</PrivacyContext.Provider>
}

export function usePrivacy(): PrivacyContextValue {
  const ctx = useContext(PrivacyContext)
  if (!ctx) {
    return {
      isPrivacyMode: false,
      togglePrivacyMode: () => {},
      setPrivacyMode: () => {},
      maskBRL: formatBRL,
      maskUSD: formatUSD,
      maskUnits: formatUnits,
      maskGap: formatMonetaryGap,
    }
  }
  return ctx
}

interface MaskedValueProps {
  /** Real formatted string when privacy mode is OFF */
  value: string
  /** Optional custom mask string (defaults to "•••••") */
  mask?: string
  /** Optional prefix preserved before mask when no custom mask is given */
  currency?: 'BRL' | 'USD'
  className?: string
  title?: string
}

/**
 * Standardized privacy-aware numeric display component.
 * Uses tabular-nums and stable inline rendering to prevent card layout jitter.
 */
export function MaskedValue({
  value,
  mask,
  currency,
  className = '',
  title,
}: MaskedValueProps) {
  const { isPrivacyMode } = usePrivacy()
  const resolvedMask =
    mask ?? (currency === 'BRL' ? MASK_BRL : currency === 'USD' ? MASK_USD : MASK_DOTS)

  return (
    <span
      className={`tabular-nums ${className}`}
      title={isPrivacyMode ? 'Valor oculto (Modo Privacidade)' : title}
      aria-label={isPrivacyMode ? 'Valor oculto' : value}
    >
      {isPrivacyMode ? resolvedMask : value}
    </span>
  )
}
