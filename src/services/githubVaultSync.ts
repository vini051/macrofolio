import { computePortfolio } from '../engine/treeEngine'
import {
  isTauriRuntime,
  parsePortfolioBackupJSON,
  readIndexedDBKey,
  sanitizePersistedState,
  writeIndexedDBKey,
} from '../storage/portfolioDb'
import type {
  AssetNode,
  CategoryNode,
  PersistedPortfolioState,
  PortfolioNode,
} from '../types/portfolio'

export const GITHUB_VAULT_CONFIG_KEY = 'macrofolio_github_vault_config'
export const GITHUB_VAULT_META_KEY = GITHUB_VAULT_CONFIG_KEY
const LEGACY_GITHUB_VAULT_META_KEY = 'macrofolio_github_vault_meta_v1'
export const AUTO_PUSH_DEBOUNCE_MS = 15_000

export type VaultSyncStatus =
  | 'unconfigured'
  | 'syncing'
  | 'synced'
  | 'ready_initial'
  | 'pending_local'
  | 'conflict'
  | 'error'

export interface GitHubVaultConfig {
  repoFullName: string
  branch: string
  filePath: string
  autoSyncEnabled: boolean
}

export interface GitHubVaultSyncMetadata {
  config: GitHubVaultConfig
  lastSyncedSha: string | null
  lastSyncedAt: string | null
  lastSyncedFingerprint: string | null
  localModifiedAt: string | null
  isDirty: boolean
}

export interface GitHubVaultCoords {
  owner: string
  repo: string
  branch: string
  path: string
}

export interface GitHubVaultFileResult {
  exists: boolean
  sha: string | null
  content_json: string | null
}

export interface GitHubVaultPutResult {
  sha: string
  commit_sha?: string | null
}

export interface GitHubRepoAccessResult {
  ok: boolean
  repo_private: boolean
  file_exists: boolean
  sha: string | null
  default_branch?: string | null
}

export interface GitHubVaultTransport {
  getFile(params: GitHubVaultCoords & { token: string }): Promise<GitHubVaultFileResult>
  putFile(
    params: GitHubVaultCoords & {
      token: string
      contentJson: string
      sha: string | null
      commitMessage: string
    },
  ): Promise<GitHubVaultPutResult>
  checkRepoAccess(
    params: GitHubVaultCoords & { token: string },
  ): Promise<GitHubRepoAccessResult>
}

export interface VaultVersionSummary {
  updatedAt: string | null
  assetCount: number
  totalValueBRL: number
  sha?: string | null
}

export interface SyncConflictInfo {
  local: VaultVersionSummary
  remote: VaultVersionSummary
  remoteSha: string
  remoteState: PersistedPortfolioState
  reason: 'both_modified' | 'initial_link_mismatch' | 'put_race_conflict'
}

export interface SyncOperationOutcome {
  kind:
    | 'unconfigured'
    | 'skipped_snoozed'
    | 'ready_initial'
    | 'up_to_date'
    | 'pending_push'
    | 'pulled'
    | 'pushed'
    | 'conflict'
    | 'error'
  status: VaultSyncStatus
  nextMeta: GitHubVaultSyncMetadata
  appliedState?: PersistedPortfolioState
  conflict?: SyncConflictInfo
  message?: string
  conflictSnoozed?: boolean
}

export const DEFAULT_GITHUB_VAULT_CONFIG: GitHubVaultConfig = {
  repoFullName: '',
  branch: 'main',
  filePath: 'macrofolio-vault.json',
  autoSyncEnabled: true,
}

export function createDefaultSyncMetadata(): GitHubVaultSyncMetadata {
  return {
    config: { ...DEFAULT_GITHUB_VAULT_CONFIG },
    lastSyncedSha: null,
    lastSyncedAt: null,
    lastSyncedFingerprint: null,
    localModifiedAt: null,
    isDirty: false,
  }
}

/**
 * Parses `owner/repo` (also gracefully accepting pasted GitHub URLs like `https://github.com/owner/repo.git`).
 */
export function parseRepoFullName(raw: string): { owner: string; repo: string } | null {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '')

  const parts = cleaned.split('/').filter(Boolean)
  if (parts.length !== 2) return null

  const [owner, repo] = parts
  const validPart = /^[A-Za-z0-9._-]+$/
  if (!validPart.test(owner) || !validPart.test(repo)) return null
  if (owner === '.' || owner === '..' || repo === '.' || repo === '..') return null

  return { owner, repo }
}

export function resolveVaultCoords(config: GitHubVaultConfig): GitHubVaultCoords | null {
  const parsed = parseRepoFullName(config.repoFullName)
  if (!parsed) return null

  const branch = config.branch.trim()
  const path = config.filePath.trim().replace(/^\/+/, '')
  if (!branch || !path) return null

  return {
    owner: parsed.owner,
    repo: parsed.repo,
    branch,
    path,
  }
}

export function isVaultConfigured(config: GitHubVaultConfig, token: string): boolean {
  return Boolean(resolveVaultCoords(config) && token.trim().length > 0)
}

