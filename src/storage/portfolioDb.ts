import {
  createSamplePortfolioState,
  DEFAULT_SETTINGS,
  DEFAULT_UI_STATE,
  DEFAULT_USD_BRL_RATE,
} from '../data/seedPortfolio'
import type {
  ActiveWorkspaceTab,
  AssetMarket,
  AssetNode,
  CategoryNode,
  ContributionRecord,
  CurrencyCode,
  GraphOrientation,
  GraphViewportState,
  PersistedPortfolioState,
  PersistedUIState,
  PortfolioNode,
  PortfolioSettings,
  PriceSource,
  TargetLockMode,
} from '../types/portfolio'

const DB_NAME = 'macrofolio_local_db'
const DB_VERSION = 1
const STORE_NAME = 'portfolio_store'
const PRIMARY_KEY = 'primary_state_v2'
const FALLBACK_LS_KEY = 'macrofolio_primary_state_v2'
const IDB_TIMEOUT_MS = 2500

const VALID_TABS = new Set<ActiveWorkspaceTab>([
  'graph',
  'tree',
  'map',
  'equilibrium',
  'history',
])
const VALID_ORIENTATIONS = new Set<GraphOrientation>(['horizontal', 'vertical'])
const VALID_LOCK_MODES = new Set<TargetLockMode>(['auto_proportional', 'manual'])
const VALID_MARKETS = new Set<AssetMarket>(['B3', 'US', 'CRYPTO'])
const VALID_CURRENCIES = new Set<CurrencyCode>(['BRL', 'USD'])
const VALID_PRICE_SOURCES = new Set<PriceSource>(['api', 'manual', 'seed'])

export const MIN_GRAPH_ZOOM = 0.2
export const MAX_GRAPH_ZOOM = 1.75
const MAX_VIEWPORT_ABS_COORD = 100_000
const MAX_TREE_DEPTH = 32

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export function isAndroidRuntime(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Android/i.test(navigator.userAgent)
}

export function sanitizeGraphViewport(raw: unknown): GraphViewportState | null {
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw as Record<string, unknown>
  const { x, y, zoom } = candidate
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof zoom !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(zoom)
  ) {
    return null
  }
  if (
    zoom < MIN_GRAPH_ZOOM ||
    zoom > MAX_GRAPH_ZOOM ||
    Math.abs(x) > MAX_VIEWPORT_ABS_COORD ||
    Math.abs(y) > MAX_VIEWPORT_ABS_COORD
  ) {
    return null
  }
  return { x, y, zoom }
}

export function sanitizeSettings(raw: unknown): PortfolioSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SETTINGS }
  }
  const s = raw as Record<string, unknown>
  const targetLockMode: TargetLockMode =
    typeof s.targetLockMode === 'string' && VALID_LOCK_MODES.has(s.targetLockMode as TargetLockMode)
      ? (s.targetLockMode as TargetLockMode)
      : DEFAULT_SETTINGS.targetLockMode

  const onTargetTolerancePct =
    typeof s.onTargetTolerancePct === 'number' &&
    Number.isFinite(s.onTargetTolerancePct) &&
    s.onTargetTolerancePct >= 0 &&
    s.onTargetTolerancePct <= 100
      ? s.onTargetTolerancePct
      : DEFAULT_SETTINGS.onTargetTolerancePct

  const sweepLeftoverCash =
    typeof s.sweepLeftoverCash === 'boolean'
      ? s.sweepLeftoverCash
      : DEFAULT_SETTINGS.sweepLeftoverCash

  const theme: 'dark' | 'light' =
    s.theme === 'dark' || s.theme === 'light' ? s.theme : DEFAULT_SETTINGS.theme

  return {
    targetLockMode,
    onTargetTolerancePct,
    sweepLeftoverCash,
    theme,
  }
}

