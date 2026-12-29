import { Decimal } from '../engine/decimal'
import { buildNewAssetNode } from '../engine/nodeBuilders'
import {
  addChildNode,
  collectAllAssets,
  collectAllCategories,
  updateNodeData,
} from '../engine/treeEngine'
import {
  isTauriRuntime,
  readIndexedDBKey,
  writeIndexedDBKey,
} from '../storage/portfolioDb'
import type {
  AssetMarket,
  AssetNode,
  CategoryNode,
  CurrencyCode,
  TargetLockMode,
} from '../types/portfolio'
import type { B3ParseReport } from './b3Importer'

export const INTEGRATIONS_CONFIG_STORAGE_KEY = 'macrofolio_integrations_config_v1'

export type CustodyProvider = 'b3' | 'ibkr' | 'bitcoin'

export interface CustodyIntegrationsConfig {
  ibkrQueryId: string
  btcIdentifiersText: string
  lastB3ImportAt?: string | null
  lastIbkrSyncAt?: string | null
  lastBtcSyncAt?: string | null
}

export const DEFAULT_INTEGRATIONS_CONFIG: CustodyIntegrationsConfig = {
  ibkrQueryId: '',
  btcIdentifiersText: '',
  lastB3ImportAt: null,
  lastIbkrSyncAt: null,
  lastBtcSyncAt: null,
}

export interface IbkrPositionRecord {
  symbol: string
  apiTicker: string
  position: number
  currency: string
  listingExchange: string
  description?: string | null
  markPrice?: number | null
}

export interface IbkrFlexResult {
  positions: IbkrPositionRecord[]
  statementDate?: string | null
}

export interface IbkrSendRequestParsed {
  status: string
  referenceCode?: string
  url?: string
  errorCode?: string
  errorMessage?: string
}

export type IbkrStatementParsed =
  | { kind: 'in_progress'; errorCode: string; errorMessage: string }
  | { kind: 'failed'; errorCode?: string; errorMessage: string }
  | { kind: 'ready'; positions: IbkrPositionRecord[]; statementDate?: string }

export interface BtcAddressSummary {
  address: string
  confirmedSats: number
  mempoolSats: number
  totalSats: number
  txCount: number
}

export interface BtcOnChainBalanceResult {
  totalBtc: number
  totalSats: number
  confirmedSats: number
  mempoolSats: number
  scannedAddresses: number
  fundedAddresses: number
  providerUsed: string
  addresses: BtcAddressSummary[]
}

export interface CustodyImportedPosition {
  provider: CustodyProvider
  ticker: string
  apiTicker?: string
  name: string
  foundQuantity: number
  market: AssetMarket
  currency: CurrencyCode
  allowFractional: boolean
  suggestedPrice?: number
  tag?: string
  detailNote?: string
}

export interface CustodyDiffRow {
  rowKey: string
  provider: CustodyProvider
  ticker: string
  apiTicker?: string
  name: string
  matchedAssetId: string | null
  matchedAssetPath: string[] | null
  currentQuantity: number
  foundQuantity: number
  deltaQuantity: number
  isDivergent: boolean
  isNewAsset: boolean
  selected: boolean
  market: AssetMarket
  currency: CurrencyCode
  allowFractional: boolean
  suggestedPrice?: number
  tag?: string
  detailNote?: string
  /** Target category ID chosen by the user when `isNewAsset` is true */
  targetCategoryId: string
}

export function sanitizeIntegrationsConfig(raw: unknown): CustodyIntegrationsConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_INTEGRATIONS_CONFIG }
  }
  const obj = raw as Record<string, unknown>
  return {
    ibkrQueryId: typeof obj.ibkrQueryId === 'string' ? obj.ibkrQueryId.trim() : '',
    btcIdentifiersText: typeof obj.btcIdentifiersText === 'string' ? obj.btcIdentifiersText : '',
    lastB3ImportAt: typeof obj.lastB3ImportAt === 'string' ? obj.lastB3ImportAt : null,
    lastIbkrSyncAt: typeof obj.lastIbkrSyncAt === 'string' ? obj.lastIbkrSyncAt : null,
    lastBtcSyncAt: typeof obj.lastBtcSyncAt === 'string' ? obj.lastBtcSyncAt : null,
  }
}

