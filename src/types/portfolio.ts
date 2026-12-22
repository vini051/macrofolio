export type CurrencyCode = 'BRL' | 'USD'

export type AssetMarket = 'B3' | 'US' | 'CRYPTO'

export type TargetLockMode = 'auto_proportional' | 'manual'

export type AllocationStatus = 'below' | 'on_target' | 'above'

export type PriceSource = 'api' | 'manual' | 'seed'

export type ActiveWorkspaceTab = 'graph' | 'tree' | 'map' | 'equilibrium' | 'history'

export type GraphOrientation = 'horizontal' | 'vertical'

export interface GraphViewportState {
  x: number
  y: number
  zoom: number
}

export interface PersistedUIState {
  activeTab: ActiveWorkspaceTab
  graphOrientation: GraphOrientation
  graphViewport: GraphViewportState | null
  showMiniMap: boolean
}

export interface BasePortfolioNode {
  id: string
  name: string
  /** Optional sector, strategy, or tag label */
  tag?: string
  /** Target allocation percentage within its direct parent (0 - 100). Root is always 100. */
  targetPctLocal: number
  /** UI state for expand/collapse in tree views */
  collapsed?: boolean
}

export interface CategoryNode extends BasePortfolioNode {
  type: 'category'
  children: PortfolioNode[]
}

export interface AssetNode extends BasePortfolioNode {
  type: 'asset'
  ticker: string
  /** Optional explicit API/exchange symbol (e.g. "VWRA.L", "SMH", "ITUB3.SA"). Inferred automatically when omitted. */
  apiTicker?: string
  market: AssetMarket
  currency: CurrencyCode
  /** Quantity of shares/units held (processed via Decimal) */
  quantity: number
  /** Latest unit price in native currency (BRL or USD) */
  currentPrice: number
  /** Whether fractional purchases are permitted (false for B3 stocks/FIIs, true for US/Crypto) */
  allowFractional: boolean
  priceSource: PriceSource
  priceUpdatedAt?: string
  priceError?: string
}

export type PortfolioNode = CategoryNode | AssetNode

export interface ComputedNode {
  node: PortfolioNode
  parentId: string | null
  depth: number
  pathNames: string[]
  /** Value in native currency (for assets) or BRL (for categories) */
  valueOriginal: number
  /** Consolidated value in BRL (sum of children bottom-up for categories) */
  valueBRL: number
  /** Consolidated value in USD (valueBRL / usdBrlRate) for complementary display */
  valueUSD: number
  /** True when all descendant leaves are priced in USD (useful for Exterior/Cripto display) */
  isUsdDominant: boolean
  /** Target % inside direct parent (0 - 100) */
  targetPctLocal: number
  /** Target % of total portfolio (0 - 100) */
  targetPctGlobal: number
  /** Actual % inside direct parent (0 - 100) */
  actualPctLocal: number
  /** Actual % of total portfolio (0 - 100) */
  actualPctGlobal: number
  /** actualPctLocal - targetPctLocal (in percentage points, used internally) */
  diffPctLocal: number
  /** actualPctGlobal - targetPctGlobal (in percentage points, used internally) */
  diffPctGlobal: number
  /** Ideal BRL value inside direct parent (parent.valueBRL * targetPctLocal / 100) */
  idealLocalValueBRL: number
  /** valueBRL - idealLocalValueBRL (negative = missing BRL to hit local target, positive = excess BRL) */
  diffLocalValueBRL: number
  /** diffLocalValueBRL converted to USD */
  diffLocalValueUSD: number
  /** Ideal BRL value relative to total portfolio */
  idealGlobalValueBRL: number
  /** valueBRL - idealGlobalValueBRL (negative = missing BRL globally, positive = excess BRL) */
  diffGlobalValueBRL: number
  /** diffGlobalValueBRL converted to USD */
  diffGlobalValueUSD: number
  /** Status relative to local target (or global for root) */
  status: AllocationStatus
  /** For categories: exact sum of direct children's targetPctLocal */
  childrenTargetSum: number
  /** For categories with children: whether childrenTargetSum === 100 */
  isChildrenSumValid: boolean
  children: ComputedNode[]
}

export interface ValidationIssue {
  nodeId: string
  nodeName: string
  pathNames: string[]
  currentSum: number
  /** 100 - currentSum (positive means missing %, negative means excess %) */
  deltaTo100: number
}

export interface ComputedPortfolio {
  root: ComputedNode
  totalValueBRL: number
  usdBrlRate: number
  issues: ValidationIssue[]
  isValid: boolean
  leafCount: number
  categoryCount: number
}