export function sanitizeUIState(raw: unknown): PersistedUIState {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_UI_STATE }
  }
  const ui = raw as Record<string, unknown>
  const activeTab: ActiveWorkspaceTab =
    typeof ui.activeTab === 'string' && VALID_TABS.has(ui.activeTab as ActiveWorkspaceTab)
      ? (ui.activeTab as ActiveWorkspaceTab)
      : DEFAULT_UI_STATE.activeTab

  const graphOrientation: GraphOrientation =
    typeof ui.graphOrientation === 'string' &&
    VALID_ORIENTATIONS.has(ui.graphOrientation as GraphOrientation)
      ? (ui.graphOrientation as GraphOrientation)
      : DEFAULT_UI_STATE.graphOrientation

  const showMiniMap =
    typeof ui.showMiniMap === 'boolean' ? ui.showMiniMap : DEFAULT_UI_STATE.showMiniMap

  return {
    activeTab,
    graphOrientation,
    graphViewport: sanitizeGraphViewport(ui.graphViewport),
    showMiniMap,
  }
}

function sanitizeNode(
  raw: unknown,
  visited = new Set<unknown>(),
  depth = 0,
): PortfolioNode | null {
  if (!raw || typeof raw !== 'object' || depth > MAX_TREE_DEPTH || visited.has(raw)) {
    return null
  }
  visited.add(raw)

  const n = raw as Record<string, unknown>
  if (typeof n.id !== 'string' || n.id.trim().length === 0) return null
  if (typeof n.name !== 'string') return null

  const targetPctLocal =
    typeof n.targetPctLocal === 'number' &&
    Number.isFinite(n.targetPctLocal) &&
    n.targetPctLocal >= 0
      ? Math.min(100, n.targetPctLocal)
      : 0

  const tag = typeof n.tag === 'string' ? n.tag : undefined
  const collapsed = typeof n.collapsed === 'boolean' ? n.collapsed : false

  if (n.type === 'category') {
    if (!Array.isArray(n.children)) return null
    const children: PortfolioNode[] = []
    for (const childRaw of n.children) {
      const sanitizedChild = sanitizeNode(childRaw, visited, depth + 1)
      if (sanitizedChild) {
        children.push(sanitizedChild)
      }
    }
    const category: CategoryNode = {
      id: n.id,
      type: 'category',
      name: n.name,
      ...(tag !== undefined ? { tag } : {}),
      targetPctLocal: depth === 0 ? 100 : targetPctLocal,
      collapsed,
      children,
    }
    return category
  }

  if (n.type === 'asset') {
    if (typeof n.ticker !== 'string' || n.ticker.trim().length === 0) return null

    const currency: CurrencyCode =
      typeof n.currency === 'string' && VALID_CURRENCIES.has(n.currency as CurrencyCode)
        ? (n.currency as CurrencyCode)
        : 'BRL'

    const market: AssetMarket =
      typeof n.market === 'string' && VALID_MARKETS.has(n.market as AssetMarket)
        ? (n.market as AssetMarket)
        : currency === 'USD'
          ? 'US'
          : 'B3'

    const quantity =
      typeof n.quantity === 'number' && Number.isFinite(n.quantity) && n.quantity >= 0
        ? n.quantity
        : 0

    const currentPrice =
      typeof n.currentPrice === 'number' && Number.isFinite(n.currentPrice) && n.currentPrice >= 0
        ? n.currentPrice
        : 0

    const allowFractional =
      typeof n.allowFractional === 'boolean' ? n.allowFractional : market !== 'B3'

    const priceSource: PriceSource =
      typeof n.priceSource === 'string' && VALID_PRICE_SOURCES.has(n.priceSource as PriceSource)
        ? (n.priceSource as PriceSource)
        : 'manual'

    const asset: AssetNode = {
      id: n.id,
      type: 'asset',
      name: n.name,
      ticker: n.ticker,
      ...(typeof n.apiTicker === 'string' ? { apiTicker: n.apiTicker } : {}),
      ...(tag !== undefined ? { tag } : {}),
      targetPctLocal,
      collapsed,
      market,
      currency,
      quantity,
      currentPrice,
      allowFractional,
      priceSource,
      ...(typeof n.priceUpdatedAt === 'string' ? { priceUpdatedAt: n.priceUpdatedAt } : {}),
      ...(typeof n.priceError === 'string' ? { priceError: n.priceError } : {}),
    }
    return asset
  }

  return null
}

