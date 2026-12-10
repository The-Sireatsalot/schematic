import type { DataType, GraphDoc, GraphEdge, GraphNode, LanguageId, ListType, PrimitiveType, ValueType } from '../types';
import { isListType, listElem, makeListType } from '../types';
import type { CompiledFunc, Expr, LocalVar, Program, Stmt } from './ir';
import { buildBinary, buildCall, buildMath, buildUnary, defaultValue, typeOf } from './ir';
import type { RawExpr, RawFunc, RawStmt, RawType, SourceIssue } from './exprParser';

type ResolvedFn = { name: string; params: FunctionParamDef[]; ret: ValueType; isMain: boolean };
type SigMap = Map<string, ResolvedFn>;
import { parseSource } from './parseSource';
import { getNodePins, mathArity } from '../nodes';
import type { FunctionParamDef } from './ir';

const NUMERIC_CASTS = new Set(['int', 'float', 'number']);
const MODULE_OBJECTS = new Set(['Math', 'math', 'std', 'StrictMath', 'String', 'fmt', 'Convert', 'System']);

type CallInfo = { kind: 'math'; fn: 'abs' | 'min' | 'max' | 'floor' | 'ceil' | 'round' | 'sqrt' | 'pow'; args: RawExpr[]; outer: RawType | null };
type ConvertInfo = { target: RawType | 'string'; arg: RawExpr };

function isTypeNumeric(t: RawType): boolean {
  return t === 'int' || t === 'float' || t === 'number';
}

function exprName(e: RawExpr): string {
  if (e.k === 'id') return e.name;
  if (e.k === 'member') return e.name;
  return '';
}

function memberObjectName(e: RawExpr): string | null {
  if (e.k === 'id') return e.name;
  if (e.k === 'member') return memberObjectName(e.object);
  return null;
}

function isModuleObject(e: RawExpr): boolean {
  const n = memberObjectName(e);
  return n !== null && MODULE_OBJECTS.has(n);
}

function calleeModule(callee: { k: 'name'; name: string } | { k: 'member'; object: RawExpr; name: string }): string | null {
  if (callee.k !== 'member') return null;
  return isModuleObject(callee.object) ? memberObjectName(callee.object) : null;
}

function isMemberCall(e: RawExpr, moduleName: string, method: string): boolean {
  return (
    e.k === 'call' &&
    e.callee.k === 'member' &&
    memberObjectName(e.callee.object) === moduleName &&
    e.callee.name === method
  );
}

function conversionOf(raw: RawExpr): ConvertInfo | null {
  if (raw.k === 'cast') {
    if (raw.target === 'string') return { target: 'string', arg: raw.expr };
    if (isTypeNumeric(raw.target)) return { target: raw.target, arg: raw.expr };
    return null;
  }
  if (raw.k !== 'call') return null;
  let cname = '';
  let module: string | null = null;
  let args: RawExpr[] = [];
  if (raw.callee.k === 'name') {
    cname = raw.callee.name;
    args = raw.args;
  } else {
    cname = raw.callee.name;
    module = calleeModule(raw.callee);
    if (module) args = raw.args;
    else {
      args = [raw.callee.object, ...raw.args];
      module = null;
    }
  }
  const lower = cname.toLowerCase();
  if (module !== null) {
    if (module === 'std' && cname === 'to_string' && args[0]) return { target: 'string', arg: args[0] };
    if (module === 'std' && cname === 'string' && args[0]) return { target: 'string', arg: args[0] };
    if (module === 'String' && cname === 'from' && args[0]) return { target: 'string', arg: args[0] };
    if (module === 'Math' && cname === 'trunc' && args[0]) return { target: 'int', arg: args[0] };
    return null;
  }
  if (!args.length) return null;
  if (cname === 'to_string' || cname === 'ToString' || lower === 'tostring') return { target: 'string', arg: args[0] };
  if (cname === 'toString') return { target: 'string', arg: args[0] };
  if (lower === 'str' || lower === 'string') return { target: 'string', arg: args[0] };
  if (lower === 'toint' || lower === 'toint32' || lower === 'toint64') return { target: 'int', arg: args[0] };
  if (lower === 'todouble' || lower === 'tofloat') return { target: 'float', arg: args[0] };
  if (lower === 'int' || lower === 'int32' || lower === 'int64') return { target: 'int', arg: args[0] };
  if (lower === 'float' || lower === 'double' || lower === 'float64' || lower === 'float32' || lower === 'number') {
    return { target: 'float', arg: args[0] };
  }
  if (lower === 'bool' || lower === 'boolean') return null;
  return null;
}

function mathCallOf(raw: RawExpr): CallInfo | null {
  let outer: RawType | null = null;
  let cur = raw;
  // Peel numeric conversions so (int)math.floor(...) and int(math.floor(...)) find the math call.
  for (let depth = 0; depth < 8; depth++) {
    const conv = conversionOf(cur);
    if (!conv || conv.target === 'string') break;
    outer = conv.target;
    cur = conv.arg;
  }
  if (cur.k !== 'call') return null;
  let fnName = '';
  let args: RawExpr[] = [];
  if (cur.callee.k === 'name') {
    fnName = cur.callee.name;
    args = cur.args;
  } else {
    const module = calleeModule(cur.callee);
    if (module) {
      fnName = cur.callee.name;
      args = cur.args;
    } else {
      fnName = cur.callee.name;
      args = [cur.callee.object, ...cur.args];
    }
  }
  const lower = fnName.toLowerCase();
  let fn: CallInfo['fn'] | null = null;
  if (lower === 'abs' || lower === 'fabs') fn = 'abs';
  else if (lower === 'min') fn = 'min';
  else if (lower === 'max') fn = 'max';
  else if (lower === 'floor' || lower === 'floortodouble') fn = 'floor';
  else if (lower === 'ceil' || lower === 'ceiling' || lower === 'ceiltodouble') fn = 'ceil';
  else if (lower === 'round' || lower === 'roundtodouble') fn = 'round';
  else if (lower === 'sqrt') fn = 'sqrt';
  else if (lower === 'pow' || lower === 'powf') fn = 'pow';
  if (!fn) return null;
  return { kind: 'math', fn, args, outer };
}

function rawMemberLength(raw: RawExpr): RawExpr | null {
  if (raw.k === 'member' && ['length', 'Length', 'len', 'count', 'Count', 'size'].includes(raw.name)) return raw.object;
  if (raw.k === 'call') {
    if (raw.callee.k === 'name' && raw.callee.name === 'len' && raw.args.length === 1) return raw.args[0];
    if (
      raw.callee.k === 'member' &&
      ['length', 'len', 'size', 'Length', 'count'].includes(raw.callee.name) &&
      raw.args.length === 0
    ) {
      return raw.callee.object;
    }
  }
  return null;
}

function formatCallArgs(raw: RawExpr): { template: string; values: RawExpr[] } | null {
  if (raw.k !== 'call') return null;
  if (raw.callee.k === 'name' && raw.callee.name === 'format!' && raw.args.length >= 1) {
    const first = raw.args[0];
    if (first.k === 'str') return { template: first.value, values: raw.args.slice(1) };
    return null;
  }
  if (
    raw.callee.k === 'member' &&
    raw.callee.name === 'Sprintf' &&
    memberObjectName(raw.callee.object) === 'fmt' &&
    raw.args.length >= 1
  ) {
    const first = raw.args[0];
    if (first.k === 'str') return { template: first.value, values: raw.args.slice(1) };
  }
  return null;
}

