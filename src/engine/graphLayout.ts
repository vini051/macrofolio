import { Position, type Edge, type Node } from '@xyflow/react'
import type { ComputedNode } from '../types/portfolio'
import { formatBRL, formatPct } from './decimal'

export type GraphOrientation = 'horizontal' | 'vertical'

export interface GraphNodePayload extends Record<string, unknown> {
  computed: ComputedNode
  parentName: string
  orientation: GraphOrientation
  allocatedBRL: number
  hiddenDescendantCount: number
}

export type PortfolioFlowNode = Node<GraphNodePayload, 'portfolioNode'>

export interface GraphLayoutResult {
  nodes: PortfolioFlowNode[]
  edges: Edge[]
}

const NODE_WIDTH = 276

function estimateNodeHeight(
  item: ComputedNode,
  allocatedBRL: number,
): number {
  let h = item.depth === 0 ? 156 : item.node.type === 'asset' ? 232 : 204
  if (allocatedBRL > 0 && item.depth > 0) h += 36
  if (item.node.type === 'category' && !item.isChildrenSumValid) h += 36
  return h
}

function countAllDescendants(item: ComputedNode): number {
  return item.children.reduce((acc, c) => acc + 1 + countAllDescendants(c), 0)
}

/**
 * Deterministic hierarchical tree layout for React Flow.
 * Centers every parent node cleanly along its visible children's span
 * in both Horizontal (Left -> Right) and Vertical (Top -> Bottom) modes,
 * with zero card overlaps and flow-highlighted allocation edges.
 */
