import { isTauriRuntime } from './portfolioDb'

/**
 * Isolated web-only fallback storage key (never merged into portfolio state or JSON backups).
 * On Windows Desktop (Tauri), tokens live exclusively in Windows Credential Manager via `keyring`.
 */
export const WEB_ISOLATED_TOKEN_KEY = 'macrofolio_isolated_brapi_token_v1'

export async function getSecureApiToken(): Promise<string> {
  if (isTauriRuntime()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      const secret = await invoke<string>('get_api_token')
      return typeof secret === 'string' ? secret.trim() : ''
    } catch {
      return ''
    }
  }

  try {
    if (typeof localStorage === 'undefined') return ''
    return (localStorage.getItem(WEB_ISOLATED_TOKEN_KEY) ?? '').trim()
  } catch {
    return ''
  }
}

export async function saveSecureApiToken(token: string): Promise<void> {
  const trimmed = token.trim()

  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('save_api_token', { token: trimmed })
    return
  }

  try {
    if (typeof localStorage === 'undefined') return
    if (trimmed) {
      localStorage.setItem(WEB_ISOLATED_TOKEN_KEY, trimmed)
    } else {
      localStorage.removeItem(WEB_ISOLATED_TOKEN_KEY)
    }
  } catch {
    // Ignore browser storage quota/security errors
  }
}

export async function deleteSecureApiToken(): Promise<void> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('delete_api_token')
    return
  }

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(WEB_ISOLATED_TOKEN_KEY)
    }
  } catch {
    // Ignore storage removal errors
  }
}
