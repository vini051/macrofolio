import { FolderInput, X } from 'lucide-react'
import { useState } from 'react'
import { collectAllCategories, findParentId, isDescendant } from '../engine/treeEngine'
import type { CategoryNode, PortfolioNode } from '../types/portfolio'

interface MoveNodeModalProps {
  root: CategoryNode
  node: PortfolioNode | null
  onClose: () => void
  onMove: (nodeId: string, newParentId: string) => void
}

export function MoveNodeModal({ root, node, onClose, onMove }: MoveNodeModalProps) {
  const currentParentId = node ? findParentId(root, node.id) : null
  const [selectedParentId, setSelectedParentId] = useState<string>('')

  const allCategories = collectAllCategories(root)
  const validTargets = node
    ? allCategories.filter(
        (cat) =>
          cat.id !== node.id &&
          cat.id !== currentParentId &&
          !isDescendant(root, node.id, cat.id),
      )
    : []

  const effectiveSelectedParentId = validTargets.some((t) => t.id === selectedParentId)
    ? selectedParentId
    : (validTargets[0]?.id ?? '')

  if (!node) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Mover item na árvore"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="surface-panel w-full max-w-md rounded-2xl p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FolderInput className="h-4 w-4 text-emerald-500" />
            <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
              Mover "{node.type === 'asset' ? node.ticker : node.name}"
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {validTargets.length === 0 ? (
          <p className="text-xs text-[var(--text-secondary)]">
            Não há outra categoria disponível para mover este item. Crie uma nova categoria primeiro.
          </p>
        ) : (
          <div className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                Selecione a categoria de destino
              </label>
              <select
                value={effectiveSelectedParentId}
                onChange={(e) => setSelectedParentId(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-emerald-500"
              >
                {validTargets.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.path.join(' › ')}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-[var(--border-strong)] px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  if (effectiveSelectedParentId) {
                    onMove(node.id, effectiveSelectedParentId)
                    onClose()
                  }
                }}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                Confirmar Movimentação
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