function sanitizeHistory(raw: unknown): ContributionRecord[] {
  if (!Array.isArray(raw)) return []
  const records: ContributionRecord[] = []

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    if (typeof rec.id !== 'string' || typeof rec.createdAt !== 'string') continue

    const usdBrlRate =
      typeof rec.usdBrlRate === 'number' && Number.isFinite(rec.usdBrlRate) && rec.usdBrlRate > 0
        ? rec.usdBrlRate
        : DEFAULT_USD_BRL_RATE
    const requestedBRL =
      typeof rec.requestedBRL === 'number' && Number.isFinite(rec.requestedBRL) && rec.requestedBRL >= 0
        ? rec.requestedBRL
        : 0
    const investedBRL =
      typeof rec.investedBRL === 'number' && Number.isFinite(rec.investedBRL) && rec.investedBRL >= 0
        ? rec.investedBRL
        : 0
    const leftoverBRL =
      typeof rec.leftoverBRL === 'number' && Number.isFinite(rec.leftoverBRL) && rec.leftoverBRL >= 0
        ? rec.leftoverBRL
        : 0

    const itemsRaw = Array.isArray(rec.items) ? rec.items : []
    const items: ContributionRecord['items'] = []
    for (const itemRaw of itemsRaw) {
      if (!itemRaw || typeof itemRaw !== 'object') continue
      const item = itemRaw as Record<string, unknown>
      if (
        typeof item.nodeId !== 'string' ||
        typeof item.ticker !== 'string' ||
        typeof item.name !== 'string'
      ) {
        continue
      }
      const quantityBought =
        typeof item.quantityBought === 'number' &&
        Number.isFinite(item.quantityBought) &&
        item.quantityBought >= 0
          ? item.quantityBought
          : 0
      const unitPriceOriginal =
        typeof item.unitPriceOriginal === 'number' &&
        Number.isFinite(item.unitPriceOriginal) &&
        item.unitPriceOriginal >= 0
          ? item.unitPriceOriginal
          : 0
      const costBRL =
        typeof item.costBRL === 'number' && Number.isFinite(item.costBRL) && item.costBRL >= 0
          ? item.costBRL
          : 0
      const currency: CurrencyCode =
        item.currency === 'USD' || item.currency === 'BRL' ? item.currency : 'BRL'

      items.push({
        nodeId: item.nodeId,
        ticker: item.ticker,
        name: item.name,
        quantityBought,
        unitPriceOriginal,
        currency,
        costBRL,
      })
    }

    records.push({
      id: rec.id,
      createdAt: rec.createdAt,
      usdBrlRate,
      requestedBRL,
      investedBRL,
      leftoverBRL,
      items,
    })
  }

  return records
}

export function sanitizePersistedState(loaded: unknown): PersistedPortfolioState {
  const base = createSamplePortfolioState()
  if (!loaded || typeof loaded !== 'object') {
    return base
  }

  try {
    const raw = loaded as Record<string, unknown>
    const sanitizedRoot = sanitizeNode(raw.root)
    const root: CategoryNode =
      sanitizedRoot && sanitizedRoot.type === 'category' ? sanitizedRoot : base.root

    const usdBrlRate =
      typeof raw.usdBrlRate === 'number' &&
      Number.isFinite(raw.usdBrlRate) &&
      raw.usdBrlRate > 0
        ? raw.usdBrlRate
        : base.usdBrlRate

    const usdBrlSource: PriceSource =
      typeof raw.usdBrlSource === 'string' &&
      VALID_PRICE_SOURCES.has(raw.usdBrlSource as PriceSource)
        ? (raw.usdBrlSource as PriceSource)
        : base.usdBrlSource

    return {
      version: 2,
      root,
      usdBrlRate,
      usdBrlSource,
      usdBrlUpdatedAt:
        typeof raw.usdBrlUpdatedAt === 'string' ? raw.usdBrlUpdatedAt : base.usdBrlUpdatedAt,
      lastQuotesUpdatedAt:
        typeof raw.lastQuotesUpdatedAt === 'string'
          ? raw.lastQuotesUpdatedAt
          : base.lastQuotesUpdatedAt,
      settings: sanitizeSettings(raw.settings),
      uiState: sanitizeUIState(raw.uiState),
      history: sanitizeHistory(raw.history),
    }
  } catch {
    return base
  }
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB indisponível neste ambiente'))
      return
    }

    let settled = false
    const timer = globalThis.setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error('Tempo limite excedido ao abrir IndexedDB'))
    }, IDB_TIMEOUT_MS)

    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      globalThis.clearTimeout(timer)
      fn()
    }

    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME)
        }
      }
      request.onblocked = () => {
        finish(() => reject(new Error('IndexedDB bloqueado por outra instância')))
      }
      request.onsuccess = () => {
        const db = request.result
        if (settled) {
          try {
            db.close()
          } catch {
            // Ignore late close errors
          }
          return
        }
        finish(() => resolve(db))
      }
      request.onerror = () => {
        finish(() => reject(request.error ?? new Error('Erro ao abrir IndexedDB')))
      }
    } catch (err) {
      finish(() => reject(err))
    }
  })
}

