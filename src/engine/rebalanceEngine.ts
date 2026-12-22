import type {
  AssetNode,
  CategoryNode,
  ComputedNode,
  ComputedPortfolio,
  ContributionSimulationResult,
  EquilibriumNodeBreakdown,
  NaturalEquilibriumReport,
  PortfolioNode,
  ShoppingListItem,
} from '../types/portfolio'
import { Decimal, d, round2, round4, roundN } from './decimal'

const HUNDRED = new Decimal(100)
const ZERO = new Decimal(0)

function getAssetPriceBRL(asset: AssetNode, usdBrlRate: Decimal): Decimal {
  const nativePrice = d(asset.currentPrice)
  return asset.currency === 'USD' ? nativePrice.times(usdBrlRate) : nativePrice
}

export function getFractionalPrecision(asset: Pick<AssetNode, 'allowFractional' | 'market'>): number {
  if (!asset.allowFractional) return 0
  return asset.market === 'CRYPTO' ? 6 : 5
}

function collectComputedLeaves(node: ComputedNode): ComputedNode[] {
  if (node.node.type === 'asset') return [node]
  return node.children.flatMap(collectComputedLeaves)
}

function collectComputedCategories(node: ComputedNode): ComputedNode[] {
  if (node.node.type === 'asset') return []
  const self = node.depth > 0 ? [node] : []
  return [...self, ...node.children.flatMap(collectComputedCategories)]
}

function hasInvestableLeaf(node: ComputedNode): boolean {
  if (node.node.type === 'asset') {
    return d(node.targetPctGlobal).gt(0) && d(node.node.currentPrice).gt(0)
  }
  return node.children.some(hasInvestableLeaf)
}

/**
 * Mode 1: Natural Equilibrium Diagnosis (Buy-Only / Zero Sells)
 */
