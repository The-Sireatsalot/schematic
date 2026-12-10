import type {
  BinaryOp,
  DataType,
  FunctionParam,
  GraphDoc,
  GraphNode,
  GraphVariable,
  MathFn,
  NodeParams,
  NodeType,
  Pin,
  PinType,
} from './types';
import type { PrimitiveType } from './types';
import { isListType, listElem, makeListType } from './types';
import { canConnect } from './compiler/ir';

export type NodeCategory = 'Events' | 'Flow Control' | 'Variables' | 'Data' | 'Functions';

export interface NodeDefinition {
  type: NodeType;
  label: string;
  category: NodeCategory;
  description: string;
  icon: string;
  defaults: NodeParams;
  inPalette: boolean;
  width?: number;
}

export const NODE_DEFS: Record<NodeType, NodeDefinition> = {
  onStart: {
    type: 'onStart',
    label: 'On Start',
    category: 'Events',
    description: 'Program entry point. Runs once when the program starts.',
    icon: 'Play',
    defaults: {},
    inPalette: false,
  },
  functionEntry: {
    type: 'functionEntry',
    label: 'Function Entry',
    category: 'Events',
    description: 'Entry point for this function graph.',
    icon: 'Waypoints',
    defaults: {},
    inPalette: false,
  },
  branch: {
    type: 'branch',
    label: 'Branch',
    category: 'Flow Control',
    description: 'Choose a path based on a boolean condition.',
    icon: 'GitBranch',
    defaults: {},
    inPalette: true,
  },
  sequence: {
    type: 'sequence',
    label: 'Sequence',
    category: 'Flow Control',
    description: 'Run two execution chains in order.',
    icon: 'ListOrdered',
    defaults: {},
    inPalette: true,
  },
  forLoop: {
    type: 'forLoop',
    label: 'For Loop',
    category: 'Flow Control',
    description: 'Repeat a chain over a range with a positive step.',
    icon: 'Repeat',
    defaults: { step: 1, indexName: 'i' },
    inPalette: true,
  },
  whileLoop: {
    type: 'whileLoop',
    label: 'While Loop',
    category: 'Flow Control',
    description: 'Repeat a chain while a condition is true.',
    icon: 'RefreshCw',
    defaults: {},
    inPalette: true,
  },
  print: {
    type: 'print',
    label: 'Print',
    category: 'Flow Control',
    description: 'Write a value to standard output.',
    icon: 'Terminal',
    defaults: {},
    inPalette: true,
  },
  literal: {
    type: 'literal',
    label: 'Literal',
    category: 'Data',
    description: 'A constant value.',
    icon: 'Type',
    defaults: { valueType: 'int', value: '0' },
    inPalette: true,
  },
  binary: {
    type: 'binary',
    label: 'Operator',
    category: 'Data',
    description: 'Arithmetic, comparison, or logic between two values.',
    icon: 'Calculator',
    defaults: { op: '+' },
    inPalette: true,
  },
  unary: {
    type: 'unary',
    label: 'Unary',
    category: 'Data',
    description: 'Boolean not, or numeric negation.',
    icon: 'FlipHorizontal2',
    defaults: { op: 'not', numType: 'int' },
    inPalette: true,
  },
  math: {
    type: 'math',
    label: 'Math',
    category: 'Data',
    description: 'A numeric function such as abs, min, max or sqrt.',
    icon: 'Sigma',
    defaults: { fn: 'abs', numType: 'int' },
    inPalette: true,
  },
  stringLength: {
    type: 'stringLength',
    label: 'String Length',
    category: 'Data',
    description: 'The number of characters in a string.',
    icon: 'Ruler',
    defaults: {},
    inPalette: true,
  },
  newList: {
    type: 'newList',
    label: 'New List',
    category: 'Data',
    description: 'An empty list of one element type.',
    icon: 'List',
    defaults: { elemType: 'int' },
    inPalette: true,
  },
  listGet: {
    type: 'listGet',
    label: 'List Get',
    category: 'Data',
    description: 'Read one item from a list by index. Index 0 is the first item.',
    icon: 'ListChecks',
    defaults: {},
    inPalette: true,
  },
  listLength: {
    type: 'listLength',
    label: 'List Length',
    category: 'Data',
    description: 'The number of items in a list.',
    icon: 'Ruler',
    defaults: {},
    inPalette: true,
  },
  listPush: {
    type: 'listPush',
    label: 'List Push',
    category: 'Flow Control',
    description: 'Append one item to the end of a list variable.',
    icon: 'ListPlus',
    defaults: { variableId: '' },
    inPalette: true,
  },
  listSet: {
    type: 'listSet',
    label: 'List Set',
    category: 'Flow Control',
    description: 'Replace one item in a list variable by index.',
    icon: 'ListChecks',
    defaults: { variableId: '' },
    inPalette: true,
  },
  forEach: {
    type: 'forEach',
    label: 'For Each',
    category: 'Flow Control',
    description: 'Run a chain once for each item in a list.',
    icon: 'ListOrdered',
    defaults: { itemName: 'item' },
    inPalette: true,
  },
  setVar: {
    type: 'setVar',
    label: 'Set Variable',
    category: 'Variables',
    description: 'Assign a value to a graph-local variable.',
    icon: 'Download',
    defaults: { variableId: '' },
    inPalette: true,
  },
  getVar: {
    type: 'getVar',
    label: 'Get Variable',
    category: 'Variables',
    description: 'Read a graph-local variable.',
    icon: 'Upload',
    defaults: { variableId: '' },
    inPalette: true,
  },
  call: {
    type: 'call',
    label: 'Call Function',
    category: 'Functions',
    description: 'Call another function graph. Value-returning calls are pure nodes.',
    icon: 'FunctionSquare',
    defaults: { functionId: '' },
    inPalette: true,
  },
  return: {
    type: 'return',
    label: 'Return',
    category: 'Functions',
    description: 'Return from the current function with an optional value.',
    icon: 'CornerUpLeft',
    defaults: {},
    inPalette: true,
  },
};