function typeFromRawValue(raw: RawExpr, env: Map<string, DataType>, signatures: SigMap): RawType {
  if (raw.k === 'call' && raw.callee.k === 'member' && raw.callee.name === 'new' && memberObjectName(raw.callee.object) === 'String') return 'string';
  const conv = conversionOf(raw);
  if (conv) return conv.target;
  const math = mathCallOf(raw);
  if (math) {
    if (math.outer) return math.outer;
    if (math.args.some((a) => typeFromRawValue(a, env, signatures) === 'float')) return 'float';
    return 'int';
  }
  switch (raw.k) {
    case 'num':
      return raw.isFloat ? 'float' : 'int';
    case 'str':
      return 'string';
    case 'bool':
      return 'bool';
    case 'id':
      return env.get(raw.name) ?? 'unknown';
    case 'binary': {
      if (raw.op === '&&' || raw.op === '||' || raw.op === '==' || raw.op === '!=' || raw.op === '<' || raw.op === '<=' || raw.op === '>' || raw.op === '>=') return 'bool';
      if (raw.op === '//') return 'int';
      if (raw.op === '+' && (typeFromRawValue(raw.left, env, signatures) === 'string' || typeFromRawValue(raw.right, env, signatures) === 'string')) return 'string';
      const lt = typeFromRawValue(raw.left, env, signatures);
      const rt = typeFromRawValue(raw.right, env, signatures);
      return lt === 'float' || rt === 'float' ? 'float' : 'int';
    }
    case 'unary':
      return raw.op === 'not' ? 'bool' : typeFromRawValue(raw.expr, env, signatures);
    case 'member':
      return rawMemberLength(raw) ? 'int' : 'unknown';
    case 'index': {
      const obj = typeFromRawValue(raw.object, env, signatures);
      return isListType(obj) ? listElem(obj) : 'unknown';
    }
    case 'listEmpty':
      return raw.elem === 'int' || raw.elem === 'float' || raw.elem === 'bool' || raw.elem === 'string'
        ? makeListType(raw.elem)
        : 'unknown';
    case 'call': {
      if (raw.callee.k === 'member' && raw.callee.name === 'get' && raw.args.length === 1) {
        const obj = typeFromRawValue(raw.callee.object, env, signatures);
        if (isListType(obj)) return listElem(obj);
      }
      if (rawMemberLength(raw)) return 'int';
      const format = formatCallArgs(raw);
      if (format) return 'string';
      if (raw.callee.k === 'name') {
        const fn = signatures.get(raw.callee.name);
        if (fn) return fn.ret === 'void' ? 'unknown' : fn.ret;
      }
      return 'unknown';
    }
    case 'cast':
      return raw.target;
  }
}

function concreteType(t: RawType, fallback: DataType = 'int'): DataType {
  if (t === 'int' || t === 'float' || t === 'bool' || t === 'string') return t;
  if (isListType(t)) return t;
  if (t === 'number') return fallback;
  return fallback;
}

function inferDeclType(rawType: RawType, init: RawExpr | undefined, env: Map<string, DataType>, signatures: SigMap, lang: LanguageId): DataType {
  if (rawType !== 'unknown' && rawType !== 'number' && rawType !== 'void') return rawType;
  if (init) {
    const hint = typeFromRawValue(init, env, signatures);
    if (hint === 'int' || hint === 'float' || hint === 'bool' || hint === 'string') return hint;
    if (isListType(hint)) return hint;
  }
  if (rawType === 'number' && (lang === 'javascript' || lang === 'typescript')) return 'int';
  return 'int';
}

function isDefaultFor(expr: Expr, type: DataType): boolean {
  if (isListType(type)) return expr.k === 'listEmpty';
  switch (type) {
    case 'int':
      return expr.k === 'int' && expr.value === 0;
    case 'float':
      return expr.k === 'float' && expr.value === 0;
    case 'bool':
      return expr.k === 'bool' && expr.value === false;
    case 'string':
      return expr.k === 'str' && expr.value === '';
  }
  return false;
}

function sigFromRaw(fn: RawFunc, lang: LanguageId, inferred?: Map<string, DataType>): { params: FunctionParamDef[]; ret: ValueType } {
  const params = fn.params.map((p) => {
    let t = p.type;
    if (t === 'number' || t === 'unknown') t = inferred?.get(p.name) ?? 'int';
    if (t === 'void') t = 'int';
    return { name: p.name, type: concreteType(t) };
  });
  let ret: ValueType = fn.ret === 'void' ? 'void' : concreteType(fn.ret);
  if (fn.ret === 'unknown') ret = 'int';
  if (lang === 'javascript' || lang === 'typescript') {
    if (fn.ret === 'void') ret = 'void';
  }
  return { params, ret };
}

function containsParam(raw: RawExpr, name: string): boolean {
  switch (raw.k) {
    case 'id':
      return raw.name === name;
    case 'binary':
      return containsParam(raw.left, name) || containsParam(raw.right, name);
    case 'unary':
      return containsParam(raw.expr, name);
    case 'call':
      return raw.args.some((a) => containsParam(a, name)) || (raw.callee.k === 'member' && containsParam(raw.callee.object, name));
    case 'member':
      return containsParam(raw.object, name);
    case 'cast':
      return containsParam(raw.expr, name);
    default:
      return false;
  }
}

function isStringLiteralLike(raw: RawExpr): boolean {
  if (raw.k === 'str') return true;
  const conv = conversionOf(raw);
  return conv?.target === 'string';
}

function isFloatLiteralLike(raw: RawExpr): boolean {
  if (raw.k === 'num' && raw.isFloat) return true;
  const conv = conversionOf(raw);
  return conv?.target === 'float';
}

function isIntLiteralLike(raw: RawExpr): boolean {
  if (raw.k === 'num' && !raw.isFloat) return true;
  const conv = conversionOf(raw);
  return conv?.target === 'int';
}

function inferParamUsage(fn: RawFunc, lang: LanguageId): Map<string, DataType> {
  const hints = new Map<string, DataType>();
  if (lang !== 'javascript' && lang !== 'typescript') return hints;
  const setHint = (name: string, type: DataType) => {
    const old = hints.get(name);
    if (!old) hints.set(name, type);
    else if (old === 'int' && type !== 'int') hints.set(name, type);
    else if (old === 'float' && type === 'string') hints.set(name, type);
  };
  const inspectExpr = (raw: RawExpr) => {
    if (raw.k === 'binary') {
      for (const p of fn.params) {
        if (p.type === 'string' || p.type === 'bool' || p.type === 'float' || p.type === 'int') continue;
        if (containsParam(raw.left, p.name) && (isStringLiteralLike(raw.right) || (raw.op === '+' && isStringLiteralLike(raw.right)))) {
          if (raw.op === '+') setHint(p.name, 'string');
        }
        if (containsParam(raw.right, p.name) && raw.op === '+' && isStringLiteralLike(raw.left)) setHint(p.name, 'string');
        if (containsParam(raw.left, p.name) && isFloatLiteralLike(raw.right)) setHint(p.name, 'float');
        if (containsParam(raw.right, p.name) && isFloatLiteralLike(raw.left)) setHint(p.name, 'float');
        if (containsParam(raw.left, p.name) && isIntLiteralLike(raw.right) && (raw.op === '-' || raw.op === '*' || raw.op === '/')) setHint(p.name, 'int');
        if (containsParam(raw.right, p.name) && isIntLiteralLike(raw.left) && (raw.op === '-' || raw.op === '*' || raw.op === '/')) setHint(p.name, 'int');
      }
      inspectExpr(raw.left);
      inspectExpr(raw.right);
    } else if (raw.k === 'unary') {
      if (raw.op === 'not') {
        for (const p of fn.params) if (containsParam(raw.expr, p.name)) setHint(p.name, 'bool');
      }
      inspectExpr(raw.expr);
    } else if (raw.k === 'call') {
      for (const p of fn.params) {
        if (raw.callee.k === 'name' && raw.callee.name === 'len' && raw.args[0] && containsParam(raw.args[0], p.name)) setHint(p.name, 'string');
        if (
          raw.callee.k === 'member' &&
          ['length', 'size', 'count', 'Length'].includes(raw.callee.name) &&
          containsParam(raw.callee.object, p.name)
        ) {
          setHint(p.name, 'string');
        }
        const conv = conversionOf(raw);
        if (conv && conv.arg.k === 'id' && conv.arg.name === p.name && conv.target === 'float') setHint(p.name, 'float');
        const math = mathCallOf(raw);
        if (math && math.args.some((a) => containsParam(a, p.name))) {
          if (math.args.some((a) => a.k === 'num' && a.isFloat)) setHint(p.name, 'float');
        }
      }
      raw.args.forEach(inspectExpr);
      if (raw.callee.k === 'member') inspectExpr(raw.callee.object);
    } else if (raw.k === 'member') {
      for (const p of fn.params) {
        if (['length', 'Length', 'count'].includes(raw.name) && containsParam(raw.object, p.name)) setHint(p.name, 'string');
      }
      inspectExpr(raw.object);
    } else if (raw.k === 'cast') {
      if (raw.target === 'float') {
        for (const p of fn.params) if (raw.expr.k === 'id' && raw.expr.name === p.name) setHint(p.name, 'float');
      }
      inspectExpr(raw.expr);
    }
  };
  const inspectStmts = (stmts: RawStmt[]) => {
    for (const s of stmts) {
      if (s.k === 'if' && s.cond) {
        for (const p of fn.params) if (s.cond.k === 'id' && s.cond.name === p.name) setHint(p.name, 'bool');
        inspectExpr(s.cond);
        inspectStmts(s.then ?? []);
        inspectStmts(s.else ?? []);
      } else if ((s.k === 'while' || s.k === 'for') && s.cond) {
        inspectExpr(s.cond);
        if (s.first) inspectExpr(s.first);
        if (s.last) inspectExpr(s.last);
        inspectStmts(s.body ?? []);
      } else if (s.k === 'print' && s.value) inspectExpr(s.value);
      else if (s.k === 'assign' && s.expr) inspectExpr(s.expr);
      else if (s.k === 'decl' && s.init) inspectExpr(s.init);
      else if (s.k === 'return' && s.value) inspectExpr(s.value);
      else if (s.k === 'call' && s.expr) inspectExpr(s.expr);
    }
  };
  inspectStmts(fn.body);
  return hints;
}

