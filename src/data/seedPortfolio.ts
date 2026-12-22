import type {
  CategoryNode,
  PersistedPortfolioState,
  PersistedUIState,
  PortfolioSettings,
} from '../types/portfolio'

export const DEFAULT_SETTINGS: PortfolioSettings = {
  targetLockMode: 'auto_proportional',
  onTargetTolerancePct: 0.5,
  sweepLeftoverCash: true,
  brapiToken: '',
  theme: 'dark',
}

export const DEFAULT_UI_STATE: PersistedUIState = {
  activeTab: 'graph',
  graphOrientation: 'horizontal',
  graphViewport: null,
  showMiniMap: true,
}

export const DEFAULT_USD_BRL_RATE = 5.75

/**
 * Carteira Exemplo Genérica de Demonstração:
 * - Brasil (50%): Ações BR (60% -> ITUB4, VALE3, PETR4) & Fundos Imobiliários (40% -> HGLG11, MXRF11)
 * - Exterior (40%): ETFs Globais & EUA (100% -> VOO, VNQ)
 * - Cripto (10%): BTC (70%) & ETH (30%)
 */
export function createSampleRoot(): CategoryNode {
  const now = new Date().toISOString()
  return {
    id: 'root',
    type: 'category',
    name: 'Patrimônio Total',
    tag: 'Consolidado',
    targetPctLocal: 100,
    collapsed: false,
    children: [
      {
        id: 'cat-brasil',
        type: 'category',
        name: 'Brasil',
        tag: 'Renda Variável BR',
        targetPctLocal: 50,
        collapsed: false,
        children: [
          {
            id: 'cat-br-acoes',
            type: 'category',
            name: 'Ações BR',
            tag: 'B3',
            targetPctLocal: 60,
            collapsed: false,
            children: [
              {
                id: 'asset-itub4',
                type: 'asset',
                ticker: 'ITUB4',
                name: 'Itaú Unibanco',
                tag: 'Bancos',
                market: 'B3',
                currency: 'BRL',
                quantity: 100,
                currentPrice: 34.5,
                allowFractional: false,
                targetPctLocal: 35,
                priceSource: 'seed',
                priceUpdatedAt: now,
              },
              {
                id: 'asset-vale3',
                type: 'asset',
                ticker: 'VALE3',
                name: 'Vale',
                tag: 'Mineração',
                market: 'B3',
                currency: 'BRL',
                quantity: 50,
                currentPrice: 61.2,
                allowFractional: false,
                targetPctLocal: 35,
                priceSource: 'seed',
                priceUpdatedAt: now,
              },
              {
                id: 'asset-petr4',
                type: 'asset',
                ticker: 'PETR4',
                name: 'Petrobras',
                tag: 'Energia',
                market: 'B3',
                currency: 'BRL',
                quantity: 80,
                currentPrice: 38.4,
                allowFractional: false,
                targetPctLocal: 30,
                priceSource: 'seed',
                priceUpdatedAt: now,
              },
            ],
          },
          {
            id: 'cat-br-fiis',
            type: 'category',
            name: 'Fundos Imobiliários',
            tag: 'FIIs — B3',
            targetPctLocal: 40,
            collapsed: false,
            children: [
              {
                id: 'asset-hglg11',
                type: 'asset',
                ticker: 'HGLG11',
                name: 'CSHG Logística',
                tag: 'Logística',
                market: 'B3',
                currency: 'BRL',
                quantity: 20,
                currentPrice: 158.0,
                allowFractional: false,
                targetPctLocal: 50,
                priceSource: 'seed',
                priceUpdatedAt: now,
              },
              {
                id: 'asset-mxrf11',
                type: 'asset',
                ticker: 'MXRF11',
                name: 'Maxi Renda',
                tag: 'Papel',
                market: 'B3',
                currency: 'BRL',
                quantity: 300,
                currentPrice: 9.9,
                allowFractional: false,
                targetPctLocal: 50,
                priceSource: 'seed',
                priceUpdatedAt: now,
              },
            ],
          },
        ],
      },
      {
        id: 'cat-exterior',
        type: 'category',
        name: 'Exterior',
        tag: 'Dólar — EUA',
        targetPctLocal: 40,
        collapsed: false,
        children: [
          {
            id: 'cat-us-etfs',
            type: 'category',
            name: 'ETFs Globais & EUA',
            tag: 'ETFs EUA',
            targetPctLocal: 100,
            collapsed: false,
            children: [
              {
                id: 'asset-voo',
                type: 'asset',
                ticker: 'VOO',
                name: 'Vanguard S&P 500 ETF',
                tag: 'S&P 500',
                market: 'US',
                currency: 'USD',
                quantity: 5,
                currentPrice: 540.0,
                allowFractional: true,
                targetPctLocal: 60,
                priceSource: 'seed',
                priceUpdatedAt: now,
              },
              {
                id: 'asset-vnq',
                type: 'asset',
                ticker: 'VNQ',
                name: 'Vanguard Real Estate ETF',
                tag: 'REITs',
                market: 'US',
                currency: 'USD',
                quantity: 15,
                currentPrice: 90.0,
                allowFractional: true,
                targetPctLocal: 40,
                priceSource: 'seed',
                priceUpdatedAt: now,
              },
            ],
          },
        ],
      },
      {
        id: 'cat-cripto',
        type: 'category',
        name: 'Cripto',
        tag: 'Ativos Digitais',
        targetPctLocal: 10,
        collapsed: false,
        children: [
          {
            id: 'asset-btc',
            type: 'asset',
            ticker: 'BTC',
            name: 'Bitcoin',
            tag: 'Criptoativos',
            market: 'CRYPTO',
            currency: 'USD',
            quantity: 0.05,
            currentPrice: 90000,
            allowFractional: true,
            targetPctLocal: 70,
            priceSource: 'seed',
            priceUpdatedAt: now,
          },
          {
            id: 'asset-eth',
            type: 'asset',
            ticker: 'ETH',
            name: 'Ethereum',
            tag: 'Criptoativos',
            market: 'CRYPTO',
            currency: 'USD',
            quantity: 0.5,
            currentPrice: 3200,
            allowFractional: true,
            targetPctLocal: 30,
            priceSource: 'seed',
            priceUpdatedAt: now,
          },
        ],
      },
    ],
  }
}

export function createEmptyRoot(): CategoryNode {
  return {
    id: 'root',
    type: 'category',
    name: 'Patrimônio Total',
    tag: 'Carteira Nova',
    targetPctLocal: 100,
    collapsed: false,
    children: [],
  }
}

export function createSamplePortfolioState(): PersistedPortfolioState {
  const now = new Date().toISOString()
  return {
    version: 2,
    root: createSampleRoot(),
    usdBrlRate: DEFAULT_USD_BRL_RATE,
    usdBrlSource: 'seed',
    usdBrlUpdatedAt: now,
    lastQuotesUpdatedAt: undefined,
    settings: { ...DEFAULT_SETTINGS },
    uiState: { ...DEFAULT_UI_STATE },
    history: [],
  }
}
