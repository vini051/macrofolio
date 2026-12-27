import { isAndroidRuntime, isTauriRuntime } from './portfolioDb'

/**
 * Isolated local storage keys used on Web and Android devices (never merged into portfolio state or JSON backups).
 * On Windows Desktop (Tauri), tokens live exclusively in Windows Credential Manager via `keyring`.
 */
export const WEB_ISOLATED_TOKEN_KEY = 'macrofolio_isolated_brapi_token_v1'
export const GITHUB_ISOLATED_TOKEN_KEY = 'macrofolio_secure_github_token'

export function isDesktopVaultRuntime(): boolean {
  return isTauriRuntime() && !isAndroidRuntime()
}

async function getTokenByCommands(
  tauriGetCommand: string,
  localStorageKey: string,
): Promise<string> {
  if (isTauriRuntime()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      const secret = await invoke<string>(tauriGetCommand)
      const trimmed = typeof secret === 'string' ? secret.trim() : ''
      if (trimmed || !isAndroidRuntime()) {
        return trimmed
      }
    } catch {
      if (!isAndroidRuntime()) {
        return ''
      }
    }
  }

  try {
    if (typeof localStorage === 'undefined') return ''
    return (localStorage.getItem(localStorageKey) ?? '').trim()
  } catch {
    return ''
  }
}

async function saveTokenByCommands(
  tauriSaveCommand: string,
  localStorageKey: string,
  token: string,
): Promise<void> {
  const trimmed = token.trim()

  if (isDesktopVaultRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke(tauriSaveCommand, { token: trimmed })
    return
  }

  if (isTauriRuntime() && isAndroidRuntime()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      await invoke(tauriSaveCommand, { token: trimmed })
    } catch {
      // Android Rust command is a no-op; continue to isolated device localStorage
    }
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
  if (isDesktopVaultRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke(tauriDeleteCommand)
    return
  }

  if (isTauriRuntime() && isAndroidRuntime()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      await invoke(tauriDeleteCommand)
    } catch {
      // Ignore Android no-op errors
    }
  }

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(localStorageKey)
    }
  } catch {
    // Ignore storage removal errors
  }
}

export async function getSecureApiToken(): Promise<string> {
  return getTokenByCommands('get_api_token', WEB_ISOLATED_TOKEN_KEY)
}

export async function saveSecureApiToken(token: string): Promise<void> {
  return saveTokenByCommands('save_api_token', WEB_ISOLATED_TOKEN_KEY, token)
}

export async function deleteSecureApiToken(): Promise<void> {
  return deleteTokenByCommands('delete_api_token', WEB_ISOLATED_TOKEN_KEY)
}

export async function getSecureGithubToken(): Promise<string> {
  return getTokenByCommands('get_github_token', GITHUB_ISOLATED_TOKEN_KEY)
}

export async function saveSecureGithubToken(token: string): Promise<void> {
  return saveTokenByCommands('save_github_token', GITHUB_ISOLATED_TOKEN_KEY, token)
}

export async function deleteSecureGithubToken(): Promise<void> {
  return deleteTokenByCommands('delete_github_token', GITHUB_ISOLATED_TOKEN_KEY)
}
