import { describe, expect, it } from 'vitest'
import { collectAllAssets } from '../../engine/treeEngine'
import type { CategoryNode } from '../../types/portfolio'
import { resolveMarketSymbols, syncAllMarketQuotes } from '../marketData'

function makeTestPortfolio(): CategoryNode {
  return {
    id: 'root',
    type: 'category',
    name: 'Patrimônio Total',
    targetPctLocal: 100,
    children: [
      {
        id: 'cat-b3',
        type: 'category',
        name: 'Brasil',
        targetPctLocal: 50,
        children: [
          {
            id: 'a-itub4',
            type: 'asset',
            ticker: 'ITUB4',
            name: 'Itaú',
            market: 'B3',
            currency: 'BRL',
            quantity: 10,
            currentPrice: 30,
            allowFractional: false,
            targetPctLocal: 50,
            priceSource: 'seed',
            priceError: 'Cotação indisponível no navegador (CORS)',
          },
          {
            id: 'a-mxrf11',
            type: 'asset',
            ticker: 'MXRF11',
            name: 'Maxi Renda',
            market: 'B3',
            currency: 'BRL',
            quantity: 100,
            currentPrice: 9.5,
            allowFractional: false,
            targetPctLocal: 50,
            priceSource: 'seed',
            priceError: 'brapi.dev exige token gratuito',
          },
        ],
      },
      {
        id: 'cat-intl',
        type: 'category',
        name: 'Exterior',
        targetPctLocal: 40,
        children: [
          {
            id: 'a-voo',
            type: 'asset',
            ticker: 'VOO',
            name: 'Vanguard S&P 500',
            market: 'US',
            currency: 'USD',
            quantity: 2,
            currentPrice: 500,
            allowFractional: true,
            targetPctLocal: 50,
            priceSource: 'seed',
            priceError: 'Cotação VOO indisponível no navegador (CORS).',
          },
          {
            id: 'a-vwra',
            type: 'asset',
            ticker: 'VWRA',
            apiTicker: 'VWRA.L',
            name: 'Vanguard FTSE All-World UCITS',
            market: 'US',
            currency: 'USD',
            quantity: 10,
            currentPrice: 130,
            allowFractional: true,
            targetPctLocal: 50,
            priceSource: 'seed',
            priceError: 'Cotação VWRA.L indisponível no navegador (CORS).',
          },
        ],
      },
      {
        id: 'cat-crypto',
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
            currency: 'USD',
            quantity: 0.05,
            currentPrice: 80000,
            allowFractional: true,
            targetPctLocal: 100,
            priceSource: 'seed',
            priceError: 'Cotação cripto indisponível',
          },
        ],
      },
    ],
  }
}

