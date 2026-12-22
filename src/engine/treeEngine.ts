import type {
  AllocationStatus,
  AssetNode,
  CategoryNode,
  ComputedNode,
  ComputedPortfolio,
  PortfolioNode,
  TargetLockMode,
  ValidationIssue,
} from '../types/portfolio'
import { Decimal, d, round2, round4 } from './decimal'

const HUNDRED = new Decimal(100)
const EPSILON = new Decimal('0.005')

export function generateNodeId(prefix: 'cat' | 'asset'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Computes the entire portfolio hierarchy with exact Decimal arithmetic:
 * - Bottom-up consolidation of BRL values (converting USD assets with usdBrlRate)
 * - Top-down propagation of global target percentages
 * - Direct monetary target gaps (BRL & USD) replacing abstract p.p.
 * - Validation of 100% target sums at every non-empty category branch
 */
export function computePortfolio(
  root: CategoryNode,
  usdBrlRate: number,
  onTargetTolerancePct = 0.5,
): ComputedPortfolio {
  const fx = d(usdBrlRate).gt(0) ? d(usdBrlRate) : new Decimal(1)
  const tolerance = d(onTargetTolerancePct)
  const issues: ValidationIssue[] = []
  let leafCount = 0
  let categoryCount = 0

  interface IntermediateNode {
    node: PortfolioNode
    parentId: string | null
    depth: number
    pathNames: string[]
    valueOriginalDec: Decimal
    valueBRLDec: Decimal
    isUsdDominant: boolean
    targetPctLocalDec: Decimal
    targetPctGlobalDec: Decimal
    childrenTargetSumDec: Decimal
    isChildrenSumValid: boolean
    children: IntermediateNode[]
  }

  function buildIntermediate(
    node: PortfolioNode,
    parentId: string | null,
    depth: number,
    parentPath: string[],
    parentTargetGlobalDec: Decimal,
  ): IntermediateNode {
    const pathNames = depth === 0 ? [node.name] : [...parentPath, node.name]
    const targetPctLocalDec = depth === 0 ? HUNDRED : d(node.targetPctLocal)
    const targetPctGlobalDec =
      depth === 0 ? HUNDRED : parentTargetGlobalDec.times(targetPctLocalDec).div(HUNDRED)

    if (node.type === 'asset') {
      leafCount += 1
      const valueOriginalDec = d(node.quantity).times(d(node.currentPrice))
      const valueBRLDec = node.currency === 'USD' ? valueOriginalDec.times(fx) : valueOriginalDec
      return {
        node,
        parentId,
        depth,
        pathNames,
        valueOriginalDec,
        valueBRLDec,
        isUsdDominant: node.currency === 'USD',
        targetPctLocalDec,
        targetPctGlobalDec,
        childrenTargetSumDec: new Decimal(0),
        isChildrenSumValid: true,
        children: [],
      }
    }

    categoryCount += 1
    const children = node.children.map((child) =>
      buildIntermediate(child, node.id, depth + 1, pathNames, targetPctGlobalDec),
    )

    const valueBRLDec = children.reduce((acc, c) => acc.plus(c.valueBRLDec), new Decimal(0))
    const childrenTargetSumDec = children.reduce(
      (acc, c) => acc.plus(c.targetPctLocalDec),
      new Decimal(0),
    )
    const isUsdDominant = children.length > 0 && children.every((c) => c.isUsdDominant)

    const hasChildren = children.length > 0
    const deltaTo100 = HUNDRED.minus(childrenTargetSumDec)
    const isChildrenSumValid = !hasChildren || deltaTo100.abs().lte(EPSILON)

    if (hasChildren && !isChildrenSumValid) {
      issues.push({
        nodeId: node.id,
        nodeName: node.name,
        pathNames,
        currentSum: round2(childrenTargetSumDec),
        deltaTo100: round2(deltaTo100),
      })
    }

    return {
      node,
      parentId,
      depth,
      pathNames,
      valueOriginalDec: isUsdDominant ? valueBRLDec.div(fx) : valueBRLDec,
      valueBRLDec,
      isUsdDominant,
      targetPctLocalDec,
      targetPctGlobalDec,
      childrenTargetSumDec,
      isChildrenSumValid,
      children,
    }
  }

  const intermediateRoot = buildIntermediate(root, null, 0, [], HUNDRED)
  const totalValueBRLDec = intermediateRoot.valueBRLDec

  function finalizeNode(item: IntermediateNode, parentValueBRLDec: Decimal): ComputedNode {
    const actualPctGlobalDec = totalValueBRLDec.gt(0)
      ? item.valueBRLDec.div(totalValueBRLDec).times(HUNDRED)
      : new Decimal(0)

    const actualPctLocalDec =
      item.depth === 0
        ? totalValueBRLDec.gt(0)
          ? HUNDRED
          : new Decimal(0)
        : parentValueBRLDec.gt(0)
          ? item.valueBRLDec.div(parentValueBRLDec).times(HUNDRED)
          : new Decimal(0)

    const diffPctLocalDec = actualPctLocalDec.minus(item.targetPctLocalDec)
    const diffPctGlobalDec = actualPctGlobalDec.minus(item.targetPctGlobalDec)

    const idealLocalValueBRLDec =
      item.depth === 0
        ? totalValueBRLDec
        : parentValueBRLDec.times(item.targetPctLocalDec).div(HUNDRED)
    const diffLocalValueBRLDec = item.valueBRLDec.minus(idealLocalValueBRLDec)

    const idealGlobalValueBRLDec = totalValueBRLDec.times(item.targetPctGlobalDec).div(HUNDRED)
    const diffGlobalValueBRLDec = item.valueBRLDec.minus(idealGlobalValueBRLDec)

    let status: AllocationStatus = 'on_target'
    if (item.depth > 0) {
      if (diffPctLocalDec.gt(tolerance)) {
        status = 'above'
      } else if (diffPctLocalDec.lt(tolerance.neg())) {
        status = 'below'
      } else {
        status = 'on_target'
      }
    }

    return {
      node: item.node,
      parentId: item.parentId,
      depth: item.depth,
      pathNames: item.pathNames,
      valueOriginal: round2(item.valueOriginalDec),
      valueBRL: round2(item.valueBRLDec),
      valueUSD: round2(item.valueBRLDec.div(fx)),
      isUsdDominant: item.isUsdDominant,
      targetPctLocal: round2(item.targetPctLocalDec),
      targetPctGlobal: round4(item.targetPctGlobalDec),
      actualPctLocal: round2(actualPctLocalDec),
      actualPctGlobal: round4(actualPctGlobalDec),
      diffPctLocal: round2(diffPctLocalDec),
      diffPctGlobal: round4(diffPctGlobalDec),
      idealLocalValueBRL: round2(idealLocalValueBRLDec),
      diffLocalValueBRL: round2(diffLocalValueBRLDec),
      diffLocalValueUSD: round2(diffLocalValueBRLDec.div(fx)),
      idealGlobalValueBRL: round2(idealGlobalValueBRLDec),
      diffGlobalValueBRL: round2(diffGlobalValueBRLDec),
      diffGlobalValueUSD: round2(diffGlobalValueBRLDec.div(fx)),
      status,
      childrenTargetSum: round2(item.childrenTargetSumDec),
      isChildrenSumValid: item.isChildrenSumValid,
      children: item.children.map((c) => finalizeNode(c, item.valueBRLDec)),
    }
  }

  const computedRoot = finalizeNode(intermediateRoot, totalValueBRLDec)

  return {
    root: computedRoot,
    totalValueBRL: round2(totalValueBRLDec),
    usdBrlRate: round4(fx),
    issues,
    isValid: issues.length === 0,
    leafCount,
    categoryCount,
  }
}

function mapCategoryTree(
  node: CategoryNode,
  fn: (cat: CategoryNode) => CategoryNode,
): CategoryNode {
  const mappedChildren = node.children.map((child) =>
    child.type === 'category' ? mapCategoryTree(child, fn) : child,
  )
  return fn({ ...node, children: mappedChildren })
}

export function findNodeById(root: PortfolioNode, id: string): PortfolioNode | null {
  if (root.id === id) return root
  if (root.type === 'category') {
    for (const child of root.children) {
      const found = findNodeById(child, id)
      if (found) return found
    }
  }
  return null
}

export function findParentId(root: CategoryNode, targetId: string): string | null {
  for (const child of root.children) {
    if (child.id === targetId) return root.id
    if (child.type === 'category') {
      const found = findParentId(child, targetId)
      if (found) return found
    }
  }
  return null
}

export function isDescendant(root: PortfolioNode, ancestorId: string, candidateId: string): boolean {
  const ancestor = findNodeById(root, ancestorId)
  if (!ancestor || ancestor.type !== 'category') return false
  return findNodeById(ancestor, candidateId) !== null
}

export function collectAllAssets(root: PortfolioNode): AssetNode[] {
  if (root.type === 'asset') return [root]
  return root.children.flatMap((c) => collectAllAssets(c))
}

export function collectAllCategories(
  root: CategoryNode,
  prefix: string[] = [],
): Array<{ id: string; name: string; path: string[] }> {
  const path = [...prefix, root.name]
  const current = [{ id: root.id, name: root.name, path }]
  for (const child of root.children) {
    if (child.type === 'category') {
      current.push(...collectAllCategories(child, path))
    }
  }
  return current
}

export function rebalanceSiblingsProportionally(
  children: PortfolioNode[],
  editedNodeId: string,
  newTargetPct: number,
): PortfolioNode[] {
  const clampedNew = Decimal.max(0, Decimal.min(100, d(newTargetPct))).toDecimalPlaces(2)
  const siblings = children.filter((c) => c.id !== editedNodeId)

  if (siblings.length === 0) {
    return children.map((c) =>
      c.id === editedNodeId ? { ...c, targetPctLocal: 100 } : c,
    )
  }

  const remaining = HUNDRED.minus(clampedNew)
  const siblingsCurrentSum = siblings.reduce(
    (acc, s) => acc.plus(d(s.targetPctLocal)),
    new Decimal(0),
  )

  const rawTargets = new Map<string, Decimal>()
  if (siblingsCurrentSum.gt(0)) {
    for (const s of siblings) {
      const share = d(s.targetPctLocal).div(siblingsCurrentSum).times(remaining)
      rawTargets.set(s.id, share.toDecimalPlaces(2, Decimal.ROUND_HALF_UP))
    }
  } else {
    const equalShare = remaining.div(siblings.length).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    for (const s of siblings) {
      rawTargets.set(s.id, equalShare)
    }
  }

  const allocatedSiblingsSum = Array.from(rawTargets.values()).reduce(
    (acc, v) => acc.plus(v),
    new Decimal(0),
  )
  const residual = remaining.minus(allocatedSiblingsSum)

  if (!residual.isZero() && siblings.length > 0) {
    let anchorId = siblings[0].id
    let maxVal = new Decimal(-1)
    for (const s of siblings) {
      const val = rawTargets.get(s.id) ?? new Decimal(0)
      if (val.gt(maxVal)) {
        maxVal = val
        anchorId = s.id
      }
    }
    const adjusted = Decimal.max(0, (rawTargets.get(anchorId) ?? new Decimal(0)).plus(residual))
    rawTargets.set(anchorId, adjusted.toDecimalPlaces(2))
  }

  return children.map((c) => {
    if (c.id === editedNodeId) {
      return { ...c, targetPctLocal: clampedNew.toNumber() }
    }
    return { ...c, targetPctLocal: (rawTargets.get(c.id) ?? new Decimal(0)).toNumber() }
  })
}

export function normalizeChildrenTargets(root: CategoryNode, categoryId: string): CategoryNode {
  return mapCategoryTree(root, (cat) => {
    if (cat.id !== categoryId || cat.children.length === 0) return cat
    const sum = cat.children.reduce((acc, c) => acc.plus(d(c.targetPctLocal)), new Decimal(0))
    const newVals = new Map<string, Decimal>()

    if (sum.gt(0)) {
      for (const c of cat.children) {
        newVals.set(
          c.id,
          d(c.targetPctLocal).div(sum).times(HUNDRED).toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
        )
      }
    } else {
      const equal = HUNDRED.div(cat.children.length).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      for (const c of cat.children) {
        newVals.set(c.id, equal)
      }
    }

    const allocated = Array.from(newVals.values()).reduce((acc, v) => acc.plus(v), new Decimal(0))
    const residual = HUNDRED.minus(allocated)
    if (!residual.isZero()) {
      let anchorId = cat.children[0].id
      let maxVal = new Decimal(-1)
      for (const c of cat.children) {
        const v = newVals.get(c.id) ?? new Decimal(0)
        if (v.gt(maxVal)) {
          maxVal = v
          anchorId = c.id
        }
      }
      newVals.set(
        anchorId,
        Decimal.max(0, (newVals.get(anchorId) ?? new Decimal(0)).plus(residual)).toDecimalPlaces(2),
      )
    }

    return {
      ...cat,
      children: cat.children.map((c) => ({
        ...c,
        targetPctLocal: (newVals.get(c.id) ?? new Decimal(0)).toNumber(),
      })),
    }
  })
}

export function updateNodeTargetPct(
  root: CategoryNode,
  nodeId: string,
  newTargetPct: number,
  mode: TargetLockMode,
): CategoryNode {
  if (nodeId === root.id) return root
  const clamped = Decimal.max(0, Decimal.min(100, d(newTargetPct)))
    .toDecimalPlaces(2)
    .toNumber()

  return mapCategoryTree(root, (cat) => {
    const hasTarget = cat.children.some((c) => c.id === nodeId)
    if (!hasTarget) return cat

    if (mode === 'auto_proportional') {
      return {
        ...cat,
        children: rebalanceSiblingsProportionally(cat.children, nodeId, clamped),
      }
    }

    return {
      ...cat,
      children: cat.children.map((c) =>
        c.id === nodeId ? { ...c, targetPctLocal: clamped } : c,
      ),
    }
  })
}

export function addChildNode(
  root: CategoryNode,
  parentId: string,
  newNode: PortfolioNode,
  mode: TargetLockMode,
): CategoryNode {
  return mapCategoryTree(root, (cat) => {
    if (cat.id !== parentId) return cat

    const isFirstChild = cat.children.length === 0
    const initialTarget = isFirstChild ? 100 : newNode.targetPctLocal
    const nodeToInsert: PortfolioNode = { ...newNode, targetPctLocal: initialTarget }
    const nextChildren = [...cat.children, nodeToInsert]

    if (mode === 'auto_proportional' && !isFirstChild) {
      return {
        ...cat,
        collapsed: false,
        children: rebalanceSiblingsProportionally(nextChildren, nodeToInsert.id, initialTarget),
      }
    }

    return {
      ...cat,
      collapsed: false,
      children: nextChildren,
    }
  })
}

export function updateNodeData(
  root: CategoryNode,
  nodeId: string,
  updater: (node: PortfolioNode) => PortfolioNode,
  mode: TargetLockMode,
): CategoryNode {
  if (root.id === nodeId) {
    const updated = updater(root)
    return updated.type === 'category' ? { ...updated, targetPctLocal: 100 } : root
  }

  let targetChanged = false
  let nextTargetVal = 0

  const mapped = mapCategoryTree(root, (cat) => {
    const idx = cat.children.findIndex((c) => c.id === nodeId)
    if (idx === -1) return cat

    const prev = cat.children[idx]
    const updated = updater(prev)
    if (updated.targetPctLocal !== prev.targetPctLocal) {
      targetChanged = true
      nextTargetVal = updated.targetPctLocal
    }

    const nextChildren = cat.children.map((c) => (c.id === nodeId ? updated : c))
    return { ...cat, children: nextChildren }
  })

  if (targetChanged && mode === 'auto_proportional') {
    return updateNodeTargetPct(mapped, nodeId, nextTargetVal, 'auto_proportional')
  }

  return mapped
}

export function deleteNodeById(
  root: CategoryNode,
  nodeId: string,
  mode: TargetLockMode,
): CategoryNode {
  if (nodeId === root.id) return root

  let parentToNormalize: string | null = null

  const pruned = mapCategoryTree(root, (cat) => {
    if (!cat.children.some((c) => c.id === nodeId)) return cat
    parentToNormalize = cat.id
    return {
      ...cat,
      children: cat.children.filter((c) => c.id !== nodeId),
    }
  })

  if (mode === 'auto_proportional' && parentToNormalize) {
    return normalizeChildrenTargets(pruned, parentToNormalize)
  }

  return pruned
}

export function moveNodeToParent(
  root: CategoryNode,
  nodeId: string,
  newParentId: string,
  mode: TargetLockMode,
): CategoryNode {
  if (nodeId === root.id) return root
  if (nodeId === newParentId) return root
  if (isDescendant(root, nodeId, newParentId)) return root

  const currentParentId = findParentId(root, nodeId)
  if (!currentParentId || currentParentId === newParentId) return root

  const nodeToMove = findNodeById(root, nodeId)
  if (!nodeToMove) return root

  const afterRemove = deleteNodeById(root, nodeId, mode)
  return addChildNode(afterRemove, newParentId, nodeToMove, mode)
}

export function toggleNodeCollapse(root: CategoryNode, nodeId: string): CategoryNode {
  return mapCategoryTree(root, (cat) =>
    cat.id === nodeId ? { ...cat, collapsed: !cat.collapsed } : cat,
  )
}

export function setAllCollapsed(root: CategoryNode, collapsed: boolean): CategoryNode {
  return mapCategoryTree(root, (cat) =>
    cat.id === root.id ? { ...cat, collapsed: false } : { ...cat, collapsed },
  )
}
