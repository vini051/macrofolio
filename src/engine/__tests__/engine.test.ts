import { describe, expect, it } from 'vitest'
import { createSampleRoot } from '../../data/seedPortfolio'
import type { CategoryNode } from '../../types/portfolio'
import {
  buildAssetClassDonutData,
  buildCurrencyExposureData,
  buildMacroDonutData,
  buildRealVsTargetData,
  buildSectorExposureData,
  buildTopDeviations,
  buildTopPositions,
} from '../analyticsEngine'
import { buildPortfolioGraphLayout } from '../graphLayout'
import {
  applyManualOverridesToSimulation,
  applyShoppingListToTree,
  calculateNaturalEquilibrium,
  simulateContribution,
} from '../rebalanceEngine'
import {
  addChildNode,
  computePortfolio,
  deleteNodeById,
  moveNodeToParent,
  normalizeChildrenTargets,
  updateNodeTargetPct,
} from '../treeEngine'
import { resolveMarketSymbols } from '../../services/marketData'
import {
  MASK_BRL,
  MASK_DOTS,
  MASK_USD,
  formatMaybeMaskedBRL,
  formatMaybeMaskedGap,
  formatMaybeMaskedUSD,
  formatMaybeMaskedUnits,
} from '../../context/PrivacyContext'

describe('Hierarchical Portfolio Calculation Engine (Demo Portfolio)', () => {
  it('validates demo portfolio structure, exact 100% sums, and BRL/USD consolidation', () => {
    const root = createSampleRoot()
    const computed = computePortfolio(root, 5.75)

    expect(computed.isValid).toBe(true)
    expect(computed.issues).toHaveLength(0)
    // 3 Ações BR + 2 Fundos Imobiliários + 2 ETFs Globais & EUA + 2 Cripto = 9 ativos
    expect(computed.leafCount).toBe(9)

    const brasil = computed.root.children.find((c) => c.node.id === 'cat-brasil')!
    const exterior = computed.root.children.find((c) => c.node.id === 'cat-exterior')!
    const cripto = computed.root.children.find((c) => c.node.id === 'cat-cripto')!

    expect(brasil.targetPctGlobal).toBe(50)
    expect(exterior.targetPctGlobal).toBe(40)
    expect(cripto.targetPctGlobal).toBe(10)
    expect(exterior.isUsdDominant).toBe(true)
    expect(cripto.isUsdDominant).toBe(true)
    expect(brasil.isUsdDominant).toBe(false)

    // BTC (70% of 10% = 7%) and ETH (30% of 10% = 3%) inside Cripto
    const btc = cripto.children.find((c) => c.node.id === 'asset-btc')!
    const eth = cripto.children.find((c) => c.node.id === 'asset-eth')!
    expect(btc.targetPctGlobal).toBe(7)
    expect(eth.targetPctGlobal).toBe(3)
    expect(btc.valueOriginal).toBeCloseTo(0.05 * 90000, 2)

    // Verify USD -> BRL conversion on VOO (5 * 540 * 5.75)
    const usEtfs = exterior.children.find((c) => c.node.id === 'cat-us-etfs')!
    const voo = usEtfs.children.find((c) => c.node.id === 'asset-voo')!
    expect(voo.valueOriginal).toBeCloseTo(5 * 540, 2)
    expect(voo.valueBRL).toBeCloseTo(5 * 540 * 5.75, 1)

    // Sum of top-level children matches consolidated root total
    const topSum = computed.root.children.reduce((acc, c) => acc + c.valueBRL, 0)
    expect(Math.abs(topSum - computed.totalValueBRL)).toBeLessThan(0.05)
  })

  it('maintains exact 100.00% sum in auto_proportional target lock mode', () => {
    const root = createSampleRoot()
    const updated = updateNodeTargetPct(root, 'cat-brasil', 52.37, 'auto_proportional')
    const computed = computePortfolio(updated, 5.75)

    expect(computed.isValid).toBe(true)
    expect(computed.root.childrenTargetSum).toBe(100)
    const brasil = computed.root.children.find((c) => c.node.id === 'cat-brasil')!
    expect(brasil.targetPctLocal).toBe(52.37)
  })

  it('detects manual target deviations from 100% and normalizes cleanly on demand', () => {
    const root = createSampleRoot()
    const invalid = updateNodeTargetPct(root, 'cat-brasil', 55, 'manual')
    const computedInvalid = computePortfolio(invalid, 5.75)

    expect(computedInvalid.isValid).toBe(false)
    expect(computedInvalid.issues).toHaveLength(1)
    expect(computedInvalid.issues[0].deltaTo100).toBe(-5)

    const fixed = normalizeChildrenTargets(invalid, 'root')
    const computedFixed = computePortfolio(fixed, 5.75)
    expect(computedFixed.isValid).toBe(true)
    expect(computedFixed.root.childrenTargetSum).toBe(100)
  })

  it('prevents circular moves and updates parent targets cleanly on CRUD', () => {
    const root = createSampleRoot()
    const circularAttempt = moveNodeToParent(root, 'cat-brasil', 'cat-br-acoes', 'auto_proportional')
    expect(circularAttempt).toEqual(root)

    const withSmallCaps = addChildNode(
      root,
      'cat-br-acoes',
      {
        id: 'cat-small-caps',
        type: 'category',
        name: 'Small Caps',
        targetPctLocal: 20,
        children: [],
      },
      'auto_proportional',
    )
    expect(computePortfolio(withSmallCaps, 5.75).isValid).toBe(true)

    const afterDelete = deleteNodeById(withSmallCaps, 'cat-small-caps', 'auto_proportional')
    expect(computePortfolio(afterDelete, 5.75).isValid).toBe(true)
  })
})

