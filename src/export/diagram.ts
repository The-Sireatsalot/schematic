import { layoutNodeSize } from '../compiler/importProgram';
import {
  BINARY_OP_LABELS,
  getNodePins,
  getNodeTitle,
  NODE_DEFS,
  nodeTone,
  PIN_COLORS,
  type HeaderTone,
} from '../nodes';
import type { BinaryOp, GraphDoc, GraphNode, Project } from '../types';

export interface DiagramOptions {
  /** Space kept around the outermost nodes, in graph units. */
  padding?: number;
}

const TONE_COLORS: Record<HeaderTone, string> = {
  event: '#d9b45b',
  entry: '#9d8bd9',
  flow: '#8fb8d9',
  impure: '#d98a5b',
  pure: '#7bc9a8',
};

const BACKGROUND = '#17191c';
const NODE_FILL = '#1e2228';
const NODE_STROKE = '#343a43';
const TEXT = '#e8ebef';
const MUTED = '#93a0ad';
const HEADER_HEIGHT = 30;
const PIN_ROW = 22;

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function number(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value * 100) / 100) : '0';
}

/** The one-line detail shown under a node's title in the exported diagram. */
export function nodeDetail(node: GraphNode, graph: GraphDoc, graphs: GraphDoc[]): string {
  const params = node.data.params;
  switch (node.type) {
    case 'literal':
      return `${String(params.valueType ?? 'int')} · ${String(params.value ?? '')}`;
    case 'binary':
      return BINARY_OP_LABELS[(params.op as BinaryOp) ?? '+'] ?? String(params.op ?? '');
    case 'unary':
      return params.op === 'neg' ? 'negate' : 'not';
    case 'math':
      return `${String(params.fn ?? 'abs')} · ${String(params.numType ?? 'int')}`;
    case 'listLiteral':
      return `[${String(params.items ?? '')}]`;
    case 'listGet':
    case 'listPush':
    case 'listSet': {
      const variable = graph.variables.find((v) => v.id === params.variableId);
      return variable ? variable.name : '';
    }
    case 'forLoop':
      return `${String(params.indexName ?? 'i')} · step ${String(params.step ?? 1)}`;
    case 'forEach':
      return String(params.itemName ?? 'item');
    case 'return':
      return graph.returnType === 'void' ? 'void' : `→ ${graph.returnType}`;
    case 'functionEntry':
      return `${graph.params.length} parameter${graph.params.length === 1 ? '' : 's'}`;
    case 'call': {
      const fn = graphs.find((g) => g.id === params.functionId);
      return fn ? fn.name : '';
    }
    default:
      return '';
  }
}

