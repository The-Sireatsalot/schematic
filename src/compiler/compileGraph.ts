import type {
  CompileOutput,
  DataType,
  Diagnostic,
  GraphDoc,
  GraphEdge,
  GraphNode,
  LanguageId,
  PrimitiveType,
  Project,
} from '../types';
import { PRIMITIVE_TYPES, isListType, listElem, makeListType } from '../types';
import { RESERVED_WORDS, validIdentifier } from '../util';
import { getFunction, getNodePins, getVariable, mathArity, connectionAllowed } from '../nodes';
import {
  buildBinary,
  buildCall,
  buildMath,
  buildUnary,
  defaultCode,
  defaultValue,
  type CompiledFunc,
  type Expr,
  type LocalVar,
  type Program,
  type Stmt,
  typeOf,
} from './ir';
import { getEmitter } from './emitters';

interface Ctx {
  graph: GraphDoc;
  graphs: GraphDoc[];
  diagnostics: Diagnostic[];
  exprStack: Set<string>;
  loopStack: Array<{ nodeId: string; indexName: string; elem?: PrimitiveType; listName?: string }>;
  execStack: Set<string>;
  addDiag: (message: string, nodeId?: string, severity?: 'error' | 'warning') => void;
}

const edgeKey = (nodeId: string, handle: string | null | undefined) => `${nodeId}::${handle || 'out'}`;

function indexEdges(graph: GraphDoc) {
  const out = new Map<string, GraphEdge>();
  const inData = new Map<string, GraphEdge>();
  for (const e of graph.edges) {
    // Kind is stored on the edge.
    const kind = e.data?.kind;
    if (kind === 'exec') {
      if (!out.has(edgeKey(e.source, e.sourceHandle))) out.set(edgeKey(e.source, e.sourceHandle), e);
    } else {
      if (!inData.has(edgeKey(e.target, e.targetHandle))) inData.set(edgeKey(e.target, e.targetHandle), e);
      if (!out.has(edgeKey(e.source, e.sourceHandle))) out.set(edgeKey(e.source, e.sourceHandle), e);
    }
  }
  return { out, inData };
}

