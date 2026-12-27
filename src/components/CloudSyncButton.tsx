import {
  Cloud,
  CloudAlert,
  CloudCheck,
  CloudOff,
  CloudUpload,
  RefreshCw,
} from 'lucide-react'
import type { VaultSyncStatus } from '../services/githubVaultSync'

interface CloudSyncButtonProps {
  status: VaultSyncStatus
  lastSyncedAt: string | null
  lastError?: string | null
  compact?: boolean
  onClick: () => void
}

function formatSyncShortTime(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

export function CloudSyncButton({
  status,
  lastSyncedAt,
  lastError,
  compact = false,
  onClick,
}: CloudSyncButtonProps) {
  const timeSuffix = formatSyncShortTime(lastSyncedAt)

  const meta = (() => {
    switch (status) {
      case 'syncing':
        return {
          label: 'Sincronizando',
          title: 'Sincronizando carteira com o GitHub Vault...',
          buttonClass:
            'border-sky-500/40 bg-sky-500/12 text-sky-600 dark:text-sky-300',
          dotClass: '',
          icon: <RefreshCw className="h-3.5 w-3.5 animate-spin text-sky-500" />,
        }
      case 'synced':
        return {
          label: 'Sincronizado',
          title: timeSuffix
            ? `GitHub Vault sincronizado às ${timeSuffix}. Clique para verificar agora.`
            : 'GitHub Vault sincronizado. Clique para verificar agora.',
          buttonClass:
            'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300',
          dotClass: '',
          icon: <CloudCheck className="h-3.5 w-3.5 text-emerald-500" />,
        }
      case 'ready_initial':
        return {
          label: '1º Envio',
          title: 'GitHub Vault conectado e pronto para o 1º envio. Clique para enviar agora.',
          buttonClass:
            'border-sky-500/35 bg-sky-500/10 text-sky-700 hover:bg-sky-500/15 dark:text-sky-300',
          dotClass: 'bg-sky-500',
          icon: <CloudUpload className="h-3.5 w-3.5 text-sky-500" />,
        }
      case 'pending_local':
        return {
          label: 'Pendente',
          title: 'Alterações locais pendentes de sincronização. Clique para enviar ao GitHub agora.',
          buttonClass:
            'border-sky-500/40 bg-sky-500/10 text-sky-700 hover:bg-sky-500/15 dark:text-sky-300',
          dotClass: 'bg-sky-500',
          icon: <Cloud className="h-3.5 w-3.5 text-sky-500" />,
        }
      case 'conflict':
        return {
          label: 'Divergência',
          title: 'Sync pendente / Divergência entre Local e GitHub. Clique para resolver.',
          buttonClass:
            'border-amber-500/50 bg-amber-500/15 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300',
          dotClass: 'bg-amber-500',
          icon: <CloudAlert className="h-3.5 w-3.5 text-amber-500" />,
        }
      case 'error':
        return {
          label: 'Erro Sync',
          title: lastError
            ? `Erro no GitHub Vault: ${lastError}. Clique para tentar novamente.`
            : 'Erro na sincronização com o GitHub Vault. Clique para tentar novamente.',
          buttonClass:
            'border-rose-500/40 bg-rose-500/12 text-rose-600 hover:bg-rose-500/20 dark:text-rose-300',
          dotClass: 'bg-rose-500',
          icon: <CloudOff className="h-3.5 w-3.5 text-rose-500" />,
        }
      case 'unconfigured':
      default:
        return {
          label: 'Vault',
          title: 'Configurar Sincronização GitHub Vault (Windows & Android)',
          buttonClass:
            'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]',
          dotClass: '',
          icon: <Cloud className="h-3.5 w-3.5" />,
        }
    }
  })()

  if (compact) {
    return (
      <button
        id="btn-mobile-cloud-sync"
        type="button"
        onClick={onClick}
        disabled={status === 'syncing'}
        title={meta.title}
        aria-label={meta.title}
        className={`relative flex h-9 w-9 items-center justify-center rounded-xl border transition active:scale-95 disabled:opacity-75 ${meta.buttonClass}`}
      >
        {meta.icon}
        {meta.dotClass && (
          <span
            aria-hidden="true"
            className={`absolute top-1.5 right-1.5 h-2 w-2 rounded-full ring-2 ring-[var(--bg-surface)] ${meta.dotClass}`}
          />
        )}
      </button>
    )
  }

  return (
    <button
      id="btn-cloud-sync"
      type="button"
      onClick={onClick}
      disabled={status === 'syncing'}
      title={meta.title}
      aria-label={meta.title}
      className={`relative flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-75 ${meta.buttonClass}`}
    >
      <span className="relative flex items-center justify-center">
        {meta.icon}
        {meta.dotClass && (
          <span
            aria-hidden="true"
            className={`absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full ${meta.dotClass}`}
          />
        )}
      </span>
      <span className="hidden xl:inline">{meta.label}</span>
    </button>
  )
}