export function loadIntegrationsConfigSync(): CustodyIntegrationsConfig {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_INTEGRATIONS_CONFIG }
    const raw = localStorage.getItem(INTEGRATIONS_CONFIG_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_INTEGRATIONS_CONFIG }
    return sanitizeIntegrationsConfig(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_INTEGRATIONS_CONFIG }
  }
}

export async function loadIntegrationsConfigAsync(): Promise<CustodyIntegrationsConfig> {
  try {
    const idb = await readIndexedDBKey<unknown>(INTEGRATIONS_CONFIG_STORAGE_KEY)
    if (idb && typeof idb === 'object') {
      const sanitized = sanitizeIntegrationsConfig(idb)
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(INTEGRATIONS_CONFIG_STORAGE_KEY, JSON.stringify(sanitized))
        }
      } catch {
        // Ignore mirror errors
      }
      return sanitized
    }
  } catch {
    // Fall back to localStorage mirror
  }

  return loadIntegrationsConfigSync()
}

export async function saveIntegrationsConfig(
  config: CustodyIntegrationsConfig,
): Promise<CustodyIntegrationsConfig> {
  const sanitized = sanitizeIntegrationsConfig(config)
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(INTEGRATIONS_CONFIG_STORAGE_KEY, JSON.stringify(sanitized))
    }
  } catch {
    // Ignore storage quota errors
  }

  try {
    await writeIndexedDBKey(INTEGRATIONS_CONFIG_STORAGE_KEY, sanitized)
  } catch {
    // IndexedDB unavailable in non-browser tests
  }

  return sanitized
}

// ============================================================================
// IBKR FLEX XML PARSERS (Pure TypeScript mirror for unit testing & web fallback)
// ============================================================================

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
}

function readXmlTagText(xml: string, tag: string): string | undefined {
  const match = xml.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i'))
  if (!match) return undefined
  const val = decodeXmlEntities(match[1].trim())
  return val.length > 0 ? val : undefined
}

function parseXmlAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const regex = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let m: RegExpExecArray | null
  while ((m = regex.exec(rawAttrs)) !== null) {
    const val = m[2] !== undefined ? m[2] : (m[3] ?? '')
    attrs[m[1]] = decodeXmlEntities(val)
  }
  return attrs
}

export function mapIbkrApiTicker(symbol: string, listingExchange: string): string {
  const cleanSymbol = symbol.trim().toUpperCase()
  const exch = listingExchange.trim().toUpperCase()
  if (!cleanSymbol.includes('.') && (exch === 'LSE' || exch === 'LSEETF')) {
    return `${cleanSymbol}.L`
  }
  return cleanSymbol
}

export function parseIbkrSendRequestXml(xml: string): IbkrSendRequestParsed {
  const status = readXmlTagText(xml, 'Status') ?? ''
  if (!status) {
    throw new Error('Resposta XML inesperada do IBKR Flex Web Service (tag <Status> ausente).')
  }
  return {
    status,
    referenceCode: readXmlTagText(xml, 'ReferenceCode'),
    url: readXmlTagText(xml, 'Url'),
    errorCode: readXmlTagText(xml, 'ErrorCode'),
    errorMessage: readXmlTagText(xml, 'ErrorMessage'),
  }
}

