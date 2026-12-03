import type {
  BinaryOp,
  DataType,
  FunctionParam,
  GraphDoc,
  GraphNode,
  GraphVariable,
  MathFn,
  NodeType,
  Pin,
  PinType,
} from '../types';
import { canConnect } from '../compiler/ir';
import type { NodeCategory, NodeDefinition, NodePack } from './types';
import { eventPack } from './packs/events';
import { flowPack } from './packs/flow';
import { dataPack } from './packs/data';
import { listsPack } from './packs/lists';
import { variablesPack } from './packs/variables';
import { functionsPack } from './packs/functions';

export type { NodeCategory, NodeDefinition, NodePack } from './types';

/** Registry order is palette order; packs can be disabled from Settings. */
export const NODE_PACKS: NodePack[] = [
  eventPack,
  flowPack,
  dataPack,
  listsPack,
  variablesPack,
  functionsPack,
];

export const NODE_DEFS = Object.fromEntries(
  NODE_PACKS.flatMap((pack) => Object.entries(pack.nodes))
) as Record<NodeType, NodeDefinition>;

export const PALETTE_GROUPS: Array<{ category: NodeCategory; types: NodeType[] }> = NODE_PACKS.filter(
  (pack) => pack.inPalette
).map((pack) => ({ category: pack.category, types: Object.keys(pack.nodes) as NodeType[] }));

export const PALETTE_TYPES: NodeType[] = PALETTE_GROUPS.flatMap((group) => group.types);

/** Which pack a node type belongs to, used by Settings and the palette filter. */
export const NODE_PACK_BY_TYPE: Record<string, string> = Object.fromEntries(
  NODE_PACKS.flatMap((pack) => Object.keys(pack.nodes).map((type) => [type, pack.id]))
);

export function isNodeTypeEnabled(type: NodeType, disabledPacks: readonly string[]): boolean {
  const packId = NODE_PACK_BY_TYPE[type];
  return !packId || !disabledPacks.includes(packId);
}

/** Palette groups with disabled packs removed; existing nodes keep working. */
export function paletteGroups(disabledPacks: readonly string[]): Array<{ category: NodeCategory; types: NodeType[] }> {
  return NODE_PACKS.filter((pack) => pack.inPalette && !disabledPacks.includes(pack.id)).map((pack) => ({
    category: pack.category,
    types: Object.keys(pack.nodes) as NodeType[],
  }));
}

export const PIN_COLORS: Record<string, string> = {
  exec: '#e8e9eb',
  int: '#3fa08a',
  float: '#a6c74a',
  bool: '#7a2424',
  string: '#cf54ad',
  list: '#d98a5b',
  any: '#c7ccd4',
};

export const MATH_FN_LABELS: Record<MathFn, string> = {
  abs: 'Abs',
  min: 'Min',
  max: 'Max',
  floor: 'Floor',
  ceil: 'Ceil',
  round: 'Round',
  sqrt: 'Square Root',
  pow: 'Power',
};

export const BINARY_OP_LABELS: Record<BinaryOp, string> = {
  '+': 'A + B',
  '-': 'A − B',
  '*': 'A × B',
  '/': 'A ÷ B',
  '%': 'A mod B',
  '==': 'A == B',
  '!=': 'A != B',
  '<': 'A < B',
  '<=': 'A <= B',
  '>': 'A > B',
  '>=': 'A >= B',
  '&&': 'A and B',
  '||': 'A or B',
};

export const MATH_FNS: MathFn[] = ['abs', 'min', 'max', 'floor', 'ceil', 'round', 'sqrt', 'pow'];
export const BINARY_OPS: BinaryOp[] = ['+', '-', '*', '/', '%', '==', '!=', '<', '<=', '>', '>=', '&&', '||'];

export function mathArity(fn: MathFn): number {
  return fn === 'min' || fn === 'max' || fn === 'pow' ? 2 : 1;
}