function validateGraph(graph: GraphDoc, graphs: GraphDoc[], addDiag: (m: string, n?: string, s?: 'error' | 'warning') => void) {
  const names = new Map<string, string>();
  if (graph.kind === 'main') {
    if (graph.params.length) addDiag('The Main graph cannot declare parameters.');
    if (graph.returnType !== 'void') addDiag('The Main graph cannot return a value.');
  }
  for (const v of graph.variables) {
    if (!validIdentifier(v.name)) addDiag(`Variable name "${v.name}" is not a valid identifier.`);
    if (RESERVED_WORDS.has(v.name)) addDiag(`Variable name "${v.name}" is reserved by a target language.`);
    if (names.has(v.name)) addDiag(`Duplicate variable name "${v.name}".`);
    names.set(v.name, v.id);
  }
  for (const p of graph.params) {
    if (!validIdentifier(p.name)) addDiag(`Parameter name "${p.name}" is not a valid identifier.`);
    if (RESERVED_WORDS.has(p.name)) addDiag(`Parameter name "${p.name}" is reserved by a target language.`);
    if (names.has(p.name)) addDiag(`Parameter "${p.name}" collides with another variable or parameter.`);
    if (isListType(p.type)) addDiag('List parameters are not supported. Use a list variable inside the function.');
    names.set(p.name, p.id);
  }
  if (graph.returnType !== 'void' && isListType(graph.returnType)) {
    addDiag('List return values are not supported. Return one item or a length.');
  }
  const entries = graph.nodes.filter((n) => n.type === 'onStart' || n.type === 'functionEntry');
  if (entries.length !== 1) addDiag(`Graph "${graph.name}" needs exactly one entry node (found ${entries.length}).`);
  if (graph.kind === 'main' && entries.some((n) => n.type === 'functionEntry')) {
    addDiag('A function entry cannot be used in the Main graph.');
  }
  if (graph.kind === 'function' && entries.some((n) => n.type === 'onStart')) {
    addDiag('On Start can only be used in the Main graph.');
  }
  for (const n of graph.nodes) {
    if (n.type === 'return' && graph.kind === 'main') {
      addDiag('The Main graph cannot contain a Return node.', n.id);
    }
    if (n.type === 'functionEntry' && graph.kind === 'main') {
      addDiag('Function Entry belongs to function graphs.', n.id);
    }
    if ((n.type === 'setVar' || n.type === 'getVar') && !getVariable(graph, n.data.params.variableId)) {
      addDiag('Choose a variable for this node.', n.id);
    }
    if (n.type === 'call') {
      const fn = getFunction(graphs, n.data.params.functionId);
      if (!fn) addDiag('Choose a function for this node.', n.id);
    }
    if (n.type === 'newList') {
      const elem = n.data.params.elemType;
      if (!PRIMITIVE_TYPES.includes(elem as PrimitiveType)) addDiag('New List needs an element type.', n.id);
    }
    if (n.type === 'listPush' || n.type === 'listSet') {
      const v = getVariable(graph, n.data.params.variableId);
      if (!v) addDiag('Choose a list variable for this node.', n.id);
      else if (!isListType(v.type)) addDiag('This node needs a list variable.', n.id);
    }
    if (n.type === 'forEach') {
      const itemName = String(n.data.params.itemName ?? 'item');
      if (!validIdentifier(itemName) || RESERVED_WORDS.has(itemName)) {
        addDiag(`Loop item "${itemName}" is not a usable identifier.`, n.id);
      }
      if (names.has(itemName)) addDiag(`Loop item "${itemName}" collides with a variable or parameter.`, n.id);
    }
    if (n.type === 'forLoop') {
      const index = String(n.data.params.indexName ?? '');
      if (!validIdentifier(index) || RESERVED_WORDS.has(index)) {
        addDiag(`Loop index "${index}" is not a usable identifier.`, n.id);
      }
      if (names.has(index)) {
        addDiag(`Loop index "${index}" collides with a variable or parameter.`, n.id);
      }
      const step = Number(n.data.params.step);
      if (!Number.isInteger(step) || step <= 0) {
        addDiag('For Loop step must be a positive whole number.', n.id);
      }
    }
    if (n.type === 'binary') {
      const op = n.data.params.op;
      if (typeof op !== 'string') addDiag('Choose an operator.', n.id);
    }
  }
  // Function names / identifiers are checked by the project compiler.
}

export function compileProgram(project: Project): { program: Program; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  let diagCounter = 0;
  const addDiagFor = (graphId: string) => (message: string, nodeId?: string, severity: 'error' | 'warning' = 'error') => {
    diagnostics.push({
      id: `d${diagCounter++}`,
      graphId,
      nodeId,
      message,
      severity,
    });
  };

  const functionNames = new Set<string>();
  for (const graph of project.graphs) {
    if (graph.kind === 'function') {
      if (!validIdentifier(graph.name)) addDiagFor(graph.id)(`Function name "${graph.name}" is not a valid identifier.`);
      if (RESERVED_WORDS.has(graph.name) || graph.name === 'main') {
        addDiagFor(graph.id)(`Function name "${graph.name}" is reserved by a target language.`);
      }
      if (functionNames.has(graph.name)) addDiagFor(graph.id)(`Duplicate function name "${graph.name}".`);
      functionNames.add(graph.name);
      const seen = new Set<string>();
      for (const p of graph.params) {
        if (seen.has(p.name)) addDiagFor(graph.id)(`Duplicate parameter name "${p.name}".`);
        seen.add(p.name);
      }
    }
    validateGraph(graph, project.graphs, addDiagFor(graph.id));
    // Validate connections.
    const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
    const execTargets = new Set<string>();
    for (const e of graph.edges) {
      const s = nodeMap.get(e.source);
      const t = nodeMap.get(e.target);
      if (!s || !t) {
        addDiagFor(graph.id)('A wire references a missing node.');
        continue;
      }
      if (!connectionAllowed(s, e.sourceHandle, t, e.targetHandle, graph, project.graphs)) {
        addDiagFor(graph.id)(`Incompatible wire from ${s.type} to ${t.type}.`, t.id);
      }
      if (e.data?.kind === 'exec') {
        const key = edgeKey(t.id, e.targetHandle);
        if (execTargets.has(key)) {
          addDiagFor(graph.id)('An execution input has more than one incoming wire.', t.id, 'warning');
        }
        execTargets.add(key);
      }
    }
  }

  const mainGraph = project.graphs.find((g) => g.kind === 'main');
  const functions: CompiledFunc[] = [];
  let main: CompiledFunc = {
    name: 'main',
    params: [],
    locals: [],
    returnType: 'void',
    body: [],
    isMain: true,
  };

  for (const graph of project.graphs) {
    if (graph.kind === 'function') {
      functions.push(compileGraphFunction(graph, project.graphs, addDiagFor(graph.id)));
    }
  }
  if (mainGraph) {
    main = compileGraphFunction(mainGraph, project.graphs, addDiagFor(mainGraph.id), true);
  } else {
    diagnostics.push({
      id: `d${diagCounter++}`,
      graphId: '',
      message: 'The project has no Main graph.',
      severity: 'error',
    });
  }

  return { program: { main, functions }, diagnostics };
}