export async function readIndexedDBKey<T = unknown>(key: string): Promise<T | null> {
  if (typeof indexedDB === 'undefined') return null
  const db = await openDatabase()
  try {
    return await new Promise<T | null>((resolve, reject) => {
      let settled = false
      const timer = globalThis.setTimeout(() => {
        if (settled) return
        settled = true
        reject(new Error('Tempo limite excedido ao ler IndexedDB'))
      }, IDB_TIMEOUT_MS)

      const finish = (fn: () => void) => {
        if (settled) return
        settled = true
        globalThis.clearTimeout(timer)
        fn()
      }

      try {
        const tx = db.transaction(STORE_NAME, 'readonly')
        const store = tx.objectStore(STORE_NAME)
        const req = store.get(key)
        req.onsuccess = () => finish(() => resolve((req.result as T | undefined) ?? null))
        req.onerror = () => finish(() => reject(req.error ?? new Error('Erro de leitura no IndexedDB')))
        tx.onerror = () => finish(() => reject(tx.error ?? new Error('Erro na transação de leitura do IndexedDB')))
        tx.onabort = () => finish(() => reject(tx.error ?? new Error('Transação abortada no IndexedDB')))
      } catch (err) {
        finish(() => reject(err))
      }
    })
  } finally {
    try {
      db.close()
    } catch {
      // Ignore close errors
    }
  }
}

export async function writeIndexedDBKey(key: string, value: unknown): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const db = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const timer = globalThis.setTimeout(() => {
        if (settled) return
        settled = true
        reject(new Error('Tempo limite excedido ao gravar IndexedDB'))
      }, IDB_TIMEOUT_MS)

      const finish = (fn: () => void) => {
        if (settled) return
        settled = true
        globalThis.clearTimeout(timer)
        fn()
      }

      try {
        const tx = db.transaction(STORE_NAME, 'readwrite')
        const store = tx.objectStore(STORE_NAME)
        const req = store.put(value, key)
        req.onerror = () => finish(() => reject(req.error ?? new Error('Erro de gravação no IndexedDB')))
        tx.oncomplete = () => finish(() => resolve())
        tx.onerror = () => finish(() => reject(tx.error ?? new Error('Erro na transação de gravação do IndexedDB')))
        tx.onabort = () => finish(() => reject(tx.error ?? new Error('Transação abortada no IndexedDB')))
      } catch (err) {
        finish(() => reject(err))
      }
    })
  } finally {
    try {
      db.close()
    } catch {
      // Ignore close errors
    }
  }
}

async function readFromIndexedDB(): Promise<unknown> {
  return readIndexedDBKey(PRIMARY_KEY)
}

async function writeToIndexedDB(state: PersistedPortfolioState): Promise<void> {
  return writeIndexedDBKey(PRIMARY_KEY, state)
}

function readFromLocalStorage(): unknown {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(FALLBACK_LS_KEY)
    if (!raw) return null
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function hasValidRootCandidate(candidate: unknown): boolean {
  if (!candidate || typeof candidate !== 'object') return false
  const root = (candidate as Record<string, unknown>).root
  const sanitized = sanitizeNode(root)
  return Boolean(sanitized && sanitized.type === 'category')
}

async function readFromTauriDiskFile(): Promise<unknown> {
  if (!isTauriRuntime()) return null
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    const raw = await invoke<string | null>('load_portfolio_file')
    if (!raw || typeof raw !== 'string') return null
    return JSON.parse(raw)
  } catch {
    return null
  }
}