export function getVariable(graph: GraphDoc, id: unknown): GraphVariable | undefined {
  if (typeof id !== 'string') return undefined;
  return graph.variables.find((v) => v.id === id);
}

export function getFunction(graphs: GraphDoc[], id: unknown): GraphDoc | undefined {
  if (typeof id !== 'string') return undefined;
  return graphs.find((g) => g.kind === 'function' && g.id === id);
}

export function getNodePins(
  node: GraphNode,
  graph: GraphDoc,
  graphs: GraphDoc[]
): { inputs: Pin[]; outputs: Pin[] } {
  const params = node.data.params;
  const execIn: Pin = { id: 'in', label: '', kind: 'exec' };
  const execOut: Pin = { id: 'out', label: '', kind: 'exec' };
  switch (node.type) {
    case 'onStart':
      return { inputs: [], outputs: [{ id: 'out', label: 'Exec', kind: 'exec' }] };
    case 'functionEntry':
      return {
        inputs: [],
        outputs: [
          { id: 'out', label: 'Exec', kind: 'exec' },
          ...graph.params.map((p) => ({
            id: `p:${p.id}`,
            label: p.name,
            kind: 'data' as const,
            type: p.type as PinType,
          })),
        ],
      };
    case 'branch':
      return {
        inputs: [execIn, { id: 'cond', label: 'Condition', kind: 'data', type: 'bool' }],
        outputs: [
          { id: 'true', label: 'True', kind: 'exec' },
          { id: 'false', label: 'False', kind: 'exec' },
          { id: 'after', label: 'After', kind: 'exec' },
        ],
      };
    case 'sequence':
      return {
        inputs: [execIn],
        outputs: [
          { id: 'then1', label: 'Then 1', kind: 'exec' },
          { id: 'then2', label: 'Then 2', kind: 'exec' },
        ],
      };
    case 'forLoop': {
      const indexName = typeof params.indexName === 'string' && params.indexName ? params.indexName : 'i';
      return {
        inputs: [
          execIn,
          { id: 'first', label: 'First', kind: 'data', type: 'int' },
          { id: 'last', label: 'Last (exclusive)', kind: 'data', type: 'int' },
        ],
        outputs: [
          { id: 'body', label: 'Body', kind: 'exec' },
          { id: 'completed', label: 'Completed', kind: 'exec' },
          { id: 'index', label: indexName, kind: 'data', type: 'int' },
        ],
      };
    }
    case 'whileLoop':
      return {
        inputs: [execIn, { id: 'cond', label: 'Condition', kind: 'data', type: 'bool' }],
        outputs: [
          { id: 'body', label: 'Body', kind: 'exec' },
          { id: 'completed', label: 'Completed', kind: 'exec' },
        ],
      };
    case 'forEach': {
      const itemName = typeof params.itemName === 'string' && params.itemName ? params.itemName : 'item';
      return {
        inputs: [execIn, { id: 'list', label: 'List', kind: 'data', type: 'list' }],
        outputs: [
          { id: 'body', label: 'Body', kind: 'exec' },
          { id: 'completed', label: 'Completed', kind: 'exec' },
          { id: 'item', label: itemName, kind: 'data', type: 'int' },
        ],
      };
    }
    case 'loopBreak':
    case 'loopContinue':
      return { inputs: [execIn], outputs: [] };
    case 'listLiteral':
      return { inputs: [], outputs: [{ id: 'out', label: 'List', kind: 'data', type: 'list' }] };
    case 'listGet':
      return {
        inputs: [
          { id: 'list', label: 'List', kind: 'data', type: 'list' },
          { id: 'index', label: 'Index', kind: 'data', type: 'int' },
        ],
        outputs: [{ id: 'out', label: 'Item', kind: 'data', type: 'int' }],
      };
    case 'listLength':
      return {
        inputs: [{ id: 'list', label: 'List', kind: 'data', type: 'list' }],
        outputs: [{ id: 'out', label: 'Count', kind: 'data', type: 'int' }],
      };
    case 'listPush':
      return {
        inputs: [execIn, { id: 'value', label: 'Value', kind: 'data', type: 'int' }],
        outputs: [execOut],
      };
    case 'listSet':
      return {
        inputs: [
          execIn,
          { id: 'index', label: 'Index', kind: 'data', type: 'int' },
          { id: 'value', label: 'Value', kind: 'data', type: 'int' },
        ],
        outputs: [execOut],
      };
    case 'print':
      return {
        inputs: [execIn, { id: 'value', label: 'Value', kind: 'data', type: 'any' }],
        outputs: [execOut],
      };
    case 'literal': {
      const t = (params.valueType as DataType) || 'int';
      return { inputs: [], outputs: [{ id: 'out', label: 'Value', kind: 'data', type: t }] };
    }
    case 'binary':
      return {
        inputs: [
          { id: 'a', label: 'A', kind: 'data', type: 'any' },
          { id: 'b', label: 'B', kind: 'data', type: 'any' },
        ],
        outputs: [{ id: 'out', label: 'Result', kind: 'data', type: 'any' }],
      };
    case 'unary': {
      const op = params.op === 'neg' ? 'neg' : 'not';
      const t: PinType = op === 'not' ? 'bool' : ((params.numType as PinType) || 'int');
      return {
        inputs: [{ id: 'a', label: op === 'not' ? 'Value' : 'Number', kind: 'data', type: t }],
        outputs: [{ id: 'out', label: 'Result', kind: 'data', type: t }],
      };
    }
    case 'math': {
      const fn = (params.fn as MathFn) || 'abs';
      const t: PinType = (params.numType as PinType) || 'int';
      const inputs: Pin[] = [{ id: 'a', label: 'A', kind: 'data', type: t }];
      if (mathArity(fn) === 2) inputs.push({ id: 'b', label: 'B', kind: 'data', type: t });
      return { inputs, outputs: [{ id: 'out', label: 'Result', kind: 'data', type: t }] };
    }
    case 'stringLength':
      return {
        inputs: [{ id: 'value', label: 'String', kind: 'data', type: 'string' }],
        outputs: [{ id: 'out', label: 'Length', kind: 'data', type: 'int' }],
      };
    case 'setVar': {
      const v = getVariable(graph, params.variableId);
      return {
        inputs: [execIn, { id: 'value', label: 'Value', kind: 'data', type: v?.type || 'any' }],
        outputs: [execOut],
      };
    }
    case 'getVar': {
      const v = getVariable(graph, params.variableId);
      return { inputs: [], outputs: [{ id: 'out', label: 'Value', kind: 'data', type: v?.type || 'any' }] };
    }
    case 'call': {
      const fn = getFunction(graphs, params.functionId);
      const isVoid = !fn || fn.returnType === 'void';
      const paramPins: Pin[] = (fn?.params || []).map((p: FunctionParam) => ({
        id: `p:${p.id}`,
        label: p.name,
        kind: 'data' as const,
        type: p.type as PinType,
      }));
      if (isVoid) {
        return { inputs: [execIn, ...paramPins], outputs: [execOut] };
      }
      return {
        inputs: paramPins,
        outputs: [{ id: 'out', label: 'Result', kind: 'data', type: fn!.returnType as DataType }],
      };
    }
    case 'return': {
      const ret = graph.returnType;
      return {
        inputs: ret === 'void' ? [execIn] : [execIn, { id: 'value', label: 'Value', kind: 'data', type: ret }],
        outputs: [],
      };
    }
  }
}