export function sanitizeGitHubVaultConfig(raw: unknown): GitHubVaultConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_GITHUB_VAULT_CONFIG }
  }
  const c = raw as Record<string, unknown>
  const repoFullName = typeof c.repoFullName === 'string' ? c.repoFullName.trim() : ''
  const branch =
    typeof c.branch === 'string' && c.branch.trim().length > 0
      ? c.branch.trim()
      : DEFAULT_GITHUB_VAULT_CONFIG.branch
  const filePath =
    typeof c.filePath === 'string' && c.filePath.trim().length > 0
      ? c.filePath.trim().replace(/^\/+/, '')
      : DEFAULT_GITHUB_VAULT_CONFIG.filePath
  const autoSyncEnabled =
    typeof c.autoSyncEnabled === 'boolean'
      ? c.autoSyncEnabled
      : DEFAULT_GITHUB_VAULT_CONFIG.autoSyncEnabled

  return {
    repoFullName,
    branch,
    filePath,
    autoSyncEnabled,
  }
}

interface PersistedGitHubVaultRecord {
  repo: string
  branch: string
  path: string
  autoSync: boolean
  config: GitHubVaultConfig
  lastSyncedSha: string | null
  lastSyncedAt: string | null
  lastSyncedFingerprint: string | null
  localModifiedAt: string | null
  isDirty: boolean
  savedAt: string
}

function sanitizeGitHubVaultMeta(raw: unknown): GitHubVaultSyncMetadata {
  if (!raw || typeof raw !== 'object') {
    return createDefaultSyncMetadata()
  }
  const parsed = raw as Record<string, unknown>
  const nested =
    parsed.config && typeof parsed.config === 'object'
      ? (parsed.config as Record<string, unknown>)
      : {}

  const mergedConfig = sanitizeGitHubVaultConfig({
    repoFullName:
      typeof nested.repoFullName === 'string' && nested.repoFullName.trim().length > 0
        ? nested.repoFullName
        : typeof parsed.repo === 'string'
          ? parsed.repo
          : nested.repoFullName,
    branch:
      typeof nested.branch === 'string' && nested.branch.trim().length > 0
        ? nested.branch
        : typeof parsed.branch === 'string'
          ? parsed.branch
          : nested.branch,
    filePath:
      typeof nested.filePath === 'string' && nested.filePath.trim().length > 0
        ? nested.filePath
        : typeof parsed.path === 'string'
          ? parsed.path
          : nested.filePath,
    autoSyncEnabled:
      typeof nested.autoSyncEnabled === 'boolean'
        ? nested.autoSyncEnabled
        : typeof parsed.autoSync === 'boolean'
          ? parsed.autoSync
          : DEFAULT_GITHUB_VAULT_CONFIG.autoSyncEnabled,
  })

  return {
    config: mergedConfig,
    lastSyncedSha:
      typeof parsed.lastSyncedSha === 'string' && parsed.lastSyncedSha.trim().length > 0
        ? parsed.lastSyncedSha.trim()
        : null,
    lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
    lastSyncedFingerprint:
      typeof parsed.lastSyncedFingerprint === 'string' ? parsed.lastSyncedFingerprint : null,
    localModifiedAt:
      typeof parsed.localModifiedAt === 'string' ? parsed.localModifiedAt : null,
    isDirty: Boolean(parsed.isDirty),
  }
}

function serializeGitHubVaultMeta(meta: GitHubVaultSyncMetadata): PersistedGitHubVaultRecord {
  const cleanConfig = sanitizeGitHubVaultConfig(meta.config)
  return {
    repo: cleanConfig.repoFullName,
    branch: cleanConfig.branch,
    path: cleanConfig.filePath,
    autoSync: cleanConfig.autoSyncEnabled,
    config: cleanConfig,
    lastSyncedSha: meta.lastSyncedSha,
    lastSyncedAt: meta.lastSyncedAt,
    lastSyncedFingerprint: meta.lastSyncedFingerprint,
    localModifiedAt: meta.localModifiedAt,
    isDirty: Boolean(meta.isDirty),
    savedAt: new Date().toISOString(),
  }
}

function readRawVaultConfigFromLocalStorage(): unknown {
  try {
    if (typeof localStorage === 'undefined') return null
    const primary = localStorage.getItem(GITHUB_VAULT_CONFIG_KEY)
    if (primary) return JSON.parse(primary)
    const legacy = localStorage.getItem(LEGACY_GITHUB_VAULT_META_KEY)
    if (legacy) return JSON.parse(legacy)
    return null
  } catch {
    return null
  }
}

function writeVaultRecordToLocalStorage(record: PersistedGitHubVaultRecord): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(GITHUB_VAULT_CONFIG_KEY, JSON.stringify(record))
    if (localStorage.getItem(LEGACY_GITHUB_VAULT_META_KEY) !== null) {
      localStorage.removeItem(LEGACY_GITHUB_VAULT_META_KEY)
    }
  } catch {
    // Ignore storage quota/privacy errors
  }
}

function extractRecordTimestamp(raw: unknown): number {
  if (!raw || typeof raw !== 'object') return 0
  const r = raw as Record<string, unknown>
  const candidates = [r.savedAt, r.lastSyncedAt, r.localModifiedAt]
  let best = 0
  for (const c of candidates) {
    if (typeof c === 'string') {
      const t = Date.parse(c)
      if (Number.isFinite(t) && t > best) best = t
    }
  }
  return best
}

