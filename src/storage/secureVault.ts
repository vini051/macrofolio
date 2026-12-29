import { isAndroidRuntime, isTauriRuntime } from './portfolioDb'

/**
 * Isolated local storage keys used ONLY in standalone Web browser previews
 * (and cleaned up automatically after migration to Android Keystore on Android Tauri).
 * - Windows Desktop (Tauri): Windows Credential Manager (`keyring`).
 * - Android (Tauri): Android Keystore (AES-256-GCM hardware/OS-backed encryption).
 */
export const WEB_ISOLATED_TOKEN_KEY = 'macrofolio_isolated_brapi_token_v1'
export const GITHUB_ISOLATED_TOKEN_KEY = 'macrofolio_secure_github_token'
export const IBKR_ISOLATED_TOKEN_KEY = 'macrofolio_secure_ibkr_token'

export type SecureVaultKind = 'windows' | 'android' | 'web'

export function getSecureVaultKind(): SecureVaultKind {
  if (!isTauriRuntime()) return 'web'
  return isAndroidRuntime() ? 'android' : 'windows'
}

export function isDesktopVaultRuntime(): boolean {
  return getSecureVaultKind() === 'windows'
}

export function isNativeVaultRuntime(): boolean {
  return isTauriRuntime()
}

function readLegacyLocalToken(localStorageKey: string): string {
  try {
    if (typeof localStorage === 'undefined') return ''
    return (localStorage.getItem(localStorageKey) ?? '').trim()
  } catch {
    return ''
  }
}

function clearLegacyLocalToken(localStorageKey: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(localStorageKey)
    }
  } catch {
    // Ignore storage removal errors
  }
}

async function getTokenByCommands(
  tauriGetCommand: string,
  tauriSaveCommand: string,
  localStorageKey: string,
): Promise<string> {
  if (isTauriRuntime()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      const secret = await invoke<string>(tauriGetCommand)
      const trimmed = typeof secret === 'string' ? secret.trim() : ''
      if (trimmed) {
        if (isAndroidRuntime()) {
          clearLegacyLocalToken(localStorageKey)
        }
        return trimmed
      }

      // One-time transparent migration from legacy Android localStorage into Android Keystore
      if (isAndroidRuntime()) {
        const legacy = readLegacyLocalToken(localStorageKey)
        if (legacy) {
          try {
            await invoke(tauriSaveCommand, { token: legacy })
            clearLegacyLocalToken(localStorageKey)
          } catch {
            // Keep legacy value if Keystore write fails temporarily
          }
          return legacy
        }
      }
      return ''
    } catch {
      return isAndroidRuntime() ? readLegacyLocalToken(localStorageKey) : ''
    }
  }

  return readLegacyLocalToken(localStorageKey)
}

async function saveTokenByCommands(
  tauriSaveCommand: string,
  localStorageKey: string,
  token: string,
): Promise<void> {
  const trimmed = token.trim()

  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke(tauriSaveCommand, { token: trimmed })
    clearLegacyLocalToken(localStorageKey)
    return
  }

  try {
    if (typeof localStorage === 'undefined') return
    if (trimmed) {
      localStorage.setItem(localStorageKey, trimmed)
    } else {
      localStorage.removeItem(localStorageKey)
    }
  } catch {
    // Ignore browser/WebView storage quota/security errors
  }
}

async function deleteTokenByCommands(
  tauriDeleteCommand: string,
  localStorageKey: string,
): Promise<void> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke(tauriDeleteCommand)
    clearLegacyLocalToken(localStorageKey)
    return
  }

  clearLegacyLocalToken(localStorageKey)
}

export async function getSecureApiToken(): Promise<string> {
  return getTokenByCommands('get_api_token', 'save_api_token', WEB_ISOLATED_TOKEN_KEY)
}

export async function saveSecureApiToken(token: string): Promise<void> {
  return saveTokenByCommands('save_api_token', WEB_ISOLATED_TOKEN_KEY, token)
}

export async function deleteSecureApiToken(): Promise<void> {
  return deleteTokenByCommands('delete_api_token', WEB_ISOLATED_TOKEN_KEY)
}

export async function getSecureGithubToken(): Promise<string> {
  return getTokenByCommands('get_github_token', 'save_github_token', GITHUB_ISOLATED_TOKEN_KEY)
}

export async function saveSecureGithubToken(token: string): Promise<void> {
  return saveTokenByCommands('save_github_token', GITHUB_ISOLATED_TOKEN_KEY, token)
}

export async function deleteSecureGithubToken(): Promise<void> {
  return deleteTokenByCommands('delete_github_token', GITHUB_ISOLATED_TOKEN_KEY)
}

export async function getSecureIbkrToken(): Promise<string> {
  return getTokenByCommands('get_ibkr_token', 'save_ibkr_token', IBKR_ISOLATED_TOKEN_KEY)
}

export async function saveSecureIbkrToken(token: string): Promise<void> {
  return saveTokenByCommands('save_ibkr_token', IBKR_ISOLATED_TOKEN_KEY, token)
}

export async function deleteSecureIbkrToken(): Promise<void> {
  return deleteTokenByCommands('delete_ibkr_token', IBKR_ISOLATED_TOKEN_KEY)
}