async function writeToTauriDiskFile(state: PersistedPortfolioState): Promise<boolean> {
  if (!isTauriRuntime()) return false
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('save_portfolio_file', { payload: JSON.stringify(state, null, 2) })
    return true
  } catch {
    return false
  }
}

async function clearTauriDiskFiles(): Promise<void> {
  if (!isTauriRuntime()) return
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('clear_portfolio_files')
  } catch {
    // Ignore disk cleanup errors
  }
}

export async function clearPersistedStorage(): Promise<void> {
  await clearTauriDiskFiles()

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(FALLBACK_LS_KEY)
      localStorage.removeItem('macrofolio_privacy_mode')
    }
  } catch {
    // Ignore storage removal errors
  }

  try {
    if (typeof indexedDB !== 'undefined') {
      const db = await openDatabase()
      try {
        await new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(STORE_NAME, 'readwrite')
            tx.objectStore(STORE_NAME).delete(PRIMARY_KEY)
            tx.oncomplete = () => resolve()
            tx.onerror = () => resolve()
            tx.onabort = () => resolve()
          } catch {
            resolve()
          }
        })
      } finally {
        try {
          db.close()
        } catch {
          // Ignore close errors
        }
      }
    }
  } catch {
    // Ignore IndexedDB cleanup errors
  }
}

export async function loadPortfolioState(): Promise<PersistedPortfolioState> {
  // 1) No Tauri desktop, prioriza o arquivo físico no disco (app_data_dir()/portfolio-data.json + .bak.json)
  if (isTauriRuntime()) {
    try {
      const diskLoaded = await readFromTauriDiskFile()
      if (hasValidRootCandidate(diskLoaded)) {
        const sanitized = sanitizePersistedState(diskLoaded)
        // Mantém espelho localStorage sincronizado em background sem bloquear abertura
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(sanitized))
          }
        } catch {
          // Ignore mirror errors
        }
        return sanitized
      }
    } catch {
      // Fall through to IndexedDB / localStorage migration
    }
  }

  // 2) Carrega do IndexedDB (e migra automaticamente para o arquivo físico no desktop)
  try {
    const idbLoaded = await readFromIndexedDB()
    if (hasValidRootCandidate(idbLoaded)) {
      const sanitized = sanitizePersistedState(idbLoaded)
      if (isTauriRuntime()) {
        await writeToTauriDiskFile(sanitized)
      }
      return sanitized
    }
  } catch {
    // Fall through to localStorage fallback
  }

  // 3) Carrega do localStorage (e migra automaticamente para o arquivo físico no desktop)
  try {
    const lsLoaded = readFromLocalStorage()
    if (hasValidRootCandidate(lsLoaded)) {
      const sanitized = sanitizePersistedState(lsLoaded)
      if (isTauriRuntime()) {
        await writeToTauriDiskFile(sanitized)
      }
      return sanitized
    }
  } catch {
    // Fall through to safe default state
  }

  const initial = createSamplePortfolioState()
  try {
    await savePortfolioState(initial)
  } catch {
    // Never block UI startup if persistence fails
  }
  return initial
}

export async function savePortfolioState(
  state: PersistedPortfolioState,
  options?: { skipIndexedDB?: boolean },
): Promise<void> {
  const safeState = sanitizePersistedState(state)

  if (isTauriRuntime()) {
    await writeToTauriDiskFile(safeState)
  }

  if (!options?.skipIndexedDB) {
    try {
      await writeToIndexedDB(safeState)
    } catch {
      // Fallback to localStorage
    }
  }

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(safeState))
    }
  } catch {
    // Ignore storage quota errors
  }
}

export interface ExportBackupResult {
  saved: boolean
  cancelled?: boolean
  filePath?: string
  method: 'tauri' | 'tauri_android_download' | 'web_share' | 'fs_picker' | 'download'
}

interface SaveFilePickerHandle {
  name?: string
  createWritable: () => Promise<{
    write: (data: string) => Promise<void>
    close: () => Promise<void>
  }>
}

/**
 * Builds the sanitized JSON backup string, guaranteeing credentials (such as brapiToken)
 * are never included in exported files.
 */
