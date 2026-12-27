import { generateNodeId } from './treeEngine'
import type { AssetNode, CategoryNode } from '../types/portfolio'

export function buildNewCategoryNode(
  name: string,
  tag: string,
  targetPctLocal: number,
): CategoryNode {
  return {
    id: generateNodeId('cat'),
    type: 'category',
    name,
    tag: tag || undefined,
    targetPctLocal,
    collapsed: false,
    children: [],
  }
}

export function buildNewAssetNode(asset: Omit<AssetNode, 'id' | 'type'>): AssetNode {
  return {
    id: generateNodeId('asset'),
    type: 'asset',
    ...asset,
  }
}