export function connectionAllowed(
  sourceNode: GraphNode,
  sourceHandle: string,
  targetNode: GraphNode,
  targetHandle: string,
  graph: GraphDoc,
  graphs: GraphDoc[]
): boolean {
  const sp = getNodePins(sourceNode, graph, graphs);
  const tp = getNodePins(targetNode, graph, graphs);
  const s = sp.outputs.find((p) => p.id === sourceHandle);
  const t = tp.inputs.find((p) => p.id === targetHandle);
  if (!s || !t) return false;
  if (s.kind !== t.kind) return false;
  if (sourceNode.id === targetNode.id) return false;
  // Reject wires that would make the graph cyclic. The compiler walks execution
  // chains and expression trees, so a cycle must never reach the canvas.
  const outgoing = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const list = outgoing.get(edge.source);
    if (list) list.push(edge.target);
    else outgoing.set(edge.source, [edge.target]);
  }
  const stack = [targetNode.id];
  const seen = new Set<string>();
  while (stack.length) {
    const current = stack.pop()!;
    if (current === sourceNode.id) return false;
    if (seen.has(current)) continue;
    seen.add(current);
    stack.push(...(outgoing.get(current) ?? []));
  }
  if (s.kind === 'exec') return true;
  return canConnect(s.type, t.type);
}