describe('Buy-Only Rebalancing, Coherence & Editable Shopping List', () => {
  it('concentrates contribution 100% into lagging sibling before funding internally overweight sibling', () => {
    // Cripto (target 10%): BTC (target 70%, value 650 -> 65%) and ETH (target 30%, value 350 -> 35% overweight!)
    const miniRoot: CategoryNode = {
      id: 'root',
      type: 'category',
      name: 'Patrimônio Total',
      targetPctLocal: 100,
      children: [
        {
          id: 'cat-br',
          type: 'category',
          name: 'Brasil',
          targetPctLocal: 90,
          children: [
            {
              id: 'a-itub',
              type: 'asset',
              ticker: 'ITUB3',
              name: 'Itaú',
              market: 'B3',
              currency: 'BRL',
              quantity: 900,
              currentPrice: 10,
              allowFractional: false,
              targetPctLocal: 100,
              priceSource: 'seed',
            },
          ],
        },
        {
          id: 'cat-cr',
          type: 'category',
          name: 'Cripto',
          targetPctLocal: 10,
          children: [
            {
              id: 'a-btc',
              type: 'asset',
              ticker: 'BTC',
              name: 'Bitcoin',
              market: 'CRYPTO',
              currency: 'BRL',
              quantity: 65,
              currentPrice: 10,
              allowFractional: true,
              targetPctLocal: 70,
              priceSource: 'seed',
            },
            {
              id: 'a-eth',
              type: 'asset',
              ticker: 'ETH',
              name: 'Ethereum',
              market: 'CRYPTO',
              currency: 'BRL',
              quantity: 35,
              currentPrice: 10,
              allowFractional: true,
              targetPctLocal: 30,
              priceSource: 'seed',
            },
          ],
        },
      ],
    }

    const computed = computePortfolio(miniRoot, 5.75)
    // Inject R$ 100 into Cripto (needs R$ 166.67 in BTC alone to balance 70/30 vs ETH=350)
    const sim = simulateContribution(computed, 100, { sweepLeftoverCash: false })
    expect(sim.nodeAllocationsBRL['a-btc']).toBeGreaterThan(0)
    expect(sim.nodeAllocationsBRL['a-eth'] ?? 0).toBe(0)
  })

  it('computes Natural Equilibrium and editable Shopping List recalculations accurately', () => {
    const root = createSampleRoot()
    const computed = computePortfolio(root, 5.75)
    const eq = calculateNaturalEquilibrium(computed)

    expect(eq.equilibriumTotalBRL).toBeGreaterThanOrEqual(eq.currentTotalBRL)
    expect(eq.totalCapitalNeededBRL).toBeGreaterThan(0)
    expect(eq.bottleneckAsset).not.toBeNull()

    const sim = simulateContribution(computed, 2500, { sweepLeftoverCash: true })
    expect(sim.effectiveTotalBRL).toBeGreaterThan(0)
    expect(sim.effectiveTotalBRL).toBeLessThanOrEqual(2500.01)
    expect(sim.leftoverBRL).toBeGreaterThanOrEqual(0)

    // Test editable Shopping List: zeroing the first item reduces effectiveTotalBRL & increases leftover
    const firstItem = sim.shoppingList[0]
    const edited = applyManualOverridesToSimulation(computed, sim, {
      [firstItem.nodeId]: 0,
    })
    expect(edited.effectiveTotalBRL).toBeCloseTo(
      sim.effectiveTotalBRL - firstItem.effectiveCostBRL,
      2,
    )
    expect(edited.leftoverBRL).toBeCloseTo(
      sim.leftoverBRL + firstItem.effectiveCostBRL,
      2,
    )

    // Applying edited list increases total portfolio by edited effectiveTotalBRL
    const updatedRoot = applyShoppingListToTree(root, edited.shoppingList)
    const recomputed = computePortfolio(updatedRoot, 5.75)
    expect(recomputed.totalValueBRL).toBeCloseTo(
      computed.totalValueBRL + edited.effectiveTotalBRL,
      1,
    )
  })
})