export function calculateNaturalEquilibrium(
  portfolio: ComputedPortfolio,
): NaturalEquilibriumReport {
  const fx = d(portfolio.usdBrlRate).gt(0) ? d(portfolio.usdBrlRate) : new Decimal(1)
  const currentTotalDec = d(portfolio.totalValueBRL)
  const leaves = collectComputedLeaves(portfolio.root)
  const categories = collectComputedCategories(portfolio.root)

  let maxImpliedTotal = currentTotalDec
  let bottleneckLeaf: ComputedNode | null = null
  let bottleneckRatio = new Decimal(0)

  for (const leaf of leaves) {
    const w = d(leaf.targetPctGlobal).div(HUNDRED)
    if (w.lte(0)) continue
    const val = d(leaf.valueBRL)
    const impliedTotal = val.div(w)
    if (impliedTotal.gt(maxImpliedTotal)) {
      maxImpliedTotal = impliedTotal
      bottleneckLeaf = leaf
      bottleneckRatio = currentTotalDec.gt(0)
        ? d(leaf.actualPctGlobal).div(d(leaf.targetPctGlobal))
        : new Decimal(1)
    }
  }

  if (!bottleneckLeaf && currentTotalDec.gt(0)) {
    for (const leaf of leaves) {
      const w = d(leaf.targetPctGlobal)
      if (w.lte(0)) continue
      const ratio = d(leaf.actualPctGlobal).div(w)
      if (ratio.gt(bottleneckRatio)) {
        bottleneckRatio = ratio
        bottleneckLeaf = leaf
      }
    }
  }

  const equilibriumTotalDec = maxImpliedTotal
  const totalCapitalNeededDec = Decimal.max(ZERO, equilibriumTotalDec.minus(currentTotalDec))

  const assetBreakdowns: EquilibriumNodeBreakdown[] = leaves
    .map((leaf) => {
      const asset = leaf.node as AssetNode
      const w = d(leaf.targetPctGlobal).div(HUNDRED)
      const currentVal = d(leaf.valueBRL)
      const idealCurrent = currentTotalDec.times(w)
      const gapCurrent = idealCurrent.minus(currentVal)
      const eqVal = equilibriumTotalDec.times(w)
      const needed = Decimal.max(ZERO, eqVal.minus(currentVal))

      const priceBRL = getAssetPriceBRL(asset, fx)
      let neededUnitsExact = 0
      let neededUnitsPractical = 0

      if (priceBRL.gt(0) && needed.gt(0)) {
        const rawUnits = needed.div(priceBRL)
        const prec = getFractionalPrecision(asset)
        neededUnitsExact = roundN(rawUnits, asset.allowFractional ? prec : 2)
        neededUnitsPractical = asset.allowFractional
          ? rawUnits.toDecimalPlaces(prec, Decimal.ROUND_HALF_UP).toNumber()
          : rawUnits.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
      }

      return {
        nodeId: asset.id,
        name: asset.name,
        ticker: asset.ticker,
        type: 'asset' as const,
        pathNames: leaf.pathNames.slice(1, -1),
        market: asset.market,
        currency: asset.currency,
        allowFractional: asset.allowFractional,
        currentPriceBRL: round2(priceBRL),
        currentPriceOriginal: round2(asset.currentPrice),
        currentValueBRL: leaf.valueBRL,
        currentValueOriginal: leaf.valueOriginal,
        targetPctGlobal: leaf.targetPctGlobal,
        actualPctGlobal: leaf.actualPctGlobal,
        idealCurrentTotalBRL: round2(idealCurrent),
        gapCurrentTotalBRL: round2(gapCurrent),
        equilibriumValueBRL: round2(eqVal),
        neededBRL: round2(needed),
        neededUSD: asset.currency === 'USD' ? round2(needed.div(fx)) : undefined,
        neededUnitsExact,
        neededUnitsPractical,
        isBottleneck: bottleneckLeaf?.node.id === asset.id && totalCapitalNeededDec.gt(0.01),
      }
    })
    .sort((a, b) => b.neededBRL - a.neededBRL)

  const categoryBreakdowns: EquilibriumNodeBreakdown[] = categories.map((cat) => {
    const w = d(cat.targetPctGlobal).div(HUNDRED)
    const currentVal = d(cat.valueBRL)
    const idealCurrent = currentTotalDec.times(w)
    const gapCurrent = idealCurrent.minus(currentVal)
    const eqVal = equilibriumTotalDec.times(w)
    const needed = Decimal.max(ZERO, eqVal.minus(currentVal))

    return {
      nodeId: cat.node.id,
      name: cat.node.name,
      type: 'category' as const,
      pathNames: cat.pathNames.slice(1),
      currentValueBRL: cat.valueBRL,
      targetPctGlobal: cat.targetPctGlobal,
      actualPctGlobal: cat.actualPctGlobal,
      idealCurrentTotalBRL: round2(idealCurrent),
      gapCurrentTotalBRL: round2(gapCurrent),
      equilibriumValueBRL: round2(eqVal),
      neededBRL: round2(needed),
    }
  })

  return {
    currentTotalBRL: round2(currentTotalDec),
    equilibriumTotalBRL: round2(equilibriumTotalDec),
    totalCapitalNeededBRL: round2(totalCapitalNeededDec),
    bottleneckAsset:
      bottleneckLeaf && bottleneckLeaf.node.type === 'asset'
        ? {
            nodeId: bottleneckLeaf.node.id,
            ticker: bottleneckLeaf.node.ticker,
            name: bottleneckLeaf.node.name,
            pathNames: bottleneckLeaf.pathNames.slice(1, -1),
            actualPctGlobal: bottleneckLeaf.actualPctGlobal,
            targetPctGlobal: bottleneckLeaf.targetPctGlobal,
            overweightRatio: round4(bottleneckRatio),
          }
        : null,
    assets: assetBreakdowns,
    categories: categoryBreakdowns,
  }
}

/**
 * Water-filling buy-only allocator at a single level of the hierarchy.
 * Strictly prioritizes internally lagging children (lowest V_j / w_j first),
 * giving 0 to locally overweight children until all lagging siblings catch up
 * to their exact internal ratio.
 */
function waterFillChildren(
  children: ComputedNode[],
  budget: Decimal,
): Map<string, Decimal> {
  const result = new Map<string, Decimal>()
  for (const child of children) {
    result.set(child.node.id, ZERO)
  }
  if (budget.lte(0) || children.length === 0) return result

  let active = children.filter(
    (c) => d(c.targetPctLocal).gt(0) && hasInvestableLeaf(c),
  )

  if (active.length === 0) return result

  let converged = false
  while (!converged && active.length > 0) {
    const sumWeights = active.reduce((acc, c) => acc.plus(d(c.targetPctLocal)), ZERO)
    const sumValues = active.reduce((acc, c) => acc.plus(d(c.valueBRL)), ZERO)

    if (sumWeights.lte(0)) break

    const targetLevelTotal = sumValues.plus(budget).div(sumWeights.div(HUNDRED))

    const nextActive: ComputedNode[] = []
    let removedAny = false

    for (const c of active) {
      const weightFrac = d(c.targetPctLocal).div(HUNDRED)
      const desiredAlloc = targetLevelTotal.times(weightFrac).minus(d(c.valueBRL))
      if (desiredAlloc.lt(0)) {
        removedAny = true
      } else {
        nextActive.push(c)
      }
    }

    if (!removedAny) {
      converged = true
      let allocatedSum = ZERO
      for (const c of active) {
        const weightFrac = d(c.targetPctLocal).div(HUNDRED)
        const alloc = Decimal.max(ZERO, targetLevelTotal.times(weightFrac).minus(d(c.valueBRL)))
        result.set(c.node.id, alloc)
        allocatedSum = allocatedSum.plus(alloc)
      }
      const residual = budget.minus(allocatedSum)
      if (!residual.isZero() && active.length > 0) {
        let bestId = active[0].node.id
        let maxAlloc = new Decimal(-1)
        for (const c of active) {
          const val = result.get(c.node.id) ?? ZERO
          if (val.gt(maxAlloc)) {
            maxAlloc = val
            bestId = c.node.id
          }
        }
        result.set(bestId, Decimal.max(ZERO, (result.get(bestId) ?? ZERO).plus(residual)))
      }
    } else {
      active = nextActive
    }
  }

  return result
}