function inferReturnType(fn: RawFunc, params: FunctionParamDef[], signatures: SigMap, lang: LanguageId): ValueType {
  if (fn.ret === 'void') return 'void';
  if (fn.ret === 'string' || fn.ret === 'bool' || fn.ret === 'int' || fn.ret === 'float') return fn.ret;
  if (!(lang === 'javascript' || lang === 'typescript') && fn.ret !== 'number' && fn.ret !== 'unknown') {
    return concreteType(fn.ret);
  }
  const env = new Map<string, DataType>();
  for (const p of params) env.set(p.name, p.type);
  const collectDecls = (stmts: RawStmt[]) => {
    for (const s of stmts) {
      if (s.k === 'decl' && s.name) {
        env.set(s.name, inferDeclType(s.type ?? 'unknown', s.init, env, signatures, lang));
      }
      if (s.k === 'if') {
        collectDecls(s.then ?? []);
        collectDecls(s.else ?? []);
      }
      if ((s.k === 'while' || s.k === 'for') && s.body) collectDecls(s.body);
    }
  };
  collectDecls(fn.body);
  const returns: RawType[] = [];
  const visit = (stmts: RawStmt[]) => {
    for (const s of stmts) {
      if (s.k === 'return' && s.value) returns.push(typeFromRawValue(s.value, env, signatures));
      if (s.k === 'if') {
        visit(s.then ?? []);
        visit(s.else ?? []);
      }
      if ((s.k === 'while' || s.k === 'for') && s.body) visit(s.body);
    }
  };
  visit(fn.body);
  if (!returns.length) return fn.ret === 'number' ? 'int' : 'void';
  if (returns.some((r) => r === 'string')) return 'string';
  if (returns.some((r) => r === 'bool')) return 'bool';
  if (returns.some((r) => r === 'float')) return 'float';
  if (returns.some((r) => r === 'int' || r === 'number')) return 'int';
  return 'int';
}

/* ------------------------------------------------------------------ */
/*  Raw source -> typed IR                                            */
/* ------------------------------------------------------------------ */

interface LowerCtx {
  lang: LanguageId;
  env: Map<string, DataType>;
  signatures: SigMap;
  func: RawFunc;
  locals: LocalVar[];
  localNames: Set<string>;
  loopNames: string[];
  forEachLists: string[];
  listDeclElems: Map<string, PrimitiveType>;
  issues: SourceIssue[];
  isMain: boolean;
}

function issue(ctx: LowerCtx, message: string, line = 1, column = 1) {
  ctx.issues.push({ message, line, column, severity: 'error' });
}

function lowerExpr(raw: RawExpr, ctx: LowerCtx, expected?: DataType): Expr | null {
  if (raw.k === 'listEmpty') {
    const fromRaw =
      raw.elem === 'int' || raw.elem === 'float' || raw.elem === 'bool' || raw.elem === 'string'
        ? raw.elem
        : null;
    const elem: PrimitiveType | null = fromRaw ?? (expected && isListType(expected) ? listElem(expected) : null);
    if (!elem) {
      issue(ctx, 'Empty lists need a list type. Declare the variable as a list first.', raw.line);
      return null;
    }
    return { k: 'listEmpty', elem, type: makeListType(elem) };
  }

  // Math functions, including those wrapped in numeric conversions.
  const math = mathCallOf(raw);
  if (math) {
    const fn = math.fn;
    const arity = mathArity(fn);
    if (math.args.length !== arity) {
      issue(ctx, `${fn} needs ${arity} argument${arity === 1 ? '' : 's'}, found ${math.args.length}.`, raw.line);
      return null;
    }
    let numType: DataType;
    if (math.outer === 'int' || math.outer === 'float') numType = math.outer;
    else if (math.outer === 'number') numType = 'int';
    else {
      const hints = math.args.map((a) => typeFromRawValue(a, ctx.env, ctx.signatures));
      numType = hints.some((h) => h === 'float') ? 'float' : 'int';
    }
    const args: Expr[] = [];
    for (const a of math.args) {
      const lowered = lowerExpr(a, ctx);
      if (!lowered) return null;
      args.push(lowered);
    }
    const built = buildMath(fn, args, numType);
    for (const e of built.errors) issue(ctx, e, raw.line);
    return built.expr;
  }

  const conv = conversionOf(raw);
  if (conv) {
    const inner = lowerExpr(conv.arg, ctx);
    if (!inner) return null;
    return inner;
  }

  if (raw.k === 'call' && raw.callee.k === 'member' && raw.callee.name === 'new' && memberObjectName(raw.callee.object) === 'String' && raw.args.length === 0) {
    return { k: 'str', value: '' };
  }

  const format = formatCallArgs(raw);
  if (format) {
    const values = format.values;
    if (!values.length) return { k: 'str', value: format.template };
    let current: Expr | null = lowerExpr(values[0], ctx);
    for (let i = 1; i < values.length; i++) {
      const next = lowerExpr(values[i], ctx);
      if (!current || !next) return null;
      current = { k: 'binary', op: '+', left: current, right: next, type: 'string' };
    }
    return current;
  }

  const lenTarget = rawMemberLength(raw);
  if (lenTarget) {
    const inner = lowerExpr(lenTarget, ctx);
    if (!inner) return null;
    return isListType(typeOf(inner)) ? { k: 'listLen', list: inner } : { k: 'len', arg: inner };
  }

  switch (raw.k) {
    case 'num':
      return raw.isFloat ? { k: 'float', value: raw.value } : { k: 'int', value: Math.trunc(raw.value) };
    case 'str':
      return { k: 'str', value: raw.value };
    case 'bool':
      return { k: 'bool', value: raw.value };
    case 'id': {
      const t = ctx.env.get(raw.name);
      if (!t) {
        issue(ctx, `Unknown variable "${raw.name}".`, raw.line);
        return null;
      }
      return { k: 'var', name: raw.name, type: t };
    }
    case 'unary': {
      const inner = lowerExpr(raw.expr, ctx);
      if (!inner) return null;
      const built = buildUnary(raw.op, inner);
      for (const e of built.errors) issue(ctx, e, raw.line);
      return built.expr;
    }
    case 'index': {
      const object = lowerExpr(raw.object, ctx);
      const index = lowerExpr(raw.index, ctx);
      if (!object || !index) return null;
      const ot = typeOf(object);
      if (!isListType(ot)) {
        issue(ctx, 'Index access needs a list.', raw.line);
        return null;
      }
      if (typeOf(index) !== 'int') issue(ctx, 'A list index must be a whole number.', raw.line);
      return { k: 'listGet', list: object, index, type: listElem(ot) };
    }
    case 'binary': {
      const left = lowerExpr(raw.left, ctx);
      const right = lowerExpr(raw.right, ctx);
      if (!left || !right) return null;
      if (raw.op === '+' && (typeFromRawValue(raw.left, ctx.env, ctx.signatures) === 'string' || typeFromRawValue(raw.right, ctx.env, ctx.signatures) === 'string')) {
        return { k: 'binary', op: '+', left, right, type: 'string' };
      }
      if (raw.op === '//') {
        if (typeOf(left) !== 'int' || typeOf(right) !== 'int') {
          issue(ctx, 'Floor division is only supported for integers.', raw.line);
          return null;
        }
        return { k: 'binary', op: '/', left, right, type: 'int' };
      }
      const built = buildBinary(raw.op, left, right);
      for (const e of built.errors) issue(ctx, e, raw.line);
      return built.expr;
    }
    case 'call': {
      if (raw.callee.k === 'member') {
        if ((raw.callee.name === 'get' || raw.callee.name === 'at') && raw.args.length === 1) {
          const object = lowerExpr(raw.callee.object, ctx);
          const index = lowerExpr(raw.args[0], ctx);
          if (!object || !index) return null;
          const ot = typeOf(object);
          if (!isListType(ot)) {
            issue(ctx, `${raw.callee.name}() needs a list.`, raw.line);
            return null;
          }
          if (typeOf(index) !== 'int') issue(ctx, 'A list index must be a whole number.', raw.line);
          return { k: 'listGet', list: object, index, type: listElem(ot) };
        }
        if (raw.callee.name === 'clone' && raw.args.length === 0) {
          return lowerExpr(raw.callee.object, ctx, expected);
        }
        issue(ctx, 'This call form is not supported.', raw.line);
        return null;
      }
      if (raw.callee.k === 'name') {
        const target = ctx.signatures.get(raw.callee.name);
        if (!target) {
          issue(ctx, `Unknown function "${raw.callee.name}".`, raw.line);
          return null;
        }
        if (target.isMain) {
          issue(ctx, 'Main is an entry point, not a callable function.', raw.line);
          return null;
        }
        if (target.params.length !== raw.args.length) {
          issue(ctx, `${target.name} expects ${target.params.length} arguments, found ${raw.args.length}.`, raw.line);
          return null;
        }
        const args: Expr[] = [];
        const argTypes: DataType[] = [];
        for (let i = 0; i < raw.args.length; i++) {
          const lowered = lowerExpr(raw.args[i], ctx, target.params[i].type);
          if (!lowered) return null;
          args.push(lowered);
          argTypes.push(target.params[i].type);
        }
        if (target.ret === 'void') {
          issue(ctx, `${target.name} does not return a value.`, raw.line);
          return null;
        }
        return buildCall(target.name, args, target.ret, argTypes).expr;
      }
      issue(ctx, 'This call form is not supported.', raw.line);
      return null;
    }
    case 'cast': {
      const inner = lowerExpr(raw.expr, ctx);
      return inner;
    }
    case 'member': {
      issue(ctx, `Member "${raw.name}" is not supported here.`, raw.line);
      return null;
    }
  }
}