export function getNodeTitle(node: GraphNode, graph: GraphDoc, graphs: GraphDoc[]): string {
  const p = node.data.params;
  switch (node.type) {
    case 'onStart':
      return 'On Start';
    case 'functionEntry':
      return `${graph.name} Entry`;
    case 'branch':
      return 'Branch';
    case 'sequence':
      return 'Sequence';
    case 'forLoop':
      return 'For Loop';
    case 'whileLoop':
      return 'While Loop';
    case 'forEach':
      return 'For Each';
    case 'loopBreak':
      return 'Break';
    case 'loopContinue':
      return 'Continue';
    case 'listLiteral':
      return 'List';
    case 'listGet':
      return 'List Item';
    case 'listPush': {
      const v = getVariable(graph, p.variableId);
      return v ? `Push to ${v.name}` : 'List Push';
    }
    case 'listSet': {
      const v = getVariable(graph, p.variableId);
      return v ? `Set ${v.name} item` : 'Set List Item';
    }
    case 'listLength':
      return 'List Length';
    case 'print':
      return 'Print';
    case 'literal': {
      const t = (p.valueType as string) || 'int';
      return `Literal · ${t}`;
    }
    case 'binary':
      return 'Operator';
    case 'unary':
      return p.op === 'neg' ? 'Negate' : 'Not';
    case 'math':
      return MATH_FN_LABELS[(p.fn as MathFn) || 'abs'];
    case 'stringLength':
      return 'String Length';
    case 'setVar': {
      const v = getVariable(graph, p.variableId);
      return v ? `Set ${v.name}` : 'Set Variable';
    }
    case 'getVar': {
      const v = getVariable(graph, p.variableId);
      return v ? v.name : 'Get Variable';
    }
    case 'call': {
      const fn = getFunction(graphs, p.functionId);
      return fn ? `Call ${fn.name}` : 'Call Function';
    }
    case 'return':
      return 'Return';
  }
}

export type HeaderTone = 'event' | 'entry' | 'flow' | 'impure' | 'pure';

export function nodeTone(node: GraphNode, graph: GraphDoc, graphs: GraphDoc[]): HeaderTone {
  switch (node.type) {
    case 'onStart':
      return 'event';
    case 'functionEntry':
      return 'entry';
    case 'branch':
    case 'sequence':
    case 'forLoop':
    case 'forEach':
    case 'whileLoop':
    case 'loopBreak':
    case 'loopContinue':
      return 'flow';
    case 'print':
    case 'setVar':
    case 'listPush':
    case 'listSet':
    case 'return':
      return 'impure';
    case 'getVar':
    case 'literal':
    case 'binary':
    case 'unary':
    case 'math':
    case 'stringLength':
    case 'listLiteral':
    case 'listGet':
    case 'listLength':
      return 'pure';
    case 'call': {
      const fn = getFunction(graphs, node.data.params.functionId);
      return fn && fn.returnType !== 'void' ? 'pure' : 'impure';
    }
  }
}
