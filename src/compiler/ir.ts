import type { BinaryOp, MathFn, PinType, DataType } from '../types';

/**
 * Name of the generated helper that renders booleans as `true`/`false` in the
 * languages whose default spelling is `True`/`False` or `1`/`0`. It is reserved:
 * importing a file strips the definition and unwraps calls, so a round-trip
 * regenerates it byte-identically.
 */
export const BOOL_TEXT_FN = '__schematic_bool_text';

export type Expr =
  | { k: 'int'; value: number }
  | { k: 'float'; value: number }
  | { k: 'bool'; value: boolean }
  | { k: 'str'; value: string }
  | { k: 'var'; name: string; type: DataType }
  | { k: 'binary'; op: BinaryOp; left: Expr; right: Expr; type: DataType }
  | { k: 'unary'; op: 'not' | 'neg'; expr: Expr; type: DataType }
  | { k: 'math'; fn: MathFn; args: Expr[]; type: DataType }
  | { k: 'len'; arg: Expr }
  | { k: 'list'; items: Expr[] }
  | { k: 'index'; target: Expr; at: Expr }
  | { k: 'call'; name: string; args: Expr[]; argTypes?: DataType[]; type: DataType };

export type Stmt =
  | { k: 'set'; name: string; value: Expr }
  | { k: 'if'; cond: Expr; then: Stmt[]; else: Stmt[] }
  | { k: 'for'; index: string; first: Expr; last: Expr; step: number; body: Stmt[] }
  | { k: 'while'; cond: Expr; body: Stmt[] }
  | { k: 'print'; value: Expr }
  | { k: 'expr'; value: Expr }
  | { k: 'push'; target: Expr; value: Expr }
  | { k: 'setIndex'; target: Expr; at: Expr; value: Expr }
  | { k: 'foreach'; name: string; iterable: Expr; body: Stmt[] }
  | { k: 'break' }
  | { k: 'continue' }
  | { k: 'return'; value?: Expr };

export interface LocalVar {
  name: string;
  type: DataType;
}

export interface FunctionParamDef {
  name: string;
  type: DataType;
}

export interface CompiledFunc {
  name: string;
  params: FunctionParamDef[];
  locals: LocalVar[];
  returnType: DataType | 'void';
  body: Stmt[];
  isMain: boolean;
}

export interface Program {
  main: CompiledFunc;
  functions: CompiledFunc[];
}

export function typeOf(e: Expr): DataType {
  switch (e.k) {
    case 'int':
      return 'int';
    case 'float':
      return 'float';
    case 'bool':
      return 'bool';
    case 'str':
      return 'string';
    case 'var':
      return e.type;
    case 'binary':
    case 'unary':
    case 'math':
    case 'call':
      return e.type;
    case 'len':
    case 'index':
      return 'int';
    case 'list':
      return 'list';
  }
}

export function defaultValue(type: DataType): Expr {
  switch (type) {
    case 'int':
      return { k: 'int', value: 0 };
    case 'float':
      return { k: 'float', value: 0 };
    case 'bool':
      return { k: 'bool', value: false };
    case 'string':
      return { k: 'str', value: '' };
    case 'list':
      return { k: 'list', items: [] };
  }
}

export function defaultCode(type: DataType): string {
  switch (type) {
    case 'int':
      return '0';
    case 'float':
      return '0.0';
    case 'bool':
      return 'false';
    case 'string':
      return '""';
    case 'list':
      return '[]';
  }
}

export function isNumeric(type: DataType): boolean {
  return type === 'int' || type === 'float';
}

export function canConnect(from: PinType | undefined, to: PinType | undefined): boolean {
  if (!from || !to) return false;
  if (to === 'any' || from === 'any') return true;
  return from === to || (from === 'int' && to === 'float');
}

export interface BuiltExpr {
  expr: Expr | null;
  errors: string[];
}

export function buildBinary(op: BinaryOp, left: Expr, right: Expr): BuiltExpr {
  const lt = typeOf(left);
  const rt = typeOf(right);
  const errors: string[] = [];
  const numeric = (t: DataType) => t === 'int' || t === 'float';

  if (op === '+' && (lt === 'string' || rt === 'string')) {
    return { expr: { k: 'binary', op, left, right, type: 'string' }, errors };
  }

  if (lt === 'list' || rt === 'list') {
    errors.push('Lists cannot be combined with other values. Use List Push or an index instead.');
    return { expr: { k: 'list', items: [] }, errors };
  }

  if (op === '&&' || op === '||') {
    if (lt !== 'bool' || rt !== 'bool') errors.push(`Logical operators need two booleans, got ${lt} and ${rt}.`);
    return { expr: { k: 'binary', op, left, right, type: 'bool' }, errors };
  }

  if (op === '==' || op === '!=') {
    const compatible =
      (numeric(lt) && numeric(rt)) ||
      (lt === 'string' && rt === 'string') ||
      (lt === 'bool' && rt === 'bool');
    if (!compatible) errors.push(`Cannot compare ${lt} with ${rt}.`);
    return { expr: { k: 'binary', op, left, right, type: 'bool' }, errors };
  }

  if (op === '<' || op === '<=' || op === '>' || op === '>=') {
    if (!numeric(lt) || !numeric(rt)) errors.push(`Ordering comparisons need numbers, got ${lt} and ${rt}.`);
    return { expr: { k: 'binary', op, left, right, type: 'bool' }, errors };
  }

  // Arithmetic
  if (op === '%' && (lt !== 'int' || rt !== 'int')) {
    errors.push('The modulo operator only supports integers.');
  } else if (!numeric(lt) || !numeric(rt)) {
    errors.push(`Arithmetic needs numbers, got ${lt} and ${rt}.`);
  }
  const type: DataType = lt === 'float' || rt === 'float' ? 'float' : 'int';
  return { expr: { k: 'binary', op, left, right, type }, errors };
}