function collectDeclaredTypes(
  stmts: RawStmt[],
  env: Map<string, DataType>,
  signatures: SigMap,
  lang: LanguageId
): void {
  for (const s of stmts) {
    if (s.k === 'decl' && s.name) {
      if (s.init?.k === 'listEmpty' && s.init.elem === 'unknown') continue;
      if (!env.has(s.name)) env.set(s.name, inferDeclType(s.type ?? 'unknown', s.init, env, signatures, lang));
    }
    if (s.k === 'if') {
      collectDeclaredTypes(s.then ?? [], env, signatures, lang);
      collectDeclaredTypes(s.else ?? [], env, signatures, lang);
    }
    if (s.k === 'for' || s.k === 'while' || s.k === 'forEach') {
      collectDeclaredTypes(s.body ?? [], env, signatures, lang);
    }
  }
}

function findListValueType(
  stmts: RawStmt[],
  name: string,
  env: Map<string, DataType>,
  signatures: SigMap
): PrimitiveType | null {
  for (const s of stmts) {
    if (s.k === 'call' && s.expr && s.expr.k === 'call') {
      const call = s.expr;
      let value: RawExpr | null = null;
      if (call.callee.k === 'member' && call.callee.object.k === 'id' && call.callee.object.name === name) {
        value = call.args[0] ?? null;
      } else if (call.callee.k === 'name' && call.callee.name === 'append' && call.args[0]?.k === 'id' && call.args[0].name === name) {
        value = call.args[1] ?? null;
      }
      if (value) {
        const t = typeFromRawValue(value, env, signatures);
        if (t === 'int' || t === 'float' || t === 'bool' || t === 'string') return t;
      }
    }
    if (s.k === 'indexAssign' && s.name === name && s.expr) {
      const t = typeFromRawValue(s.expr, env, signatures);
      if (t === 'int' || t === 'float' || t === 'bool' || t === 'string') return t;
    }
    const nested =
      s.k === 'forEach'
        ? findListValueType(s.body ?? [], name, env, signatures)
        : s.k === 'if'
          ? findListValueType(s.then ?? [], name, env, signatures) ?? findListValueType(s.else ?? [], name, env, signatures)
          : (s.k === 'for' || s.k === 'while')
            ? findListValueType(s.body ?? [], name, env, signatures)
            : null;
    if (nested) return nested;
  }
  return null;
}

function inferListDeclElems(stmts: RawStmt[], env: Map<string, DataType>, signatures: SigMap): Map<string, PrimitiveType> {
  const out = new Map<string, PrimitiveType>();
  const visit = (list: RawStmt[]) => {
    for (const s of list) {
      if (s.k === 'decl' && s.name && s.init?.k === 'listEmpty' && s.init.elem === 'unknown') {
        const hint = findListValueType(stmts, s.name, env, signatures);
        if (hint) out.set(s.name, hint);
      }
      if (s.k === 'if') {
        visit(s.then ?? []);
        visit(s.else ?? []);
      }
      if (s.k === 'for' || s.k === 'while' || s.k === 'forEach') visit(s.body ?? []);
    }
  };
  visit(stmts);
  return out;
}

function appendOf(raw: RawExpr, ctx: LowerCtx): { name: string; elem: PrimitiveType; value: RawExpr } | null {
  if (raw.k !== 'call') return null;
  if (raw.callee.k === 'member') {
    if (!['push', 'append', 'add', 'Add', 'push_back'].includes(raw.callee.name)) return null;
    if (raw.callee.object.k !== 'id' || raw.args.length !== 1) return null;
    const type = ctx.env.get(raw.callee.object.name);
    if (!type || !isListType(type)) return null;
    return { name: raw.callee.object.name, elem: listElem(type), value: raw.args[0] };
  }
  if (raw.callee.k === 'name' && raw.callee.name === 'append' && raw.args.length === 2) {
    const target = raw.args[0];
    if (target.k !== 'id') return null;
    const type = ctx.env.get(target.name);
    if (!type || !isListType(type)) return null;
    return { name: target.name, elem: listElem(type), value: raw.args[1] };
  }
  return null;
}