export function compileProject(project: Project, language: LanguageId): CompileOutput {
  const { program, diagnostics } = compileProgram(project);
  const emitter = getEmitter(language);
  let code = '';
  try {
    code = emitter.emitProgram(program);
  } catch (err) {
    diagnostics.push({
      id: `d${diagnostics.length}`,
      graphId: '',
      message: `Code generation failed: ${err instanceof Error ? err.message : String(err)}`,
      severity: 'error',
    });
    code = `// Code generation failed. Check the Problems panel.`;
  }
  return { code, diagnostics };
}

function compileGraphFunction(
  graph: GraphDoc,
  graphs: GraphDoc[],
  addDiag: (message: string, nodeId?: string, severity?: 'error' | 'warning') => void,
  forceMain = false
): CompiledFunc {
  const { out, inData } = indexEdges(graph);
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const isMain = forceMain || graph.kind === 'main';
  const locals: LocalVar[] = graph.variables.map((v) => ({ name: v.name, type: v.type }));
  const ctx: Ctx = {
    graph,
    graphs,
    diagnostics: [],
    exprStack: new Set(),
    loopStack: [],
    execStack: new Set(),
    addDiag,
  };

  const findIncoming = (nodeId: string, handle: string): GraphEdge | undefined => inData.get(edgeKey(nodeId, handle));

  const fallback = (expected: DataType | 'any' | null): Expr => {
    if (!expected || expected === 'any') return { k: 'int', value: 0 };
    return defaultValue(expected);
  };

  const compileSource = (nodeId: string, handle: string, expected: DataType | 'any' | null): Expr => {
    const node = nodeMap.get(nodeId);
    if (!node) {
      addDiag('A wire points to a missing node.');
      return fallback(expected);
    }
    const key = `${nodeId}:${handle}`;
    if (ctx.exprStack.has(key)) {
      addDiag('Data cycle detected.', nodeId);
      return fallback(expected);
    }
    ctx.exprStack.add(key);
    try {
      return compileNodeExpr(node, handle, expected);
    } finally {
      ctx.exprStack.delete(key);
    }
  };

  const inputExpr = (node: GraphNode, handle: string, expected: DataType | 'any' | null): Expr => {
    const edge = findIncoming(node.id, handle);
    if (!edge) {
      const pin = getNodePins(node, graph, graphs).inputs.find((p) => p.id === handle);
      addDiag(`Connect a value to "${pin?.label || handle}".`, node.id);
      return fallback(expected);
    }
    return compileSource(edge.source, edge.sourceHandle, expected);
  };

  const compileNodeExpr = (node: GraphNode, handle: string, expected: DataType | 'any' | null): Expr => {
    const p = node.data.params;
    switch (node.type) {
      case 'literal': {
        const t = (p.valueType as DataType) || 'int';
        const raw = String(p.value ?? '');
        if (t === 'int') {
          const n = Number.parseInt(raw, 10);
          if (Number.isNaN(n)) {
            addDiag('Integer literal is not a number.', node.id);
            return { k: 'int', value: 0 };
          }
          return { k: 'int', value: n };
        }
        if (t === 'float') {
          const n = Number.parseFloat(raw);
          if (Number.isNaN(n)) {
            addDiag('Float literal is not a number.', node.id);
            return { k: 'float', value: 0 };
          }
          return { k: 'float', value: n };
        }
        if (t === 'bool') return { k: 'bool', value: raw === 'true' };
        return { k: 'str', value: raw };
      }
      case 'getVar': {
        const v = getVariable(graph, p.variableId);
        if (!v) {
          addDiag('This Get node has no variable.', node.id);
          return fallback(expected);
        }
        return { k: 'var', name: v.name, type: v.type };
      }
      case 'binary': {
        const op = p.op;
        if (typeof op !== 'string') {
          addDiag('Choose an operator.', node.id);
          return fallback(expected);
        }
        const a = inputExpr(node, 'a', 'any');
        const b = inputExpr(node, 'b', 'any');
        const built = buildBinary(op as never, a, b);
        built.errors.forEach((m) => addDiag(m, node.id));
        return built.expr ?? fallback(expected);
      }
      case 'unary': {
        const op = p.op === 'neg' ? 'neg' : 'not';
        const a = inputExpr(node, 'a', op === 'not' ? 'bool' : 'any');
        const built = buildUnary(op, a);
        built.errors.forEach((m) => addDiag(m, node.id));
        return built.expr ?? fallback(expected);
      }
      case 'math': {
        const fn = (p.fn as never) || 'abs';
        const numType: DataType = p.numType === 'float' ? 'float' : 'int';
        const args = [inputExpr(node, 'a', numType)];
        if (mathArity(fn) === 2) args.push(inputExpr(node, 'b', numType));
        const built = buildMath(fn, args, numType);
        built.errors.forEach((m) => addDiag(m, node.id));
        return built.expr ?? fallback(expected);
      }
      case 'stringLength': {
        const value = inputExpr(node, 'value', 'string');
        if (typeOf(value) !== 'string') {
          addDiag('String Length needs a string input.', node.id);
          return { k: 'len', arg: { k: 'str', value: '' } };
        }
        return { k: 'len', arg: value };
      }
      case 'newList': {
        const elem = (p.elemType as PrimitiveType) || 'int';
        return { k: 'listEmpty', elem, type: makeListType(elem) };
      }
      case 'listGet': {
        const list = inputExpr(node, 'list', 'any');
        const index = inputExpr(node, 'index', 'int');
        const listType = typeOf(list);
        if (!isListType(listType)) {
          addDiag('List Get needs a list input.', node.id);
          return { k: 'int', value: 0 };
        }
        if (typeOf(index) !== 'int') addDiag('List Get index must be a whole number.', node.id);
        return { k: 'listGet', list, index, type: listElem(listType) };
      }
      case 'listLength': {
        const list = inputExpr(node, 'list', 'any');
        if (!isListType(typeOf(list))) {
          addDiag('List Length needs a list input.', node.id);
          return { k: 'int', value: 0 };
        }
        return { k: 'listLen', list };
      }
      case 'forEach': {
        const itemName = String(p.itemName || 'item');
        const active = ctx.loopStack.some((l) => l.nodeId === node.id && l.elem);
        if (!active) {
          addDiag(`Loop item "${itemName}" can only be used inside its loop body.`, node.id);
          return fallback(expected);
        }
        const elem = ctx.loopStack.find((l) => l.nodeId === node.id)?.elem ?? 'int';
        return { k: 'var', name: itemName, type: elem };
      }
      case 'call': {
        const target = getFunction(graphs, p.functionId);
        if (!target) {
          addDiag('This Call node has no function.', node.id);
          return fallback(expected);
        }
        if (target.returnType === 'void') {
          addDiag('A void function cannot be used as a value. Use its exec call instead.', node.id);
          return fallback(expected);
        }
        const args = target.params.map((param) => inputExpr(node, `p:${param.id}`, param.type));
        return buildCall(target.name, args, target.returnType as DataType, target.params.map((p) => p.type)).expr ?? fallback(expected);
      }
      case 'functionEntry': {
        if (!handle.startsWith('p:')) {
          addDiag('Function Entry values are read through their parameter pins.', node.id);
          return fallback(expected);
        }
        const paramId = handle.slice(2);
        const param = graph.params.find((x) => x.id === paramId);
        if (!param) {
          addDiag('A wire points to a missing parameter.', node.id);
          return fallback(expected);
        }
        return { k: 'var', name: param.name, type: param.type };
      }
      case 'forLoop': {
        const indexName = String(p.indexName || 'i');
        const active = ctx.loopStack.some((l) => l.nodeId === node.id);
        if (!active) {
          addDiag(`Loop index "${indexName}" can only be used inside its loop body.`, node.id);
        }
        return { k: 'var', name: indexName, type: 'int' };
      }
      default:
        addDiag(`Node type ${node.type} does not produce a value.`, node.id);
        return fallback(expected);
    }
  };

  const compileFromPin = (nodeId: string, handle: string, depth = 0): Stmt[] => {
    if (depth > 200) {
      addDiag('Execution chain is too deep or cyclic.', nodeId);
      return [];
    }
    const edge = out.get(edgeKey(nodeId, handle));
    if (!edge) return [];
    const target = nodeMap.get(edge.target);
    if (!target) {
      addDiag('An execution wire points to a missing node.', nodeId);
      return [];
    }
    const execKey = `${target.id}@${edge.targetHandle}`;
    if (ctx.execStack.has(execKey)) {
      addDiag('Execution cycle detected.', target.id);
      return [];
    }
    ctx.execStack.add(execKey);
    try {
      return compileExecNode(target, depth + 1);
    } finally {
      ctx.execStack.delete(execKey);
    }
  };

  const compileExecNode = (node: GraphNode, depth: number): Stmt[] => {
    const p = node.data.params;
    switch (node.type) {
      case 'branch': {
        const cond = inputExpr(node, 'cond', 'bool');
        if (typeOf(cond) !== 'bool') addDiag('Branch condition must be a boolean.', node.id);
        const then = compileFromPin(node.id, 'true', depth);
        const otherwise = compileFromPin(node.id, 'false', depth);
        const after = compileFromPin(node.id, 'after', depth);
        return [{ k: 'if', cond, then, else: otherwise }, ...after];
      }
      case 'sequence': {
        return [...compileFromPin(node.id, 'then1', depth), ...compileFromPin(node.id, 'then2', depth)];
      }
      case 'forLoop': {
        const step = Math.trunc(Number(p.step));
        if (!Number.isFinite(step) || step <= 0) addDiag('For Loop step must be a positive whole number.', node.id);
        const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
        const indexName = String(p.indexName || 'i');
        if (!validIdentifier(indexName)) addDiag('For Loop index name is invalid.', node.id);
        const first = inputExpr(node, 'first', 'int');
        const last = inputExpr(node, 'last', 'int');
        if (typeOf(first) !== 'int' || typeOf(last) !== 'int') {
          addDiag('For Loop bounds must be integers.', node.id);
        }
        if (ctx.loopStack.some((l) => l.indexName === indexName)) {
          addDiag(`Loop index "${indexName}" is already used by an enclosing loop.`, node.id);
        }
        const localsAndParams = new Set([...graph.variables.map((v) => v.name), ...graph.params.map((x) => x.name)]);
        if (localsAndParams.has(indexName)) {
          addDiag(`Loop index "${indexName}" collides with a variable or parameter.`, node.id);
        }
        ctx.loopStack.push({ nodeId: node.id, indexName });
        const body = compileFromPin(node.id, 'body', depth);
        ctx.loopStack.pop();
        const completed = compileFromPin(node.id, 'completed', depth);
        return [{ k: 'for', index: indexName, first, last, step: safeStep, body }, ...completed];
      }
      case 'whileLoop': {
        const cond = inputExpr(node, 'cond', 'bool');
        if (typeOf(cond) !== 'bool') addDiag('While condition must be a boolean.', node.id);
        const body = compileFromPin(node.id, 'body', depth);
        const completed = compileFromPin(node.id, 'completed', depth);
        return [{ k: 'while', cond, body }, ...completed];
      }
      case 'print': {
        const value = inputExpr(node, 'value', 'any');
        if (isListType(typeOf(value))) {
          addDiag('Print works on one value, not a whole list. Print an item or the list length.', node.id);
        }
        return [{ k: 'print', value }, ...compileFromPin(node.id, 'out', depth)];
      }
      case 'setVar': {
        const v = getVariable(graph, p.variableId);
        if (!v) {
          addDiag('This Set node has no variable.', node.id);
          return [...compileFromPin(node.id, 'out', depth)];
        }
        const value = inputExpr(node, 'value', v.type);
        const from = typeOf(value);
        if (from !== v.type && !(from === 'int' && v.type === 'float')) {
          addDiag(`Cannot assign ${from} to ${v.type} variable "${v.name}".`, node.id);
        }
        if (isListType(v.type) && isListType(from) && value.k !== 'listEmpty') {
          addDiag('Copying a whole list is not supported. Push items into the target list instead.', node.id);
        }
        if (isListType(v.type) && ctx.loopStack.some((l) => l.listName === v.name)) {
          addDiag(`Cannot replace list "${v.name}" inside its own For Each loop.`, node.id);
        }
        return [{ k: 'set', name: v.name, value }, ...compileFromPin(node.id, 'out', depth)];
      }
      case 'listPush': {
        const v = getVariable(graph, p.variableId);
        if (!v || !isListType(v.type)) {
          addDiag('List Push needs a list variable.', node.id);
          return [...compileFromPin(node.id, 'out', depth)];
        }
        const elem = listElem(v.type);
        const value = inputExpr(node, 'value', elem);
        const from = typeOf(value);
        if (from !== elem && !(from === 'int' && elem === 'float')) {
          addDiag(`List Push needs ${elem}, got ${from}.`, node.id);
        }
        if (ctx.loopStack.some((l) => l.listName === v.name)) {
          addDiag(`Cannot add to list "${v.name}" inside its own For Each loop.`, node.id);
          return [...compileFromPin(node.id, 'out', depth)];
        }
        return [
          { k: 'listPush', name: v.name, elem, value },
          ...compileFromPin(node.id, 'out', depth),
        ];
      }
      case 'listSet': {
        const v = getVariable(graph, p.variableId);
        if (!v || !isListType(v.type)) {
          addDiag('List Set needs a list variable.', node.id);
          return [...compileFromPin(node.id, 'out', depth)];
        }
        const elem = listElem(v.type);
        const index = inputExpr(node, 'index', 'int');
        const value = inputExpr(node, 'value', elem);
        if (typeOf(index) !== 'int') addDiag('List Set index must be a whole number.', node.id);
        const from = typeOf(value);
        if (from !== elem && !(from === 'int' && elem === 'float')) {
          addDiag(`List Set needs ${elem}, got ${from}.`, node.id);
        }
        if (ctx.loopStack.some((l) => l.listName === v.name)) {
          addDiag(`Cannot change list "${v.name}" inside its own For Each loop.`, node.id);
          return [...compileFromPin(node.id, 'out', depth)];
        }
        return [
          { k: 'listSet', name: v.name, elem, index, value },
          ...compileFromPin(node.id, 'out', depth),
        ];
      }
      case 'forEach': {
        const list = inputExpr(node, 'list', 'any');
        const listType = typeOf(list);
        if (!isListType(listType)) {
          addDiag('For Each needs a list input.', node.id);
          return [...compileFromPin(node.id, 'completed', depth)];
        }
        if (list.k !== 'var') {
          addDiag('Connect a list variable to For Each.', node.id);
          return [...compileFromPin(node.id, 'completed', depth)];
        }
        const itemName = String(p.itemName || 'item');
        if (!validIdentifier(itemName)) addDiag('For Each item name is invalid.', node.id);
        const elem = listElem(listType);
        const localsAndParams = new Set([...graph.variables.map((v) => v.name), ...graph.params.map((x) => x.name)]);
        if (localsAndParams.has(itemName)) {
          addDiag(`Loop item "${itemName}" collides with a variable or parameter.`, node.id);
        }
        if (ctx.loopStack.some((l) => l.indexName === itemName)) {
          addDiag(`Loop item "${itemName}" is already used by an enclosing loop.`, node.id);
        }
        ctx.loopStack.push({ nodeId: node.id, indexName: itemName, elem, listName: list.name });
        const body = compileFromPin(node.id, 'body', depth);
        ctx.loopStack.pop();
        const completed = compileFromPin(node.id, 'completed', depth);
        return [{ k: 'forEach', name: list.name, item: itemName, elem, body }, ...completed];
      }
      case 'call': {
        const target = getFunction(graphs, p.functionId);
        if (!target) {
          addDiag('This Call node has no function.', node.id);
          return [...compileFromPin(node.id, 'out', depth)];
        }
        if (target.returnType !== 'void') {
          addDiag('A value-returning function is called through its pure node, not an exec chain.', node.id);
          return [...compileFromPin(node.id, 'out', depth)];
        }
        const args = target.params.map((param) => inputExpr(node, `p:${param.id}`, param.type));
        return [
          {
            k: 'expr',
            value: {
              k: 'call',
              name: target.name,
              args,
              argTypes: target.params.map((p) => p.type),
              type: 'int',
            },
          },
          ...compileFromPin(node.id, 'out', depth),
        ];
      }
      case 'return': {
        if (isMain) {
          addDiag('The Main graph cannot return a value.', node.id);
          return [];
        }
        if (graph.returnType === 'void') return [{ k: 'return' }];
        const value = inputExpr(node, 'value', graph.returnType);
        return [{ k: 'return', value }];
      }
      case 'onStart':
      case 'functionEntry': {
        addDiag('Entry nodes cannot be reached by a wire.', node.id);
        return [];
      }
      default:
        return [];
    }
  };

  const entry = graph.nodes.find((n) => (isMain ? n.type === 'onStart' : n.type === 'functionEntry'));
  const body = entry ? compileFromPin(entry.id, 'out') : [];
  if (!entry) addDiag('Missing entry node.');

  // unreachable exec nodes warning
  const reachable = new Set<string>();
  const visitNode = (id: string) => {
    if (reachable.has(id)) return;
    reachable.add(id);
    const n = nodeMap.get(id);
    if (!n) return;
    // follow all outgoing exec edges
    for (const e of graph.edges) {
      if (e.source === id && e.data?.kind === 'exec') visitNode(e.target);
    }
    // follow data sources
    for (const e of graph.edges) {
      if (e.target === id && e.data?.kind === 'data') visitNode(e.source);
    }
  };
  if (entry) visitNode(entry.id);
  for (const n of graph.nodes) {
    if (n.type === 'onStart' || n.type === 'functionEntry') continue;
    if (!reachable.has(n.id)) {
      addDiag('This node is not connected to the entry chain.', n.id, 'warning');
    }
  }

  return {
    name: isMain ? 'main' : graph.name,
    params: isMain ? [] : graph.params.map((x) => ({ name: x.name, type: x.type })),
    locals,
    returnType: isMain ? 'void' : graph.returnType,
    body,
    isMain,
  };
}