export function buildUnary(op: 'not' | 'neg', expr: Expr): BuiltExpr {
  const t = typeOf(expr);
  const errors: string[] = [];
  if (op === 'not') {
    if (t !== 'bool') errors.push(`Not needs a boolean, got ${t}.`);
    return { expr: { k: 'unary', op, expr, type: 'bool' }, errors };
  }
  if (t !== 'int' && t !== 'float') errors.push(`Negate needs a number, got ${t}.`);
  return { expr: { k: 'unary', op, expr, type: t === 'float' ? 'float' : 'int' }, errors };
}

export function buildMath(fn: MathFn, args: Expr[], type: DataType): BuiltExpr {
  const errors: string[] = [];
  const arity = fn === 'min' || fn === 'max' || fn === 'pow' ? 2 : 1;
  if (args.length !== arity) errors.push(`${fn} needs ${arity} argument${arity === 1 ? '' : 's'}.`);
  for (const a of args) {
    if (!isNumeric(typeOf(a))) errors.push(`${fn} needs numeric arguments.`);
  }
  return { expr: { k: 'math', fn, args, type }, errors };
}

export function buildList(items: Expr[]): BuiltExpr {
  const errors: string[] = [];
  for (const item of items) {
    if (typeOf(item) !== 'int') errors.push('Lists hold whole numbers, so every item must be an integer.');
  }
  return { expr: { k: 'list', items }, errors };
}

export function buildIndex(target: Expr, at: Expr): BuiltExpr {
  const errors: string[] = [];
  if (typeOf(target) !== 'list') errors.push('Only a list can be indexed.');
  if (typeOf(at) !== 'int') errors.push('A list index must be an integer.');
  return { expr: { k: 'index', target, at }, errors };
}

export function buildCall(name: string, args: Expr[], type: DataType, argTypes?: DataType[]): BuiltExpr {
  return { expr: { k: 'call', name, args, argTypes, type }, errors: [] };
}

export function walkExpr(e: Expr, visit: (e: Expr) => void): void {
  visit(e);
  switch (e.k) {
    case 'binary':
      walkExpr(e.left, visit);
      walkExpr(e.right, visit);
      break;
    case 'unary':
      walkExpr(e.expr, visit);
      break;
    case 'math':
      e.args.forEach((a) => walkExpr(a, visit));
      break;
    case 'len':
      walkExpr(e.arg, visit);
      break;
    case 'list':
      e.items.forEach((item) => walkExpr(item, visit));
      break;
    case 'index':
      walkExpr(e.target, visit);
      walkExpr(e.at, visit);
      break;
    case 'call':
      e.args.forEach((a) => walkExpr(a, visit));
      break;
    default:
      break;
  }
}

export function walkStmts(stmts: Stmt[], visit: (s: Stmt) => void): void {
  for (const s of stmts) {
    visit(s);
    switch (s.k) {
      case 'if':
        walkStmts(s.then, visit);
        walkStmts(s.else, visit);
        walkExpr(s.cond, () => undefined);
        break;
      case 'for':
        walkStmts(s.body, visit);
        break;
      case 'while':
        walkStmts(s.body, visit);
        break;
      case 'foreach':
        walkStmts(s.body, visit);
        break;
      default:
        break;
    }
  }
}

export function exprReads(e: Expr, names: Set<string>): void {
  walkExpr(e, (x) => {
    if (x.k === 'var') names.add(x.name);
  });
}

export function stmtReads(stmts: Stmt[], names: Set<string>): void {
  walkStmts(stmts, (s) => {
    switch (s.k) {
      case 'set':
        exprReads(s.value, names);
        break;
      case 'if':
        exprReads(s.cond, names);
        break;
      case 'for':
        exprReads(s.first, names);
        exprReads(s.last, names);
        break;
      case 'while':
        exprReads(s.cond, names);
        break;
      case 'foreach':
        exprReads(s.iterable, names);
        break;
      case 'push':
      case 'setIndex':
        exprReads(s.target, names);
        if (s.k === 'setIndex') exprReads(s.at, names);
        exprReads(s.value, names);
        break;
      case 'print':
      case 'expr':
        exprReads(s.value, names);
        break;
      case 'return':
        if (s.value) exprReads(s.value, names);
        break;
    }
  });
}