describe('Dashboard & Graph Layout Engines', () => {
  it('builds macro/class donuts summing to 100%, sector exposure, and horizontal/vertical graph layouts', () => {
    const root = createSampleRoot()
    const computed = computePortfolio(root, 5.75)
    const eq = calculateNaturalEquilibrium(computed)

    const macro = buildMacroDonutData(computed.root)
    expect(macro).toHaveLength(3)
    expect(macro.reduce((acc, s) => acc + s.pct, 0)).toBeCloseTo(100, 1)

    // Level 2 classes: Ações BR, Fundos Imobiliários, ETFs Globais & EUA, Cripto -> 4 buckets
    const classes = buildAssetClassDonutData(computed.root)
    expect(classes).toHaveLength(4)
    expect(classes.reduce((acc, s) => acc + s.pct, 0)).toBeCloseTo(100, 1)

    const brasilChildren = buildRealVsTargetData(computed.root, 'drilldown', 'cat-brasil')
    expect(brasilChildren.map((d) => d.name).sort()).toEqual([
      'Ações BR',
      'Fundos Imobiliários',
    ])

    const sectors = buildSectorExposureData(computed.root)
    const criptoSector = sectors.find((s) => s.sector === 'Criptoativos')
    expect(criptoSector?.tickers.sort()).toEqual(['BTC', 'ETH'])

    const currencies = buildCurrencyExposureData(computed.root)
    expect(currencies).toHaveLength(2)
    expect(currencies.reduce((a, c) => a + c.pct, 0)).toBeCloseTo(100, 1)

    const topPos = buildTopPositions(computed.root, 10)
    expect(topPos).toHaveLength(9)
    expect(topPos[0].valueBRL).toBeGreaterThanOrEqual(topPos[1].valueBRL)

    const devs = buildTopDeviations(computed, eq, computed.root, 5)
    expect(devs.underweight.length).toBeGreaterThan(0)
    expect(devs.overweight.length).toBeGreaterThan(0)

    const sim = simulateContribution(computed, 2500, { sweepLeftoverCash: true })
    const lr = buildPortfolioGraphLayout(computed.root, 'horizontal', sim.nodeAllocationsBRL, true)
    // 1 root + 6 categories + 9 assets = 16 nodes, 15 edges
    expect(lr.nodes).toHaveLength(16)
    expect(lr.edges).toHaveLength(15)

    const tb = buildPortfolioGraphLayout(computed.root, 'vertical', sim.nodeAllocationsBRL, true)
    expect(tb.nodes).toHaveLength(16)
  })

  it('resolves multi-exchange apiTicker symbols and computes sector asset breakdowns', () => {
    // Explicit London LSE override (VWRA -> VWRA.L) vs NASDAQ (SMH) vs B3 (ITUB4 -> ITUB4.SA)
    expect(
      resolveMarketSymbols({ ticker: 'VWRA', apiTicker: 'VWRA.L', market: 'US', currency: 'USD' })
        .yahooSymbol,
    ).toBe('VWRA.L')
    expect(
      resolveMarketSymbols({ ticker: 'SMH', market: 'US', currency: 'USD' }).yahooSymbol,
    ).toBe('SMH')
    expect(
      resolveMarketSymbols({ ticker: 'ITUB4', market: 'B3', currency: 'BRL' }),
    ).toEqual({ yahooSymbol: 'ITUB4.SA', brapiTicker: 'ITUB4', cryptoBase: 'ITUB4' })
    expect(
      resolveMarketSymbols({ ticker: 'ITUB4', apiTicker: 'ITUB4.SA', market: 'B3', currency: 'BRL' }),
    ).toEqual({ yahooSymbol: 'ITUB4.SA', brapiTicker: 'ITUB4', cryptoBase: 'ITUB4' })

    const computed = computePortfolio(createSampleRoot(), 5.75)
    const sectors = buildSectorExposureData(computed.root)
    const criptoSector = sectors.find((s) => s.sector === 'Criptoativos')!
    expect(criptoSector.assets).toHaveLength(2)
    expect(criptoSector.assets.reduce((a, x) => a + x.pctOfSector, 0)).toBeCloseTo(100, 1)
  })

  it('masks financial values and graph edge contribution amounts in Privacy Mode while keeping percentages visible', () => {
    expect(formatMaybeMaskedBRL(12345.67, false)).toContain('12.345,67')
    expect(formatMaybeMaskedBRL(12345.67, true)).toBe(MASK_BRL)

    expect(formatMaybeMaskedUSD(850.5, false)).toContain('850,50')
    expect(formatMaybeMaskedUSD(850.5, true)).toBe(MASK_USD)

    expect(formatMaybeMaskedUnits(1.23456, true, false, 'US')).toBe('1,23456')
    expect(formatMaybeMaskedUnits(1.23456, true, true, 'US')).toBe(MASK_DOTS)

    expect(formatMaybeMaskedGap(-450, true)).toBe(`Faltam ${MASK_BRL}`)
    expect(formatMaybeMaskedGap(210, true, { compact: true })).toBe(`Excesso ${MASK_BRL}`)
    expect(formatMaybeMaskedGap(-120, true, { preferUSD: true })).toBe(`Faltam ${MASK_USD}`)
    expect(formatMaybeMaskedGap(0, true)).toBe('Na meta')

    const computed = computePortfolio(createSampleRoot(), 5.75)
    const sim = simulateContribution(computed, 2500, { sweepLeftoverCash: true })

    const visibleGraph = buildPortfolioGraphLayout(
      computed.root,
      'horizontal',
      sim.nodeAllocationsBRL,
      true,
      false,
    )
    const privateGraph = buildPortfolioGraphLayout(
      computed.root,
      'horizontal',
      sim.nodeAllocationsBRL,
      true,
      true,
    )

    const visibleContribEdges = visibleGraph.edges.filter(
      (e) => typeof e.label === 'string' && e.label.includes('+R$'),
    )
    const privateContribEdges = privateGraph.edges.filter(
      (e) => typeof e.label === 'string' && e.label.includes(`+${MASK_BRL}`),
    )

    expect(visibleContribEdges.length).toBeGreaterThan(0)
    expect(privateContribEdges.length).toBe(visibleContribEdges.length)
    // Percentages remain visible on non-contribution edges in Privacy Mode
    const privatePctEdges = privateGraph.edges.filter(
      (e) => typeof e.label === 'string' && e.label.endsWith('%'),
    )
    expect(privatePctEdges.length).toBeGreaterThan(0)
  })
})