export function loadGitHubVaultMeta(): GitHubVaultSyncMetadata {
  const raw = readRawVaultConfigFromLocalStorage()
  if (!raw) return createDefaultSyncMetadata()
  return sanitizeGitHubVaultMeta(raw)
}

/**
 * Restores `macrofolio_github_vault_config` from IndexedDB + localStorage mirror
 * (with automatic migration from legacy key) before the initial Auto-Sync boot check.
 */
export async function loadGitHubVaultMetaAsync(): Promise<GitHubVaultSyncMetadata> {
  const lsRaw = readRawVaultConfigFromLocalStorage()
  let idbRaw: unknown = null
  try {
    idbRaw = await readIndexedDBKey(GITHUB_VAULT_CONFIG_KEY)
  } catch {
    idbRaw = null
  }

  if (!idbRaw && !lsRaw) {
    return createDefaultSyncMetadata()
  }

  const idbMeta = idbRaw ? sanitizeGitHubVaultMeta(idbRaw) : null
  const lsMeta = lsRaw ? sanitizeGitHubVaultMeta(lsRaw) : null

  let chosen: GitHubVaultSyncMetadata
  if (idbMeta && !lsMeta) {
    chosen = idbMeta
  } else if (!idbMeta && lsMeta) {
    chosen = lsMeta
  } else if (idbMeta && lsMeta) {
    const idbHasRepo = idbMeta.config.repoFullName.trim().length > 0
    const lsHasRepo = lsMeta.config.repoFullName.trim().length > 0
    if (idbHasRepo && !lsHasRepo) {
      chosen = idbMeta
    } else if (!idbHasRepo && lsHasRepo) {
      chosen = lsMeta
    } else {
      const idbTs = extractRecordTimestamp(idbRaw)
      const lsTs = extractRecordTimestamp(lsRaw)
      chosen = lsTs > idbTs ? lsMeta : idbMeta
    }
  } else {
    return createDefaultSyncMetadata()
  }

  // Keep both IndexedDB and localStorage mirrors synchronized
  const record = serializeGitHubVaultMeta(chosen)
  writeVaultRecordToLocalStorage(record)
  if (!idbRaw || chosen !== idbMeta) {
    try {
      await writeIndexedDBKey(GITHUB_VAULT_CONFIG_KEY, record)
    } catch {
      // Ignore IndexedDB mirror errors
    }
  }

  return chosen
}

export function saveGitHubVaultMeta(meta: GitHubVaultSyncMetadata): void {
  const record = serializeGitHubVaultMeta(meta)
  writeVaultRecordToLocalStorage(record)
  void writeIndexedDBKey(GITHUB_VAULT_CONFIG_KEY, record).catch(() => {
    // Never propagate unhandled IndexedDB rejections
  })
}

export async function saveGitHubVaultMetaAsync(meta: GitHubVaultSyncMetadata): Promise<void> {
  const record = serializeGitHubVaultMeta(meta)
  writeVaultRecordToLocalStorage(record)
  try {
    await writeIndexedDBKey(GITHUB_VAULT_CONFIG_KEY, record)
  } catch {
    // localStorage mirror already persisted synchronously
  }
}

function stripNodeForVaultPayload(node: PortfolioNode): PortfolioNode {
  if (node.type === 'category') {
    const cleanCat: CategoryNode = {
      id: node.id,
      type: 'category',
      name: node.name,
      ...(node.tag ? { tag: node.tag } : {}),
      targetPctLocal: node.targetPctLocal,
      children: node.children.map(stripNodeForVaultPayload),
    }
    return cleanCat
  }

  const cleanAsset: AssetNode = {
    id: node.id,
    type: 'asset',
    name: node.name,
    ...(node.tag ? { tag: node.tag } : {}),
    targetPctLocal: node.targetPctLocal,
    ticker: node.ticker,
    ...(node.apiTicker ? { apiTicker: node.apiTicker } : {}),
    market: node.market,
    currency: node.currency,
    quantity: node.quantity,
    currentPrice: node.currentPrice,
    allowFractional: node.allowFractional,
    priceSource: node.priceSource,
    ...(node.priceUpdatedAt ? { priceUpdatedAt: node.priceUpdatedAt } : {}),
  }
  return cleanAsset
}

function normalizeNodeForFingerprint(node: PortfolioNode): Record<string, unknown> {
  if (node.type === 'category') {
    return {
      id: node.id,
      type: 'category',
      name: node.name,
      tag: node.tag ?? null,
      targetPctLocal: node.targetPctLocal,
      children: node.children.map(normalizeNodeForFingerprint),
    }
  }

  // Only manual prices participate in dirty tracking; live API quote fluctuations
  // never cause spurious dirty commits or false cross-device conflicts.
  return {
    id: node.id,
    type: 'asset',
    name: node.name,
    tag: node.tag ?? null,
    targetPctLocal: node.targetPctLocal,
    ticker: node.ticker,
    apiTicker: node.apiTicker ?? null,
    market: node.market,
    currency: node.currency,
    quantity: node.quantity,
    allowFractional: node.allowFractional,
    manualPrice: node.priceSource === 'manual' ? node.currentPrice : null,
  }
}

