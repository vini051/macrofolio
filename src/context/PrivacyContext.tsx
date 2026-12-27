import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  formatMaybeMaskedBRL,
  formatMaybeMaskedGap,
  formatMaybeMaskedUSD,
  formatMaybeMaskedUnits,
  MASK_BRL,
  MASK_DOTS,
  MASK_USD,
  PRIVACY_STORAGE_KEY,
  PrivacyContext,
  usePrivacy,
  type PrivacyContextValue,
} from './privacy'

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