export const PALETTE_GROUPS: Array<{ category: NodeCategory; types: NodeType[] }> = [
  { category: 'Flow Control', types: ['branch', 'sequence', 'forLoop', 'whileLoop', 'forEach', 'listPush', 'listSet', 'print'] },
  { category: 'Data', types: ['literal', 'binary', 'unary', 'math', 'stringLength', 'newList', 'listGet', 'listLength'] },
  { category: 'Variables', types: ['setVar', 'getVar'] },
  { category: 'Functions', types: ['call', 'return'] },
];

export const PALETTE_TYPES: NodeType[] = PALETTE_GROUPS.flatMap((g) => g.types);

export const PIN_COLORS: Record<string, string> = {
  exec: '#e8e9eb',
  int: '#3fa08a',
  float: '#a6c74a',
  bool: '#7a2424',
  string: '#cf54ad',
  'list<int>': '#2f8f7d',
  'list<float>': '#8ba63a',
  'list<bool>': '#9a4a4a',
  'list<string>': '#b04c98',
  any: '#c7ccd4',
};

export const LIST_ELEM_LABELS: Record<PrimitiveType, string> = {
  int: 'Integer',
  float: 'Float',
  bool: 'Boolean',
  string: 'Text',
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
    case 'newList': {
      const elem = (params.elemType as PrimitiveType) || 'int';
      return { inputs: [], outputs: [{ id: 'out', label: 'List', kind: 'data', type: makeListType(elem) }] };
    }
    case 'listGet':
      return {
        inputs: [
          { id: 'list', label: 'List', kind: 'data', type: 'any' },
          { id: 'index', label: 'Index', kind: 'data', type: 'int' },
        ],
        outputs: [{ id: 'out', label: 'Item', kind: 'data', type: 'any' }],
      };
    case 'listLength':
      return {
        inputs: [{ id: 'list', label: 'List', kind: 'data', type: 'any' }],
        outputs: [{ id: 'out', label: 'Length', kind: 'data', type: 'int' }],
      };
    case 'listPush': {
      const v = getVariable(graph, params.variableId);
      const elem = v && isListType(v.type) ? listElem(v.type) : 'any';
      return {
        inputs: [execIn, { id: 'value', label: 'Value', kind: 'data', type: elem }],
        outputs: [execOut],
      };
    }
    case 'listSet': {
      const v = getVariable(graph, params.variableId);
      const elem = v && isListType(v.type) ? listElem(v.type) : 'any';
      return {
        inputs: [
          execIn,
          { id: 'index', label: 'Index', kind: 'data', type: 'int' },
          { id: 'value', label: 'Value', kind: 'data', type: elem },
        ],
        outputs: [execOut],
      };
    }
    case 'forEach': {
      const itemName = typeof params.itemName === 'string' && params.itemName ? params.itemName : 'item';
      return {
        inputs: [execIn, { id: 'list', label: 'List', kind: 'data', type: 'any' }],
        outputs: [
          { id: 'body', label: 'Body', kind: 'exec' },
          { id: 'completed', label: 'Completed', kind: 'exec' },
          { id: 'item', label: itemName, kind: 'data', type: 'any' },
        ],
      };
    }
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
    case 'newList': {
      const elem = (p.elemType as string) || 'int';
      return `New List · ${elem}`;
    }
    case 'listGet':
      return 'List Get';
    case 'listLength':
      return 'List Length';
    case 'listPush': {
      const v = getVariable(graph, p.variableId);
      return v ? `Push ${v.name}` : 'List Push';
    }
    case 'listSet': {
      const v = getVariable(graph, p.variableId);
      return v ? `Set ${v.name}[i]` : 'List Set';
    }
    case 'forEach':
      return 'For Each';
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
    case 'whileLoop':
      return 'flow';
    case 'print':
    case 'setVar':
    case 'return':
    case 'listPush':
    case 'listSet':
      return 'impure';
    case 'getVar':
    case 'literal':
    case 'binary':
    case 'unary':
    case 'math':
    case 'stringLength':
    case 'newList':
    case 'listGet':
    case 'listLength':
      return 'pure';
    case 'forEach':
      return 'flow';
    case 'call': {
      const fn = getFunction(graphs, node.data.params.functionId);
      return fn && fn.returnType !== 'void' ? 'pure' : 'impure';
    }
  }
}
