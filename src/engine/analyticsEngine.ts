import type {
  AllocationStatus,
  AssetNode,
  ComputedNode,
  ComputedPortfolio,
  CurrencyCode,
  NaturalEquilibriumReport,
} from '../types/portfolio'
import { Decimal, d, round2 } from './decimal'

export type ComparisonScopeMode = 'drilldown' | 'level1' | 'level2' | 'leaves'

export interface RealVsTargetDatum {
  id: string
  name: string
  shortLabel: string
  type: 'category' | 'asset'
  isDrillable: boolean
  isUsdDominant: boolean
  valueBRL: number
  valueUSD: number
  actualPct: number
  targetPct: number
  diffPct: number
  diffValueBRL: number
  diffValueUSD: number
  status: AllocationStatus
  pathLabel: string
}

export interface DonutSliceDatum {
  id: string
  name: string
  parentName?: string
  valueBRL: number
  valueUSD: number
  isUsdDominant: boolean
  pct: number
  targetPct: number
  isDrillable: boolean
}

export interface SectorAssetDetail {
  id: string
  ticker: string
  name: string
  pathLabel: string
  market: AssetNode['market']
  currency: CurrencyCode
  allowFractional: boolean
  quantity: number
  currentPrice: number
  valueOriginal: number
  valueBRL: number
  pctOfSector: number
  pctOfPortfolio: number
}

export interface SectorExposureDatum {
  sector: string
  valueBRL: number
  pct: number
  targetPct: number
  tickers: string[]
  assetCount: number
  assets: SectorAssetDetail[]
}

export interface CurrencyExposureDatum {
  currency: CurrencyCode
  label: string
  valueBRL: number
  pct: number
  assetCount: number
}

export interface TopPositionItem {
  id: string
  ticker: string
  name: string
  tag?: string
  pathLabel: string
  currency: CurrencyCode
  valueBRL: number
  valueOriginal: number
  actualPctGlobal: number
  targetPctGlobal: number
  diffValueBRL: number
  diffValueUSD: number
  status: AllocationStatus
}

export interface DeviationHighlightItem {
  id: string
  ticker: string
  name: string
  pathLabel: string
  currency: CurrencyCode
  actualPctGlobal: number
  targetPctGlobal: number
  diffPctGlobal: number
  gapCurrentTotalBRL: number
  gapCurrentTotalUSD: number
  neededEquilibriumBRL: number
  neededEquilibriumUSD?: number
}

export function findComputedNodeById(
  node: ComputedNode,
  id: string,
): ComputedNode | null {
  if (node.node.id === id) return node
  for (const child of node.children) {
    const found = findComputedNodeById(child, id)
    if (found) return found
  }
  return null
}

export function getBreadcrumbTrail(
  root: ComputedNode,
  targetId: string,
): Array<{ id: string; name: string }> {
  const path: Array<{ id: string; name: string }> = []

  function dfs(current: ComputedNode): boolean {
    path.push({ id: current.node.id, name: current.node.name })
    if (current.node.id === targetId) return true
    for (const child of current.children) {
      if (child.node.type === 'category' && dfs(child)) {
        return true
      }
    }
    path.pop()
    return false
  }

  if (!dfs(root)) {
    return [{ id: root.node.id, name: root.node.name }]
  }
  return path
}

function collectLeaves(node: ComputedNode): ComputedNode[] {
  if (node.node.type === 'asset') return [node]
  return node.children.flatMap(collectLeaves)
}

function collectAssetClassBuckets(root: ComputedNode): ComputedNode[] {
  const buckets: ComputedNode[] = []
  for (const level1 of root.children) {
    if (level1.node.type === 'asset') {
      buckets.push(level1)
      continue
    }
    const subCategories = level1.children.filter((c) => c.node.type === 'category')
    const directAssets = level1.children.filter((c) => c.node.type === 'asset')

    if (subCategories.length > 0) {
      buckets.push(...subCategories)
      buckets.push(...directAssets)
    } else {
      buckets.push(level1)
    }
  }
  return buckets
}

function toRealVsTargetDatum(
  item: ComputedNode,
  useLocalPct: boolean,
): RealVsTargetDatum {
  const isAsset = item.node.type === 'asset'
  const shortLabel = isAsset ? (item.node as AssetNode).ticker : item.node.name
  const actualPct = useLocalPct ? item.actualPctLocal : round2(item.actualPctGlobal)
  const targetPct = useLocalPct ? item.targetPctLocal : round2(item.targetPctGlobal)
  const diffPct = useLocalPct ? item.diffPctLocal : round2(item.diffPctGlobal)
  const diffValueBRL = useLocalPct ? item.diffLocalValueBRL : item.diffGlobalValueBRL
  const diffValueUSD = useLocalPct ? item.diffLocalValueUSD : item.diffGlobalValueUSD
  const status: AllocationStatus =
    diffPct > 0.5 ? 'above' : diffPct < -0.5 ? 'below' : 'on_target'

  return {
    id: item.node.id,
    name: item.node.name,
    shortLabel,
    type: item.node.type,
    isDrillable: item.node.type === 'category' && item.children.length > 0,
    isUsdDominant: item.isUsdDominant,
    valueBRL: item.valueBRL,
    valueUSD: item.valueUSD,
    actualPct,
    targetPct,
    diffPct,
    diffValueBRL,
    diffValueUSD,
    status,
    pathLabel: item.pathNames.slice(1).join(' › ') || item.node.name,
  }
}