function lowerStatements(raws: RawStmt[], ctx: LowerCtx, params: FunctionParamDef[]): Stmt[] {
  const out: Stmt[] = [];
  for (const raw of raws) {
    const line = raw.line || 1;
    switch (raw.k) {
      case 'unsupported':
        issue(ctx, raw.text ? `Unsupported source: ${raw.text}` : 'Unsupported statement.', line);
        break;
      case 'drop':
        break;
      case 'decl': {
        if (!raw.name) break;
        let type = inferDeclType(raw.type ?? 'unknown', raw.init, ctx.env, ctx.signatures, ctx.lang);
        if (raw.init?.k === 'listEmpty' && raw.init.elem === 'unknown') {
          type = makeListType(ctx.listDeclElems.get(raw.name) ?? 'int');
        }
        if (ctx.localNames.has(raw.name) || ctx.env.has(raw.name)) {
          issue(ctx, `Variable "${raw.name}" is declared twice.`, line);
          break;
        }
        ctx.env.set(raw.name, type);
        ctx.localNames.add(raw.name);
        ctx.locals.push({ name: raw.name, type });
        if (raw.init) {
          const value = lowerExpr(raw.init, ctx, type);
          if (value && !isDefaultFor(value, type)) out.push({ k: 'set', name: raw.name, value });
        }
        break;
      }
      case 'assign': {
        if (!raw.name || !raw.expr) break;
        let type = ctx.env.get(raw.name);
        if (!type) {
          if (ctx.lang === 'python') {
            const inferred = concreteType(typeFromRawValue(raw.expr, ctx.env, ctx.signatures));
            type = inferred;
            ctx.env.set(raw.name, type);
            ctx.localNames.add(raw.name);
            ctx.locals.push({ name: raw.name, type });
          } else {
            issue(ctx, `Unknown variable "${raw.name}".`, line);
            break;
          }
        }
        if (params.some((p) => p.name === raw.name)) {
          issue(ctx, `Parameters cannot be assigned in a graph. Use a local variable instead.`, line);
          break;
        }
        if (ctx.loopNames.includes(raw.name)) {
          issue(ctx, `Loop variable "${raw.name}" cannot be assigned.`, line);
          break;
        }
        if (isListType(type) && ctx.forEachLists.includes(raw.name)) {
          issue(ctx, `Cannot replace list "${raw.name}" inside its own For Each loop.`, line);
          break;
        }
        const append = appendOf(raw.expr, ctx);
        if (append) {
          if (append.name !== raw.name) {
            issue(ctx, 'The append result must be assigned back to the same list.', line);
            break;
          }
          if (ctx.forEachLists.includes(append.name)) {
            issue(ctx, `Cannot add to list "${append.name}" inside its own For Each loop.`, line);
            break;
          }
          const value = lowerExpr(append.value, ctx, append.elem);
          if (value) out.push({ k: 'listPush', name: append.name, elem: append.elem, value });
          break;
        }
        const value = lowerExpr(raw.expr, ctx, type);
        if (value && isListType(type) && isListType(typeOf(value)) && value.k !== 'listEmpty') {
          issue(ctx, 'Copying a whole list is not supported. Push items into the target list instead.', line);
          break;
        }
        if (value) out.push({ k: 'set', name: raw.name, value });
        break;
      }
      case 'indexAssign': {
        if (!raw.name || !raw.at || !raw.expr) break;
        const type = ctx.env.get(raw.name);
        if (!type || !isListType(type)) {
          issue(ctx, `"${raw.name}" is not a list variable.`, line);
          break;
        }
        if (params.some((p) => p.name === raw.name) || ctx.loopNames.includes(raw.name)) {
          issue(ctx, `"${raw.name}" cannot be changed here.`, line);
          break;
        }
        if (ctx.forEachLists.includes(raw.name)) {
          issue(ctx, `Cannot change list "${raw.name}" inside its own For Each loop.`, line);
          break;
        }
        const index = lowerExpr(raw.at, ctx);
        const value = lowerExpr(raw.expr, ctx, listElem(type));
        if (!index || !value) break;
        if (typeOf(index) !== 'int') issue(ctx, 'A list index must be a whole number.', line);
        out.push({ k: 'listSet', name: raw.name, elem: listElem(type), index, value });
        break;
      }
      case 'forEach': {
        if (!raw.name || !raw.expr) break;
        const list = lowerExpr(raw.expr, ctx);
        if (!list) break;
        const listType = typeOf(list);
        if (!isListType(listType)) {
          issue(ctx, 'For Each needs a list.', line);
          break;
        }
        if (list.k !== 'var') {
          issue(ctx, 'For Each needs a list variable.', line);
          break;
        }
        if (params.some((p) => p.name === raw.name) || ctx.localNames.has(raw.name) || ctx.loopNames.includes(raw.name)) {
          issue(ctx, `Loop item "${raw.name}" collides with another variable.`, line);
          break;
        }
        const elem = listElem(listType);
        ctx.env.set(raw.name, elem);
        ctx.loopNames.push(raw.name);
        ctx.forEachLists.push(list.name);
        const body = lowerStatements(raw.body ?? [], ctx, params);
        ctx.forEachLists.pop();
        ctx.loopNames.pop();
        ctx.env.delete(raw.name);
        out.push({ k: 'forEach', name: list.name, item: raw.name, elem, body });
        break;
      }
      case 'print': {
        if (!raw.value) break;
        const value = lowerExpr(raw.value, ctx);
        if (!value) break;
        if (isListType(typeOf(value))) {
          issue(ctx, 'Print one list item or the list length, not the whole list.', line);
          break;
        }
        out.push({ k: 'print', value });
        break;
      }
      case 'if': {
        if (!raw.cond) break;
        const cond = lowerExpr(raw.cond, ctx);
        if (!cond) break;
        if (typeOf(cond) !== 'bool') issue(ctx, 'If condition must be a boolean.', line);
        const thenStmts = lowerStatements(raw.then ?? [], ctx, params);
        const elseStmts = lowerStatements(raw.else ?? [], ctx, params);
        out.push({ k: 'if', cond, then: thenStmts, else: elseStmts });
        break;
      }
      case 'while': {
        if (!raw.cond) break;
        const cond = lowerExpr(raw.cond, ctx);
        if (!cond) break;
        if (typeOf(cond) !== 'bool') issue(ctx, 'While condition must be a boolean.', line);
        out.push({ k: 'while', cond, body: lowerStatements(raw.body ?? [], ctx, params) });
        break;
      }
      case 'for': {
        if (!raw.index || !raw.first || !raw.last || !raw.step) break;
        if (params.some((p) => p.name === raw.index) || ctx.localNames.has(raw.index) || ctx.loopNames.includes(raw.index)) {
          issue(ctx, `Loop index "${raw.index}" collides with another variable.`, line);
          break;
        }
        const first = lowerExpr(raw.first, ctx);
        const last = lowerExpr(raw.last, ctx);
        if (!first || !last) break;
        if (typeOf(first) !== 'int' || typeOf(last) !== 'int') issue(ctx, 'For-loop bounds must be integers.', line);
        ctx.env.set(raw.index, 'int');
        ctx.loopNames.push(raw.index);
        const body = lowerStatements(raw.body ?? [], ctx, params);
        ctx.loopNames.pop();
        ctx.env.delete(raw.index);
        out.push({ k: 'for', index: raw.index, first, last, step: raw.step, body });
        break;
      }
      case 'return': {
        if (ctx.isMain) break;
        if (ctx.func.ret === 'void') {
          if (raw.value) issue(ctx, 'A void function cannot return a value.', line);
          out.push({ k: 'return' });
          break;
        }
        if (!raw.value) {
          issue(ctx, 'Return a value from this function.', line);
          out.push({ k: 'return', value: defaultValue(concreteType(ctx.func.ret)) });
          break;
        }
        const value = lowerExpr(raw.value, ctx, concreteType(ctx.func.ret));
        if (value) out.push({ k: 'return', value });
        break;
      }
      case 'call': {
        if (!raw.expr || raw.expr.k !== 'call') break;
        const append = appendOf(raw.expr, ctx);
        if (append) {
          if (ctx.forEachLists.includes(append.name)) {
            issue(ctx, `Cannot add to list "${append.name}" inside its own For Each loop.`, line);
            break;
          }
          const value = lowerExpr(append.value, ctx, append.elem);
          if (value) out.push({ k: 'listPush', name: append.name, elem: append.elem, value });
          break;
        }
        const targetName = raw.expr.callee.k === 'name' ? raw.expr.callee.name : null;
        const target = targetName ? ctx.signatures.get(targetName) : null;
        if (!target) {
          issue(ctx, 'Only calls to known functions can stand alone.', line);
          break;
        }
        if (target.ret !== 'void') {
          issue(ctx, `The result of ${target.name} is discarded. Connect it to a value instead.`, line);
          break;
        }
        if (target.params.length !== raw.expr.args.length) {
          issue(ctx, `${target.name} expects ${target.params.length} arguments, found ${raw.expr.args.length}.`, line);
          break;
        }
        const args: Expr[] = [];
        const argTypes: DataType[] = [];
        for (let i = 0; i < raw.expr.args.length; i++) {
          const value = lowerExpr(raw.expr.args[i], ctx);
          if (!value) break;
          args.push(value);
          argTypes.push(target.params[i].type);
        }
        if (args.length === raw.expr.args.length) {
          out.push({ k: 'expr', value: { k: 'call', name: target.name, args, argTypes, type: 'int' } });
        }
        break;
      }
    }
  }
  return out;
}

