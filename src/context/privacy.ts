import { createContext, useContext } from 'react'
import {
  formatBRL,
  formatMonetaryGap,
  formatUSD,
  formatUnits,
} from '../engine/decimal'

export const PRIVACY_STORAGE_KEY = 'macrofolio_privacy_mode'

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

export interface PrivacyContextValue {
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

export const PrivacyContext = createContext<PrivacyContextValue | null>(null)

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
