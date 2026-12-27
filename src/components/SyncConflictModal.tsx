import {
  AlertTriangle,
  Clock,
  CloudDownload,
  CloudUpload,
  GitCommitHorizontal,
  Laptop,
  X,
} from 'lucide-react'
import { MaskedValue } from '../context/PrivacyContext'
import { formatBRL } from '../engine/decimal'
import type { SyncConflictInfo } from '../services/githubVaultSync'

interface SyncConflictModalProps {
  conflict: SyncConflictInfo | null
  busyAction: 'pull' | 'push' | null
  onPullRemote: () => Promise<void>
  onPushLocal: () => Promise<void>
  onSnooze: () => void
}

function formatDateTimePtBR(iso: string | null): string {
  if (!iso) return 'Sem registro de data'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'Sem registro de data'
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function SyncConflictModal({
  conflict,
  busyAction,
  onPullRemote,
  onPushLocal,
  onSnooze,
}: SyncConflictModalProps) {
  if (!conflict) return null

  const reasonText =
    conflict.reason === 'initial_link_mismatch'
      ? 'Este dispositivo ainda não estava vinculado ao arquivo atual do GitHub e possui dados diferentes da nuvem.'
      : conflict.reason === 'put_race_conflict'
        ? 'Outro dispositivo enviou uma atualização ao GitHub no momento do envio (HTTP 409/422).'
        : 'A carteira foi alterada tanto neste dispositivo quanto no repositório GitHub desde a última sincronização.'

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Divergência de Sincronização GitHub Vault"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && busyAction === null) {
          onSnooze()
        }
      }}
    >
      <div className="surface-panel max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-amber-500/40 p-5 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                Discrepância entre Local e GitHub Vault
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                {reasonText} Nenhuma versão foi sobrescrita automaticamente.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={onSnooze}
            aria-label="Ignorar por enquanto"
            className="rounded-lg p-1.5 text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Side-by-side comparison cards */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                <Laptop className="h-3.5 w-3.5 text-emerald-500" />
                Versão Local
              </span>
              <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-300">
                Este dispositivo
              </span>
            </div>

            <dl className="mt-3 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">Última atualização</dt>
                <dd className="font-mono text-[11px] font-medium text-[var(--text-primary)] tabular-nums">
                  {formatDateTimePtBR(conflict.local.updatedAt)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">Quantidade de ativos</dt>
                <dd className="font-mono font-semibold text-[var(--text-primary)] tabular-nums">
                  {conflict.local.assetCount}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
                <dt className="text-[var(--text-secondary)]">Patrimônio estimado</dt>
                <dd className="font-display text-sm font-bold text-[var(--text-primary)] tabular-nums">
                  <MaskedValue value={formatBRL(conflict.local.totalValueBRL)} currency="BRL" />
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-xl border border-sky-500/35 bg-sky-500/5 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                <CloudDownload className="h-3.5 w-3.5 text-sky-500" />
                Versão na Nuvem
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-600 dark:text-sky-300">
                <GitCommitHorizontal className="h-3 w-3" />
                {conflict.remoteSha.slice(0, 7)}
              </span>
            </div>

            <dl className="mt-3 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">Última exportação</dt>
                <dd className="font-mono text-[11px] font-medium text-[var(--text-primary)] tabular-nums">
                  {formatDateTimePtBR(conflict.remote.updatedAt)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">Quantidade de ativos</dt>
                <dd className="font-mono font-semibold text-[var(--text-primary)] tabular-nums">
                  {conflict.remote.assetCount}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
                <dt className="text-[var(--text-secondary)]">Patrimônio estimado</dt>
                <dd className="font-display text-sm font-bold text-[var(--text-primary)] tabular-nums">
                  <MaskedValue value={formatBRL(conflict.remote.totalValueBRL)} currency="BRL" />
                </dd>
              </div>
            </dl>
          </div>
        </div>

        <p className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
          Dica de segurança: ao escolher <strong>Enviar Local (Sobrescrever Nuvem)</strong>, um
          novo commit é gravado no repositório privado — a versão anterior continua preservada no
          histórico de commits do GitHub.
        </p>

        {/* 3 explicit resolution choices */}
        <div className="mt-4 flex flex-col gap-2">
          <button
            id="btn-conflict-pull-remote"
            type="button"
            disabled={busyAction !== null}
            onClick={() => void onPullRemote()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-sky-500 disabled:opacity-60"
          >
            <CloudDownload className="h-4 w-4" />
            <span>
              {busyAction === 'pull'
                ? 'Baixando da Nuvem...'
                : 'Baixar da Nuvem (Substituir Local)'}
            </span>
          </button>

          <button
            id="btn-conflict-push-local"
            type="button"
            disabled={busyAction !== null}
            onClick={() => void onPushLocal()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:opacity-60"
          >
            <CloudUpload className="h-4 w-4" />
            <span>
              {busyAction === 'push'
                ? 'Enviando ao GitHub...'
                : 'Enviar Local (Sobrescrever Nuvem)'}
            </span>
          </button>

          <button
            id="btn-conflict-snooze"
            type="button"
            disabled={busyAction !== null}
            onClick={onSnooze}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-4 py-2.5 text-xs font-semibold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-60"
          >
            <Clock className="h-4 w-4 text-amber-500" />
            <span>Ignorar por enquanto (Continuar Local)</span>
          </button>
        </div>
      </div>
    </div>
  )
}