function lowerFunc(
  raw: RawFunc,
  params: FunctionParamDef[],
  returnType: ValueType,
  signatures: SigMap,
  lang: LanguageId,
  issues: SourceIssue[]
): CompiledFunc {
  const env = new Map<string, DataType>();
  for (const p of params) env.set(p.name, p.type);
  const declaredTypes = new Map<string, DataType>();
  for (const p of params) declaredTypes.set(p.name, p.type);
  collectDeclaredTypes(raw.body, declaredTypes, signatures, lang);
  const listDeclElems = inferListDeclElems(raw.body, declaredTypes, signatures);
  const ctx: LowerCtx = {
    lang,
    env,
    signatures,
    func: raw,
    locals: [],
    localNames: new Set(),
    loopNames: [],
    forEachLists: [],
    listDeclElems,
    issues,
    isMain: raw.isMain,
  };
  const body = lowerStatements(raw.body, ctx, params);
  return {
    name: raw.isMain ? 'main' : raw.name,
    params: raw.isMain ? [] : params,
    locals: ctx.locals,
    returnType: raw.isMain ? 'void' : returnType,
    body,
    isMain: raw.isMain,
  };
}

function buildProgram(rawFuncs: RawFunc[], lang: LanguageId): { program: Program; issues: SourceIssue[] } {
  const issues: SourceIssue[] = [];
  const mainRaw = rawFuncs.find((f) => f.isMain);
  const names = new Map<string, RawFunc>();
  for (const fn of rawFuncs) {
    if (fn.isMain) continue;
    if (names.has(fn.name)) {
      issues.push({ message: `Duplicate function "${fn.name}".`, line: fn.line, column: 1, severity: 'error' });
      continue;
    }
    names.set(fn.name, fn);
  }

  const signatures: SigMap = new Map();
  for (const fn of names.values()) {
    const sig = sigFromRaw(fn, lang, inferParamUsage(fn, lang));
    signatures.set(fn.name, { name: fn.name, params: sig.params, ret: sig.ret, isMain: false });
  }
  // Return inference can depend on other functions; a couple of passes resolve the graph.
  for (let pass = 0; pass < 3; pass++) {
    for (const fn of names.values()) {
      const sig = signatures.get(fn.name);
      if (!sig) continue;
      sig.ret = inferReturnType(fn, sig.params, signatures, lang);
    }
  }

  for (const fn of names.values()) {
    const sig = signatures.get(fn.name);
    if (!sig) continue;
    if (sig.params.some((p) => isListType(p.type))) {
      issues.push({ message: `List parameters are not supported (${fn.name}). Use a list variable inside the function.`, line: fn.line, column: 1, severity: 'error' });
    }
    if (isListType(sig.ret)) {
      issues.push({ message: `List return values are not supported (${fn.name}). Return one item or a length.`, line: fn.line, column: 1, severity: 'error' });
    }
  }

  const functions: CompiledFunc[] = [];
  for (const fn of names.values()) {
    const sig = signatures.get(fn.name);
    if (!sig) continue;
    functions.push(lowerFunc(fn, sig.params, sig.ret, signatures, lang, issues));
  }

  let main: CompiledFunc;
  if (mainRaw) {
    main = lowerFunc(mainRaw, [], 'void', signatures, lang, issues);
  } else {
    main = { name: 'main', params: [], locals: [], returnType: 'void', body: [], isMain: true };
  }
  return { program: { main, functions }, issues };
}

/* ------------------------------------------------------------------ */
/*  IR -> graph documents                                             */
/* ------------------------------------------------------------------ */

interface PinRef {
  nodeId: string;
  handle: string;
  type?: DataType;
}

class GraphBuilder {
  doc: GraphDoc;
  entryId: string;
  private nodeSeq = 0;
  private edgeSeq = 0;
  private varByName = new Map<string, string>();
  private functionMap: Map<string, GraphDoc>;
  private entry: GraphNode;
  private issues: SourceIssue[];

  constructor(
    graph: GraphDoc,
    entry: GraphNode,
    functionMap: Map<string, GraphDoc>,
    issues: SourceIssue[]
  ) {
    this.doc = graph;
    this.entryId = entry.id;
    this.entry = entry;
    this.functionMap = functionMap;
    this.issues = issues;
    for (const v of graph.variables) this.varByName.set(v.name, v.id);
  }

  private addNode(type: GraphNode['type'], params: Record<string, unknown>, x: number, y: number): string {
    const id = `${this.doc.id}_n${this.nodeSeq++}`;
    this.doc.nodes.push({ id, type, position: { x, y }, data: { params } });
    return id;
  }

  private addEdge(source: string, sourceHandle: string, target: string, targetHandle: string, kind: 'exec' | 'data', type?: DataType) {
    const id = `${this.doc.id}_e${this.edgeSeq++}`;
    const edge: GraphEdge = {
      id,
      source,
      sourceHandle,
      target,
      targetHandle,
      data: kind === 'exec' ? { kind } : { kind, type },
    };
    this.doc.edges.push(edge);
  }

  private connect(source: PinRef | null, target: string, targetHandle: string, kind: 'exec' | 'data', type?: DataType) {
    if (!source) return;
    this.addEdge(source.nodeId, source.handle, target, targetHandle, kind, type);
  }