export function buildPortfolioGraphLayout(
  root: ComputedNode,
  orientation: GraphOrientation,
  nodeAllocationsBRL: Record<string, number> = {},
  isDark = true,
  isPrivacyMode = false,
): GraphLayoutResult {
  const nodes: PortfolioFlowNode[] = []
  const edges: Edge[] = []

  const isHorizontal = orientation === 'horizontal'
  const rankGap = isHorizontal ? 148 : 104
  const siblingGap = isHorizontal ? 28 : 30
  const subtreeExtraGap = isHorizontal ? 24 : 24

  interface LayoutBox {
    item: ComputedNode
    parentName: string
    width: number
    height: number
    allocatedBRL: number
    hiddenDescendantCount: number
    /** Breadth along the sibling axis (height in LR, width in TB) */
    subtreeBreadth: number
    children: LayoutBox[]
  }

  function measure(item: ComputedNode, parentName: string): LayoutBox {
    const allocatedBRL = nodeAllocationsBRL[item.node.id] ?? 0
    const isCollapsed = item.node.type === 'category' && Boolean(item.node.collapsed)
    const visibleChildren = isCollapsed ? [] : item.children
    const hiddenDescendantCount = isCollapsed ? countAllDescendants(item) : 0

    const width = NODE_WIDTH
    const height = estimateNodeHeight(item, allocatedBRL)
    const childBoxes = visibleChildren.map((c) => measure(c, item.node.name))

    const selfBreadth = isHorizontal ? height : width
    let subtreeBreadth = selfBreadth

    if (childBoxes.length > 0) {
      let childrenTotal = 0
      for (let i = 0; i < childBoxes.length; i++) {
        childrenTotal += childBoxes[i].subtreeBreadth
        if (i < childBoxes.length - 1) {
          const bothBranches =
            childBoxes[i].children.length > 0 || childBoxes[i + 1].children.length > 0
          childrenTotal += siblingGap + (bothBranches ? subtreeExtraGap : 0)
        }
      }
      subtreeBreadth = Math.max(selfBreadth, childrenTotal)
    }

    return {
      item,
      parentName,
      width,
      height,
      allocatedBRL,
      hiddenDescendantCount,
      subtreeBreadth,
      children: childBoxes,
    }
  }

  // Compute max depth-axis size per level so every depth column/row aligns cleanly
  const levelMaxExtent = new Map<number, number>()
  function collectLevelExtents(box: LayoutBox) {
    const depth = box.item.depth
    const extent = isHorizontal ? box.width : box.height
    const prev = levelMaxExtent.get(depth) ?? 0
    if (extent > prev) levelMaxExtent.set(depth, extent)
    for (const c of box.children) collectLevelExtents(c)
  }

  const rootBox = measure(root, root.node.name)
  collectLevelExtents(rootBox)

  // Precompute starting coordinate along depth axis for each level
  const levelOffset = new Map<number, number>()
  const maxDepth = Math.max(0, ...Array.from(levelMaxExtent.keys()))
  let cursorDepth = 0
  for (let depth = 0; depth <= maxDepth; depth++) {
    levelOffset.set(depth, cursorDepth)
    cursorDepth += (levelMaxExtent.get(depth) ?? NODE_WIDTH) + rankGap
  }

  const baseEdgeStroke = isDark ? 'rgba(148, 163, 184, 0.32)' : 'rgba(100, 116, 139, 0.38)'
  const activeEdgeStroke = '#10b981'
  const overweightEdgeStroke = isDark ? 'rgba(245, 158, 11, 0.45)' : 'rgba(217, 119, 6, 0.45)'

  function place(box: LayoutBox, breadthStart: number) {
    const depthCoord = levelOffset.get(box.item.depth) ?? 0
    const selfBreadth = isHorizontal ? box.height : box.width
    const selfCenterOffset = (box.subtreeBreadth - selfBreadth) / 2
    const breadthCoord = breadthStart + selfCenterOffset

    const x = isHorizontal ? depthCoord : breadthCoord
    const y = isHorizontal ? breadthCoord : depthCoord

    nodes.push({
      id: box.item.node.id,
      type: 'portfolioNode',
      position: { x: Math.round(x), y: Math.round(y) },
      sourcePosition: isHorizontal ? Position.Right : Position.Bottom,
      targetPosition: isHorizontal ? Position.Left : Position.Top,
      data: {
        computed: box.item,
        parentName: box.parentName,
        orientation,
        allocatedBRL: box.allocatedBRL,
        hiddenDescendantCount: box.hiddenDescendantCount,
      },
    })

    if (box.children.length > 0) {
      let childCursor = breadthStart
      // If children total is smaller than parent selfBreadth, center children under parent
      let childrenTotal = 0
      for (let i = 0; i < box.children.length; i++) {
        childrenTotal += box.children[i].subtreeBreadth
        if (i < box.children.length - 1) {
          const bothBranches =
            box.children[i].children.length > 0 || box.children[i + 1].children.length > 0
          childrenTotal += siblingGap + (bothBranches ? subtreeExtraGap : 0)
        }
      }
      if (childrenTotal < box.subtreeBreadth) {
        childCursor += (box.subtreeBreadth - childrenTotal) / 2
      }

      for (let i = 0; i < box.children.length; i++) {
        const child = box.children[i]
        place(child, childCursor)

        const isFlowActive = child.allocatedBRL > 0
        const isOverweight = child.item.status === 'above'
        const stroke = isFlowActive
          ? activeEdgeStroke
          : isOverweight
            ? overweightEdgeStroke
            : baseEdgeStroke

        const edgeLabel = isFlowActive
          ? `${formatPct(child.item.targetPctLocal, 0)} • +${
              isPrivacyMode ? 'R$ •••••' : formatBRL(child.allocatedBRL)
            }`
          : formatPct(child.item.targetPctLocal, 0)

        edges.push({
          id: `e-${box.item.node.id}-${child.item.node.id}`,
          source: box.item.node.id,
          target: child.item.node.id,
          type: 'default',
          animated: isFlowActive,
          label: edgeLabel,
          labelShowBg: true,
          labelBgPadding: [6, 3],
          labelBgBorderRadius: 6,
          labelBgStyle: {
            fill: isFlowActive
              ? isDark
                ? '#064e3b'
                : '#ecfdf5'
              : isDark
                ? '#11161f'
                : '#ffffff',
            stroke: isFlowActive
              ? '#10b981'
              : isDark
                ? 'rgba(255,255,255,0.1)'
                : 'rgba(15,23,42,0.1)',
            strokeWidth: 1,
          },
          labelStyle: {
            fill: isFlowActive
              ? isDark
                ? '#6ee7b7'
                : '#047857'
              : isDark
                ? '#94a3b8'
                : '#475569',
            fontSize: 10,
            fontWeight: 600,
            fontFamily: 'JetBrains Mono, ui-monospace, monospace',
          },
          style: {
            stroke,
            strokeWidth: isFlowActive ? 2.4 : 1.5,
          },
        })

        const bothBranches =
          i < box.children.length - 1 &&
          (child.children.length > 0 || box.children[i + 1].children.length > 0)
        childCursor += child.subtreeBreadth + siblingGap + (bothBranches ? subtreeExtraGap : 0)
      }
    }
  }

  place(rootBox, 0)

  return { nodes, edges }
}