describe('marketData quotes engine (sequential B3 queue, .SA fallback, US/LSE .L & priceError cleanup)', () => {
  it('resolves US, London LSE (.L), B3 (.SA), and Crypto symbols accurately', () => {
    expect(resolveMarketSymbols({ ticker: 'VWRA.L', market: 'US', currency: 'USD' }).yahooSymbol).toBe(
      'VWRA.L',
    )
    expect(
      resolveMarketSymbols({ ticker: 'GOAT', apiTicker: 'GOAT.L', market: 'US', currency: 'USD' })
        .yahooSymbol,
    ).toBe('GOAT.L')
    expect(resolveMarketSymbols({ ticker: 'MXRF11', market: 'B3', currency: 'BRL' })).toEqual({
      yahooSymbol: 'MXRF11.SA',
      brapiTicker: 'MXRF11',
      cryptoBase: 'MXRF11',
    })
    expect(resolveMarketSymbols({ ticker: 'BTC', market: 'CRYPTO', currency: 'USD' }).yahooSymbol).toBe(
      'BTC-USD',
    )
  })

  it('queues B3 brapi.dev sequentially, falls back to Yahoo .SA on 429/error, fetches US/LSE .L, and clears priceError', async () => {
    let activeBrapiCalls = 0
    let maxConcurrentBrapiCalls = 0
    const requestedUrls: string[] = []

    const mockFetcher = async <T,>(url: string): Promise<T> => {
      requestedUrls.push(url)

      if (url.includes('economia.awesomeapi.com.br')) {
        return { USDBRL: { bid: '5.82' } } as T
      }

      if (url.includes('brapi.dev/api/quote/ITUB4')) {
        activeBrapiCalls += 1
        maxConcurrentBrapiCalls = Math.max(maxConcurrentBrapiCalls, activeBrapiCalls)
        await new Promise((r) => setTimeout(r, 15))
        activeBrapiCalls -= 1
        throw new Error('HTTP 429')
      }

      if (url.includes('brapi.dev/api/quote/MXRF11')) {
        activeBrapiCalls += 1
        maxConcurrentBrapiCalls = Math.max(maxConcurrentBrapiCalls, activeBrapiCalls)
        activeBrapiCalls -= 1
        throw new Error('HTTP 401')
      }

      if (url.includes('query1.finance.yahoo.com/v8/finance/chart/ITUB4.SA')) {
        return { chart: { result: [{ meta: { regularMarketPrice: 36.45 } }] } } as T
      }

      if (url.includes('query1.finance.yahoo.com/v8/finance/chart/MXRF11.SA')) {
        return { chart: { result: [{ meta: { regularMarketPrice: 10.12 } }] } } as T
      }

      if (url.includes('query1.finance.yahoo.com/v8/finance/chart/VOO')) {
        return { chart: { result: [{ meta: { regularMarketPrice: 552.75 } }] } } as T
      }

      if (url.includes('query1.finance.yahoo.com/v8/finance/chart/VWRA.L')) {
        return { chart: { result: [{ meta: { regularMarketPrice: 141.3 } }] } } as T
      }

      if (url.includes('api.coingecko.com')) {
        return { bitcoin: { usd: 97500 } } as T
      }

      throw new Error(`Unexpected URL: ${url}`)
    }

    const summary = await syncAllMarketQuotes(makeTestPortfolio(), 5.75, undefined, {
      fetcher: mockFetcher,
      brapiDelayMs: 0,
      yahooDelayMs: 0,
    })

    // Never ran concurrent burst calls against brapi.dev
    expect(maxConcurrentBrapiCalls).toBe(1)
    // After HTTP 429 on ITUB4, MXRF11 skipped brapi.dev and went straight to Yahoo .SA
    expect(requestedUrls.some((u) => u.includes('brapi.dev/api/quote/MXRF11'))).toBe(false)
    expect(requestedUrls.some((u) => u.includes('query1.finance.yahoo.com/v8/finance/chart/ITUB4.SA'))).toBe(
      true,
    )
    expect(requestedUrls.some((u) => u.includes('query1.finance.yahoo.com/v8/finance/chart/MXRF11.SA'))).toBe(
      true,
    )
    expect(requestedUrls.some((u) => u.includes('query1.finance.yahoo.com/v8/finance/chart/VWRA.L'))).toBe(
      true,
    )

    expect(summary.updatedCount).toBe(5)
    expect(summary.failedCount).toBe(0)
    expect(summary.usdBrlRate).toBeCloseTo(5.82, 2)

    const assets = collectAllAssets(summary.updatedRoot)
    const byId = new Map(assets.map((a) => [a.id, a]))

    expect(byId.get('a-itub4')?.currentPrice).toBe(36.45)
    expect(byId.get('a-mxrf11')?.currentPrice).toBe(10.12)
    expect(byId.get('a-voo')?.currentPrice).toBe(552.75)
    expect(byId.get('a-vwra')?.currentPrice).toBe(141.3)
    expect(byId.get('a-btc')?.currentPrice).toBe(97500)

    // priceError completely cleared on every updated asset
    for (const asset of assets) {
      expect(asset.priceError).toBeUndefined()
      expect('priceError' in asset).toBe(false)
      expect(asset.priceSource).toBe('api')
    }
  })
})
