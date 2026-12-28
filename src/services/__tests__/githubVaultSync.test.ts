import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSamplePortfolioState } from '../../data/seedPortfolio'
import { updateNodeData } from '../../engine/treeEngine'
import {
  deleteSecureGithubToken,
  getSecureGithubToken,
  GITHUB_ISOLATED_TOKEN_KEY,
  saveSecureGithubToken,
} from '../../storage/secureVault'
import type { PersistedPortfolioState } from '../../types/portfolio'
import {
  buildVaultSyncPayload,
  computePortfolioDataFingerprint,
  createDefaultSyncMetadata,
  GITHUB_VAULT_CONFIG_KEY,
  loadGitHubVaultMetaAsync,
  parseRepoFullName,
  parseVaultSyncPayload,
  performAutoPush,
  performManualPull,
  performManualPush,
  performSmartSync,
  performStartupSyncCheck,
  performTestVaultConnection,
  saveGitHubVaultMetaAsync,
  snoozeSyncConflict,
  type GitHubVaultSyncMetadata,
  type GitHubVaultTransport,
} from '../githubVaultSync'

function clonePortfolioWithAssetQuantity(
  base: PersistedPortfolioState,
  ticker: string,
  newQuantity: number,
): PersistedPortfolioState {
  const findAssetId = (node: PersistedPortfolioState['root']): string | null => {
    for (const child of node.children) {
      if (child.type === 'asset' && child.ticker === ticker) return child.id
      if (child.type === 'category') {
        const found = findAssetId(child)
        if (found) return found
      }
    }
    return null
  }
  const assetId = findAssetId(base.root)
  if (!assetId) throw new Error(`Ticker ${ticker} not found in sample portfolio`)

  return {
    ...base,
    root: updateNodeData(
      base.root,
      assetId,
      (node) => (node.type === 'asset' ? { ...node, quantity: newQuantity } : node),
      'manual',
    ),
  }
}

function makeConfiguredMeta(
  overrides: Partial<GitHubVaultSyncMetadata> = {},
): GitHubVaultSyncMetadata {
  const base = createDefaultSyncMetadata()
  return {
    ...base,
    config: {
      repoFullName: 'alice/macrofolio-vault',
      branch: 'main',
      filePath: 'macrofolio-vault.json',
      autoSyncEnabled: true,
    },
    ...overrides,
  }
}