export function parseIbkrStatementXml(xml: string): IbkrStatementParsed {
  const status = readXmlTagText(xml, 'Status')
  const errorCode = readXmlTagText(xml, 'ErrorCode')
  const errorMessage = readXmlTagText(xml, 'ErrorMessage')

  if (status && (status.toLowerCase() === 'fail' || status.toLowerCase() === 'warn')) {
    const msg = errorMessage ?? 'Erro desconhecido ao obter relatório da IBKR.'
    if (errorCode === '1019' || msg.toLowerCase().includes('generation in progress')) {
      return {
        kind: 'in_progress',
        errorCode: errorCode ?? '1019',
        errorMessage: msg,
      }
    }
    return {
      kind: 'failed',
      errorCode,
      errorMessage: msg,
    }
  }

  const stmtMatch = xml.match(/<FlexStatement\b([^>]*)>/i)
  const stmtAttrs = stmtMatch ? parseXmlAttributes(stmtMatch[1]) : {}
  const statementDate = stmtAttrs.toDate || stmtAttrs.whenGenerated || undefined

  interface RawPos {
    tagName: 'OpenPosition' | 'Position'
    symbol: string
    apiTicker: string
    position: number
    currency: string
    listingExchange: string
    description?: string
    markPrice?: number
    levelOfDetail: string
  }

  const rawRows: RawPos[] = []
  const tagRegex = /<(OpenPosition|Position)\b([^>]*?)\/?\s*>/gi
  let match: RegExpExecArray | null
  while ((match = tagRegex.exec(xml)) !== null) {
    const tagName = match[1].toLowerCase() === 'openposition' ? 'OpenPosition' : 'Position'
    const attrs = parseXmlAttributes(match[2])
    const assetCategory = (attrs.assetCategory ?? '').trim().toUpperCase()
    if (assetCategory === 'CASH') continue

    const rawSymbol = (attrs.symbol ?? attrs.ticker ?? '').trim().toUpperCase()
    if (!rawSymbol) continue

    const posNum = Number((attrs.position ?? attrs.quantity ?? '').replace(/,/g, '').trim())
    if (!Number.isFinite(posNum)) continue

    const listingExchange = (attrs.listingExchange ?? '').trim().toUpperCase()
    const currency = (attrs.currency ?? 'USD').trim().toUpperCase() || 'USD'
    const description = attrs.description?.trim() || undefined
    const markPriceNum = Number((attrs.markPrice ?? attrs.closePrice ?? '').replace(/,/g, '').trim())
    const markPrice = Number.isFinite(markPriceNum) && markPriceNum > 0 ? markPriceNum : undefined
    const levelOfDetail = (attrs.levelOfDetail ?? '').trim().toUpperCase()

    rawRows.push({
      tagName,
      symbol: rawSymbol,
      apiTicker: mapIbkrApiTicker(rawSymbol, listingExchange),
      position: posNum,
      currency,
      listingExchange,
      description,
      markPrice,
      levelOfDetail,
    })
  }

  const hasOpenPositions = rawRows.some((r) => r.tagName === 'OpenPosition')
  const preferred = hasOpenPositions
    ? rawRows.filter((r) => r.tagName === 'OpenPosition')
    : rawRows

  const grouped = new Map<string, RawPos[]>()
  for (const row of preferred) {
    const list = grouped.get(row.apiTicker)
    if (list) list.push(row)
    else grouped.set(row.apiTicker, [row])
  }

  const positions: IbkrPositionRecord[] = []
  for (const [apiTicker, rows] of grouped.entries()) {
    const hasSummary = rows.some((r) => r.levelOfDetail === 'SUMMARY')
    const effective = hasSummary ? rows.filter((r) => r.levelOfDetail === 'SUMMARY') : rows
    const first = effective[0]
    if (!first) continue

    const total = effective.reduce((acc, r) => acc.plus(new Decimal(r.position)), new Decimal(0))
    if (total.lte(0)) continue

    positions.push({
      symbol: first.symbol,
      apiTicker,
      position: total.toDecimalPlaces(8).toNumber(),
      currency: first.currency,
      listingExchange: first.listingExchange,
      description: effective.find((r) => r.description)?.description ?? null,
      markPrice: effective.find((r) => r.markPrice !== undefined)?.markPrice ?? null,
    })
  }

  positions.sort((a, b) => a.apiTicker.localeCompare(b.apiTicker))
  return { kind: 'ready', positions, statementDate }
}

// ============================================================================
// CONNECTOR EXECUTION WRAPPERS
// ============================================================================

