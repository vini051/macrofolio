import { afterEach, describe, expect, it } from 'vitest'
import {
  createSamplePortfolioState,
  DEFAULT_SETTINGS,
  DEFAULT_UI_STATE,
  DEFAULT_USD_BRL_RATE,
} from '../../data/seedPortfolio'
import {
  buildPortfolioBackupJSON,
  clearPersistedStorage,
  isAndroidRuntime,
  loadPortfolioState,
  parsePortfolioBackupJSON,
  sanitizeGraphViewport,
  sanitizePersistedState,
  sanitizeSettings,
  sanitizeUIState,
} from '../portfolioDb'
import {
  deleteSecureApiToken,
  getSecureApiToken,
  getSecureVaultKind,
  isDesktopVaultRuntime,
  isNativeVaultRuntime,
  saveSecureApiToken,
  WEB_ISOLATED_TOKEN_KEY,
} from '../secureVault'

describe('portfolioDb hydration, sanitization & credential isolation', () => {
  const originalLocalStorage = globalThis.localStorage

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    })
  })

  it('rejects NaN, Infinity, zero/out-of-range zoom, and extreme coordinates in graphViewport', () => {
    expect(sanitizeGraphViewport({ x: 120, y: -45, zoom: 0.85 })).toEqual({
      x: 120,
      y: -45,
      zoom: 0.85,
    })
    expect(sanitizeGraphViewport({ x: Number.NaN, y: 0, zoom: 1 })).toBeNull()
    expect(sanitizeGraphViewport({ x: 0, y: Number.POSITIVE_INFINITY, zoom: 1 })).toBeNull()
    expect(sanitizeGraphViewport({ x: 0, y: 0, zoom: Number.NaN })).toBeNull()
    expect(sanitizeGraphViewport({ x: 0, y: 0, zoom: 0 })).toBeNull()
    expect(sanitizeGraphViewport({ x: 0, y: 0, zoom: 5 })).toBeNull()
    expect(sanitizeGraphViewport({ x: 500_000, y: 0, zoom: 1 })).toBeNull()
    expect(sanitizeGraphViewport('corrupted')).toBeNull()
  })

  it('sanitizes invalid settings, strips legacy brapiToken, and resets invalid UI state', () => {
    const cleanSettings = sanitizeSettings({
      targetLockMode: 'broken',
      onTargetTolerancePct: Number.NaN,
      sweepLeftoverCash: 'yes',
      brapiToken: 'SHOULD_NEVER_PERSIST_IN_SETTINGS',
      theme: 'sepia',
    })
    expect(cleanSettings).toEqual(DEFAULT_SETTINGS)
    expect('brapiToken' in cleanSettings).toBe(false)

    expect(
      sanitizeUIState({
        activeTab: 'nonexistent',
        graphOrientation: 'diagonal',
        showMiniMap: 'invalid',
        graphViewport: { x: Number.NaN, y: 10, zoom: 0 },
      }),
    ).toEqual(DEFAULT_UI_STATE)
  })

  it('sanitizes NaN numbers, malformed nodes, invalid usdBrlRate, and circular trees safely', () => {
    const cyclicRoot: Record<string, unknown> = {
      id: 'root',
      type: 'category',
      name: 'Patrimônio Total',
      targetPctLocal: Number.NaN,
      children: [],
    }
    ;(cyclicRoot.children as unknown[]).push(
      cyclicRoot,
      null,
      {
        id: 'asset-1',
        type: 'asset',
        name: 'Ativo Teste',
        ticker: 'TEST3',
        market: 'INVALID',
        currency: 'BRL',
        quantity: Number.NaN,
        currentPrice: -50,
        targetPctLocal: Number.POSITIVE_INFINITY,
        allowFractional: 'no',
        priceSource: 'broken',
      },
    )

    const result = sanitizePersistedState({
      root: cyclicRoot,
      usdBrlRate: Number.NaN,
      settings: { onTargetTolerancePct: -10, theme: 'light' },
      uiState: { graphViewport: { x: 0, y: 0, zoom: Number.NaN } },
      history: [
        null,
        {
          id: 'h1',
          createdAt: '2026-01-01T00:00:00.000Z',
          usdBrlRate: 0,
          requestedBRL: Number.NaN,
          investedBRL: 100,
          leftoverBRL: -5,
          items: [
            {
              nodeId: 'asset-1',
              ticker: 'TEST3',
              name: 'Ativo Teste',
              quantityBought: Number.NaN,
              unitPriceOriginal: 10,
              currency: 'BRL',
              costBRL: Number.POSITIVE_INFINITY,
            },
          ],
        },
      ],
    })

    expect(result.usdBrlRate).toBe(DEFAULT_USD_BRL_RATE)
    expect(result.settings.theme).toBe('light')
    expect(result.settings.onTargetTolerancePct).toBe(DEFAULT_SETTINGS.onTargetTolerancePct)
    expect(result.uiState.graphViewport).toBeNull()
    expect(result.root.children).toHaveLength(1)

    const asset = result.root.children[0]
    expect(asset.type).toBe('asset')
    if (asset.type === 'asset') {
      expect(asset.quantity).toBe(0)
      expect(asset.currentPrice).toBe(0)
      expect(asset.targetPctLocal).toBe(0)
      expect(asset.market).toBe('B3')
      expect(asset.allowFractional).toBe(false)
    }

    expect(result.history).toHaveLength(1)
    expect(result.history[0].usdBrlRate).toBe(DEFAULT_USD_BRL_RATE)
    expect(result.history[0].requestedBRL).toBe(0)
    expect(result.history[0].leftoverBRL).toBe(0)
    expect(result.history[0].items[0].quantityBought).toBe(0)
    expect(result.history[0].items[0].costBRL).toBe(0)
  })

  it('recovers gracefully when localStorage contains corrupted JSON', async () => {
    const store = new Map<string, string>([
      ['macrofolio_primary_state_v2', '{not-valid-json:::'],
    ])
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v)
        },
        removeItem: (k: string) => {
          store.delete(k)
        },
      },
      configurable: true,
      writable: true,
    })

    const state = await loadPortfolioState()
    expect(state.version).toBe(2)
    expect(state.root.type).toBe('category')
    expect(state.root.children.length).toBeGreaterThan(0)
    expect(Number.isFinite(state.usdBrlRate)).toBe(true)
    expect(state.uiState.graphViewport).toBeNull()
  })

  it('never leaks brapiToken in exported JSON backup and preserves vault token across import/clear', async () => {
    const store = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v)
        },
        removeItem: (k: string) => {
          store.delete(k)
        },
      },
      configurable: true,
      writable: true,
    })

    await saveSecureApiToken('demo-secret-token-xyz')
    expect(await getSecureApiToken()).toBe('demo-secret-token-xyz')
    expect(store.get(WEB_ISOLATED_TOKEN_KEY)).toBe('demo-secret-token-xyz')

    // Even if a dirty object somehow had brapiToken injected, backup export strips it
    const dirtyState = createSamplePortfolioState() as unknown as Record<string, unknown>
    ;(dirtyState.settings as Record<string, unknown>).brapiToken = 'LEAK_ATTEMPT'

    const exportedJson = buildPortfolioBackupJSON(dirtyState as never)
    expect(exportedJson).not.toContain('brapiToken')
    expect(exportedJson).not.toContain('LEAK_ATTEMPT')
    expect(exportedJson).not.toContain('demo-secret-token-xyz')

    // Importing a legacy backup containing brapiToken strips it and leaves the vault untouched
    const legacyBackup = JSON.stringify({
      app: 'MacroFolio',
      data: {
        ...createSamplePortfolioState(),
        settings: { ...DEFAULT_SETTINGS, brapiToken: 'LEGACY_BACKUP_TOKEN' },
      },
    })
    const imported = parsePortfolioBackupJSON(legacyBackup)
    expect('brapiToken' in imported.settings).toBe(false)
    expect(await getSecureApiToken()).toBe('demo-secret-token-xyz')

    // Clearing persisted portfolio storage never deletes the isolated API token
    await clearPersistedStorage()
    expect(await getSecureApiToken()).toBe('demo-secret-token-xyz')

    // Explicit deletion removes the token cleanly
    await deleteSecureApiToken()
    expect(await getSecureApiToken()).toBe('')
  })

  it('distinguishes Android Keystore, Windows Credential Manager, and Web fallback', () => {
    const originalNavigator = globalThis.navigator
    const originalWindow = globalThis.window
    try {
      Object.defineProperty(globalThis, 'window', {
        value: { __TAURI_INTERNALS__: {} },
        configurable: true,
        writable: true,
      })

      Object.defineProperty(globalThis, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36' },
        configurable: true,
        writable: true,
      })
      expect(isAndroidRuntime()).toBe(true)
      expect(isDesktopVaultRuntime()).toBe(false)
      expect(isNativeVaultRuntime()).toBe(true)
      expect(getSecureVaultKind()).toBe('android')

      Object.defineProperty(globalThis, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        configurable: true,
        writable: true,
      })
      expect(isAndroidRuntime()).toBe(false)
      expect(isDesktopVaultRuntime()).toBe(true)
      expect(isNativeVaultRuntime()).toBe(true)
      expect(getSecureVaultKind()).toBe('windows')

      Object.defineProperty(globalThis, 'window', {
        value: {},
        configurable: true,
        writable: true,
      })
      expect(isNativeVaultRuntime()).toBe(false)
      expect(getSecureVaultKind()).toBe('web')
    } finally {
      Object.defineProperty(globalThis, 'navigator', {
        value: originalNavigator,
        configurable: true,
        writable: true,
      })
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      })
    }
  })

  it('resolves writeIndexedDBKey exclusively on tx.oncomplete before closing db and rejects on tx.onerror', async () => {
    const originalIndexedDB = globalThis.indexedDB
    const events: string[] = []
    let triggerComplete: (() => void) | null = null
    let triggerTxError: (() => void) | null = null
    let mode: 'complete' | 'error' = 'complete'

    const fakeIndexedDB = {
      open: () => {
        const openReq: Record<string, unknown> = {
          result: {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => ({}),
            transaction: () => {
              const tx: Record<string, unknown> = {
                error: new Error('IDB transaction failed'),
                objectStore: () => ({
                  put: () => {
                    const putReq: Record<string, unknown> = {}
                    queueMicrotask(() => {
                      events.push('req.onsuccess')
                      ;(putReq.onsuccess as (() => void) | undefined)?.()
                      if (mode === 'complete') {
                        triggerComplete = () => {
                          events.push('tx.oncomplete')
                          ;(tx.oncomplete as (() => void) | undefined)?.()
                        }
                      } else {
                        triggerTxError = () => {
                          events.push('tx.onerror')
                          ;(tx.onerror as (() => void) | undefined)?.()
                        }
                      }
                    })
                    return putReq
                  },
                }),
              }
              return tx
            },
            close: () => {
              events.push('db.close')
            },
          },
        }
        queueMicrotask(() => {
          ;(openReq.onsuccess as (() => void) | undefined)?.()
        })
        return openReq
      },
    }

    try {
      Object.defineProperty(globalThis, 'indexedDB', {
        value: fakeIndexedDB,
        configurable: true,
        writable: true,
      })

      const { writeIndexedDBKey } = await import('../portfolioDb')

      let resolved = false
      const writePromise = writeIndexedDBKey('test_key', { ok: true }).then(() => {
        resolved = true
      })

      // Flush microtasks through req.onsuccess — must NOT resolve or close db yet
      await new Promise((r) => setTimeout(r, 10))
      expect(events).toEqual(['req.onsuccess'])
      expect(resolved).toBe(false)

      // Now fire tx.oncomplete — must resolve and only then close db
      expect(triggerComplete).not.toBeNull()
      triggerComplete!()
      await writePromise
      expect(resolved).toBe(true)
      expect(events).toEqual(['req.onsuccess', 'tx.oncomplete', 'db.close'])

      // Verify tx.onerror rejects cleanly and still closes db
      events.length = 0
      mode = 'error'
      const errPromise = writeIndexedDBKey('test_key_err', { ok: false })
      await new Promise((r) => setTimeout(r, 10))
      expect(triggerTxError).not.toBeNull()
      triggerTxError!()
      await expect(errPromise).rejects.toThrow('IDB transaction failed')
      expect(events).toEqual(['req.onsuccess', 'tx.onerror', 'db.close'])
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', {
        value: originalIndexedDB,
        configurable: true,
        writable: true,
      })
    }
  })
})