/**
 * Mode 2: New Contribution Simulator (Top-Down Hierarchical Buy-Only)
 * with Dynamic Iterative Leftover Cash Optimization.
 */
export function simulateContribution(
  portfolio: ComputedPortfolio,
  amountBRL: number,
  options: { sweepLeftoverCash?: boolean } = {},
): ContributionSimulationResult {
  const budgetDec = Decimal.max(ZERO, d(amountBRL)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
  const fx = d(portfolio.usdBrlRate).gt(0) ? d(portfolio.usdBrlRate) : new Decimal(1)
  const nodeAllocDec = new Map<string, Decimal>()

  nodeAllocDec.set(portfolio.root.node.id, budgetDec)

  function distributeDown(node: ComputedNode, budget: Decimal): void {
    if (node.node.type === 'asset' || node.children.length === 0 || budget.lte(0)) return
    const childAllocs = waterFillChildren(node.children, budget)
    for (const child of node.children) {
      const alloc = childAllocs.get(child.node.id) ?? ZERO
      nodeAllocDec.set(child.node.id, alloc)
      if (child.node.type === 'category' && alloc.gt(0)) {
        distributeDown(child, alloc)
      }
    }
  }

  distributeDown(portfolio.root, budgetDec)

  const leaves = collectComputedLeaves(portfolio.root)

  interface WorkingLeaf {
    computed: ComputedNode
    asset: AssetNode
    priceBRL: Decimal
    suggestedBRL: Decimal
    quantityToBuy: Decimal
    effectiveCostBRL: Decimal
  }

  const working: WorkingLeaf[] = leaves.map((leaf) => {
    const asset = leaf.node as AssetNode
    const priceBRL = getAssetPriceBRL(asset, fx)
    const suggestedBRL = (nodeAllocDec.get(asset.id) ?? ZERO).toDecimalPlaces(
      2,
      Decimal.ROUND_HALF_UP,
    )

    let quantityToBuy = ZERO
    if (priceBRL.gt(0) && suggestedBRL.gt(0)) {
      if (asset.allowFractional) {
        const prec = getFractionalPrecision(asset)
        quantityToBuy = suggestedBRL.div(priceBRL).toDecimalPlaces(prec, Decimal.ROUND_DOWN)
      } else {
        quantityToBuy = suggestedBRL.div(priceBRL).floor()
      }
    }

    const effectiveCostBRL = quantityToBuy.times(priceBRL).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)

    return {
      computed: leaf,
      asset,
      priceBRL,
      suggestedBRL,
      quantityToBuy,
      effectiveCostBRL,
    }
  })

  // Dynamic iterative leftover sweep for whole-share (integer) assets:
  // Re-evaluates at EVERY SINGLE SHARE which eligible asset is furthest below its
  // target (largest relative deficit) and strictly improves alignment without distorting targets.
  let totalEffectiveDec = working.reduce((acc, w) => acc.plus(w.effectiveCostBRL), ZERO)
  let leftoverDec = Decimal.max(ZERO, budgetDec.minus(totalEffectiveDec))

  if (options.sweepLeftoverCash && leftoverDec.gt(0)) {
    let safetyCounter = 0
    while (leftoverDec.gt(0) && safetyCounter < 500) {
      safetyCounter += 1
      const currentProjectedTotal = d(portfolio.totalValueBRL).plus(totalEffectiveDec)

      let bestCandidate: WorkingLeaf | null = null
      let bestRelativeDeficit = ZERO

      for (const item of working) {
        if (item.asset.allowFractional) continue
        if (item.priceBRL.lte(0) || item.priceBRL.gt(leftoverDec)) continue
        const targetWeightFrac = d(item.computed.targetPctGlobal).div(HUNDRED)
        if (targetWeightFrac.lte(0)) continue

        // Dynamic target evaluated on the post-purchase portfolio total (+ this 1 share)
        const nextTotalIfBought = currentProjectedTotal.plus(item.priceBRL)
        const targetValBefore = currentProjectedTotal.times(targetWeightFrac)
        const currentProjVal = d(item.computed.valueBRL).plus(item.effectiveCostBRL)
        const remainingDeficit = targetValBefore.minus(currentProjVal)

        // Must currently be underweight AND buying +1 share must strictly reduce L1 error
        if (remainingDeficit.lte(ZERO)) continue

        const targetValAfter = nextTotalIfBought.times(targetWeightFrac)
        const nextProjVal = currentProjVal.plus(item.priceBRL)
        const errorBefore = targetValBefore.minus(currentProjVal).abs()
        const errorAfter = targetValAfter.minus(nextProjVal).abs()

        if (errorAfter.lt(errorBefore)) {
          const relativeDeficit = remainingDeficit.div(targetValBefore)
          if (relativeDeficit.gt(bestRelativeDeficit)) {
            bestRelativeDeficit = relativeDeficit
            bestCandidate = item
          }
        }
      }

      if (!bestCandidate) break

      bestCandidate.quantityToBuy = bestCandidate.quantityToBuy.plus(1)
      bestCandidate.effectiveCostBRL = bestCandidate.quantityToBuy
        .times(bestCandidate.priceBRL)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      totalEffectiveDec = working.reduce((acc, w) => acc.plus(w.effectiveCostBRL), ZERO)
      leftoverDec = Decimal.max(ZERO, budgetDec.minus(totalEffectiveDec))
    }
  }

  const projectedTotalDec = d(portfolio.totalValueBRL).plus(totalEffectiveDec)

  const effectiveByAssetId = new Map<string, Decimal>()
  for (const w of working) {
    effectiveByAssetId.set(w.asset.id, w.effectiveCostBRL)
  }

  const projectedNodePctGlobal: Record<string, number> = {}
  function computeProjectedRecursive(node: ComputedNode): Decimal {
    if (node.node.type === 'asset') {
      const added = effectiveByAssetId.get(node.node.id) ?? ZERO
      const nextVal = d(node.valueBRL).plus(added)
      const pct = projectedTotalDec.gt(0) ? nextVal.div(projectedTotalDec).times(HUNDRED) : ZERO
      projectedNodePctGlobal[node.node.id] = round4(pct)
      return nextVal
    }
    const nextVal = node.children.reduce(
      (acc, child) => acc.plus(computeProjectedRecursive(child)),
      ZERO,
    )
    const pct = projectedTotalDec.gt(0) ? nextVal.div(projectedTotalDec).times(HUNDRED) : ZERO
    projectedNodePctGlobal[node.node.id] = round4(pct)
    return nextVal
  }
  computeProjectedRecursive(portfolio.root)

  const shoppingList: ShoppingListItem[] = working
    .filter((w) => w.suggestedBRL.gt(0) || w.quantityToBuy.gt(0))
    .map((w) => {
      const effectiveCostOriginal =
        w.asset.currency === 'USD'
          ? w.quantityToBuy.times(d(w.asset.currentPrice))
          : w.effectiveCostBRL

      return {
        nodeId: w.asset.id,
        ticker: w.asset.ticker,
        name: w.asset.name,
        tag: w.asset.tag,
        pathNames: w.computed.pathNames.slice(1, -1),
        market: w.asset.market,
        currency: w.asset.currency,
        allowFractional: w.asset.allowFractional,
        currentPriceOriginal: round2(w.asset.currentPrice),
        currentPriceBRL: round2(w.priceBRL),
        currentQuantity: w.asset.quantity,
        currentValueBRL: w.computed.valueBRL,
        targetPctGlobal: w.computed.targetPctGlobal,
        actualPctGlobal: w.computed.actualPctGlobal,
        suggestedBRL: round2(w.suggestedBRL),
        quantityToBuy: w.quantityToBuy.toNumber(),
        effectiveCostBRL: round2(w.effectiveCostBRL),
        effectiveCostOriginal: round2(effectiveCostOriginal),
        projectedPctGlobal: projectedNodePctGlobal[w.asset.id] ?? w.computed.actualPctGlobal,
      }
    })
    .sort((a, b) => b.effectiveCostBRL - a.effectiveCostBRL || b.suggestedBRL - a.suggestedBRL)

  const nodeAllocationsBRL: Record<string, number> = {}
  for (const [id, val] of nodeAllocDec.entries()) {
    nodeAllocationsBRL[id] = round2(val)
  }

  const allocatedIdealBRL = round2(
    working.reduce((acc, w) => acc.plus(w.suggestedBRL), ZERO),
  )

  return {
    inputAmountBRL: round2(budgetDec),
    allocatedIdealBRL,
    effectiveTotalBRL: round2(totalEffectiveDec),
    leftoverBRL: round2(leftoverDec),
    projectedTotalBRL: round2(projectedTotalDec),
    nodeAllocationsBRL,
    projectedNodePctGlobal,
    shoppingList,
  }
}

