import { collectAllAssets } from '../engine/treeEngine'
import { isTauriRuntime } from '../storage/portfolioDb'
import type { AssetNode, CategoryNode, PortfolioNode } from '../types/portfolio'

const FETCH_TIMEOUT_MS = 9000
const BRAPI_REQUEST_DELAY_MS = 200
const YAHOO_REQUEST_DELAY_MS = 120

const CRYPTO_COINGECKO_IDS: Record<string, string> = {
  BTC: 'bitcoin',
  ETH: 'ethereum',
  SOL: 'solana',
  USDT: 'tether',
  USDC: 'usd-coin',
  BNB: 'binancecoin',
  XRP: 'ripple',
  ADA: 'cardano',
  AVAX: 'avalanche-2',
  LINK: 'chainlink',
  DOT: 'polkadot',
  MATIC: 'matic-network',
  POL: 'polygon-ecosystem-token',
  DOGE: 'dogecoin',
  LTC: 'litecoin',
  SUI: 'sui',
  ARB: 'arbitrum',
  OP: 'optimism',
}

export interface MarketFetchOptions {
  /** Custom JSON fetcher (used in unit tests) */
  fetcher?: <T>(url: string, timeoutMs?: number) => Promise<T>
  /** Delay between sequential brapi.dev calls in ms (default 200ms) */
  brapiDelayMs?: number
  /** Delay between sequential Yahoo Finance calls in ms (default 120ms) */
  yahooDelayMs?: number
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Resolves exact provider symbols for an asset, honoring optional `apiTicker`
 * (e.g. "VWRA.L" for LSE, "SMH" for NASDAQ, "ITUB3.SA" for B3) and falling back
 * to market-based inference when `apiTicker` is omitted.
 */
export function resolveMarketSymbols(
  asset: Pick<AssetNode, 'ticker' | 'apiTicker' | 'market' | 'currency'>,
): {
  yahooSymbol: string
  brapiTicker: string
  cryptoBase: string
} {
  const display = asset.ticker.trim().toUpperCase()
  const explicit = asset.apiTicker?.trim().toUpperCase() || ''

  if (asset.market === 'B3') {
    const yahooSymbol = explicit
      ? explicit.includes('.')
        ? explicit
        : `${explicit}.SA`
      : display.includes('.')
        ? display
        : `${display}.SA`
    const brapiTicker = (explicit || display).replace(/\.SA$/i, '')
    return { yahooSymbol, brapiTicker, cryptoBase: brapiTicker }
  }

  if (asset.market === 'CRYPTO') {
    const base = (explicit || display).replace(/(-USD|-BRL|USDT|BRL)$/i, '')
    return {
      yahooSymbol: explicit || `${base}-${asset.currency}`,
      brapiTicker: base,
      cryptoBase: base,
    }
  }

  // US / International (NASDAQ, NYSE, LSE .L, etc.)
  const yahooSymbol = explicit || display
  return { yahooSymbol, brapiTicker: yahooSymbol, cryptoBase: yahooSymbol }
}

/**
 * Fetches JSON via native Rust `reqwest` command (`fetch_url_text`) when running
 * inside Tauri desktop (bypassing WebView2 CORS completely), falling back to
 * `window.fetch()` in standard web browsers.
 */
export async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<T> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core')
    const rawText = await invoke<string>('fetch_url_text', { url, timeoutMs })
    return JSON.parse(rawText) as T
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
      },
    })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`)
    }
    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

export interface FxFetchResult {
  rate: number | null
  provider?: string
  error?: string
}

async function fetchYahooChartPrice(
  yahooSymbol: string,
  fetcher: <T>(url: string, timeoutMs?: number) => Promise<T>,
): Promise<number | null> {
  const urls = [
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      yahooSymbol,
    )}?interval=1d&range=1d`,
    `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      yahooSymbol,
    )}?interval=1d&range=1d`,
  ]
  for (const url of urls) {
    try {
      const data = await fetcher<{
        chart?: {
          result?: Array<{
            meta?: { regularMarketPrice?: number; previousClose?: number }
          }>
        }
      }>(url, 8000)
      const meta = data?.chart?.result?.[0]?.meta
      const price = meta?.regularMarketPrice ?? meta?.previousClose
      if (typeof price === 'number' && Number.isFinite(price) && price > 0) {
        return price
      }
    } catch {
      // Try secondary Yahoo host
    }
  }
  return null
}