/**
 * Deterministic fingerprint covering ONLY real portfolio data:
 * assets, categories, targets, quantities, contribution history, calculation settings,
 * and manually saved quotes/FX. Ignores viewport pan/zoom, tab, collapse toggles, theme,
 * and API quote timestamps.
 */
export function computePortfolioDataFingerprint(state: PersistedPortfolioState): string {
  const sanitized = sanitizePersistedState(state)
  const semantic = {
    version: sanitized.version,
    root: normalizeNodeForFingerprint(sanitized.root),
    manualUsdBrlRate: sanitized.usdBrlSource === 'manual' ? sanitized.usdBrlRate : null,
    calcSettings: {
      targetLockMode: sanitized.settings.targetLockMode,
      onTargetTolerancePct: sanitized.settings.onTargetTolerancePct,
      sweepLeftoverCash: sanitized.settings.sweepLeftoverCash,
    },
    history: sanitized.history.map((entry) => ({
      id: entry.id,
      createdAt: entry.createdAt,
      usdBrlRate: entry.usdBrlRate,
      requestedBRL: entry.requestedBRL,
      investedBRL: entry.investedBRL,
      leftoverBRL: entry.leftoverBRL,
      items: entry.items.map((item) => ({
        nodeId: item.nodeId,
        ticker: item.ticker,
        name: item.name,
        quantityBought: item.quantityBought,
        unitPriceOriginal: item.unitPriceOriginal,
        currency: item.currency,
        costBRL: item.costBRL,
      })),
    })),
  }

  return JSON.stringify(semantic)
}

/**
 * Builds a clean, human-readable, deterministic JSON payload for GitHub Vault.
 * Strictly strips API tokens, GitHub PATs, React Flow viewport pan/zoom, active tabs,
 * and folder collapse toggles.
 */
export function buildVaultSyncPayload(
  state: PersistedPortfolioState,
  updatedAtIso?: string,
): string {
  const sanitized = sanitizePersistedState(state)
  const cleanRoot = stripNodeForVaultPayload(sanitized.root) as CategoryNode

  const payload = {
    app: 'MacroFolio',
    format: 'github-vault-v1',
    updatedAt: updatedAtIso ?? new Date().toISOString(),
    data: {
      version: sanitized.version,
      root: cleanRoot,
      usdBrlRate: sanitized.usdBrlRate,
      usdBrlSource: sanitized.usdBrlSource,
      ...(sanitized.usdBrlUpdatedAt ? { usdBrlUpdatedAt: sanitized.usdBrlUpdatedAt } : {}),
      ...(sanitized.lastQuotesUpdatedAt
        ? { lastQuotesUpdatedAt: sanitized.lastQuotesUpdatedAt }
        : {}),
      settings: {
        targetLockMode: sanitized.settings.targetLockMode,
        onTargetTolerancePct: sanitized.settings.onTargetTolerancePct,
        sweepLeftoverCash: sanitized.settings.sweepLeftoverCash,
      },
      history: sanitized.history,
    },
  }

  return `${JSON.stringify(payload, null, 2)}\n`
}

export function parseVaultSyncPayload(rawJson: string): {
  state: PersistedPortfolioState
  updatedAt: string | null
} {
  const parsedRaw = JSON.parse(rawJson) as Record<string, unknown>
  const state = parsePortfolioBackupJSON(rawJson)
  const updatedAt =
    typeof parsedRaw.updatedAt === 'string'
      ? parsedRaw.updatedAt
      : typeof parsedRaw.exportedAt === 'string'
        ? parsedRaw.exportedAt
        : null

  return { state, updatedAt }
}

/**
 * Applies remote portfolio data while keeping the current device's local UI preferences
 * (active tab, React Flow zoom/pan, orientation, theme).
 */
export function mergeRemoteStateWithLocalUI(
  remoteState: PersistedPortfolioState,
  currentLocalState: PersistedPortfolioState,
): PersistedPortfolioState {
  const cleanRemote = sanitizePersistedState(remoteState)
  const cleanLocal = sanitizePersistedState(currentLocalState)
  return {
    ...cleanRemote,
    settings: {
      ...cleanRemote.settings,
      theme: cleanLocal.settings.theme,
    },
    uiState: cleanLocal.uiState,
  }
}

export function summarizePortfolioVersion(
  state: PersistedPortfolioState,
  updatedAt: string | null,
  sha?: string | null,
): VaultVersionSummary {
  const computed = computePortfolio(
    state.root,
    state.usdBrlRate,
    state.settings.onTargetTolerancePct,
  )
  return {
    updatedAt,
    assetCount: computed.leafCount,
    totalValueBRL: computed.totalValueBRL,
    ...(sha !== undefined ? { sha } : {}),
  }
}

export function formatSyncCommitMessage(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
  return `sync: atualização MacroFolio (${stamp})`
}

function isConflictError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return msg.startsWith('CONFLICT:') || /\bHTTP\s+(409|422)\b/.test(msg)
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'string' && err.trim()) return err
  return 'Erro desconhecido ao sincronizar com o GitHub.'
}

function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

function decodeUtf8Base64(base64: string): string {
  const compact = base64.replace(/\s+/g, '')
  const binary = atob(compact)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder('utf-8').decode(bytes)
}