export function buildRealVsTargetData(
  root: ComputedNode,
  mode: ComparisonScopeMode,
  focusCategoryId: string,
): RealVsTargetDatum[] {
  const scopeNode = findComputedNodeById(root, focusCategoryId) ?? root

  if (mode === 'drilldown') {
    return scopeNode.children.map((child) => toRealVsTargetDatum(child, true))
  }

  if (mode === 'level1') {
    return root.children.map((child) => toRealVsTargetDatum(child, false))
  }

  if (mode === 'level2') {
    return collectAssetClassBuckets(root).map((bucket) =>
      toRealVsTargetDatum(bucket, false),
    )
  }

  const leaves = collectLeaves(scopeNode)
  return leaves
    .map((leaf) => toRealVsTargetDatum(leaf, false))
    .sort((a, b) => b.valueBRL - a.valueBRL)
}

export function buildMacroDonutData(root: ComputedNode): DonutSliceDatum[] {
  return root.children
    .map((child) => ({
      id: child.node.id,
      name: child.node.name,
      valueBRL: child.valueBRL,
      valueUSD: child.valueUSD,
      isUsdDominant: child.isUsdDominant,
      pct: round2(child.actualPctGlobal),
      targetPct: round2(child.targetPctGlobal),
      isDrillable: child.node.type === 'category' && child.children.length > 0,
    }))
    .sort((a, b) => b.valueBRL - a.valueBRL)
}

export function buildAssetClassDonutData(root: ComputedNode): DonutSliceDatum[] {
  return collectAssetClassBuckets(root)
    .map((bucket) => {
      const parentName =
        bucket.pathNames.length >= 3 ? bucket.pathNames[bucket.pathNames.length - 2] : undefined
      return {
        id: bucket.node.id,
        name: parentName ? `${bucket.node.name} (${parentName})` : bucket.node.name,
        parentName,
        valueBRL: bucket.valueBRL,
        valueUSD: bucket.valueUSD,
        isUsdDominant: bucket.isUsdDominant,
        pct: round2(bucket.actualPctGlobal),
        targetPct: round2(bucket.targetPctGlobal),
        isDrillable: bucket.node.type === 'category' && bucket.children.length > 0,
      }
    })
    .sort((a, b) => b.valueBRL - a.valueBRL)
}

export function buildSectorExposureData(scopeNode: ComputedNode): SectorExposureDatum[] {
  const leaves = collectLeaves(scopeNode)
  const scopeTotalDec = leaves.reduce((acc, l) => acc.plus(d(l.valueBRL)), new Decimal(0))
  const scopeTargetDec = leaves.reduce(
    (acc, l) => acc.plus(d(l.targetPctGlobal)),
    new Decimal(0),
  )

  const map = new Map<
    string,
    {
      valueBRL: Decimal
      targetGlobal: Decimal
      tickers: string[]
      rawLeaves: ComputedNode[]
    }
  >()

  for (const leaf of leaves) {
    const asset = leaf.node as AssetNode
    const sector = asset.tag?.trim() || 'Sem Setor'
    const existing = map.get(sector) ?? {
      valueBRL: new Decimal(0),
      targetGlobal: new Decimal(0),
      tickers: [],
      rawLeaves: [],
    }
    existing.valueBRL = existing.valueBRL.plus(d(leaf.valueBRL))
    existing.targetGlobal = existing.targetGlobal.plus(d(leaf.targetPctGlobal))
    existing.tickers.push(asset.ticker)
    existing.rawLeaves.push(leaf)
    map.set(sector, existing)
  }

  return Array.from(map.entries())
    .map(([sector, entry]) => {
      const assets: SectorAssetDetail[] = entry.rawLeaves
        .map((leaf) => {
          const asset = leaf.node as AssetNode
          const pctOfSector = entry.valueBRL.gt(0)
            ? round2(d(leaf.valueBRL).div(entry.valueBRL).times(100))
            : 0
          return {
            id: asset.id,
            ticker: asset.ticker,
            name: asset.name,
            pathLabel: leaf.pathNames.slice(1, -1).join(' › '),
            market: asset.market,
            currency: asset.currency,
            allowFractional: asset.allowFractional,
            quantity: asset.quantity,
            currentPrice: asset.currentPrice,
            valueOriginal: leaf.valueOriginal,
            valueBRL: leaf.valueBRL,
            pctOfSector,
            pctOfPortfolio: round2(leaf.actualPctGlobal),
          }
        })
        .sort((a, b) => b.valueBRL - a.valueBRL)

      return {
        sector,
        valueBRL: round2(entry.valueBRL),
        pct: scopeTotalDec.gt(0)
          ? round2(entry.valueBRL.div(scopeTotalDec).times(100))
          : 0,
        targetPct: scopeTargetDec.gt(0)
          ? round2(entry.targetGlobal.div(scopeTargetDec).times(100))
          : 0,
        tickers: entry.tickers,
        assetCount: entry.tickers.length,
        assets,
      }
    })
    .sort((a, b) => b.valueBRL - a.valueBRL)
}

