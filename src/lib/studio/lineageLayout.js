import { formatValue } from './knobs.js';

export const LINEAGE_NODE_WIDTH = 184;
export const LINEAGE_NODE_HEIGHT = 96;
export const LINEAGE_HORIZONTAL_GAP = 230;
export const LINEAGE_VERTICAL_GAP = 132;
const LINEAGE_PADDING = 28;

export const getLineageLayout = (nodes = [], rootNodeId = null, collapsedIds = new Set()) => {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const childrenById = new Map(nodes.map((node) => [node.id, []]));

  nodes.forEach((node) => {
    if (node.parentId && childrenById.has(node.parentId)) {
      childrenById.get(node.parentId).push(node);
    }
  });

  const roots = [];
  const root = nodeById.get(rootNodeId);
  if (root) {
    roots.push(root);
  }
  nodes.forEach((node) => {
    if (node.id !== rootNodeId && (!node.parentId || !nodeById.has(node.parentId))) {
      roots.push(node);
    }
  });

  const visited = new Set();
  const visibleNodes = [];
  const connectors = [];
  let leafIndex = 0;
  let maxDepth = 0;

  const visit = (node, depth, parentId, siblings) => {
    if (!node || visited.has(node.id)) {
      return null;
    }

    visited.add(node.id);
    maxDepth = Math.max(maxDepth, depth);
    const children = childrenById.get(node.id) ?? [];
    const expanded = children.length > 0 && !collapsedIds.has(node.id);
    const childPositions = [];

    if (expanded) {
      children.forEach((child) => {
        const childPosition = visit(child, depth + 1, node.id, children);
        if (childPosition) {
          childPositions.push(childPosition);
        }
      });
    }

    const centerY = childPositions.length
      ? (childPositions[0].centerY + childPositions[childPositions.length - 1].centerY) / 2
      : LINEAGE_PADDING + LINEAGE_NODE_HEIGHT / 2 + leafIndex++ * LINEAGE_VERTICAL_GAP;
    const position = {
      node,
      x: LINEAGE_PADDING + depth * LINEAGE_HORIZONTAL_GAP,
      y: centerY - LINEAGE_NODE_HEIGHT / 2,
      centerY,
      depth,
      parentId,
      posInSet: siblings.indexOf(node) + 1,
      setSize: siblings.length,
      childCount: children.length,
      expanded,
    };

    visibleNodes.push(position);
    childPositions.forEach((childPosition) => {
      connectors.push({
        from: position,
        to: childPosition,
        label: childPosition.node.changedKnob
          ? `${formatValue(childPosition.node.changedKnob.knob)}: ${formatValue(childPosition.node.changedKnob.value)}`
          : 'Variation',
      });
    });

    return position;
  };

  roots.forEach((node) => visit(node, 0, null, roots));
  nodes.forEach((node) => {
    if (!visited.has(node.id)) {
      visit(node, 0, null, [node]);
    }
  });

  visibleNodes.sort((left, right) => left.depth - right.depth || left.centerY - right.centerY);
  const leafCount = Math.max(leafIndex, 1);
  const width = LINEAGE_PADDING * 2 + maxDepth * LINEAGE_HORIZONTAL_GAP + LINEAGE_NODE_WIDTH;
  const height = LINEAGE_PADDING * 2 + LINEAGE_NODE_HEIGHT + (leafCount - 1) * LINEAGE_VERTICAL_GAP;

  return { nodes: visibleNodes, connectors, width, height };
};
