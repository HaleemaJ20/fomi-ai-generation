export const getWordDiff = (leftText = '', rightText = '') => {
  const left = String(leftText).match(/\s+|[^\s]+/g) ?? [];
  const right = String(rightText).match(/\s+|[^\s]+/g) ?? [];
  const rows = Array.from({ length: left.length + 1 }, () => new Uint32Array(right.length + 1));

  for (let leftIndex = left.length - 1; leftIndex >= 0; leftIndex -= 1) {
    for (let rightIndex = right.length - 1; rightIndex >= 0; rightIndex -= 1) {
      rows[leftIndex][rightIndex] = left[leftIndex] === right[rightIndex]
        ? rows[leftIndex + 1][rightIndex + 1] + 1
        : Math.max(rows[leftIndex + 1][rightIndex], rows[leftIndex][rightIndex + 1]);
    }
  }

  const result = [];
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < left.length || rightIndex < right.length) {
    if (leftIndex < left.length && rightIndex < right.length && left[leftIndex] === right[rightIndex]) {
      result.push({ type: 'same', text: left[leftIndex] });
      leftIndex += 1;
      rightIndex += 1;
    } else if (rightIndex < right.length && (
      leftIndex === left.length || rows[leftIndex][rightIndex + 1] >= rows[leftIndex + 1][rightIndex]
    )) {
      result.push({ type: 'added', text: right[rightIndex] });
      rightIndex += 1;
    } else {
      result.push({ type: 'removed', text: left[leftIndex] });
      leftIndex += 1;
    }
  }

  return result;
};

const getAncestorDistances = (nodes, startId) => {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const distances = new Map();
  let current = nodeById.get(startId);
  let distance = 0;

  while (current && !distances.has(current.id)) {
    distances.set(current.id, distance);
    current = current.parentId ? nodeById.get(current.parentId) : null;
    distance += 1;
  }

  return distances;
};

export const getLineageRelation = (nodes, aId, bId) => {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const a = nodeById.get(aId);
  const b = nodeById.get(bId);
  if (!a || !b || a.id === b.id) return 'Same version';
  if (b.parentId === a.id) return 'B is a child of A';
  if (a.parentId === b.id) return 'A is a child of B';
  if (a.parentId && a.parentId === b.parentId) return 'Siblings';

  const aAncestors = getAncestorDistances(nodes, a.id);
  const bAncestors = getAncestorDistances(nodes, b.id);
  const bDistance = aAncestors.get(b.id);
  if (bDistance !== undefined) return `B is ${bDistance} steps above A`;
  const aDistance = bAncestors.get(a.id);
  if (aDistance !== undefined) return `A is ${aDistance} steps above B`;
  return 'Unrelated branches';
};