  private exprNode(e: Expr, x: number, y: number, loopScope: Map<string, PinRef>): PinRef | null {
    switch (e.k) {
      case 'int': {
        const id = this.addNode('literal', { valueType: 'int', value: String(e.value) }, x, y);
        return { nodeId: id, handle: 'out', type: 'int' };
      }
      case 'float': {
        const id = this.addNode('literal', { valueType: 'float', value: String(e.value) }, x, y);
        return { nodeId: id, handle: 'out', type: 'float' };
      }
      case 'bool': {
        const id = this.addNode('literal', { valueType: 'bool', value: e.value ? 'true' : 'false' }, x, y);
        return { nodeId: id, handle: 'out', type: 'bool' };
      }
      case 'str': {
        const id = this.addNode('literal', { valueType: 'string', value: e.value }, x, y);
        return { nodeId: id, handle: 'out', type: 'string' };
      }
      case 'var': {
        const loopRef = loopScope.get(e.name);
        if (loopRef) return loopRef;
        const param = this.doc.params.find((p) => p.name === e.name);
        if (param) return { nodeId: this.entryId, handle: `p:${param.id}`, type: param.type };
        const varId = this.varByName.get(e.name);
        if (!varId) {
          this.issues.push({ message: `Variable "${e.name}" is missing from the graph.`, line: 1, column: 1, severity: 'error' });
          return null;
        }
        const id = this.addNode('getVar', { variableId: varId }, x, y);
        return { nodeId: id, handle: 'out', type: e.type };
      }
      case 'binary': {
        const id = this.addNode('binary', { op: e.op }, x, y);
        const left = this.exprNode(e.left, x - 280, y - 80, loopScope);
        const right = this.exprNode(e.right, x - 280, y + 70, loopScope);
        this.connect(left, id, 'a', 'data', typeOf(e.left));
        this.connect(right, id, 'b', 'data', typeOf(e.right));
        return { nodeId: id, handle: 'out', type: e.type };
      }
      case 'unary': {
        const id = this.addNode('unary', { op: e.op, numType: e.type }, x, y);
        const value = this.exprNode(e.expr, x - 280, y, loopScope);
        this.connect(value, id, 'a', 'data', typeOf(e.expr));
        return { nodeId: id, handle: 'out', type: e.type };
      }
      case 'math': {
        const id = this.addNode('math', { fn: e.fn, numType: e.type }, x, y);
        let yy = y - 70;
        const handles = ['a', 'b'];
        for (let i = 0; i < e.args.length; i++) {
          const arg = e.args[i];
          const source = this.exprNode(arg, x - 280, yy, loopScope);
          this.connect(source, id, handles[i] ?? 'a', 'data', typeOf(arg));
          yy -= 90;
        }
        return { nodeId: id, handle: 'out', type: e.type };
      }
      case 'len': {
        const id = this.addNode('stringLength', {}, x, y);
        const value = this.exprNode(e.arg, x - 280, y, loopScope);
        this.connect(value, id, 'value', 'data', typeOf(e.arg));
        return { nodeId: id, handle: 'out', type: 'int' };
      }
      case 'listEmpty': {
        const id = this.addNode('newList', { elemType: e.elem }, x, y);
        return { nodeId: id, handle: 'out', type: e.type };
      }
      case 'listGet': {
        const id = this.addNode('listGet', {}, x, y);
        const list = this.exprNode(e.list, x - 280, y - 70, loopScope);
        const index = this.exprNode(e.index, x - 280, y + 40, loopScope);
        this.connect(list, id, 'list', 'data', typeOf(e.list));
        this.connect(index, id, 'index', 'data', 'int');
        return { nodeId: id, handle: 'out', type: e.type };
      }
      case 'listLen': {
        const id = this.addNode('listLength', {}, x, y);
        const list = this.exprNode(e.list, x - 280, y, loopScope);
        this.connect(list, id, 'list', 'data', typeOf(e.list));
        return { nodeId: id, handle: 'out', type: 'int' };
      }
      case 'call': {
        const target = this.functionMap.get(e.name);
        if (!target) {
          this.issues.push({ message: `Function "${e.name}" is missing from the project.`, line: 1, column: 1, severity: 'error' });
          return null;
        }
        const id = this.addNode('call', { functionId: target.id }, x, y);
        let yy = y - 60;
        for (let i = 0; i < e.args.length; i++) {
          const arg = e.args[i];
          const param = target.params[i];
          const source = this.exprNode(arg, x - 280, yy, loopScope);
          this.connect(source, id, `p:${param.id}`, 'data', typeOf(arg));
          yy -= 90;
        }
        return { nodeId: id, handle: 'out', type: e.type };
      }
    }
  }

  private stmtNode(s: Stmt, x: number, y: number, loopScope: Map<string, PinRef>): { id: string; continuation: PinRef | null; terminal?: boolean } {
    switch (s.k) {
      case 'set': {
        const varId = this.varByName.get(s.name);
        if (!varId) {
          this.issues.push({ message: `Variable "${s.name}" is missing from the graph.`, line: 1, column: 1, severity: 'error' });
          return { id: '', continuation: null };
        }
        const id = this.addNode('setVar', { variableId: varId }, x, y);
        const value = this.exprNode(s.value, x - 300, y - 150, loopScope);
        this.connect(value, id, 'value', 'data', typeOf(s.value));
        return { id, continuation: { nodeId: id, handle: 'out' } };
      }
      case 'print': {
        const id = this.addNode('print', {}, x, y);
        const value = this.exprNode(s.value, x - 300, y - 150, loopScope);
        this.connect(value, id, 'value', 'data', typeOf(s.value));
        return { id, continuation: { nodeId: id, handle: 'out' } };
      }
      case 'expr': {
        if (s.value.k !== 'call') {
          this.issues.push({ message: 'Only function calls can stand alone.', line: 1, column: 1, severity: 'error' });
          return { id: '', continuation: null };
        }
        const target = this.functionMap.get(s.value.name);
        if (!target) {
          this.issues.push({ message: `Function "${s.value.name}" is missing from the project.`, line: 1, column: 1, severity: 'error' });
          return { id: '', continuation: null };
        }
        const id = this.addNode('call', { functionId: target.id }, x, y);
        let yy = y - 60;
        for (let i = 0; i < s.value.args.length; i++) {
          const param = target.params[i];
          const arg = s.value.args[i];
          const source = this.exprNode(arg, x - 280, yy, loopScope);
          this.connect(source, id, `p:${param.id}`, 'data', typeOf(arg));
          yy -= 90;
        }
        return { id, continuation: { nodeId: id, handle: 'out' } };
      }
      case 'return': {
        const id = this.addNode('return', {}, x, y);
        if (s.value) {
          const value = this.exprNode(s.value, x - 300, y - 150, loopScope);
          this.connect(value, id, 'value', 'data', typeOf(s.value));
        }
        return { id, continuation: null, terminal: true };
      }
      case 'listPush': {
        const varId = this.varByName.get(s.name);
        if (!varId) {
          this.issues.push({ message: `Variable "${s.name}" is missing from the graph.`, line: 1, column: 1, severity: 'error' });
          return { id: '', continuation: null };
        }
        const id = this.addNode('listPush', { variableId: varId }, x, y);
        const value = this.exprNode(s.value, x - 300, y - 150, loopScope);
        this.connect(value, id, 'value', 'data', typeOf(s.value));
        return { id, continuation: { nodeId: id, handle: 'out' } };
      }
      case 'listSet': {
        const varId = this.varByName.get(s.name);
        if (!varId) {
          this.issues.push({ message: `Variable "${s.name}" is missing from the graph.`, line: 1, column: 1, severity: 'error' });
          return { id: '', continuation: null };
        }
        const id = this.addNode('listSet', { variableId: varId }, x, y);
        const index = this.exprNode(s.index, x - 300, y - 220, loopScope);
        const value = this.exprNode(s.value, x - 300, y - 80, loopScope);
        this.connect(index, id, 'index', 'data', 'int');
        this.connect(value, id, 'value', 'data', typeOf(s.value));
        return { id, continuation: { nodeId: id, handle: 'out' } };
      }
      default:
        return { id: '', continuation: null };
    }
  }