/**
 * Fetches live USD/BRL rate from AwesomeAPI (free, no key) with ExchangeRate-API
 * and Yahoo Finance (`USDBRL=X`) fallbacks.
 */
export async function fetchUsdBrlRate(
  options?: Pick<MarketFetchOptions, 'fetcher'>,
): Promise<FxFetchResult> {
  const fetcher = options?.fetcher ?? fetchJsonWithTimeout

  try {
    const data = await fetcher<{
      USDBRL?: { bid?: string; ask?: string }
    }>('https://economia.awesomeapi.com.br/json/last/USD-BRL')
    const raw = data?.USDBRL?.bid ?? data?.USDBRL?.ask
    const rate = raw ? Number(raw) : NaN
    if (Number.isFinite(rate) && rate > 0) {
      return { rate, provider: 'AwesomeAPI' }
    }
  } catch {
    // Try secondary open provider
  }

  try {
    const data = await fetcher<{ rates?: { BRL?: number } }>(
      'https://open.er-api.com/v6/latest/USD',
    )
    const rate = data?.rates?.BRL
    if (typeof rate === 'number' && Number.isFinite(rate) && rate > 0) {
      return { rate, provider: 'ExchangeRate-API' }
    }
  } catch {
    // Try Yahoo Finance FX fallback
  }

  const yfFx = await fetchYahooChartPrice('USDBRL=X', fetcher)
  if (yfFx !== null) {
    return { rate: yfFx, provider: 'Yahoo Finance' }
  }

  return {
    rate: null,
    error: 'Não foi possível obter câmbio USD/BRL online. Mantendo taxa atual.',
  }
}

interface QuoteUpdate {
  price?: number
  provider?: string
  error?: string
}

async function fetchCryptoQuotes(
  assets: AssetNode[],
  fetcher: <T>(url: string, timeoutMs?: number) => Promise<T>,
  yahooDelayMs: number,
): Promise<Map<string, QuoteUpdate>> {
  const results = new Map<string, QuoteUpdate>()
  if (assets.length === 0) return results

  const cgIds = new Set<string>()
  for (const a of assets) {
    const { cryptoBase } = resolveMarketSymbols(a)
    const cgId = CRYPTO_COINGECKO_IDS[cryptoBase]
    if (cgId) cgIds.add(cgId)
  }

  if (cgIds.size > 0) {
    try {
      const idsParam = Array.from(cgIds).join(',')
      const data = await fetcher<Record<string, { usd?: number; brl?: number }>>(
        `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(
          idsParam,
        )}&vs_currencies=usd,brl`,
      )

      for (const asset of assets) {
        const { cryptoBase } = resolveMarketSymbols(asset)
        const cgId = CRYPTO_COINGECKO_IDS[cryptoBase]
        const entry = cgId ? data[cgId] : undefined
        const price = asset.currency === 'BRL' ? entry?.brl : entry?.usd
        if (typeof price === 'number' && Number.isFinite(price) && price > 0) {
          results.set(asset.id, { price, provider: 'CoinGecko' })
        }
      }
    } catch {
      // Fallback per-ticker to Binance / Yahoo Finance
    }
  }

  const missing = assets.filter((a) => !results.has(a.id))
  for (let i = 0; i < missing.length; i++) {
    const asset = missing[i]
    if (i > 0 && yahooDelayMs > 0) {
      await sleep(yahooDelayMs)
    }

    const { cryptoBase, yahooSymbol } = resolveMarketSymbols(asset)
    const symbol = `${cryptoBase}${asset.currency === 'BRL' ? 'BRL' : 'USDT'}`
    try {
      const data = await fetcher<{ price?: string }>(
        `https://api.binance.com/api/v3/ticker/price?symbol=${encodeURIComponent(symbol)}`,
      )
      const price = data?.price ? Number(data.price) : NaN
      if (Number.isFinite(price) && price > 0) {
        results.set(asset.id, { price, provider: 'Binance' })
        continue
      }
    } catch {
      // Fallback to Yahoo Finance crypto pair (e.g. BTC-USD)
    }

    const yfPrice = await fetchYahooChartPrice(yahooSymbol, fetcher)
    if (yfPrice !== null) {
      results.set(asset.id, { price: yfPrice, provider: 'Yahoo Finance' })
      continue
    }

    results.set(asset.id, {
      error: 'Cotação cripto indisponível no momento (edite manualmente se desejar).',
    })
  }

  return results
}