export function buildPortfolioBackupJSON(state: PersistedPortfolioState): string {
  const sanitized = sanitizePersistedState(state)
  const payload = {
    app: 'MacroFolio',
    exportedAt: new Date().toISOString(),
    data: sanitized,
  }
  return JSON.stringify(payload, null, 2)
}

/**
 * Exports full portfolio backup as JSON:
 * 1) Inside Tauri Desktop (Windows/macOS/Linux): uses native "Save As" dialog + @tauri-apps/plugin-fs.
 * 2) Inside Tauri Android: writes directly to BaseDirectory.Download via @tauri-apps/plugin-fs,
 *    with automatic fallback to Web Share API (navigator.share) and Blob download.
 * 3) In modern Chromium browsers: uses File System Access API (showSaveFilePicker) when available.
 * 4) Fallback: standard Blob download link.
 */
export async function exportPortfolioBackupJSON(
  state: PersistedPortfolioState,
): Promise<ExportBackupResult> {
  const jsonContent = buildPortfolioBackupJSON(state)
  const dateTag = new Date().toISOString().slice(0, 10)
  const defaultFilename = `macrofolio-backup-${dateTag}.json`

  if (isTauriRuntime() && isAndroidRuntime()) {
    try {
      const { BaseDirectory, writeTextFile } = await import('@tauri-apps/plugin-fs')
      await writeTextFile(defaultFilename, jsonContent, {
        baseDir: BaseDirectory.Download,
      })
      return {
        saved: true,
        filePath: `Downloads/${defaultFilename}`,
        method: 'tauri_android_download',
      }
    } catch {
      // Fall through to Web Share API / Blob download if Android scoped storage restricts $DOWNLOAD
    }

    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        const shareFile = new File([jsonContent], defaultFilename, {
          type: 'application/json',
        })
        const canShareFiles =
          typeof navigator.canShare !== 'function' ||
          navigator.canShare({ files: [shareFile] })

        if (canShareFiles) {
          await navigator.share({
            title: 'Backup da Carteira MacroFolio',
            text: `Backup JSON MacroFolio (${dateTag})`,
            files: [shareFile],
          })
          return {
            saved: true,
            filePath: defaultFilename,
            method: 'web_share',
          }
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { saved: false, cancelled: true, method: 'web_share' }
      }
      // Fall through to standard Blob download
    }
  } else if (isTauriRuntime()) {
    const [{ save }, { writeTextFile }] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ])

    const selectedPath = await save({
      title: 'Exportar Backup da Carteira (MacroFolio)',
      defaultPath: defaultFilename,
      filters: [{ name: 'Backup JSON', extensions: ['json'] }],
    })

    if (!selectedPath) {
      return { saved: false, cancelled: true, method: 'tauri' }
    }

    const finalPath = selectedPath.toLowerCase().endsWith('.json')
      ? selectedPath
      : `${selectedPath}.json`
    await writeTextFile(finalPath, jsonContent)
    return { saved: true, filePath: finalPath, method: 'tauri' }
  }

  // Web File System Access API fallback (lets desktop web users choose folder)
  const win = window as unknown as {
    showSaveFilePicker?: (opts: {
      suggestedName: string
      types: Array<{ description: string; accept: Record<string, string[]> }>
    }) => Promise<SaveFilePickerHandle>
  }

  if (typeof win.showSaveFilePicker === 'function') {
    try {
      const handle = await win.showSaveFilePicker({
        suggestedName: defaultFilename,
        types: [
          {
            description: 'Backup MacroFolio (.json)',
            accept: { 'application/json': ['.json'] },
          },
        ],
      })
      const writable = await handle.createWritable()
      await writable.write(jsonContent)
      await writable.close()
      return {
        saved: true,
        filePath: handle.name ?? defaultFilename,
        method: 'fs_picker',
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { saved: false, cancelled: true, method: 'fs_picker' }
      }
      // Fall through to standard Blob download if picker blocked in sandbox/iframe
    }
  }

  const blob = new Blob([jsonContent], {
    type: 'application/json;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = defaultFilename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
  return { saved: true, filePath: defaultFilename, method: 'download' }
}

export interface ImportBackupResult {
  state?: PersistedPortfolioState
  fileName?: string
  cancelled?: boolean
}

/**
 * Opens a native file dialog on Tauri Desktop (or native Android SAF / browser file picker via hidden input),
 * reads and validates the JSON backup, and returns the parsed portfolio state.
 */
export async function importPortfolioBackupInteractive(): Promise<ImportBackupResult> {
  if (isTauriRuntime() && !isAndroidRuntime()) {
    const [{ open }, { readTextFile }] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ])

    const selected = await open({
      title: 'Importar Backup da Carteira (MacroFolio)',
      multiple: false,
      directory: false,
      filters: [{ name: 'Backup JSON', extensions: ['json'] }],
    })

    if (!selected || Array.isArray(selected)) {
      return { cancelled: true }
    }

    const rawText = await readTextFile(selected)
    const state = parsePortfolioBackupJSON(rawText)
    const fileName = selected.split(/[\\/]/).pop() ?? selected
    return { state, fileName }
  }

  return new Promise<ImportBackupResult>((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json,application/json,text/plain'
    input.style.display = 'none'
    document.body.appendChild(input)

    let settled = false
    const cleanup = () => {
      if (input.parentNode) document.body.removeChild(input)
    }

    input.addEventListener('cancel', () => {
      if (settled) return
      settled = true
      cleanup()
      resolve({ cancelled: true })
    })

    input.addEventListener('change', async () => {
      if (settled) return
      settled = true
      const file = input.files?.[0]
      cleanup()
      if (!file) {
        resolve({ cancelled: true })
        return
      }
      try {
        const text = await file.text()
        const state = parsePortfolioBackupJSON(text)
        resolve({ state, fileName: file.name })
      } catch (err) {
        reject(err)
      }
    })

    input.click()
  })
}