export interface EquilibriumNodeBreakdown {
  nodeId: string
  name: string
  ticker?: string
  type: 'category' | 'asset'
  pathNames: string[]
  market?: AssetMarket
  currency?: CurrencyCode
  allowFractional?: boolean
  currentPriceBRL?: number
  currentPriceOriginal?: number
  currentValueBRL: number
  currentValueOriginal?: number
  targetPctGlobal: number
  actualPctGlobal: number
  /** Ideal value at current total portfolio value */
  idealCurrentTotalBRL: number
  /** Gap vs current total (positive = underweight, negative = overweight) */
  gapCurrentTotalBRL: number
  /** Target value in the buy-only equilibrium state (T* * targetPctGlobal) */
  equilibriumValueBRL: number
  /** Required BRL to inject into this node to reach full buy-only equilibrium */
  neededBRL: number
  /** Required USD (for USD assets) */
  neededUSD?: number
  /** Exact units/shares needed (for assets) */
  neededUnitsExact?: number
  /** Practical units/shares needed */
  neededUnitsPractical?: number
  /** Whether this leaf is the anchor (most overweight) defining T* */
  isBottleneck?: boolean
}

export interface NaturalEquilibriumReport {
  currentTotalBRL: number
  /** Minimum total portfolio value where every overweight asset stays untouched (buy-only) */
  equilibriumTotalBRL: number
  /** Total new capital required to bring all underweight branches to exact target */
  totalCapitalNeededBRL: number
  bottleneckAsset: {
    nodeId: string
    ticker: string
    name: string
    pathNames: string[]
    actualPctGlobal: number
    targetPctGlobal: number
    overweightRatio: number
  } | null
  assets: EquilibriumNodeBreakdown[]
  categories: EquilibriumNodeBreakdown[]
}

export interface ShoppingListItem {
  nodeId: string
  ticker: string
  name: string
  tag?: string
  pathNames: string[]
  market: AssetMarket
  currency: CurrencyCode
  allowFractional: boolean
  currentPriceOriginal: number
  currentPriceBRL: number
  currentQuantity: number
  currentValueBRL: number
  targetPctGlobal: number
  actualPctGlobal: number
  /** Ideal BRL allocated by top-down hierarchical water-filling */
  suggestedBRL: number
  /** Practical quantity to buy (integer for B3, fractional for US/Crypto) */
  quantityToBuy: number
  /** Actual BRL cost of quantityToBuy * currentPriceBRL */
  effectiveCostBRL: number
  /** Cost in native currency (USD if USD asset, else BRL) */
  effectiveCostOriginal: number
  /** Projected global allocation % after executing the entire shopping list */
  projectedPctGlobal: number
}

export interface ContributionSimulationResult {
  inputAmountBRL: number
  /** Sum of ideal hierarchical allocations */
  allocatedIdealBRL: number
  /** Sum of effective executable costs after integer share rounding */
  effectiveTotalBRL: number
  /** Leftover cash after integer share rounding */
  leftoverBRL: number
  /** Projected total portfolio value after applying effective purchases */
  projectedTotalBRL: number
  /** Map of nodeId -> ideal BRL allocated down the tree */
  nodeAllocationsBRL: Record<string, number>
  /** Map of nodeId -> projected global % after applying effective purchases */
  projectedNodePctGlobal: Record<string, number>
  shoppingList: ShoppingListItem[]
}

export interface ContributionRecord {
  id: string
  createdAt: string
  usdBrlRate: number
  requestedBRL: number
  investedBRL: number
  leftoverBRL: number
  items: Array<{
    nodeId: string
    ticker: string
    name: string
    quantityBought: number
    unitPriceOriginal: number
    currency: CurrencyCode
    costBRL: number
  }>
}

export interface PortfolioSettings {
  targetLockMode: TargetLockMode
  /** Tolerance in percentage points around target to consider "on_target" (default 0.5) */
  onTargetTolerancePct: number
  /** Whether to greedily spend leftover cash from integer share rounding on whole shares */
  sweepLeftoverCash: boolean
  /** Optional free brapi.dev token for expanded B3 ticker quota */
  brapiToken: string
  theme: 'dark' | 'light'
}

export interface PersistedPortfolioState {
  version: 2
  root: CategoryNode
  usdBrlRate: number
  usdBrlSource: PriceSource
  usdBrlUpdatedAt?: string
  lastQuotesUpdatedAt?: string
  settings: PortfolioSettings
  uiState: PersistedUIState
  history: ContributionRecord[]
}