describe('GitHub Vault Sync engine & state machine', () => {
  const originalLocalStorage = globalThis.localStorage

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    })
  })

  it('parses repo coordinates safely including pasted GitHub URLs', () => {
    expect(parseRepoFullName('alice/macrofolio-vault')).toEqual({
      owner: 'alice',
      repo: 'macrofolio-vault',
    })
    expect(parseRepoFullName('https://github.com/alice/macrofolio-vault.git')).toEqual({
      owner: 'alice',
      repo: 'macrofolio-vault',
    })
    expect(parseRepoFullName('invalid-repo')).toBeNull()
    expect(parseRepoFullName('../secret/repo')).toBeNull()
  })

  it('sanitizes synced JSON payload (zero tokens, zero viewport/collapse noise) and tracks semantic dirtiness accurately', () => {
    const base = createSamplePortfolioState()
    const dirtyCopy = {
      ...base,
      settings: {
        ...base.settings,
        // Inject forbidden secret keys to guarantee strip
        brapiToken: 'BRAPI_SECRET_NEVER_SYNC',
        githubToken: 'github_pat_NEVER_SYNC',
      },
      uiState: {
        ...base.uiState,
        activeTab: 'tree' as const,
        graphViewport: { x: 420, y: -180, zoom: 1.35 },
      },
    } as unknown as PersistedPortfolioState

    const payloadJson = buildVaultSyncPayload(dirtyCopy, '2026-12-27T14:50:00.000Z')
    expect(payloadJson).not.toContain('BRAPI_SECRET_NEVER_SYNC')
    expect(payloadJson).not.toContain('github_pat_NEVER_SYNC')
    expect(payloadJson).not.toContain('brapiToken')
    expect(payloadJson).not.toContain('githubToken')
    expect(payloadJson).not.toContain('graphViewport')
    expect(payloadJson).not.toContain('"collapsed"')

    // Pan/zoom, active tab, collapse toggle, theme switch, and live API quote refreshes must NOT change fingerprint
    const fpBase = computePortfolioDataFingerprint(base)
    const uiOnlyChanged: PersistedPortfolioState = {
      ...base,
      settings: { ...base.settings, theme: 'light' },
      uiState: {
        activeTab: 'map',
        graphOrientation: 'vertical',
        graphViewport: { x: 999, y: -250, zoom: 0.72 },
        showMiniMap: false,
      },
      root: {
        ...base.root,
        collapsed: true,
      },
    }
    expect(computePortfolioDataFingerprint(uiOnlyChanged)).toBe(fpBase)

    // Real portfolio edit (quantity change) MUST change fingerprint
    const qtyEdited = clonePortfolioWithAssetQuantity(base, 'ITUB4', 250)
    expect(computePortfolioDataFingerprint(qtyEdited)).not.toBe(fpBase)

    // Manual price edit MUST change fingerprint
    const manualPriceEdited: PersistedPortfolioState = {
      ...base,
      usdBrlRate: 6.15,
      usdBrlSource: 'manual',
    }
    expect(computePortfolioDataFingerprint(manualPriceEdited)).not.toBe(fpBase)

    // Round-trip parsing preserves updatedAt and portfolio tree cleanly
    const parsed = parseVaultSyncPayload(payloadJson)
    expect(parsed.updatedAt).toBe('2026-12-27T14:50:00.000Z')
    expect(computePortfolioDataFingerprint(parsed.state)).toBe(fpBase)
  })

  it('stores GitHub PAT exclusively in isolated storage key and never leaks it into sync payload', async () => {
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

    await saveSecureGithubToken('github_pat_demo_isolated_999')
    expect(store.get(GITHUB_ISOLATED_TOKEN_KEY)).toBe('github_pat_demo_isolated_999')
    expect(await getSecureGithubToken()).toBe('github_pat_demo_isolated_999')

    const payload = buildVaultSyncPayload(createSamplePortfolioState())
    expect(payload).not.toContain('github_pat_demo_isolated_999')

    await deleteSecureGithubToken()
    expect(await getSecureGithubToken()).toBe('')
  })

  it('performs clean automatic pull on startup when remote SHA changed and local is clean (!isDirty), preserving local UI state', async () => {
    const localState: PersistedPortfolioState = {
      ...createSamplePortfolioState(),
      settings: { ...createSamplePortfolioState().settings, theme: 'light' },
      uiState: {
        activeTab: 'tree',
        graphOrientation: 'vertical',
        graphViewport: { x: 111, y: 222, zoom: 0.9 },
        showMiniMap: false,
      },
    }
    const remotePortfolio = clonePortfolioWithAssetQuantity(localState, 'VALE3', 180)
    const remoteJson = buildVaultSyncPayload(remotePortfolio, '2026-12-27T15:00:00.000Z')

    const transport: GitHubVaultTransport = {
      getFile: vi.fn(async () => ({
        exists: true,
        sha: 'sha_remote_v2',
        content_json: remoteJson,
      })),
      putFile: vi.fn(),
      checkRepoAccess: vi.fn(),
    }

    const meta = makeConfiguredMeta({
      lastSyncedSha: 'sha_v1',
      lastSyncedFingerprint: computePortfolioDataFingerprint(localState),
      isDirty: false,
    })

    const outcome = await performStartupSyncCheck({
      meta,
      token: 'github_pat_test',
      localState,
      transport,
      now: new Date('2026-12-27T15:05:00.000Z'),
    })

    expect(outcome.kind).toBe('pulled')
    expect(outcome.status).toBe('synced')
    expect(outcome.message).toBe('Carteira sincronizada do GitHub')
    expect(outcome.nextMeta.lastSyncedSha).toBe('sha_remote_v2')
    expect(outcome.nextMeta.isDirty).toBe(false)
    expect(outcome.appliedState).toBeDefined()
    // Preserves local screen UI state & theme
    expect(outcome.appliedState?.uiState).toEqual(localState.uiState)
    expect(outcome.appliedState?.settings.theme).toBe('light')
    expect(transport.putFile).not.toHaveBeenCalled()
  })

  it('marks ready_initial on startup when remote vault file does not exist yet (404)', async () => {
    const transport: GitHubVaultTransport = {
      getFile: vi.fn(async () => ({
        exists: false,
        sha: null,
        content_json: null,
      })),
      putFile: vi.fn(),
      checkRepoAccess: vi.fn(),
    }

    const outcome = await performStartupSyncCheck({
      meta: makeConfiguredMeta(),
      token: 'github_pat_test',
      localState: createSamplePortfolioState(),
      transport,
    })

    expect(outcome.kind).toBe('ready_initial')
    expect(outcome.status).toBe('ready_initial')
    expect(transport.putFile).not.toHaveBeenCalled()
  })

  it('performs debounced auto-push cleanly when remote SHA matches lastSyncedSha', async () => {
    const base = createSamplePortfolioState()
    const editedLocal = clonePortfolioWithAssetQuantity(base, 'PETR4', 200)
    const remoteJson = buildVaultSyncPayload(base, '2026-12-27T14:00:00.000Z')

    const putSpy = vi.fn(async () => ({ sha: 'sha_v2_committed', commit_sha: 'commit_abc' }))
    const transport: GitHubVaultTransport = {
      getFile: vi.fn(async () => ({
        exists: true,
        sha: 'sha_v1',
        content_json: remoteJson,
      })),
      putFile: putSpy,
      checkRepoAccess: vi.fn(),
    }

    const meta = makeConfiguredMeta({
      lastSyncedSha: 'sha_v1',
      lastSyncedFingerprint: computePortfolioDataFingerprint(base),
      isDirty: true,
    })

    const fixedNow = new Date(2026, 11, 27, 14, 50, 0)
    const outcome = await performAutoPush({
      meta,
      token: 'github_pat_test',
      localState: editedLocal,
      conflictSnoozed: false,
      transport,
      now: fixedNow,
    })

    expect(outcome.kind).toBe('pushed')
    expect(outcome.status).toBe('synced')
    expect(outcome.nextMeta.lastSyncedSha).toBe('sha_v2_committed')
    expect(outcome.nextMeta.isDirty).toBe(false)
    expect(putSpy).toHaveBeenCalledTimes(1)
    expect(putSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        sha: 'sha_v1',
        commitMessage: 'sync: atualização MacroFolio (2026-12-27 14:50)',
      }),
    )
  })

  it('detects discrepancy when both local and remote changed, cancels push, and respects "Ignorar por enquanto" (snooze)', async () => {
    const base = createSamplePortfolioState()
    const localEdited = clonePortfolioWithAssetQuantity(base, 'ITUB4', 500)
    const remoteEdited = clonePortfolioWithAssetQuantity(base, 'BTC', 0.25)
    const remoteJson = buildVaultSyncPayload(remoteEdited, '2026-12-27T16:00:00.000Z')

    const getSpy = vi.fn(async () => ({
      exists: true,
      sha: 'sha_remote_diverged',
      content_json: remoteJson,
    }))
    const putSpy = vi.fn(async () => ({ sha: 'sha_forced_overwrite' }))
    const transport: GitHubVaultTransport = {
      getFile: getSpy,
      putFile: putSpy,
      checkRepoAccess: vi.fn(),
    }

    const meta = makeConfiguredMeta({
      lastSyncedSha: 'sha_common_ancestor',
      lastSyncedFingerprint: computePortfolioDataFingerprint(base),
      localModifiedAt: '2026-12-27T16:10:00.000Z',
      isDirty: true,
    })

    // 1. Auto-push detects remote SHA changed -> MUST cancel PUT and report conflict
    const conflictOutcome = await performAutoPush({
      meta,
      token: 'github_pat_test',
      localState: localEdited,
      conflictSnoozed: false,
      transport,
    })

    expect(conflictOutcome.kind).toBe('conflict')
    expect(conflictOutcome.status).toBe('conflict')
    expect(putSpy).not.toHaveBeenCalled()
    expect(conflictOutcome.conflict?.remoteSha).toBe('sha_remote_diverged')
    expect(conflictOutcome.conflict?.reason).toBe('both_modified')
    expect(conflictOutcome.conflict?.local.assetCount).toBeGreaterThan(0)
    expect(conflictOutcome.conflict?.remote.updatedAt).toBe('2026-12-27T16:00:00.000Z')

    // 2. User chooses "Ignorar por enquanto" -> zero network calls, amber conflict badge kept
    getSpy.mockClear()
    const snoozed = snoozeSyncConflict(conflictOutcome.nextMeta)
    expect(snoozed.status).toBe('conflict')
    expect(snoozed.conflictSnoozed).toBe(true)

    // 3. Subsequent auto-push while snoozed skips network calls completely
    const skipped = await performAutoPush({
      meta: snoozed.nextMeta,
      token: 'github_pat_test',
      localState: localEdited,
      conflictSnoozed: snoozed.conflictSnoozed,
      transport,
    })
    expect(skipped.kind).toBe('skipped_snoozed')
    expect(skipped.status).toBe('conflict')
    expect(getSpy).not.toHaveBeenCalled()
    expect(putSpy).not.toHaveBeenCalled()

    // 4. Later manual resolution: "Enviar Local (Sobrescrever Nuvem)" uses conflict.remoteSha
    const forcedPush = await performManualPush({
      meta: snoozed.nextMeta,
      token: 'github_pat_test',
      localState: localEdited,
      forceRemoteSha: conflictOutcome.conflict?.remoteSha,
      transport,
    })
    expect(forcedPush.kind).toBe('pushed')
    expect(forcedPush.status).toBe('synced')
    expect(forcedPush.nextMeta.lastSyncedSha).toBe('sha_forced_overwrite')
    expect(forcedPush.nextMeta.isDirty).toBe(false)
    expect(forcedPush.conflictSnoozed).toBe(false)
    expect(putSpy).toHaveBeenCalledWith(
      expect.objectContaining({ sha: 'sha_remote_diverged' }),
    )
  })

  it('handles HTTP 409/422 race condition on PUT by converting to conflict and allows forced Pull resolution', async () => {
    const base = createSamplePortfolioState()
    const localEdited = clonePortfolioWithAssetQuantity(base, 'VALE3', 333)
    const remoteEdited = clonePortfolioWithAssetQuantity(base, 'ETH', 2.5)
    const remoteJson = buildVaultSyncPayload(remoteEdited, '2026-12-27T17:00:00.000Z')

    let getCalls = 0
    const transport: GitHubVaultTransport = {
      getFile: vi.fn(async () => {
        getCalls += 1
        if (getCalls === 1) {
          // Pre-flight sees old SHA
          return {
            exists: true,
            sha: 'sha_v1',
            content_json: buildVaultSyncPayload(base, '2026-12-27T12:00:00.000Z'),
          }
        }
        // Second fetch after 409 sees newer SHA
        return {
          exists: true,
          sha: 'sha_v2_race',
          content_json: remoteJson,
        }
      }),
      putFile: vi.fn(async () => {
        throw new Error('CONFLICT: HTTP 409 — SHA remoto divergente.')
      }),
      checkRepoAccess: vi.fn(async () => ({
        ok: true,
        repo_private: true,
        file_exists: true,
        sha: 'sha_v2_race',
      })),
    }

    const meta = makeConfiguredMeta({
      lastSyncedSha: 'sha_v1',
      isDirty: true,
    })

    const raceOutcome = await performSmartSync({
      meta,
      token: 'github_pat_test',
      localState: localEdited,
      transport,
    })
    expect(raceOutcome.kind).toBe('conflict')
    expect(raceOutcome.conflict?.reason).toBe('put_race_conflict')
    expect(raceOutcome.conflict?.remoteSha).toBe('sha_v2_race')

    // User resolves by pulling remote
    const pullOutcome = await performManualPull({
      meta: raceOutcome.nextMeta,
      token: 'github_pat_test',
      localState: localEdited,
      forceReplaceLocal: true,
      transport,
    })
    expect(pullOutcome.kind).toBe('pulled')
    expect(pullOutcome.nextMeta.lastSyncedSha).toBe('sha_v2_race')
    expect(pullOutcome.nextMeta.isDirty).toBe(false)

    // Test connection reports existing private repo file
    const conn = await performTestVaultConnection({
      config: meta.config,
      token: 'github_pat_test',
      transport,
    })
    expect(conn.ok).toBe(true)
    expect(conn.fileExists).toBe(true)
    expect(conn.message).toContain('repositório privado')
  })

  it('persists and restores macrofolio_github_vault_config fields and migrates legacy key cleanly', async () => {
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

    const savedMeta = makeConfiguredMeta({
      config: {
        repoFullName: 'vini/macrofolio-vault',
        branch: 'production',
        filePath: 'vault/carteira.json',
        autoSyncEnabled: false,
      },
      lastSyncedSha: 'abc1234def5678',
      lastSyncedAt: '2026-12-28T10:30:00.000Z',
    })

    await saveGitHubVaultMetaAsync(savedMeta)

    const rawStored = store.get(GITHUB_VAULT_CONFIG_KEY)
    expect(rawStored).toBeDefined()
    const parsedStored = JSON.parse(rawStored!) as Record<string, unknown>
    expect(parsedStored.repo).toBe('vini/macrofolio-vault')
    expect(parsedStored.branch).toBe('production')
    expect(parsedStored.path).toBe('vault/carteira.json')
    expect(parsedStored.autoSync).toBe(false)
    expect(parsedStored.lastSyncedSha).toBe('abc1234def5678')
    expect(parsedStored.lastSyncedAt).toBe('2026-12-28T10:30:00.000Z')

    const restored = await loadGitHubVaultMetaAsync()
    expect(restored.config).toEqual(savedMeta.config)
    expect(restored.lastSyncedSha).toBe('abc1234def5678')
    expect(restored.lastSyncedAt).toBe('2026-12-28T10:30:00.000Z')

    // Legacy v1 key migration into macrofolio_github_vault_config
    store.clear()
    store.set(
      'macrofolio_github_vault_meta_v1',
      JSON.stringify({
        config: {
          repoFullName: 'legacy/vault-repo',
          branch: 'main',
          filePath: 'macrofolio-vault.json',
          autoSyncEnabled: true,
        },
        lastSyncedSha: 'legacy_sha_999',
        lastSyncedAt: '2026-12-27T12:00:00.000Z',
      }),
    )

    const migrated = await loadGitHubVaultMetaAsync()
    expect(migrated.config.repoFullName).toBe('legacy/vault-repo')
    expect(migrated.lastSyncedSha).toBe('legacy_sha_999')
    expect(store.has(GITHUB_VAULT_CONFIG_KEY)).toBe(true)
    expect(store.has('macrofolio_github_vault_meta_v1')).toBe(false)
  })
})