export async function fetchIbkrFlexPositions(
  token: string,
  queryId: string,
): Promise<IbkrFlexResult> {
  const cleanToken = token.trim()
  const cleanQueryId = queryId.trim()
  if (!cleanToken) {
    throw new Error('Informe o Flex Token da Interactive Brokers.')
  }
  if (!cleanQueryId || !/^\d+$/.test(cleanQueryId)) {
    throw new Error('Query ID da Interactive Brokers inválido (informe apenas dígitos).')
  }

  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<IbkrFlexResult>('ibkr_fetch_flex_positions', {
      token: cleanToken,
      queryId: cleanQueryId,
    })
  }

  throw new Error(
    'A sincronização direta com a Interactive Brokers (Flex Web Service) requer o aplicativo nativo MacroFolio (Windows ou Android) devido à política de CORS da corretora.',
  )
}

export function splitBitcoinIdentifiers(rawText: string): string[] {
  return rawText
    .split(/[\r\n,;]+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

export async function fetchBitcoinOnChainBalance(
  identifiers: string[],
): Promise<BtcOnChainBalanceResult> {
  const cleaned = identifiers.map((i) => i.trim()).filter(Boolean)
  if (cleaned.length === 0) {
    throw new Error(
      'Informe ao menos um endereço Bitcoin (bc1q..., 1..., 3...) ou chave pública watch-only (zpub/xpub/wpkh).',
    )
  }

  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<BtcOnChainBalanceResult>('btc_fetch_onchain_balance', {
      identifiers: cleaned,
    })
  }

  // Web browser preview fallback (direct addresses only; xpub/zpub derivation runs natively in Rust)
  const hasExtendedKey = cleaned.some((item) =>
    /^(zpub|xpub|ypub|wpkh\(|sh\(wpkh\(|pkh\()/i.test(item),
  )
  if (hasExtendedKey) {
    throw new Error(
      'A derivação local watch-only de chaves estendidas (zpub/xpub/wpkh) está disponível no aplicativo nativo Windows e Android.',
    )
  }

  const uniqueAddrs = Array.from(new Set(cleaned))
  const summaries: BtcAddressSummary[] = []
  let providerUsed = 'blockstream.info'

  interface EsploraWebAddressResponse {
    chain_stats?: { funded_txo_sum?: number; spent_txo_sum?: number; tx_count?: number }
    mempool_stats?: { funded_txo_sum?: number; spent_txo_sum?: number; tx_count?: number }
  }

  for (const addr of uniqueAddrs) {
    let data: EsploraWebAddressResponse | null = null

    for (const [base, label] of [
      ['https://blockstream.info/api', 'blockstream.info'],
      ['https://mempool.space/api', 'mempool.space'],
    ] as const) {
      try {
        const res = await fetch(`${base}/address/${encodeURIComponent(addr)}`)
        if (res.ok) {
          data = (await res.json()) as EsploraWebAddressResponse
          providerUsed = label
          break
        }
      } catch {
        // Try fallback provider
      }
    }

    if (!data) {
      throw new Error(`Não foi possível consultar o endereço ${addr} em blockstream.info ou mempool.space.`)
    }

    const confirmedSats =
      (data.chain_stats?.funded_txo_sum ?? 0) - (data.chain_stats?.spent_txo_sum ?? 0)
    const mempoolSats =
      (data.mempool_stats?.funded_txo_sum ?? 0) - (data.mempool_stats?.spent_txo_sum ?? 0)
    const txCount = (data.chain_stats?.tx_count ?? 0) + (data.mempool_stats?.tx_count ?? 0)
    summaries.push({
      address: addr,
      confirmedSats,
      mempoolSats,
      totalSats: confirmedSats + mempoolSats,
      txCount,
    })
  }

  const confirmedSats = summaries.reduce((acc, s) => acc + s.confirmedSats, 0)
  const mempoolSats = summaries.reduce((acc, s) => acc + s.mempoolSats, 0)
  const totalSats = Math.max(0, confirmedSats + mempoolSats)
  const totalBtc = new Decimal(totalSats).div(100_000_000).toDecimalPlaces(8).toNumber()

  return {
    totalBtc,
    totalSats,
    confirmedSats,
    mempoolSats,
    scannedAddresses: uniqueAddrs.length,
    fundedAddresses: summaries.filter((s) => s.totalSats > 0).length,
    providerUsed,
    addresses: summaries,
  }
}

// ============================================================================
// CONVERSION TO UNIVERSAL DIFF ROWS & SAFE APPLICATION
// ============================================================================

export function b3ReportToImportedPositions(report: B3ParseReport): CustodyImportedPosition[] {
  return report.positions.map((pos) => {
    const detailParts: string[] = []
    if (pos.lendingDoadorQuantity > 0) {
      if (pos.freeQuantity > 0) {
        detailParts.push(
          `${pos.freeQuantity} custódia + ${pos.lendingDoadorQuantity} emprestadas (Doador)`,
        )
      } else {
        detailParts.push(`${pos.lendingDoadorQuantity} emprestadas (Doador)`)
      }
    } else if (pos.rowsMerged > 1) {
      detailParts.push(`${pos.rowsMerged} linhas consolidadas`)
    }

    return {
      provider: 'b3',
      ticker: pos.ticker,
      name: pos.name,
      foundQuantity: pos.totalQuantity,
      market: 'B3',
      currency: 'BRL',
      allowFractional: false,
      suggestedPrice: pos.closingPrice,
      tag: pos.assetKind === 'fii' ? 'FII' : 'B3',
      detailNote: detailParts.length > 0 ? detailParts.join(' • ') : undefined,
    }
  })
}

export function ibkrResultToImportedPositions(result: IbkrFlexResult): CustodyImportedPosition[] {
  return result.positions.map((pos) => {
    const displayTicker = pos.apiTicker.endsWith('.L') ? pos.apiTicker : pos.symbol
    const detailParts: string[] = []
    if (pos.listingExchange) detailParts.push(pos.listingExchange)
    if (pos.currency && pos.currency !== 'USD') detailParts.push(pos.currency)

    return {
      provider: 'ibkr',
      ticker: displayTicker,
      apiTicker: pos.apiTicker !== displayTicker ? pos.apiTicker : pos.apiTicker,
      name: pos.description?.trim() || displayTicker,
      foundQuantity: pos.position,
      market: 'US',
      currency: pos.currency === 'BRL' ? 'BRL' : 'USD',
      allowFractional: true,
      suggestedPrice: pos.markPrice ?? undefined,
      tag: pos.listingExchange === 'LSE' || pos.listingExchange === 'LSEETF' ? 'LSE' : 'IBKR',
      detailNote: detailParts.length > 0 ? detailParts.join(' • ') : undefined,
    }
  })
}

export function btcResultToImportedPositions(
  result: BtcOnChainBalanceResult,
): CustodyImportedPosition[] {
  const detail = `${result.fundedAddresses} end. com saldo • ${result.scannedAddresses} verificado(s) via ${result.providerUsed}`
  return [
    {
      provider: 'bitcoin',
      ticker: 'BTC',
      apiTicker: 'BTC-USD',
      name: 'Bitcoin',
      foundQuantity: result.totalBtc,
      market: 'CRYPTO',
      currency: 'USD',
      allowFractional: true,
      tag: 'Criptoativos',
      detailNote: detail,
    },
  ]
}

function normalizeSymbolForMatch(raw: string | undefined): string {
  return (raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\.SA$/i, '')
}

function findMatchingAsset(
  assets: AssetNode[],
  imported: CustodyImportedPosition,
): AssetNode | null {
  const targetTicker = normalizeSymbolForMatch(imported.ticker)
  const targetApi = normalizeSymbolForMatch(imported.apiTicker)
  const targetBase = targetTicker.replace(/\.L$/i, '').replace(/(-USD|-BRL)$/i, '')

  // 1) Exact match on apiTicker or ticker
  for (const asset of assets) {
    const assetTicker = normalizeSymbolForMatch(asset.ticker)
    const assetApi = normalizeSymbolForMatch(asset.apiTicker)
    if (
      assetTicker === targetTicker ||
      (targetApi && (assetApi === targetApi || assetTicker === targetApi)) ||
      (assetApi && assetApi === targetTicker)
    ) {
      return asset
    }
  }

  // 2) Cross-match LSE ".L" or crypto "-USD" suffix cleanly (e.g. portfolio has "VWRA" with apiTicker "VWRA.L", or "BTC")
  for (const asset of assets) {
    const assetTicker = normalizeSymbolForMatch(asset.ticker)
    const assetApi = normalizeSymbolForMatch(asset.apiTicker)
    const assetBase = assetTicker.replace(/\.L$/i, '').replace(/(-USD|-BRL)$/i, '')
    const assetApiBase = assetApi.replace(/\.L$/i, '').replace(/(-USD|-BRL)$/i, '')

    if (
      (assetBase && assetBase === targetBase) ||
      (assetApiBase && assetApiBase === targetBase)
    ) {
      // Avoid cross-market collisions (e.g., B3 vs US) unless crypto/US match
      if (asset.market === imported.market) {
        return asset
      }
    }
  }

  return null
}

function collectAssetPaths(
  node: CategoryNode,
  prefix: string[] = [],
  out = new Map<string, string[]>(),
): Map<string, string[]> {
  const path = [...prefix, node.name]
  for (const child of node.children) {
    if (child.type === 'asset') {
      out.set(child.id, path)
    } else {
      collectAssetPaths(child, path, out)
    }
  }
  return out
}

function normalizeAsciiLower(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

export function suggestDefaultCategoryId(
  root: CategoryNode,
  imported: CustodyImportedPosition,
): string {
  const categories = collectAllCategories(root)
  const nonRoot = categories.filter((c) => c.id !== root.id)
  if (nonRoot.length === 0) return root.id

  const pick = (predicates: Array<(pathStr: string) => boolean>): string => {
    for (const pred of predicates) {
      // Prefer deepest matching leaf category (e.g., "Brasil > Ações BR" over "Brasil")
      const matches = nonRoot.filter((c) => pred(normalizeAsciiLower(c.path.join(' '))))
      if (matches.length > 0) {
        matches.sort((a, b) => b.path.length - a.path.length)
        return matches[0].id
      }
    }
    return nonRoot[0].id
  }

  if (imported.market === 'CRYPTO') {
    return pick([(p) => p.includes('cripto') || p.includes('crypto') || p.includes('bitcoin')])
  }

  if (imported.market === 'US') {
    return pick([
      (p) => p.includes('etf') && (p.includes('eua') || p.includes('exterior') || p.includes('global')),
      (p) => p.includes('exterior') || p.includes('eua') || p.includes('internacional') || p.includes('dolar'),
    ])
  }

  // B3
  if (imported.tag === 'FII' || imported.ticker.endsWith('11')) {
    return pick([
      (p) => p.includes('fii') || p.includes('imobiliari'),
      (p) => p.includes('brasil') || p.includes('b3'),
    ])
  }

  return pick([
    (p) => p.includes('acoes') || p.includes('acao'),
    (p) => p.includes('brasil') || p.includes('b3'),
  ])
}

/**
 * Builds the universal `Antes -> Depois` diff table comparing portfolio quantities against
 * imported custody positions. Every divergent or newly detected asset is selected by default
 * (never auto-applied without user review).
 */
export function buildCustodyDiffRows(
  root: CategoryNode,
  importedPositions: CustodyImportedPosition[],
): CustodyDiffRow[] {
  const existingAssets = collectAllAssets(root)
  const assetPaths = collectAssetPaths(root)

  const rows: CustodyDiffRow[] = importedPositions.map((imp, idx) => {
    const matched = findMatchingAsset(existingAssets, imp)
    const currentQuantity = matched ? matched.quantity : 0
    const deltaDec = new Decimal(imp.foundQuantity).minus(new Decimal(currentQuantity))
    const deltaQuantity = deltaDec.toDecimalPlaces(8).toNumber()
    const isNewAsset = !matched
    const isDivergent = isNewAsset || deltaDec.abs().gt('0.00000001')

    return {
      rowKey: matched ? `asset:${matched.id}` : `new:${imp.provider}:${imp.ticker}:${idx}`,
      provider: imp.provider,
      ticker: matched ? matched.ticker : imp.ticker,
      apiTicker: matched?.apiTicker ?? imp.apiTicker,
      name: matched ? matched.name : imp.name,
      matchedAssetId: matched ? matched.id : null,
      matchedAssetPath: matched ? (assetPaths.get(matched.id) ?? null) : null,
      currentQuantity,
      foundQuantity: imp.foundQuantity,
      deltaQuantity,
      isDivergent,
      isNewAsset,
      selected: isDivergent,
      market: matched ? matched.market : imp.market,
      currency: matched ? matched.currency : imp.currency,
      allowFractional: matched ? matched.allowFractional : imp.allowFractional,
      suggestedPrice: imp.suggestedPrice,
      tag: imp.tag,
      detailNote: imp.detailNote,
      targetCategoryId: suggestDefaultCategoryId(root, imp),
    }
  })

  // Sort: divergent existing updates first, then new detected assets, then unchanged rows
  rows.sort((a, b) => {
    const rank = (r: CustodyDiffRow) => (r.isDivergent && !r.isNewAsset ? 0 : r.isNewAsset ? 1 : 2)
    const diffRank = rank(a) - rank(b)
    if (diffRank !== 0) return diffRank
    return a.ticker.localeCompare(b.ticker)
  })

  return rows
}

export interface ApplyCustodyDiffResult {
  nextRoot: CategoryNode
  updatedCount: number
  addedCount: number
  affectedAssetIds: string[]
}

/**
 * Applies ONLY user-checked rows from the Diff review table into the portfolio tree.
 * Existing assets have their quantity updated cleanly; checked new assets are created inside
 * the user-chosen target category preserving `targetLockMode`.
 */
export function applyCustodyDiffToTree(
  root: CategoryNode,
  rows: CustodyDiffRow[],
  targetLockMode: TargetLockMode,
): ApplyCustodyDiffResult {
  let nextRoot = root
  let updatedCount = 0
  let addedCount = 0
  const affectedAssetIds: string[] = []
  const nowIso = new Date().toISOString()

  for (const row of rows) {
    if (!row.selected) continue

    if (row.matchedAssetId) {
      if (!row.isDivergent) continue
      nextRoot = updateNodeData(
        nextRoot,
        row.matchedAssetId,
        (node) => {
          if (node.type !== 'asset') return node
          return {
            ...node,
            quantity: row.foundQuantity,
          }
        },
        targetLockMode,
      )
      updatedCount += 1
      affectedAssetIds.push(row.matchedAssetId)
    } else {
      const targetCatId = row.targetCategoryId || nextRoot.id
      const created = buildNewAssetNode({
        name: row.name || row.ticker,
        ticker: row.ticker.trim().toUpperCase(),
        ...(row.apiTicker && row.apiTicker !== row.ticker
          ? { apiTicker: row.apiTicker.trim().toUpperCase() }
          : {}),
        tag: row.tag,
        market: row.market,
        currency: row.currency,
        quantity: row.foundQuantity,
        currentPrice: row.suggestedPrice && row.suggestedPrice > 0 ? row.suggestedPrice : 0,
        allowFractional: row.allowFractional,
        targetPctLocal: 0,
        priceSource: row.suggestedPrice && row.suggestedPrice > 0 ? 'manual' : 'manual',
        priceUpdatedAt: nowIso,
      })

      nextRoot = addChildNode(nextRoot, targetCatId, created, targetLockMode)
      addedCount += 1
      affectedAssetIds.push(created.id)
    }
  }

  return {
    nextRoot,
    updatedCount,
    addedCount,
    affectedAssetIds,
  }
}