  buildBody(stmts: Stmt[], source: PinRef | null, startX: number, startY: number, loopScope: Map<string, PinRef>): PinRef | null {
    let cursorX = startX;
    let cursor: PinRef | null = source;
    for (const s of stmts) {
      if (s.k === 'if') {
        const id = this.addNode('branch', {}, cursorX, startY);
        if (cursor) this.connect(cursor, id, 'in', 'exec');
        const cond = this.exprNode(s.cond, cursorX - 300, startY - 150, loopScope);
        this.connect(cond, id, 'cond', 'data', 'bool');
        this.buildBody(s.then, { nodeId: id, handle: 'true' }, cursorX + 340, startY - 300, loopScope);
        this.buildBody(s.else, { nodeId: id, handle: 'false' }, cursorX + 340, startY + 300, loopScope);
        cursor = { nodeId: id, handle: 'after' };
        cursorX += 700;
        continue;
      }
      if (s.k === 'for') {
        const id = this.addNode('forLoop', { step: s.step, indexName: s.index }, cursorX, startY);
        if (cursor) this.connect(cursor, id, 'in', 'exec');
        const first = this.exprNode(s.first, cursorX - 300, startY - 90, loopScope);
        const last = this.exprNode(s.last, cursorX - 300, startY - 190, loopScope);
        this.connect(first, id, 'first', 'data', 'int');
        this.connect(last, id, 'last', 'data', 'int');
        const inner = new Map(loopScope);
        inner.set(s.index, { nodeId: id, handle: 'index', type: 'int' });
        this.buildBody(s.body, { nodeId: id, handle: 'body' }, cursorX + 340, startY + 360, inner);
        cursor = { nodeId: id, handle: 'completed' };
        cursorX += 700;
        continue;
      }
      if (s.k === 'forEach') {
        const id = this.addNode('forEach', { itemName: s.item }, cursorX, startY);
        if (cursor) this.connect(cursor, id, 'in', 'exec');
        const listExpr: Expr = { k: 'var', name: s.name, type: makeListType(s.elem) };
        const list = this.exprNode(listExpr, cursorX - 300, startY - 150, loopScope);
        this.connect(list, id, 'list', 'data', makeListType(s.elem));
        const inner = new Map(loopScope);
        inner.set(s.item, { nodeId: id, handle: 'item', type: s.elem });
        this.buildBody(s.body, { nodeId: id, handle: 'body' }, cursorX + 340, startY + 360, inner);
        cursor = { nodeId: id, handle: 'completed' };
        cursorX += 700;
        continue;
      }
      if (s.k === 'while') {
        const id = this.addNode('whileLoop', {}, cursorX, startY);
        if (cursor) this.connect(cursor, id, 'in', 'exec');
        const cond = this.exprNode(s.cond, cursorX - 300, startY - 150, loopScope);
        this.connect(cond, id, 'cond', 'data', 'bool');
        this.buildBody(s.body, { nodeId: id, handle: 'body' }, cursorX + 340, startY + 360, loopScope);
        cursor = { nodeId: id, handle: 'completed' };
        cursorX += 700;
        continue;
      }
      const built = this.stmtNode(s, cursorX, startY, loopScope);
      if (built.id && cursor) this.connect(cursor, built.id, 'in', 'exec');
      cursor = built.continuation;
      if (built.terminal) break;
      cursorX += 320;
    }
    return cursor;
  }
}

function isPureNode(node: GraphNode, graphs: GraphDoc[]): boolean {
  switch (node.type) {
    case 'literal':
    case 'binary':
    case 'unary':
    case 'math':
    case 'stringLength':
    case 'newList':
    case 'listGet':
    case 'listLength':
    case 'getVar':
      return true;
    case 'call': {
      const target = graphs.find((g) => g.kind === 'function' && g.id === node.data.params.functionId);
      return Boolean(target && target.returnType !== 'void');
    }
    default:
      return false;
  }
}

export function layoutNodeSize(
  node: GraphNode,
  graph: GraphDoc,
  graphs: GraphDoc[]
): { w: number; h: number } {
  return { w: node.type === 'literal' ? 232 : 252, h: estimatedNodeHeight(node, graph, graphs) };
}

function estimatedNodeHeight(node: GraphNode, graph: GraphDoc, graphs: GraphDoc[]): number {
  const pins = getNodePins(node, graph, graphs);
  const rows = Math.max(pins.inputs.length, pins.outputs.length);
  let params = 0;
  if (node.type === 'literal') params = 58;
  else if (node.type === 'forLoop') params = 46;
  else if (
    node.type === 'binary' ||
    node.type === 'unary' ||
    node.type === 'math' ||
    node.type === 'setVar' ||
    node.type === 'getVar' ||
    node.type === 'call' ||
    node.type === 'listPush' ||
    node.type === 'listSet' ||
    node.type === 'forEach' ||
    node.type === 'newList'
  ) {
    params = 38;
  }
  return 27 + rows * 22 + params + 8;
}

/**
 * Keep expression nodes clear of execution nodes. Pure nodes are laid out above
 * and to the left of the statement they feed; if that places one on top of an
 * earlier statement, lift it until it is clear. Execution nodes never move, so
 * the left-to-right exec chain stays straight.
 */
function resolveOverlaps(graph: GraphDoc, graphs: GraphDoc[]): void {
  const widths = new Map<string, number>();
  const heights = new Map<string, number>();
  for (const node of graph.nodes) {
    const size = layoutNodeSize(node, graph, graphs);
    widths.set(node.id, size.w);
    heights.set(node.id, size.h);
  }
  const pure = graph.nodes.filter((n) => isPureNode(n, graphs)).sort((a, b) => b.position.y - a.position.y);
  const margin = 12;
  const collides = (node: GraphNode) =>
    graph.nodes.some((other) => {
      if (other.id === node.id) return false;
      const aw = widths.get(node.id)!;
      const ah = heights.get(node.id)!;
      const bw = widths.get(other.id)!;
      const bh = heights.get(other.id)!;
      return (
        node.position.x < other.position.x + bw + margin &&
        other.position.x < node.position.x + aw + margin &&
        node.position.y < other.position.y + bh + margin &&
        other.position.y < node.position.y + ah + margin
      );
    });
  for (const node of pure) {
    let guard = 0;
    while (collides(node) && guard < 160) {
      node.position.y -= 24;
      guard++;
    }
  }
}

function buildGraphs(program: Program, issues: SourceIssue[]): GraphDoc[] {
  const all: GraphDoc[] = [];
  const functionMap = new Map<string, GraphDoc>();
  const funcs: CompiledFunc[] = [program.main, ...program.functions];
  const docs: Array<{ fn: CompiledFunc; graph: GraphDoc; entry: GraphNode }> = [];

  funcs.forEach((fn, index) => {
    const graphId = `imp_g${index}`;
    const entryId = `imp_g${index}_entry`;
    const params = fn.params.map((p, j) => ({ id: `imp_g${index}_p${j}`, name: p.name, type: p.type }));
    const variables = fn.locals.map((v, j) => ({ id: `imp_g${index}_v${j}`, name: v.name, type: v.type }));
    const entry: GraphNode = {
      id: entryId,
      type: fn.isMain ? 'onStart' : 'functionEntry',
      position: { x: 40, y: 200 },
      data: { params: {} },
    };
    const graph: GraphDoc = {
      id: graphId,
      name: fn.isMain ? 'Main' : fn.name,
      kind: fn.isMain ? 'main' : 'function',
      params,
      returnType: fn.isMain ? 'void' : fn.returnType,
      variables,
      nodes: [entry],
      edges: [],
    };
    docs.push({ fn, graph, entry });
    all.push(graph);
    if (!fn.isMain) functionMap.set(fn.name, graph);
  });

  for (const item of docs) {
    const builder = new GraphBuilder(item.graph, item.entry, functionMap, issues);
    builder.buildBody(item.fn.body, { nodeId: item.entry.id, handle: 'out' }, 360, 200, new Map());
    resolveOverlaps(item.graph, all);
    // Normalize so every graph starts near the origin.
    let minX = Infinity;
    let minY = Infinity;
    for (const n of item.graph.nodes) {
      minX = Math.min(minX, n.position.x);
      minY = Math.min(minY, n.position.y);
    }
    if (!Number.isFinite(minX)) minX = 0;
    if (!Number.isFinite(minY)) minY = 0;
    for (const n of item.graph.nodes) {
      n.position = { x: n.position.x - minX + 40, y: n.position.y - minY + 200 };
    }
  }
  return all;
}

export interface ImportResult {
  graphs: GraphDoc[] | null;
  issues: SourceIssue[];
  program?: Program;
}

export function importSource(code: string, lang: LanguageId): ImportResult {
  if (!code.trim()) {
    return { graphs: null, issues: [{ message: 'Source is empty.', line: 1, column: 1, severity: 'error' }] };
  }
  const parsed = parseSource(code, lang);
  const issues = [...parsed.issues];
  if (!parsed.funcs.length) {
    if (!issues.length) {
      issues.push({ message: 'No function definitions were found.', line: 1, column: 1, severity: 'error' });
    }
    return { graphs: null, issues };
  }
  const built = buildProgram(parsed.funcs, lang);
  issues.push(...built.issues);
  if (issues.some((i) => i.severity === 'error')) {
    return { graphs: null, issues, program: built.program };
  }
  const graphs = buildGraphs(built.program, issues);
  if (issues.some((i) => i.severity === 'error')) {
    return { graphs: null, issues, program: built.program };
  }
  return { graphs, issues, program: built.program };
}