interface NodeBox {
  node: GraphNode;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function diagramBounds(
  graph: GraphDoc,
  graphs: GraphDoc[],
  padding = 48
): { x: number; y: number; width: number; height: number } {
  if (!graph.nodes.length) return { x: 0, y: 0, width: 640, height: 360 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of graph.nodes) {
    const size = layoutNodeSize(node, graph, graphs);
    minX = Math.min(minX, node.position.x);
    minY = Math.min(minY, node.position.y);
    maxX = Math.max(maxX, node.position.x + size.w);
    maxY = Math.max(maxY, node.position.y + size.h);
  }
  const x = Math.min(0, minX) - padding;
  const y = Math.min(0, minY) - padding;
  return {
    x,
    y,
    width: Math.max(640, maxX - x + padding),
    height: Math.max(360, maxY - y + padding),
  };
}

function pinY(box: NodeBox, side: 'inputs' | 'outputs', index: number, total: number): number {
  const rows = Math.max(1, total);
  const available = Math.max(24, box.h - HEADER_HEIGHT - 12);
  return box.y + HEADER_HEIGHT + 10 + (available / rows) * (index + 0.5) - 4;
}

/**
 * Render the active graph as a standalone SVG. The output is a pure function of
 * the project, so it can be tested without a DOM and exported from the desktop
 * shell over `app://` without a screenshot service.
 */
export function renderDiagramSvg(graph: GraphDoc, project: Project, options: DiagramOptions = {}): string {
  const bounds = diagramBounds(graph, project.graphs, options.padding ?? 48);
  const boxes: NodeBox[] = graph.nodes.map((node) => ({
    node,
    ...layoutNodeSize(node, graph, project.graphs),
    x: node.position.x,
    y: node.position.y,
  }));
  const byId = new Map(boxes.map((box) => [box.node.id, box]));
  const pins = new Map(
    boxes.map((box) => [box.node.id, getNodePins(box.node, graph, project.graphs)])
  );
  const colors = new Set<string>();
  const edgeMarkup: string[] = [];
  for (const edge of graph.edges) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!source || !target) continue;
    const sourcePins = pins.get(edge.source)!;
    const targetPins = pins.get(edge.target)!;
    const sourcePin = sourcePins.outputs.find((p) => p.id === edge.sourceHandle);
    const targetPin = targetPins.inputs.find((p) => p.id === edge.targetHandle);
    if (!sourcePin || !targetPin) continue;
    const kind = sourcePin.kind;
    const color = kind === 'exec' ? PIN_COLORS.exec : PIN_COLORS[sourcePin.type ?? 'any'] ?? PIN_COLORS.any;
    colors.add(color);
    const sy = pinY(source, 'outputs', sourcePins.outputs.indexOf(sourcePin), sourcePins.outputs.length);
    const ty = pinY(target, 'inputs', targetPins.inputs.indexOf(targetPin), targetPins.inputs.length);
    const sx = source.x + source.w;
    const tx = target.x;
    const bend = Math.max(40, Math.abs(tx - sx) / 2);
    edgeMarkup.push(
      `    <path class="edge${kind === 'exec' ? ' exec' : ''}" data-edge-id="${esc(edge.id)}" d="M ${number(sx)} ${number(sy)} C ${number(sx + bend)} ${number(sy)}, ${number(tx - bend)} ${number(ty)}, ${number(tx)} ${number(ty)}" fill="none" stroke="${color}" stroke-width="${kind === 'exec' ? 2.2 : 1.9}" marker-end="url(#arrow-${color.slice(1)})" />`
    );
  }

  const nodeMarkup: string[] = [];
  for (const box of boxes) {
    const { node } = box;
    const def = NODE_DEFS[node.type];
    const title = getNodeTitle(node, graph, project.graphs);
    const detail = nodeDetail(node, graph, project.graphs);
    const tone = TONE_COLORS[nodeTone(node, graph, project.graphs)];
    const nodePins = pins.get(node.id)!;
    const pinMarkup: string[] = [];
    nodePins.inputs.forEach((pin, index) => {
      const y = pinY(box, 'inputs', index, nodePins.inputs.length) - box.y;
      const color = pin.kind === 'exec' ? PIN_COLORS.exec : PIN_COLORS[pin.type ?? 'any'] ?? PIN_COLORS.any;
      pinMarkup.push(
        `      <circle cx="0" cy="${number(y)}" r="3.6" fill="${color}" stroke="${BACKGROUND}" stroke-width="1.4" />`
      );
    });
    nodePins.outputs.forEach((pin, index) => {
      const y = pinY(box, 'outputs', index, nodePins.outputs.length) - box.y;
      const color = pin.kind === 'exec' ? PIN_COLORS.exec : PIN_COLORS[pin.type ?? 'any'] ?? PIN_COLORS.any;
      pinMarkup.push(
        `      <circle cx="${number(box.w)}" cy="${number(y)}" r="3.6" fill="${color}" stroke="${BACKGROUND}" stroke-width="1.4" />`
      );
    });
    nodeMarkup.push(
      [
        `    <g class="node" data-node-id="${esc(node.id)}" data-node-type="${esc(node.type)}" transform="translate(${number(box.x)} ${number(box.y)})">`,
        `      <rect class="node-body" width="${number(box.w)}" height="${number(box.h)}" rx="9" fill="${NODE_FILL}" stroke="${NODE_STROKE}" />`,
        `      <path d="M 0 9 A 9 9 0 0 1 9 0 H ${number(box.w - 9)} A 9 9 0 0 1 ${number(box.w)} 9 V ${HEADER_HEIGHT} H 0 Z" fill="${tone}" opacity="0.16" />`,
        `      <rect x="0" y="${HEADER_HEIGHT - 1.5}" width="${number(box.w)}" height="1.5" fill="${tone}" opacity="0.7" />`,
        `      <text x="14" y="20" fill="${TEXT}" font-family="Inter, Segoe UI, system-ui, sans-serif" font-size="12.5" font-weight="600">${esc(title)}</text>`,
        detail
          ? `      <text x="14" y="${HEADER_HEIGHT + 16}" fill="${MUTED}" font-family="Inter, Segoe UI, system-ui, sans-serif" font-size="11">${esc(detail.slice(0, 34))}</text>`
          : '',
        `      <text x="14" y="${number(box.h - 10)}" fill="${MUTED}" font-family="Inter, Segoe UI, system-ui, sans-serif" font-size="9.5">${esc(def.category)}</text>`,
        ...pinMarkup,
        '    </g>',
      ]
        .filter(Boolean)
        .join('\n')
    );
  }

  const markers = [...colors]
    .map(
      (color) =>
        `    <marker id="arrow-${color.slice(1)}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 9 5 L 0 9 z" fill="${color}" /></marker>`
    )
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${number(bounds.width)}" height="${number(bounds.height)}" viewBox="${number(bounds.x)} ${number(bounds.y)} ${number(bounds.width)} ${number(bounds.height)}" role="img" aria-label="${esc(`${project.name} — ${graph.name}`)}">`,
    `  <title>${esc(`${project.name} — ${graph.name}`)}</title>`,
    '  <defs>',
    markers,
    '  </defs>',
    `  <rect x="${number(bounds.x)}" y="${number(bounds.y)}" width="${number(bounds.width)}" height="${number(bounds.height)}" fill="${BACKGROUND}" />`,
    '  <g class="edges">',
    ...edgeMarkup,
    '  </g>',
    '  <g class="nodes">',
    ...nodeMarkup,
    '  </g>',
    '</svg>',
    '',
  ].join('\n');
}