function isValidNode(node: unknown): node is PortfolioNode {
  if (!node || typeof node !== 'object') return false
  const n = node as Record<string, unknown>
  if (typeof n.id !== 'string' || typeof n.name !== 'string') return false
  if (typeof n.targetPctLocal !== 'number' || !Number.isFinite(n.targetPctLocal)) return false

  if (n.type === 'category') {
    return Array.isArray(n.children) && n.children.every(isValidNode)
  }
  if (n.type === 'asset') {
    return (
      typeof n.ticker === 'string' &&
      (n.apiTicker === undefined || typeof n.apiTicker === 'string') &&
      (n.currency === 'BRL' || n.currency === 'USD') &&
      typeof n.quantity === 'number' &&
      Number.isFinite(n.quantity) &&
      typeof n.currentPrice === 'number' &&
      Number.isFinite(n.currentPrice)
    )
  }
  return false
}

export function parsePortfolioBackupJSON(rawText: string): PersistedPortfolioState {
  const parsed = JSON.parse(rawText) as Record<string, unknown>
  const candidate = (parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed) as Record<
    string,
    unknown
  >

  if (!candidate.root || !isValidNode(candidate.root) || candidate.root.type !== 'category') {
    throw new Error('Arquivo JSON inválido: estrutura de árvore patrimonial não reconhecida.')
  }

  const usdBrlRate =
    typeof candidate.usdBrlRate === 'number' &&
    Number.isFinite(candidate.usdBrlRate) &&
    candidate.usdBrlRate > 0
      ? candidate.usdBrlRate
      : DEFAULT_USD_BRL_RATE

  return sanitizePersistedState({
    root: candidate.root as CategoryNode,
    usdBrlRate,
    usdBrlSource:
      candidate.usdBrlSource === 'api' ||
      candidate.usdBrlSource === 'manual' ||
      candidate.usdBrlSource === 'seed'
        ? candidate.usdBrlSource
        : 'manual',
    usdBrlUpdatedAt:
      typeof candidate.usdBrlUpdatedAt === 'string' ? candidate.usdBrlUpdatedAt : undefined,
    lastQuotesUpdatedAt:
      typeof candidate.lastQuotesUpdatedAt === 'string'
        ? candidate.lastQuotesUpdatedAt
        : undefined,
    settings: (candidate.settings as PersistedPortfolioState['settings']) ?? DEFAULT_SETTINGS,
    uiState: (candidate.uiState as PersistedPortfolioState['uiState']) ?? DEFAULT_UI_STATE,
    history: Array.isArray(candidate.history)
      ? (candidate.history as PersistedPortfolioState['history'])
      : [],
  })
}