function buildWebContentsUrl(coords: GitHubVaultCoords, includeRef: boolean): string {
  const encodedPath = coords.path
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/')
  const base = `https://api.github.com/repos/${encodeURIComponent(coords.owner)}/${encodeURIComponent(coords.repo)}/contents/${encodedPath}`
  return includeRef ? `${base}?ref=${encodeURIComponent(coords.branch)}` : base
}

/**
 * Default cross-platform transport:
 * - On Windows & Android Tauri: routes through native Rust `reqwest` (`rustls-tls`), immune to CORS.
 * - On standalone Web browser dev preview: falls back to `fetch()`.
 */
export const defaultGitHubVaultTransport: GitHubVaultTransport = {
  async getFile({ owner, repo, branch, path, token }) {
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core')
      return invoke<GitHubVaultFileResult>('github_get_vault_file', {
        owner,
        repo,
        branch,
        path,
        token,
      })
    }

    const res = await fetch(buildWebContentsUrl({ owner, repo, branch, path }, true), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token.trim()}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    })
    if (res.status === 404) {
      return { exists: false, sha: null, content_json: null }
    }
    if (!res.ok) {
      throw new Error(`Falha ao ler cofre no GitHub (HTTP ${res.status}).`)
    }
    const data = (await res.json()) as { sha?: string; content?: string }
    if (!data.sha || !data.content) {
      throw new Error('Arquivo no GitHub sem conteúdo Base64 válido.')
    }
    return {
      exists: true,
      sha: data.sha,
      content_json: decodeUtf8Base64(data.content),
    }
  },

  async putFile({ owner, repo, branch, path, token, contentJson, sha, commitMessage }) {
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core')
      return invoke<GitHubVaultPutResult>('github_put_vault_file', {
        owner,
        repo,
        branch,
        path,
        token,
        contentJson,
        sha,
        commitMessage,
      })
    }

    const res = await fetch(buildWebContentsUrl({ owner, repo, branch, path }, false), {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token.trim()}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: commitMessage,
        content: encodeUtf8Base64(contentJson),
        branch,
        ...(sha ? { sha } : {}),
      }),
    })
    if (res.status === 409 || res.status === 422) {
      throw new Error(`CONFLICT: HTTP ${res.status} — Conflito de SHA no GitHub.`)
    }
    if (!res.ok) {
      throw new Error(`Falha ao enviar carteira ao GitHub (HTTP ${res.status}).`)
    }
    const data = (await res.json()) as {
      content?: { sha?: string }
      commit?: { sha?: string }
    }
    if (!data.content?.sha) {
      throw new Error('GitHub não retornou o novo SHA após envio.')
    }
    return {
      sha: data.content.sha,
      commit_sha: data.commit?.sha ?? null,
    }
  },

  async checkRepoAccess({ owner, repo, branch, path, token }) {
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core')
      return invoke<GitHubRepoAccessResult>('github_check_repo_access', {
        owner,
        repo,
        branch,
        path,
        token,
      })
    }

    const repoRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      {
        headers: {
          Authorization: `Bearer ${token.trim()}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      },
    )
    if (!repoRes.ok) {
      throw new Error(`Falha ao validar repositório no GitHub (HTTP ${repoRes.status}).`)
    }
    const repoData = (await repoRes.json()) as {
      private?: boolean
      default_branch?: string
    }
    const probe = await defaultGitHubVaultTransport.getFile({
      owner,
      repo,
      branch,
      path,
      token,
    })
    return {
      ok: true,
      repo_private: Boolean(repoData.private),
      file_exists: probe.exists,
      sha: probe.sha,
      default_branch: repoData.default_branch ?? null,
    }
  },
}

function buildConflictFromRemote(
  localState: PersistedPortfolioState,
  meta: GitHubVaultSyncMetadata,
  remoteSha: string,
  remoteContentJson: string,
  reason: SyncConflictInfo['reason'],
): SyncConflictInfo {
  const { state: parsedRemote, updatedAt: remoteUpdatedAt } =
    parseVaultSyncPayload(remoteContentJson)
  const localUpdatedAt =
    meta.localModifiedAt ?? meta.lastSyncedAt ?? localState.lastQuotesUpdatedAt ?? null

  return {
    local: summarizePortfolioVersion(localState, localUpdatedAt, meta.lastSyncedSha),
    remote: summarizePortfolioVersion(parsedRemote, remoteUpdatedAt, remoteSha),
    remoteSha,
    remoteState: parsedRemote,
    reason,
  }
}

/**
 * 1) Non-blocking startup check when app opens (if configured & Auto-Sync enabled).
 */
export async function performStartupSyncCheck(args: {
  meta: GitHubVaultSyncMetadata
  token: string
  localState: PersistedPortfolioState
  conflictSnoozed?: boolean
  transport?: GitHubVaultTransport
  now?: Date
}): Promise<SyncOperationOutcome> {
  const {
    meta,
    token,
    localState,
    conflictSnoozed = false,
    transport = defaultGitHubVaultTransport,
    now = new Date(),
  } = args

  const coords = resolveVaultCoords(meta.config)
  if (!coords || !token.trim()) {
    return { kind: 'unconfigured', status: 'unconfigured', nextMeta: meta }
  }

  try {
    const remote = await transport.getFile({ ...coords, token })
    if (!remote.exists || !remote.sha || !remote.content_json) {
      return {
        kind: 'ready_initial',
        status: 'ready_initial',
        nextMeta: meta,
        message: 'Pronto para 1º envio ao GitHub.',
      }
    }

    const localFingerprint = computePortfolioDataFingerprint(localState)

    if (meta.lastSyncedSha && remote.sha === meta.lastSyncedSha) {
      if (meta.isDirty) {
        return {
          kind: 'pending_push',
          status: 'pending_local',
          nextMeta: meta,
          message: 'Alterações locais pendentes de envio.',
        }
      }
      return {
        kind: 'up_to_date',
        status: 'synced',
        nextMeta: {
          ...meta,
          lastSyncedFingerprint: meta.lastSyncedFingerprint ?? localFingerprint,
        },
        message: 'Sincronizado com o GitHub.',
      }
    }

    // Remote SHA differs from local lastSyncedSha (or first-time link with existing remote file)
    const { state: parsedRemote, updatedAt: remoteUpdatedAt } = parseVaultSyncPayload(
      remote.content_json,
    )
    const remoteFingerprint = computePortfolioDataFingerprint(parsedRemote)

    // Identical semantic data -> adopt remote SHA cleanly without prompting conflict
    if (remoteFingerprint === localFingerprint) {
      return {
        kind: 'up_to_date',
        status: 'synced',
        nextMeta: {
          ...meta,
          lastSyncedSha: remote.sha,
          lastSyncedAt: remoteUpdatedAt ?? now.toISOString(),
          lastSyncedFingerprint: remoteFingerprint,
          isDirty: false,
        },
        conflictSnoozed: false,
        message: 'Sincronizado com o GitHub.',
      }
    }

    // Clean automatic pull: already linked previously AND no local unsynced edits
    if (meta.lastSyncedSha !== null && !meta.isDirty) {
      const merged = mergeRemoteStateWithLocalUI(parsedRemote, localState)
      return {
        kind: 'pulled',
        status: 'synced',
        appliedState: merged,
        nextMeta: {
          ...meta,
          lastSyncedSha: remote.sha,
          lastSyncedAt: now.toISOString(),
          lastSyncedFingerprint: remoteFingerprint,
          localModifiedAt: remoteUpdatedAt ?? now.toISOString(),
          isDirty: false,
        },
        conflictSnoozed: false,
        message: 'Carteira sincronizada do GitHub',
      }
    }

    // Discrepancy: both modified OR first-time link with different local data -> NEVER overwrite
    const reason: SyncConflictInfo['reason'] =
      meta.lastSyncedSha === null ? 'initial_link_mismatch' : 'both_modified'
    const conflict = buildConflictFromRemote(
      localState,
      meta,
      remote.sha,
      remote.content_json,
      reason,
    )

    if (conflictSnoozed) {
      return {
        kind: 'skipped_snoozed',
        status: 'conflict',
        nextMeta: meta,
        conflict,
        conflictSnoozed: true,
      }
    }

    return {
      kind: 'conflict',
      status: 'conflict',
      nextMeta: meta,
      conflict,
      message: 'Divergência detectada entre a carteira local e o GitHub.',
    }
  } catch (err) {
    return {
      kind: 'error',
      status: 'error',
      nextMeta: meta,
      message: formatErrorMessage(err),
    }
  }
}

/**
 * 2) Debounced Auto-Push (15s after edit or on visibilitychange === 'hidden').
 * Always verifies remote SHA before PUT; cancels push and returns conflict if remote diverged.
 */
export async function performAutoPush(args: {
  meta: GitHubVaultSyncMetadata
  token: string
  localState: PersistedPortfolioState
  conflictSnoozed: boolean
  transport?: GitHubVaultTransport
  now?: Date
}): Promise<SyncOperationOutcome> {
  const {
    meta,
    token,
    localState,
    conflictSnoozed,
    transport = defaultGitHubVaultTransport,
    now = new Date(),
  } = args

  const coords = resolveVaultCoords(meta.config)
  if (!coords || !token.trim() || !meta.config.autoSyncEnabled) {
    return {
      kind: 'unconfigured',
      status: coords && token.trim() ? (meta.isDirty ? 'pending_local' : 'synced') : 'unconfigured',
      nextMeta: meta,
    }
  }

  if (conflictSnoozed) {
    return {
      kind: 'skipped_snoozed',
      status: 'conflict',
      nextMeta: meta,
      conflictSnoozed: true,
    }
  }

  if (!meta.isDirty) {
    return {
      kind: 'up_to_date',
      status: meta.lastSyncedSha ? 'synced' : 'ready_initial',
      nextMeta: meta,
    }
  }

  return pushWithOptimisticLock({
    coords,
    meta,
    token,
    localState,
    forceRemoteSha: undefined,
    transport,
    now,
  })
}

/**
 * 3) Explicit Push (from Settings or from Discrepancy modal "Enviar Local (Sobrescrever Nuvem)").
 * When `forceRemoteSha` is provided (from Discrepancy modal), overwrites remote with that SHA.
 */
export async function performManualPush(args: {
  meta: GitHubVaultSyncMetadata
  token: string
  localState: PersistedPortfolioState
  forceRemoteSha?: string | null
  transport?: GitHubVaultTransport
  now?: Date
}): Promise<SyncOperationOutcome> {
  const {
    meta,
    token,
    localState,
    forceRemoteSha,
    transport = defaultGitHubVaultTransport,
    now = new Date(),
  } = args

  const coords = resolveVaultCoords(meta.config)
  if (!coords || !token.trim()) {
    return {
      kind: 'unconfigured',
      status: 'unconfigured',
      nextMeta: meta,
      message: 'Configure repositório, branch, arquivo e token do GitHub primeiro.',
    }
  }

  return pushWithOptimisticLock({
    coords,
    meta,
    token,
    localState,
    forceRemoteSha,
    transport,
    now,
  })
}

async function pushWithOptimisticLock(args: {
  coords: GitHubVaultCoords
  meta: GitHubVaultSyncMetadata
  token: string
  localState: PersistedPortfolioState
  forceRemoteSha?: string | null
  transport: GitHubVaultTransport
  now: Date
}): Promise<SyncOperationOutcome> {
  const { coords, meta, token, localState, forceRemoteSha, transport, now } = args
  const localFingerprint = computePortfolioDataFingerprint(localState)

  try {
    let targetSha: string | null = null

    if (forceRemoteSha !== undefined) {
      targetSha = forceRemoteSha
    } else {
      const remote = await transport.getFile({ ...coords, token })
      if (remote.exists && remote.sha) {
        const sameSha = meta.lastSyncedSha !== null && remote.sha === meta.lastSyncedSha
        if (!sameSha && remote.content_json) {
          const { state: parsedRemote } = parseVaultSyncPayload(remote.content_json)
          const remoteFingerprint = computePortfolioDataFingerprint(parsedRemote)
          if (remoteFingerprint === localFingerprint) {
            return {
              kind: 'up_to_date',
              status: 'synced',
              nextMeta: {
                ...meta,
                lastSyncedSha: remote.sha,
                lastSyncedAt: now.toISOString(),
                lastSyncedFingerprint: remoteFingerprint,
                isDirty: false,
              },
              conflictSnoozed: false,
              message: 'Carteira já está sincronizada com o GitHub.',
            }
          }

          const reason: SyncConflictInfo['reason'] =
            meta.lastSyncedSha === null ? 'initial_link_mismatch' : 'both_modified'
          const conflict = buildConflictFromRemote(
            localState,
            meta,
            remote.sha,
            remote.content_json,
            reason,
          )
          return {
            kind: 'conflict',
            status: 'conflict',
            nextMeta: meta,
            conflict,
            message: 'Push cancelado: o arquivo no GitHub foi alterado por outro dispositivo.',
          }
        }
        targetSha = remote.sha
      }
    }

    const updatedAtIso = now.toISOString()
    const contentJson = buildVaultSyncPayload(localState, updatedAtIso)
    const commitMessage = formatSyncCommitMessage(now)

    const putResult = await transport.putFile({
      ...coords,
      token,
      contentJson,
      sha: targetSha,
      commitMessage,
    })

    return {
      kind: 'pushed',
      status: 'synced',
      nextMeta: {
        ...meta,
        lastSyncedSha: putResult.sha,
        lastSyncedAt: updatedAtIso,
        lastSyncedFingerprint: localFingerprint,
        localModifiedAt: updatedAtIso,
        isDirty: false,
      },
      conflictSnoozed: false,
      message: 'Carteira sincronizada e salva no GitHub!',
    }
  } catch (err) {
    if (isConflictError(err)) {
      try {
        const latestRemote = await transport.getFile({ ...coords, token })
        if (latestRemote.exists && latestRemote.sha && latestRemote.content_json) {
          const conflict = buildConflictFromRemote(
            localState,
            meta,
            latestRemote.sha,
            latestRemote.content_json,
            'put_race_conflict',
          )
          return {
            kind: 'conflict',
            status: 'conflict',
            nextMeta: meta,
            conflict,
            message: 'Conflito de versão (HTTP 409/422) detectado durante o envio.',
          }
        }
      } catch {
        // Fall through to generic conflict error below
      }
    }

    return {
      kind: 'error',
      status: 'error',
      nextMeta: meta,
      message: formatErrorMessage(err),
    }
  }
}

/**
 * 4) Explicit Pull (from Settings or from Discrepancy modal "Baixar da Nuvem (Substituir Local)").
 */
export async function performManualPull(args: {
  meta: GitHubVaultSyncMetadata
  token: string
  localState: PersistedPortfolioState
  forceReplaceLocal?: boolean
  transport?: GitHubVaultTransport
  now?: Date
}): Promise<SyncOperationOutcome> {
  const {
    meta,
    token,
    localState,
    forceReplaceLocal = false,
    transport = defaultGitHubVaultTransport,
    now = new Date(),
  } = args

  const coords = resolveVaultCoords(meta.config)
  if (!coords || !token.trim()) {
    return {
      kind: 'unconfigured',
      status: 'unconfigured',
      nextMeta: meta,
      message: 'Configure repositório, branch, arquivo e token do GitHub primeiro.',
    }
  }

  try {
    const remote = await transport.getFile({ ...coords, token })
    if (!remote.exists || !remote.sha || !remote.content_json) {
      return {
        kind: 'ready_initial',
        status: 'ready_initial',
        nextMeta: meta,
        message: 'Nenhum arquivo de carteira encontrado no repositório ainda (404). Envie o primeiro backup.',
      }
    }

    const { state: parsedRemote, updatedAt: remoteUpdatedAt } = parseVaultSyncPayload(
      remote.content_json,
    )
    const remoteFingerprint = computePortfolioDataFingerprint(parsedRemote)
    const localFingerprint = computePortfolioDataFingerprint(localState)

    if (
      !forceReplaceLocal &&
      remoteFingerprint !== localFingerprint &&
      (meta.isDirty || meta.lastSyncedSha === null)
    ) {
      const reason: SyncConflictInfo['reason'] =
        meta.lastSyncedSha === null ? 'initial_link_mismatch' : 'both_modified'
      const conflict = buildConflictFromRemote(
        localState,
        meta,
        remote.sha,
        remote.content_json,
        reason,
      )
      return {
        kind: 'conflict',
        status: 'conflict',
        nextMeta: meta,
        conflict,
        message: 'Há diferenças entre a carteira local e a nuvem. Escolha qual versão manter.',
      }
    }

    const merged = mergeRemoteStateWithLocalUI(parsedRemote, localState)
    return {
      kind: 'pulled',
      status: 'synced',
      appliedState: merged,
      nextMeta: {
        ...meta,
        lastSyncedSha: remote.sha,
        lastSyncedAt: now.toISOString(),
        lastSyncedFingerprint: remoteFingerprint,
        localModifiedAt: remoteUpdatedAt ?? now.toISOString(),
        isDirty: false,
      },
      conflictSnoozed: false,
      message: 'Carteira baixada e restaurada do GitHub!',
    }
  } catch (err) {
    return {
      kind: 'error',
      status: 'error',
      nextMeta: meta,
      message: formatErrorMessage(err),
    }
  }
}

/**
 * 5) Smart 1-click Sync (Header Cloud button on Desktop & Mobile).
 * - If remote missing (404): performs initial Push.
 * - If remote unchanged and local dirty: performs Push.
 * - If remote changed and local clean (already linked): performs Pull.
 * - If both changed or initial link mismatch: returns Conflict for the Discrepancy Modal.
 */
export async function performSmartSync(args: {
  meta: GitHubVaultSyncMetadata
  token: string
  localState: PersistedPortfolioState
  transport?: GitHubVaultTransport
  now?: Date
}): Promise<SyncOperationOutcome> {
  const { meta, token, localState, transport = defaultGitHubVaultTransport, now = new Date() } =
    args

  const check = await performStartupSyncCheck({
    meta,
    token,
    localState,
    conflictSnoozed: false,
    transport,
    now,
  })

  if (check.kind === 'ready_initial') {
    return performManualPush({
      meta: check.nextMeta,
      token,
      localState,
      forceRemoteSha: null,
      transport,
      now,
    })
  }

  if (check.kind === 'pending_push') {
    return performManualPush({
      meta: check.nextMeta,
      token,
      localState,
      forceRemoteSha: check.nextMeta.lastSyncedSha,
      transport,
      now,
    })
  }

  return check
}

/**
 * 6) Explicitly snooze a detected conflict for the current session ("Ignorar por enquanto").
 * Makes zero network calls and preserves the amber discrepancy badge.
 */
export function snoozeSyncConflict(meta: GitHubVaultSyncMetadata): {
  status: VaultSyncStatus
  conflictSnoozed: true
  nextMeta: GitHubVaultSyncMetadata
} {
  return {
    status: 'conflict',
    conflictSnoozed: true,
    nextMeta: meta,
  }
}

export async function performTestVaultConnection(args: {
  config: GitHubVaultConfig
  token: string
  transport?: GitHubVaultTransport
}): Promise<{ ok: boolean; message: string; fileExists?: boolean; sha?: string | null }> {
  const { config, token, transport = defaultGitHubVaultTransport } = args
  const coords = resolveVaultCoords(config)
  if (!coords) {
    return {
      ok: false,
      message: 'Informe o repositório no formato usuario/repositorio, branch e caminho do arquivo.',
    }
  }
  if (!token.trim()) {
    return {
      ok: false,
      message: 'Informe o Fine-Grained Token (PAT) do GitHub para testar a conexão.',
    }
  }

  try {
    const res = await transport.checkRepoAccess({ ...coords, token })
    const visibilityLabel = res.repo_private ? 'repositório privado' : 'repositório público'
    if (res.file_exists) {
      const shortSha = res.sha ? ` (SHA ${res.sha.slice(0, 7)})` : ''
      return {
        ok: true,
        fileExists: true,
        sha: res.sha,
        message: `Conexão validada (${visibilityLabel}). Arquivo "${coords.path}" encontrado na branch "${coords.branch}"${shortSha}.`,
      }
    }
    return {
      ok: true,
      fileExists: false,
      sha: null,
      message: `Conexão validada (${visibilityLabel}). O arquivo "${coords.path}" ainda não existe na branch "${coords.branch}" e será criado no 1º envio.`,
    }
  } catch (err) {
    return {
      ok: false,
      message: formatErrorMessage(err),
    }
  }
}