export function buildCurrencyExposureData(
  scopeNode: ComputedNode,
): CurrencyExposureDatum[] {
  const leaves = collectLeaves(scopeNode)
  const totalDec = leaves.reduce((acc, l) => acc.plus(d(l.valueBRL)), new Decimal(0))

  const buckets: Record<CurrencyCode, { value: Decimal; count: number }> = {
    BRL: { value: new Decimal(0), count: 0 },
    USD: { value: new Decimal(0), count: 0 },
  }

  for (const leaf of leaves) {
    const asset = leaf.node as AssetNode
    buckets[asset.currency].value = buckets[asset.currency].value.plus(d(leaf.valueBRL))
    buckets[asset.currency].count += 1
  }

  return (['BRL', 'USD'] as CurrencyCode[])
    .filter((code) => buckets[code].count > 0)
    .map((code) => ({
      currency: code,
      label: code === 'BRL' ? 'Real (BRL)' : 'Dólar (USD)',
      valueBRL: round2(buckets[code].value),
      pct: totalDec.gt(0) ? round2(buckets[code].value.div(totalDec).times(100)) : 0,
      assetCount: buckets[code].count,
    }))
}

export function buildTopPositions(
  scopeNode: ComputedNode,
  limit = 10,
): TopPositionItem[] {
  return collectLeaves(scopeNode)
    .map((leaf) => {
      const asset = leaf.node as AssetNode
      return {
        id: asset.id,
        ticker: asset.ticker,
        name: asset.name,
        tag: asset.tag,
        pathLabel: leaf.pathNames.slice(1, -1).join(' › '),
        currency: asset.currency,
        valueBRL: leaf.valueBRL,
        valueOriginal: leaf.valueOriginal,
        actualPctGlobal: round2(leaf.actualPctGlobal),
        targetPctGlobal: round2(leaf.targetPctGlobal),
        diffValueBRL: leaf.diffGlobalValueBRL,
        diffValueUSD: leaf.diffGlobalValueUSD,
        status: leaf.status,
      }
    })
    .sort((a, b) => b.valueBRL - a.valueBRL)
    .slice(0, limit)
}

export function buildTopDeviations(
  portfolio: ComputedPortfolio,
  equilibrium: NaturalEquilibriumReport,
  scopeNode: ComputedNode,
  limit = 5,
): {
  underweight: DeviationHighlightItem[]
  overweight: DeviationHighlightItem[]
} {
  const fx = d(portfolio.usdBrlRate).gt(0) ? d(portfolio.usdBrlRate) : new Decimal(1)
  const eqById = new Map(equilibrium.assets.map((a) => [a.nodeId, a]))
  const scopedLeaves = collectLeaves(scopeNode)

  const allItems: DeviationHighlightItem[] = scopedLeaves.map((leaf) => {
    const asset = leaf.node as AssetNode
    const eqRow = eqById.get(asset.id)
    const gapBRL = eqRow?.gapCurrentTotalBRL ?? 0
    return {
      id: asset.id,
      ticker: asset.ticker,
      name: asset.name,
      pathLabel: leaf.pathNames.slice(1, -1).join(' › '),
      currency: asset.currency,
      actualPctGlobal: round2(leaf.actualPctGlobal),
      targetPctGlobal: round2(leaf.targetPctGlobal),
      diffPctGlobal: round2(leaf.diffPctGlobal),
      gapCurrentTotalBRL: gapBRL,
      gapCurrentTotalUSD: round2(d(gapBRL).div(fx)),
      neededEquilibriumBRL: eqRow?.neededBRL ?? 0,
      neededEquilibriumUSD: eqRow?.neededUSD,
    }
  })

  const underweight = allItems
    .filter((i) => i.gapCurrentTotalBRL > 0.5)
    .sort((a, b) => b.gapCurrentTotalBRL - a.gapCurrentTotalBRL)
    .slice(0, limit)

  const overweight = allItems
    .filter((i) => i.gapCurrentTotalBRL < -0.5)
    .sort((a, b) => a.gapCurrentTotalBRL - b.gapCurrentTotalBRL)
    .slice(0, limit)

  return { underweight, overweight }
}