/**
 * Fetches B3 quotes sequentially with pacing (default 200ms) to avoid brapi.dev
 * HTTP 429 burst rate limits, automatically falling back to Yahoo Finance (.SA)
 * whenever brapi.dev fails, hits quota/429, or lacks a token.
 */
async function fetchB3Quotes(
  assets: AssetNode[],
  brapiToken: string | undefined,
  fetcher: <T>(url: string, timeoutMs?: number) => Promise<T>,
  brapiDelayMs: number,
  yahooDelayMs: number,
): Promise<Map<string, QuoteUpdate>> {
  const results = new Map<string, QuoteUpdate>()
  if (assets.length === 0) return results

  const trimmedToken = brapiToken?.trim() || ''
  const tokenParam = trimmedToken ? `?token=${encodeURIComponent(trimmedToken)}` : ''
  let brapiRateLimited = false

  for (let i = 0; i < assets.length; i++) {
    const asset = assets[i]
    if (i > 0) {
      await sleep(brapiRateLimited ? yahooDelayMs : brapiDelayMs)
    }

    const { brapiTicker, yahooSymbol } = resolveMarketSymbols(asset)

    if (!brapiRateLimited) {
      try {
        const data = await fetcher<{
          results?: Array<{ regularMarketPrice?: number }>
        }>(`https://brapi.dev/api/quote/${encodeURIComponent(brapiTicker)}${tokenParam}`)
        const price = data?.results?.[0]?.regularMarketPrice
        if (typeof price === 'number' && Number.isFinite(price) && price > 0) {
          results.set(asset.id, { price, provider: 'brapi.dev' })
          continue
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (msg.includes('429')) {
          brapiRateLimited = true
        }
        // Automatic fallback to Yahoo Finance (.SA)
      }
    }

    const yfPrice = await fetchYahooChartPrice(yahooSymbol, fetcher)
    if (yfPrice !== null) {
      results.set(asset.id, { price: yfPrice, provider: 'Yahoo Finance' })
      continue
    }

    results.set(asset.id, {
      error: isTauriRuntime()
        ? `Não foi possível obter cotação para ${yahooSymbol} (brapi.dev e Yahoo Finance indisponíveis).`
        : trimmedToken
          ? `Ticker ${yahooSymbol} indisponível ou bloqueado por CORS no navegador.`
          : 'brapi.dev atingiu limite ou exige token; fallback Yahoo Finance bloqueado por CORS no navegador.',
    })
  }

  return results
}

/**
 * Fetches US (NYSE/NASDAQ) and International/London LSE (.L) quotes via Yahoo Finance
 * chart endpoint (`meta.regularMarketPrice`), paced sequentially to avoid burst limits.
 */
async function fetchUsQuotes(
  assets: AssetNode[],
  fetcher: <T>(url: string, timeoutMs?: number) => Promise<T>,
  yahooDelayMs: number,
): Promise<Map<string, QuoteUpdate>> {
  const results = new Map<string, QuoteUpdate>()
  if (assets.length === 0) return results

  for (let i = 0; i < assets.length; i++) {
    const asset = assets[i]
    if (i > 0 && yahooDelayMs > 0) {
      await sleep(yahooDelayMs)
    }

    const { yahooSymbol } = resolveMarketSymbols(asset)
    const yfPrice = await fetchYahooChartPrice(yahooSymbol, fetcher)
    if (yfPrice !== null) {
      results.set(asset.id, { price: yfPrice, provider: 'Yahoo Finance' })
      continue
    }

    results.set(asset.id, {
      error: isTauriRuntime()
        ? `Cotação ${yahooSymbol} indisponível no Yahoo Finance no momento. Verifique o ticker API ou tente novamente.`
        : `Cotação ${yahooSymbol} indisponível no navegador (CORS). Edite manualmente ou atualize no app Windows Tauri.`,
    })
  }

  return results
}

export interface MarketSyncSummary {
  updatedRoot: CategoryNode
  usdBrlRate: number
  usdBrlUpdated: boolean
  usdBrlProvider?: string
  updatedCount: number
  failedCount: number
  totalAssets: number
  syncedAt: string
}

export async function syncAllMarketQuotes(
  root: CategoryNode,
  currentUsdBrlRate: number,
  brapiToken?: string,
  options?: MarketFetchOptions,
): Promise<MarketSyncSummary> {
  const fetcher = options?.fetcher ?? fetchJsonWithTimeout
  const brapiDelayMs = options?.brapiDelayMs ?? BRAPI_REQUEST_DELAY_MS
  const yahooDelayMs = options?.yahooDelayMs ?? YAHOO_REQUEST_DELAY_MS

  const assets = collectAllAssets(root)
  const b3Assets = assets.filter((a) => a.market === 'B3')
  const usAssets = assets.filter((a) => a.market === 'US')
  const cryptoAssets = assets.filter((a) => a.market === 'CRYPTO')

  const [fxResult, b3Map, usMap, cryptoMap] = await Promise.all([
    fetchUsdBrlRate({ fetcher }),
    fetchB3Quotes(b3Assets, brapiToken, fetcher, brapiDelayMs, yahooDelayMs),
    fetchUsQuotes(usAssets, fetcher, yahooDelayMs),
    fetchCryptoQuotes(cryptoAssets, fetcher, yahooDelayMs),
  ])

  const combined = new Map<string, QuoteUpdate>([
    ...b3Map.entries(),
    ...usMap.entries(),
    ...cryptoMap.entries(),
  ])

  const syncedAt = new Date().toISOString()
  let updatedCount = 0
  let failedCount = 0

  function applyUpdates(node: PortfolioNode): PortfolioNode {
    if (node.type === 'asset') {
      const upd = combined.get(node.id)
      if (upd?.price && Number.isFinite(upd.price) && upd.price > 0) {
        updatedCount += 1
        const { priceError: _clearedError, ...cleanNode } = node
        return {
          ...cleanNode,
          currentPrice: Number(
            upd.price.toFixed(node.market === 'CRYPTO' && upd.price < 10 ? 4 : 2),
          ),
          priceSource: 'api',
          priceUpdatedAt: syncedAt,
        }
      }
      if (upd?.error) {
        failedCount += 1
        return {
          ...node,
          priceError: upd.error,
        }
      }
      return node
    }
    return {
      ...node,
      children: node.children.map(applyUpdates),
    }
  }

  const updatedRoot = applyUpdates(root) as CategoryNode

  return {
    updatedRoot,
    usdBrlRate: fxResult.rate ?? currentUsdBrlRate,
    usdBrlUpdated: fxResult.rate !== null,
    usdBrlProvider: fxResult.provider,
    updatedCount,
    failedCount,
    totalAssets: assets.length,
    syncedAt,
  }
}