/**
 * Recalculates an interactive/manually-edited Shopping List in real time:
 * applies user-overridden quantities (including 0) and updates effective costs,
 * leftover cash, and projected post-contribution global percentages.
 */
export function applyManualOverridesToSimulation(
  portfolio: ComputedPortfolio,
  base: ContributionSimulationResult,
  quantityOverrides: Record<string, number>,
): ContributionSimulationResult {
  if (Object.keys(quantityOverrides).length === 0) return base

  const budgetDec = d(base.inputAmountBRL)
  const fx = d(portfolio.usdBrlRate).gt(0) ? d(portfolio.usdBrlRate) : new Decimal(1)

  const updatedList = base.shoppingList.map((item) => {
    const hasOverride = Object.prototype.hasOwnProperty.call(quantityOverrides, item.nodeId)
    const rawQty = hasOverride ? quantityOverrides[item.nodeId] : item.quantityToBuy
    const prec = getFractionalPrecision({
      allowFractional: item.allowFractional,
      market: item.market,
    })
    const safeQty = Decimal.max(ZERO, d(rawQty)).toDecimalPlaces(
      prec,
      item.allowFractional ? Decimal.ROUND_HALF_UP : Decimal.ROUND_FLOOR,
    )
    const priceOriginalDec = d(item.currentPriceOriginal)
    const priceBRLDec =
      item.currency === 'USD' ? priceOriginalDec.times(fx) : priceOriginalDec
    const effectiveCostOriginal = safeQty
      .times(priceOriginalDec)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    const effectiveCostBRL = safeQty
      .times(priceBRLDec)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)

    return {
      ...item,
      quantityToBuy: safeQty.toNumber(),
      effectiveCostOriginal: effectiveCostOriginal.toNumber(),
      effectiveCostBRL: effectiveCostBRL.toNumber(),
    }
  })

  const totalEffectiveDec = updatedList.reduce(
    (acc, item) => acc.plus(d(item.effectiveCostBRL)),
    ZERO,
  )
  const leftoverDec = budgetDec.minus(totalEffectiveDec)
  const projectedTotalDec = d(portfolio.totalValueBRL).plus(totalEffectiveDec)

  const finalList = updatedList.map((item) => {
    const nextVal = d(item.currentValueBRL).plus(d(item.effectiveCostBRL))
    const projectedPctGlobal = projectedTotalDec.gt(0)
      ? round4(nextVal.div(projectedTotalDec).times(HUNDRED))
      : item.actualPctGlobal
    return {
      ...item,
      projectedPctGlobal,
    }
  })

  return {
    ...base,
    effectiveTotalBRL: round2(totalEffectiveDec),
    leftoverBRL: round2(leftoverDec),
    projectedTotalBRL: round2(projectedTotalDec),
    shoppingList: finalList,
  }
}

/**
 * Applies all positive purchases from a shopping list to the portfolio tree in 1 click.
 */
export function applyShoppingListToTree(
  root: CategoryNode,
  shoppingList: ShoppingListItem[],
): CategoryNode {
  const buyMap = new Map<string, Decimal>()
  for (const item of shoppingList) {
    if (item.quantityToBuy > 0) {
      buyMap.set(item.nodeId, d(item.quantityToBuy))
    }
  }
  if (buyMap.size === 0) return root

  function applyNode(node: PortfolioNode): PortfolioNode {
    if (node.type === 'asset') {
      const addQty = buyMap.get(node.id)
      if (!addQty) return node
      const prec = getFractionalPrecision(node)
      const nextQty = d(node.quantity).plus(addQty).toDecimalPlaces(prec, Decimal.ROUND_HALF_UP)
      return {
        ...node,
        quantity: nextQty.toNumber(),
      }
    }
    return {
      ...node,
      children: node.children.map(applyNode),
    }
  }

  return applyNode(root) as CategoryNode
}
