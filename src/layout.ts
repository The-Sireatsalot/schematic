import type { GraphDoc, GraphNode } from './types';
import { layoutNodeSize } from './compiler/importProgram';

interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const COLUMN_WIDTH = 330;
const ROW_GAP = 170;
const MARGIN = 16;
const START_X = 60;
const START_Y = 220;

/**
 * Places execution nodes left to right along their wires, then lifts pure nodes
 * above the node they feed. The result is stable: the same graph always gets the
 * same positions.
 */
export function layoutGraph(graph: GraphDoc, graphs: GraphDoc[]): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  const boxes: Box[] = [];
  const sizeOf = (node: GraphNode) => layoutNodeSize(node, graph, graphs);

  const overlaps = (id: string, x: number, y: number): boolean => {
    const node = graph.nodes.find((n) => n.id === id);
    if (!node) return false;
    const { w, h } = sizeOf(node);
    return boxes.some(
      (box) =>
        x < box.x + box.w + MARGIN &&
        box.x < x + w + MARGIN &&
        y < box.y + box.h + MARGIN &&
        box.y < y + h + MARGIN
    );
  };

  const place = (node: GraphNode, x: number, y: number) => {
    const { w, h } = sizeOf(node);
    positions.set(node.id, { x: Math.round(x), y: Math.round(y) });
    boxes.push({ id: node.id, x: Math.round(x), y: Math.round(y), w, h });
  };

  const execNext = new Map<string, string[]>();
  const dataConsumer = new Map<string, string>();
  for (const edge of graph.edges) {
    if (edge.data?.kind === 'exec') {
      const list = execNext.get(edge.source) ?? [];
      list.push(edge.target);
      execNext.set(edge.source, list);
    } else {
      if (!dataConsumer.has(edge.source)) dataConsumer.set(edge.source, edge.target);
    }
  }

  const entry = graph.nodes.find((node) => node.type === 'onStart' || node.type === 'functionEntry');
  const queue: Array<{ node: GraphNode; depth: number; y: number }> = [];
  const seen = new Set<string>();
  if (entry) {
    queue.push({ node: entry, depth: 0, y: START_Y });
    seen.add(entry.id);
  }
  while (queue.length) {
    const item = queue.shift()!;
    const x = START_X + item.depth * COLUMN_WIDTH;
    let y = item.y;
    let guard = 0;
    while (overlaps(item.node.id, x, y) && guard < 80) {
      y += ROW_GAP;
      guard += 1;
    }
    place(item.node, x, y);
    for (const targetId of execNext.get(item.node.id) ?? []) {
      if (seen.has(targetId)) continue;
      const target = graph.nodes.find((node) => node.id === targetId);
      if (!target) continue;
      seen.add(targetId);
      queue.push({ node: target, depth: item.depth + 1, y });
    }
  }

  const remaining = graph.nodes.filter((node) => !positions.has(node.id));
  const pure = remaining.filter((node) => !execNext.has(node.id) && !graph.edges.some((e) => e.target === node.id && e.data?.kind === 'exec'));
  const rest = remaining.filter((node) => !pure.includes(node));

  let pending = pure;
  for (let pass = 0; pass < 8 && pending.length; pass += 1) {
    const next: GraphNode[] = [];
    for (const node of pending) {
      const consumerId = dataConsumer.get(node.id);
      const consumer = consumerId ? positions.get(consumerId) : undefined;
      if (consumerId && !consumer) {
        next.push(node);
        continue;
      }
      let x = consumer ? consumer.x : START_X;
      let y = consumer ? consumer.y - ROW_GAP : START_Y;
      let guard = 0;
      while (overlaps(node.id, x, y) && guard < 80) {
        y -= 130;
        guard += 1;
      }
      place(node, x, y);
    }
    pending = next;
  }

  let tailY = boxes.length ? Math.max(...boxes.map((box) => box.y + box.h)) + ROW_GAP : START_Y;
  for (const node of [...pending, ...rest]) {
    let y = tailY;
    let guard = 0;
    while (overlaps(node.id, START_X, y) && guard < 80) {
      y += ROW_GAP;
      guard += 1;
    }
    place(node, START_X, y);
    tailY = y + ROW_GAP;
  }

  return positions;
}
