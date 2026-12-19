import type {
  DataType,
  LanguageId,
  BinaryOp,
  MathFn,
  PrimitiveType,
} from '../types';
import { isListType, listElem } from '../types';
import { formatFloat, escapeString } from '../util';
import {
  type CompiledFunc,
  type Expr,
  type Program,
  type Stmt,
  defaultValue,
  stmtReads,
  typeOf,
} from './ir';

const IND = '    ';

function pad(level: number): string {
  return IND.repeat(level);
}

function indentLines(lines: string[], levels = 1): string[] {
  return lines.map((line) => (line.length ? pad(levels) + line : line));
}

function scanExpr(e: Expr, flags: { math: boolean; print: boolean; concat: boolean; fmt: boolean; string: boolean }) {
  switch (e.k) {
    case 'math':
      flags.math = true;
      e.args.forEach((a) => scanExpr(a, flags));
      break;
    case 'binary':
      if (e.op === '+' && e.type === 'string') flags.concat = true;
      scanExpr(e.left, flags);
      scanExpr(e.right, flags);
      break;
    case 'unary':
      scanExpr(e.expr, flags);
      break;
    case 'len':
      flags.string = true;
      scanExpr(e.arg, flags);
      break;
    case 'call':
      e.args.forEach((a) => scanExpr(a, flags));
      break;
    case 'listGet':
      scanExpr(e.list, flags);
      scanExpr(e.index, flags);
      break;
    case 'listLen':
      scanExpr(e.list, flags);
      break;
    case 'str':
      flags.string = true;
      break;
    default:
      break;
  }
}

function scanStmts(stmts: Stmt[], flags: { math: boolean; print: boolean; concat: boolean; fmt: boolean; string: boolean }) {
  for (const s of stmts) {
    switch (s.k) {
      case 'if':
        scanExpr(s.cond, flags);
        scanStmts(s.then, flags);
        scanStmts(s.else, flags);
        break;
      case 'for':
        scanExpr(s.first, flags);
        scanExpr(s.last, flags);
        scanStmts(s.body, flags);
        break;
      case 'while':
        scanExpr(s.cond, flags);
        scanStmts(s.body, flags);
        break;
      case 'set':
        scanExpr(s.value, flags);
        break;
      case 'print':
        flags.print = true;
        scanExpr(s.value, flags);
        break;
      case 'expr':
        scanExpr(s.value, flags);
        break;
      case 'return':
        if (s.value) scanExpr(s.value, flags);
        break;
      case 'listPush':
        scanExpr(s.value, flags);
        break;
      case 'listSet':
        scanExpr(s.index, flags);
        scanExpr(s.value, flags);
        break;
      case 'forEach':
        scanStmts(s.body, flags);
        break;
    }
  }
}

function analyze(program: Program) {
  const flags = { math: false, print: false, concat: false, fmt: false, string: false };
  scanStmts(program.main.body, flags);
  for (const fn of program.functions) scanStmts(fn.body, flags);
  return flags;
}

function exprUsesList(e: Expr): boolean {
  switch (e.k) {
    case 'listEmpty':
    case 'listGet':
    case 'listLen':
      return true;
    case 'binary':
      return exprUsesList(e.left) || exprUsesList(e.right);
    case 'unary':
      return exprUsesList(e.expr);
    case 'math':
    case 'call':
      return e.args.some(exprUsesList);
    case 'len':
      return exprUsesList(e.arg);
    default:
      return false;
  }
}

function stmtsUseList(stmts: Stmt[]): boolean {
  return stmts.some((s) => {
    switch (s.k) {
      case 'if':
        return exprUsesList(s.cond) || stmtsUseList(s.then) || stmtsUseList(s.else);
      case 'for':
        return exprUsesList(s.first) || exprUsesList(s.last) || stmtsUseList(s.body);
      case 'while':
        return exprUsesList(s.cond) || stmtsUseList(s.body);
      case 'set':
      case 'print':
      case 'expr':
        return exprUsesList(s.value);
      case 'return':
        return s.value ? exprUsesList(s.value) : false;
      case 'listPush':
      case 'listSet':
      case 'forEach':
        return true;
    }
  });
}

function programUsesLists(program: Program): boolean {
  const all = [program.main, ...program.functions];
  return all.some(
    (fn) =>
      isListType(fn.returnType) ||
      fn.params.some((p) => isListType(p.type)) ||
      fn.locals.some((l) => isListType(l.type)) ||
      stmtsUseList(fn.body)
  );
}

const PRECEDENCE: Record<BinaryOp, number> = {
  '||': 1,
  '&&': 2,
  '==': 3,
  '!=': 3,
  '<': 4,
  '<=': 4,
  '>': 4,
  '>=': 4,
  '+': 5,
  '-': 5,
  '*': 6,
  '/': 6,
  '%': 6,
};

const ATOM_PREC = 9;

function wrapCode(code: string, prec: number, parent: number): string {
  return prec < parent ? `(${code})` : code;
}

interface IfParts {
  open: string;
  close: string;
  elseOpen: string;
  empty: string;
}

export abstract class Emitter {
  abstract id: LanguageId;
  abstract filename: string;

  abstract typeName(t: DataType | 'void'): string;
  abstract defaultCode(t: DataType): string;
  abstract intLiteral(n: number): string;
  floatLiteral(n: number): string {
    return formatFloat(n);
  }
  abstract boolLiteral(v: boolean): string;
  abstract stringLiteral(s: string): string;
  abstract localDecl(name: string, type: DataType): string;
  abstract assign(name: string, code: string): string;
  abstract cast(code: string, from: DataType, to: DataType): string;
  abstract symbol(op: BinaryOp): string;
  abstract concatExpr(e: Expr, left: string, right: string, leftType: DataType, rightType: DataType): { code: string; prec: number };
  abstract intDivideExpr(left: string, right: string): { code: string; prec: number };
  abstract mathExpr(fn: MathFn, args: string[], type: DataType): string;
  abstract callExpr(name: string, args: string[]): string;
  abstract lengthExpr(arg: string): string;
  abstract listTypeName(elem: PrimitiveType): string;
  abstract emptyListCode(elem: PrimitiveType): string;
  abstract listGetExpr(list: string, index: string, elem: PrimitiveType): string;
  abstract listLenExpr(list: string): string;
  abstract listPushStmt(name: string, value: string, elem: PrimitiveType): string;
  abstract listSetStmt(name: string, index: string, value: string, elem: PrimitiveType): string;
  abstract forEachOpen(item: string, list: string, elem: PrimitiveType): string;
  abstract printLines(code: string, type: DataType): string[];
  abstract exprStatement(code: string): string[];
  abstract returnLine(code?: string): string;
  abstract condition(cond: string): string;
  abstract ifParts(): IfParts;
  abstract whileOpen(cond: string): string;
  abstract forOpen(index: string, first: string, last: string, step: number): string;
  abstract functionHeader(fn: CompiledFunc, name?: string): string;
  abstract emitProgram(program: Program): string;

  loopPrologue(_index: string, _fn: CompiledFunc, _body: Stmt[]): string | null {
    return null;
  }

  forEachPrologue(_item: string, _body: Stmt[]): string | null {
    return null;
  }

  coerce(e: Expr, target: DataType, parent = 0): string {
    const from = typeOf(e);
    if (from === target) return this.renderExpr(e, parent);
    if (from === 'int' && target === 'float') {
      if (e.k === 'int') return this.floatLiteral(e.value);
      const code = this.cast(this.renderExpr(e, 7), 'int', 'float');
      return wrapCode(code, 7, parent);
    }
    return this.renderExpr(e, parent);
  }

  renderArgs(args: Expr[], types?: DataType[]): string[] {
    return args.map((a, i) => {
      const t = types?.[i];
      return t ? this.coerce(a, t) : this.renderExpr(a);
    });
  }

  renderExpr(e: Expr, parent = 0): string {
    switch (e.k) {
      case 'int':
        return wrapCode(this.intLiteral(e.value), e.value < 0 ? 7 : ATOM_PREC, parent);
      case 'float':
        return wrapCode(this.floatLiteral(e.value), e.value < 0 ? 7 : ATOM_PREC, parent);
      case 'bool':
        return this.boolLiteral(e.value);
      case 'str':
        return this.stringLiteral(e.value);
      case 'var':
        return e.name;
      case 'len':
        return this.lengthExpr(this.renderExpr(e.arg));
      case 'call':
        return this.callExpr(e.name, this.renderArgs(e.args, e.argTypes));
      case 'math':
        return this.mathExpr(
          e.fn,
          e.args.map((a) => this.coerce(a, e.type)),
          e.type
        );
      case 'listEmpty':
        return this.emptyListCode(e.elem);
      case 'listGet':
        return this.listGetExpr(this.renderExpr(e.list), this.renderExpr(e.index), e.type);
      case 'listLen':
        return this.listLenExpr(this.renderExpr(e.list));
      case 'unary': {
        const operand = this.renderExpr(e.expr, 7);
        const code = e.op === 'not' ? this.notExpr(operand) : `-${operand}`;
        return wrapCode(code, 7, parent);
      }
      case 'binary': {
        if (e.op === '+' && e.type === 'string') {
          const lt = typeOf(e.left);
          const rt = typeOf(e.right);
          const out = this.concatExpr(
            e,
            this.renderExpr(e.left, 6),
            this.renderExpr(e.right, 6),
            lt,
            rt
          );
          return wrapCode(out.code, out.prec, parent);
        }
        if (e.op === '/' && e.type === 'int') {
          const out = this.intDivideExpr(this.renderExpr(e.left, 7), this.renderExpr(e.right, 7));
          return wrapCode(out.code, out.prec, parent);
        }
        const p = PRECEDENCE[e.op];
        let commonType: DataType | null = null;
        const lt = typeOf(e.left);
        const rt = typeOf(e.right);
        if ((lt === 'int' || lt === 'float') && (rt === 'int' || rt === 'float')) {
          commonType = lt === 'float' || rt === 'float' ? 'float' : 'int';
        }
        let left: string;
        let right: string;
        if (commonType === 'float') {
          left = this.coerce(e.left, 'float', p);
          right = this.coerce(e.right, 'float', p + 1);
        } else if (commonType === 'int') {
          left = this.renderExpr(e.left, p);
          right = this.renderExpr(e.right, p + 1);
        } else {
          left = this.renderExpr(e.left, p);
          right = this.renderExpr(e.right, p + 1);
        }
        return wrapCode(`${left} ${this.symbol(e.op)} ${right}`, p, parent);
      }
    }
  }

  notExpr(operand: string): string {
    return `!${operand}`;
  }

  /** Body lines for a function, not including signature/braces. */
  functionBody(fn: CompiledFunc): string[] {
    const vars = new Map<string, DataType>();
    for (const p of fn.params) vars.set(p.name, p.type);
    for (const l of fn.locals) vars.set(l.name, l.type);
    const lines: string[] = [];
    for (const l of fn.locals) lines.push(this.localDecl(l.name, l.type));
    const prologue = this.localPrologue(fn);
    lines.push(...prologue);
    lines.push(...this.emitStatements(fn.body, fn, 0, vars));
    if (fn.returnType !== 'void') {
      const last = fn.body[fn.body.length - 1];
      if (!last || last.k !== 'return') {
        lines.push(this.returnLine(this.defaultCode(fn.returnType)));
      }
    }
    return lines;
  }

  localPrologue(_fn: CompiledFunc): string[] {
    return [];
  }

  emitStatements(stmts: Stmt[], fn: CompiledFunc, level: number, vars: Map<string, DataType>): string[] {
    const out: string[] = [];
    for (const s of stmts) {
      switch (s.k) {
        case 'set': {
          const type = vars.get(s.name);
          const value = type ? this.coerce(s.value, type) : this.renderExpr(s.value);
          out.push(pad(level) + this.emitAssign(s.name, value));
          break;
        }
        case 'if': {
          const cond = this.renderExpr(s.cond);
          const parts = this.ifParts();
          out.push(pad(level) + parts.open + this.condition(cond) + parts.close);
          const thenLines = this.emitStatements(s.then, fn, level + 1, vars);
          if (thenLines.length) out.push(...thenLines);
          else if (parts.empty) out.push(pad(level + 1) + parts.empty);
          const elseLines = this.emitStatements(s.else, fn, level + 1, vars);
          if (elseLines.length) {
            out.push(pad(level) + parts.elseOpen);
            out.push(...elseLines);
          }
          if (this.blockClose()) out.push(pad(level) + this.blockClose());
          break;
        }
        case 'for': {
          out.push(pad(level) + this.forOpen(s.index, this.renderExpr(s.first), this.renderExpr(s.last), s.step));
          const pro = this.loopPrologue(s.index, fn, s.body);
          const body = this.emitStatements(s.body, fn, level + 1, vars);
          if (pro) body.unshift(pad(level + 1) + pro);
          if (body.length) out.push(...body);
          else if (this.emptyBody()) out.push(pad(level + 1) + this.emptyBody());
          if (this.blockClose()) out.push(pad(level) + this.blockClose());
          break;
        }
        case 'while': {
          out.push(pad(level) + this.whileOpen(this.renderExpr(s.cond)));
          const body = this.emitStatements(s.body, fn, level + 1, vars);
          if (body.length) out.push(...body);
          else if (this.emptyBody()) out.push(pad(level + 1) + this.emptyBody());
          if (this.blockClose()) out.push(pad(level) + this.blockClose());
          break;
        }
        case 'print': {
          const rendered = this.printLines(this.renderExpr(s.value), typeOf(s.value));
          for (const line of rendered) out.push(pad(level) + line);
          break;
        }
        case 'expr': {
          const rendered = this.exprStatement(this.renderExpr(s.value));
          for (const line of rendered) out.push(pad(level) + line);
          break;
        }
        case 'return': {
          const code =
            s.value && fn.returnType !== 'void'
              ? this.coerce(s.value, fn.returnType)
              : s.value
                ? this.renderExpr(s.value)
                : undefined;
          out.push(pad(level) + this.returnLine(code));
          break;
        }
        case 'listPush': {
          out.push(pad(level) + this.listPushStmt(s.name, this.coerce(s.value, s.elem), s.elem));
          break;
        }
        case 'listSet': {
          out.push(
            pad(level) +
              this.listSetStmt(s.name, this.coerce(s.index, 'int'), this.coerce(s.value, s.elem), s.elem)
          );
          break;
        }
        case 'forEach': {
          out.push(pad(level) + this.forEachOpen(s.item, s.name, s.elem));
          const body = this.emitStatements(s.body, fn, level + 1, vars);
          const pro = this.forEachPrologue(s.item, s.body);
          if (pro) body.unshift(pad(level + 1) + pro);
          if (body.length) out.push(...body);
          else if (this.emptyBody()) out.push(pad(level + 1) + this.emptyBody());
          if (this.blockClose()) out.push(pad(level) + this.blockClose());
          break;
        }
      }
    }
    return out;
  }

  emitAssign(name: string, code: string): string {
    return this.assign(name, code);
  }

  blockClose(): string {
    return '}';
  }

  emptyBody(): string | null {
    return null;
  }

  braceFunction(fn: CompiledFunc, header: string, baseIndent = 0): string[] {
    const body = this.functionBody(fn);
    return [
      pad(baseIndent) + header + ' {',
      ...indentLines(body, baseIndent + 1),
      pad(baseIndent) + '}',
    ];
  }
}

/* ------------------------------------------------------------------ */
/*  Python                                                             */
/* ------------------------------------------------------------------ */

class PythonEmitter extends Emitter {
  id: LanguageId = 'python';
  filename = 'main.py';

  typeName(t: DataType | 'void'): string {
    if (isListType(t)) return this.listTypeName(listElem(t));
    if (t === 'string') return 'str';
    if (t === 'void') return 'None';
    return t;
  }
  defaultCode(t: DataType): string {
    if (isListType(t)) return this.emptyListCode(listElem(t));
    switch (t) {
      case 'int':
        return '0';
      case 'float':
        return '0.0';
      case 'bool':
        return 'False';
      case 'string':
        return '""';
    }
  }
  intLiteral(n: number): string {
    return String(Math.trunc(n));
  }
  boolLiteral(v: boolean): string {
    return v ? 'True' : 'False';
  }
  stringLiteral(s: string): string {
    return escapeString(s);
  }
  localDecl(name: string, type: DataType): string {
    return `${name}: ${this.typeName(type)} = ${this.defaultCode(type)}`;
  }
  assign(name: string, code: string): string {
    return `${name} = ${code}`;
  }
  cast(code: string, _from: DataType, to: DataType): string {
    return `${this.typeName(to)}(${code})`;
  }
  symbol(op: BinaryOp): string {
    if (op === '&&') return 'and';
    if (op === '||') return 'or';
    return op;
  }
  notExpr(operand: string): string {
    return `not ${operand}`;
  }
  concatExpr(_e: Expr, left: string, right: string, lt: DataType, rt: DataType): { code: string; prec: number } {
    const l = lt === 'string' ? left : `str(${left})`;
    const r = rt === 'string' ? right : `str(${right})`;
    return { code: `${l} + ${r}`, prec: 5 };
  }
  intDivideExpr(left: string, right: string): { code: string; prec: number } {
    return { code: `${left} // ${right}`, prec: 6 };
  }
  mathExpr(fn: MathFn, args: string[], type: DataType): string {
    const a = args[0];
    const b = args[1];
    const needFloat = type === 'float';
    switch (fn) {
      case 'abs':
        return `abs(${a})`;
      case 'min':
        return `min(${a}, ${b})`;
      case 'max':
        return `max(${a}, ${b})`;
      case 'round':
        return needFloat ? `float(round(${a}))` : `round(${a})`;
      case 'floor':
        return needFloat ? `float(math.floor(${a}))` : `math.floor(${a})`;
      case 'ceil':
        return needFloat ? `float(math.ceil(${a}))` : `math.ceil(${a})`;
      case 'sqrt':
        return type === 'int' ? `int(math.sqrt(${a}))` : `math.sqrt(${a})`;
      case 'pow':
        return type === 'int' ? `int(math.pow(${a}, ${b}))` : `math.pow(${a}, ${b})`;
    }
  }
  callExpr(name: string, args: string[]): string {
    return `${name}(${args.join(', ')})`;
  }
  lengthExpr(arg: string): string {
    return `len(${arg})`;
  }
  listTypeName(elem: PrimitiveType): string {
    return `list[${this.typeName(elem)}]`;
  }
  emptyListCode(_elem: PrimitiveType): string {
    return '[]';
  }
  listGetExpr(list: string, index: string): string {
    return `${list}[${index}]`;
  }
  listLenExpr(list: string): string {
    return `len(${list})`;
  }
  listPushStmt(name: string, value: string): string {
    return `${name}.append(${value})`;
  }
  listSetStmt(name: string, index: string, value: string): string {
    return `${name}[${index}] = ${value}`;
  }
  forEachOpen(item: string, list: string): string {
    return `for ${item} in ${list}:`;
  }
  printLines(code: string): string[] {
    return [`print(${code})`];
  }
  exprStatement(code: string): string[] {
    return [code];
  }
  returnLine(code?: string): string {
    return code === undefined ? 'return' : `return ${code}`;
  }
  condition(cond: string): string {
    return cond;
  }
  ifParts(): IfParts {
    return { open: 'if ', close: ':', elseOpen: 'else:', empty: 'pass' };
  }
  whileOpen(cond: string): string {
    return `while ${cond}:`;
  }
  forOpen(index: string, first: string, last: string, step: number): string {
    return `for ${index} in range(${first}, ${last}, ${step}):`;
  }
  blockClose(): string {
    return '';
  }
  emptyBody(): string | null {
    return 'pass';
  }
  functionHeader(fn: CompiledFunc, name?: string): string {
    const params = fn.params.map((p) => `${p.name}: ${this.typeName(p.type)}`).join(', ');
    return `def ${name || fn.name}(${params}) -> ${this.typeName(fn.returnType)}:`;
  }
  functionLines(fn: CompiledFunc, base = 0): string[] {
    const body = this.functionBody(fn);
    return [
      pad(base) + this.functionHeader(fn),
      ...(body.length ? indentLines(body, base + 1) : [pad(base + 1) + 'pass']),
    ];
  }
  emitProgram(program: Program): string {
    const flags = analyze(program);
    const lines: string[] = [];
    if (flags.math) lines.push('import math');
    if (lines.length) lines.push('');
    for (const fn of program.functions) {
      lines.push(...this.functionLines(fn));
      lines.push('');
    }
    lines.push(...this.functionLines(program.main));
    lines.push('');
    lines.push('if __name__ == "__main__":');
    lines.push('    main()');
    return lines.join('\n') + '\n';
  }
}

/* ------------------------------------------------------------------ */
/*  JavaScript / TypeScript                                            */
/* ------------------------------------------------------------------ */

class JsEmitter extends Emitter {
  id: LanguageId = 'javascript';
  filename = 'main.js';
  ts = false;

  typeName(t: DataType | 'void'): string {
    if (this.ts) {
      if (isListType(t)) return this.listTypeName(listElem(t));
      if (t === 'int' || t === 'float') return 'number';
      if (t === 'void') return 'void';
      if (t === 'bool') return 'boolean';
      return t;
    }
    return '';
  }
  defaultCode(t: DataType): string {
    if (isListType(t)) return this.emptyListCode(listElem(t));
    switch (t) {
      case 'int':
        return '0';
      case 'float':
        return '0.0';
      case 'bool':
        return 'false';
      case 'string':
        return '""';
    }
  }
  intLiteral(n: number): string {
    return String(Math.trunc(n));
  }
  boolLiteral(v: boolean): string {
    return v ? 'true' : 'false';
  }
  stringLiteral(s: string): string {
    return escapeString(s);
  }
  localDecl(name: string, type: DataType): string {
    return this.ts
      ? `let ${name}: ${this.typeName(type)} = ${this.defaultCode(type)};`
      : `let ${name} = ${this.defaultCode(type)};`;
  }
  assign(name: string, code: string): string {
    return `${name} = ${code};`;
  }
  cast(code: string, _from: DataType, to: DataType): string {
    return `Number(${code})`;
  }
  symbol(op: BinaryOp): string {
    return op;
  }
  concatExpr(_e: Expr, left: string, right: string): { code: string; prec: number } {
    return { code: `${left} + ${right}`, prec: 5 };
  }
  intDivideExpr(left: string, right: string): { code: string; prec: number } {
    return { code: `Math.trunc(${left} / ${right})`, prec: ATOM_PREC };
  }
  mathExpr(fn: MathFn, args: string[], type: DataType): string {
    const names: Record<MathFn, string> = {
      abs: 'abs',
      min: 'min',
      max: 'max',
      floor: 'floor',
      ceil: 'ceil',
      round: 'round',
      sqrt: 'sqrt',
      pow: 'pow',
    };
    const raw = `Math.${names[fn]}(${args.join(', ')})`;
    if (type === 'int' && (fn === 'sqrt' || fn === 'pow')) {
      return `Math.trunc(${raw})`;
    }
    return raw;
  }
  callExpr(name: string, args: string[]): string {
    return `${name}(${args.join(', ')})`;
  }
  lengthExpr(arg: string): string {
    return `${arg}.length`;
  }
  listTypeName(elem: PrimitiveType): string {
    if (!this.ts) return '';
    if (elem === 'float') return 'Array<number>';
    return `${this.typeName(elem)}[]`;
  }
  emptyListCode(_elem: PrimitiveType): string {
    return '[]';
  }
  listGetExpr(list: string, index: string): string {
    return `${list}[${index}]`;
  }
  listLenExpr(list: string): string {
    return `${list}.length`;
  }
  listPushStmt(name: string, value: string): string {
    return `${name}.push(${value});`;
  }
  listSetStmt(name: string, index: string, value: string): string {
    return `${name}[${index}] = ${value};`;
  }
  forEachOpen(item: string, list: string): string {
    return `for (const ${item} of ${list}) {`;
  }
  printLines(code: string): string[] {
    return [`console.log(${code});`];
  }
  exprStatement(code: string): string[] {
    return [`${code};`];
  }
  returnLine(code?: string): string {
    return code === undefined ? 'return;' : `return ${code};`;
  }
  condition(cond: string): string {
    return `(${cond})`;
  }
  ifParts(): IfParts {
    return { open: 'if ', close: ' {', elseOpen: '} else {', empty: '' };
  }
  whileOpen(cond: string): string {
    return `while (${cond}) {`;
  }
  forOpen(index: string, first: string, last: string, step: number): string {
    return `for (let ${index} = ${first}; ${index} < ${last}; ${index} += ${step}) {`;
  }
  functionHeader(fn: CompiledFunc, name?: string): string {
    if (!this.ts) {
      const params = fn.params.map((p) => p.name).join(', ');
      return `function ${name || fn.name}(${params}) {`;
    }
    const params = fn.params.map((p) => `${p.name}: ${this.typeName(p.type)}`).join(', ');
    const ret = fn.returnType === 'void' ? 'void' : this.typeName(fn.returnType);
    return `function ${name || fn.name}(${params}): ${ret} {`;
  }
  braceFunction(fn: CompiledFunc, header: string, baseIndent = 0): string[] {
    const body = this.functionBody(fn);
    return [
      pad(baseIndent) + header,
      ...indentLines(body, baseIndent + 1),
      pad(baseIndent) + '}',
    ];
  }
  emitProgram(program: Program): string {
    const lines: string[] = [];
    for (const fn of program.functions) {
      lines.push(...this.braceFunction(fn, this.functionHeader(fn)));
      lines.push('');
    }
    lines.push(...this.braceFunction(program.main, this.functionHeader(program.main)));
    lines.push('');
    lines.push('main();');
    return lines.join('\n') + '\n';
  }
}

class TsEmitter extends JsEmitter {
  id: LanguageId = 'typescript';
  filename = 'main.ts';
  ts = true;
}

/* ------------------------------------------------------------------ */
/*  C#                                                                 */
/* ------------------------------------------------------------------ */

class CSharpEmitter extends Emitter {
  id: LanguageId = 'csharp';
  filename = 'Program.cs';

  typeName(t: DataType | 'void'): string {
    if (isListType(t)) return this.listTypeName(listElem(t));
    switch (t) {
      case 'int':
        return 'int';
      case 'float':
        return 'double';
      case 'bool':
        return 'bool';
      case 'string':
        return 'string';
      case 'void':
        return 'void';
    }
  }
  defaultCode(t: DataType): string {
    if (isListType(t)) return this.emptyListCode(listElem(t));
    switch (t) {
      case 'int':
        return '0';
      case 'float':
        return '0.0';
      case 'bool':
        return 'false';
      case 'string':
        return '""';
    }
  }
  intLiteral(n: number): string {
    return String(Math.trunc(n));
  }
  boolLiteral(v: boolean): string {
    return v ? 'true' : 'false';
  }
  stringLiteral(s: string): string {
    return escapeString(s);
  }
  localDecl(name: string, type: DataType): string {
    return `${this.typeName(type)} ${name} = ${this.defaultCode(type)};`;
  }
  assign(name: string, code: string): string {
    return `${name} = ${code};`;
  }
  cast(code: string, _from: DataType, to: DataType): string {
    return `(${this.typeName(to)})${code}`;
  }
  listTypeName(elem: PrimitiveType): string {
    return `List<${this.typeName(elem)}>`;
  }
  emptyListCode(elem: PrimitiveType): string {
    return `new ${this.listTypeName(elem)}()`;
  }
  listGetExpr(list: string, index: string): string {
    return `${list}[${index}]`;
  }
  listLenExpr(list: string): string {
    return `${list}.Count`;
  }
  listPushStmt(name: string, value: string): string {
    return `${name}.Add(${value});`;
  }
  listSetStmt(name: string, index: string, value: string): string {
    return `${name}[${index}] = ${value};`;
  }
  forEachOpen(item: string, list: string, elem: PrimitiveType): string {
    return `foreach (${this.typeName(elem)} ${item} in ${list}) {`;
  }
  symbol(op: BinaryOp): string {
    if (op === '&&') return '&&';
    if (op === '||') return '||';
    return op;
  }
  concatExpr(_e: Expr, left: string, right: string): { code: string; prec: number } {
    return { code: `${left} + ${right}`, prec: 5 };
  }
  intDivideExpr(left: string, right: string): { code: string; prec: number } {
    return { code: `${left} / ${right}`, prec: 6 };
  }
  mathExpr(fn: MathFn, args: string[], type: DataType): string {
    const a = args[0];
    const b = args[1];
    const intCast = type === 'int';
    switch (fn) {
      case 'abs':
        return `Math.Abs(${a})`;
      case 'min':
        return `Math.Min(${a}, ${b})`;
      case 'max':
        return `Math.Max(${a}, ${b})`;
      case 'floor':
        return intCast ? `(int)Math.Floor(${a})` : `Math.Floor(${a})`;
      case 'ceil':
        return intCast ? `(int)Math.Ceiling(${a})` : `Math.Ceiling(${a})`;
      case 'round':
        return intCast ? `(int)Math.Round(${a})` : `Math.Round(${a})`;
      case 'sqrt':
        return intCast ? `(int)Math.Sqrt(${a})` : `Math.Sqrt(${a})`;
      case 'pow':
        return intCast ? `(int)Math.Pow(${a}, ${b})` : `Math.Pow(${a}, ${b})`;
    }
  }
  callExpr(name: string, args: string[]): string {
    return `${name}(${args.join(', ')})`;
  }
  lengthExpr(arg: string): string {
    return `${arg}.Length`;
  }
  printLines(code: string): string[] {
    return [`Console.WriteLine(${code});`];
  }
  exprStatement(code: string): string[] {
    return [`${code};`];
  }
  returnLine(code?: string): string {
    return code === undefined ? 'return;' : `return ${code};`;
  }
  condition(cond: string): string {
    return `(${cond})`;
  }
  ifParts(): IfParts {
    return { open: 'if ', close: ' {', elseOpen: '} else {', empty: '' };
  }
  whileOpen(cond: string): string {
    return `while (${cond}) {`;
  }
  forOpen(index: string, first: string, last: string, step: number): string {
    return `for (int ${index} = ${first}; ${index} < ${last}; ${index} += ${step}) {`;
  }
  functionHeader(fn: CompiledFunc, name?: string): string {
    const params = fn.params.map((p) => `${this.typeName(p.type)} ${p.name}`).join(', ');
    return `static ${this.typeName(fn.returnType)} ${name || fn.name}(${params})`;
  }
  emitProgram(program: Program): string {
    const lines: string[] = ['using System;', 'using System.Collections.Generic;', '', 'class Program', '{'];
    for (const fn of program.functions) {
      lines.push(...this.braceFunction(fn, this.functionHeader(fn), 1));
      lines.push('');
    }
    lines.push(...this.braceFunction(program.main, 'static void Main()', 1));
    lines.push('}');
    return lines.join('\n') + '\n';
  }
}

/* ------------------------------------------------------------------ */
/*  Java                                                               */
/* ------------------------------------------------------------------ */

class JavaEmitter extends Emitter {
  id: LanguageId = 'java';
  filename = 'Main.java';

  typeName(t: DataType | 'void'): string {
    if (isListType(t)) return this.listTypeName(listElem(t));
    switch (t) {
      case 'int':
        return 'int';
      case 'float':
        return 'double';
      case 'bool':
        return 'boolean';
      case 'string':
        return 'String';
      case 'void':
        return 'void';
    }
  }
  defaultCode(t: DataType): string {
    if (isListType(t)) return this.emptyListCode(listElem(t));
    switch (t) {
      case 'int':
        return '0';
      case 'float':
        return '0.0';
      case 'bool':
        return 'false';
      case 'string':
        return '""';
    }
  }
  listTypeName(elem: PrimitiveType): string {
    const boxed: Record<PrimitiveType, string> = {
      int: 'Integer',
      float: 'Double',
      bool: 'Boolean',
      string: 'String',
    };
    return `ArrayList<${boxed[elem]}>`;
  }
  emptyListCode(elem: PrimitiveType): string {
    return `new ${this.listTypeName(elem)}()`;
  }
  listGetExpr(list: string, index: string): string {
    return `${list}.get(${index})`;
  }
  listLenExpr(list: string): string {
    return `${list}.size()`;
  }
  listPushStmt(name: string, value: string): string {
    return `${name}.add(${value});`;
  }
  listSetStmt(name: string, index: string, value: string): string {
    return `${name}.set(${index}, ${value});`;
  }
  forEachOpen(item: string, list: string, elem: PrimitiveType): string {
    return `for (${this.typeName(elem)} ${item} : ${list}) {`;
  }
  intLiteral(n: number): string {
    return String(Math.trunc(n));
  }
  boolLiteral(v: boolean): string {
    return v ? 'true' : 'false';
  }
  stringLiteral(s: string): string {
    return escapeString(s);
  }
  localDecl(name: string, type: DataType): string {
    return `${this.typeName(type)} ${name} = ${this.defaultCode(type)};`;
  }
  assign(name: string, code: string): string {
    return `${name} = ${code};`;
  }
  cast(code: string, _from: DataType, to: DataType): string {
    return `(${this.typeName(to)})${code}`;
  }
  symbol(op: BinaryOp): string {
    return op;
  }
  concatExpr(_e: Expr, left: string, right: string): { code: string; prec: number } {
    return { code: `${left} + ${right}`, prec: 5 };
  }
  intDivideExpr(left: string, right: string): { code: string; prec: number } {
    return { code: `${left} / ${right}`, prec: 6 };
  }
  mathExpr(fn: MathFn, args: string[], type: DataType): string {
    const a = args[0];
    const b = args[1];
    const intCast = type === 'int';
    switch (fn) {
      case 'abs':
        return `Math.abs(${a})`;
      case 'min':
        return `Math.min(${a}, ${b})`;
      case 'max':
        return `Math.max(${a}, ${b})`;
      case 'floor':
        return intCast ? `(int)Math.floor(${a})` : `Math.floor(${a})`;
      case 'ceil':
        return intCast ? `(int)Math.ceil(${a})` : `Math.ceil(${a})`;
      case 'round':
        return intCast ? `(int)Math.round(${a})` : `Math.round(${a})`;
      case 'sqrt':
        return intCast ? `(int)Math.sqrt(${a})` : `Math.sqrt(${a})`;
      case 'pow':
        return intCast ? `(int)Math.pow(${a}, ${b})` : `Math.pow(${a}, ${b})`;
    }
  }
  callExpr(name: string, args: string[]): string {
    return `${name}(${args.join(', ')})`;
  }
  lengthExpr(arg: string): string {
    return `${arg}.length()`;
  }
  printLines(code: string): string[] {
    return [`System.out.println(${code});`];
  }
  exprStatement(code: string): string[] {
    return [`${code};`];
  }
  returnLine(code?: string): string {
    return code === undefined ? 'return;' : `return ${code};`;
  }
  condition(cond: string): string {
    return `(${cond})`;
  }
  ifParts(): IfParts {
    return { open: 'if ', close: ' {', elseOpen: '} else {', empty: '' };
  }
  whileOpen(cond: string): string {
    return `while (${cond}) {`;
  }
  forOpen(index: string, first: string, last: string, step: number): string {
    return `for (int ${index} = ${first}; ${index} < ${last}; ${index} += ${step}) {`;
  }
  functionHeader(fn: CompiledFunc, name?: string): string {
    const params = fn.params.map((p) => `${this.typeName(p.type)} ${p.name}`).join(', ');
    return `static ${this.typeName(fn.returnType)} ${name || fn.name}(${params})`;
  }
  emitProgram(program: Program): string {
    const lines: string[] = ['import java.util.ArrayList;', '', 'public class Main', '{'];
    for (const fn of program.functions) {
      lines.push(...this.braceFunction(fn, this.functionHeader(fn), 1));
      lines.push('');
    }
    lines.push(
      ...this.braceFunction(program.main, 'public static void main(String[] args)', 1)
    );
    lines.push('}');
    return lines.join('\n') + '\n';
  }
}

/* ------------------------------------------------------------------ */
/*  C++                                                                */
/* ------------------------------------------------------------------ */

class CppEmitter extends Emitter {
  id: LanguageId = 'cpp';
  filename = 'main.cpp';

  typeName(t: DataType | 'void'): string {
    if (isListType(t)) return this.listTypeName(listElem(t));
    switch (t) {
      case 'int':
        return 'int';
      case 'float':
        return 'double';
      case 'bool':
        return 'bool';
      case 'string':
        return 'std::string';
      case 'void':
        return 'void';
    }
  }
  defaultCode(t: DataType): string {
    if (isListType(t)) return this.emptyListCode(listElem(t));
    switch (t) {
      case 'int':
        return '0';
      case 'float':
        return '0.0';
      case 'bool':
        return 'false';
      case 'string':
        return '""';
    }
  }
  listTypeName(elem: PrimitiveType): string {
    return `std::vector<${this.typeName(elem)}>`;
  }
  emptyListCode(elem: PrimitiveType): string {
    return `${this.listTypeName(elem)}()`;
  }
  listGetExpr(list: string, index: string): string {
    return `${list}.at(${index})`;
  }
  listLenExpr(list: string): string {
    return `${list}.size()`;
  }
  listPushStmt(name: string, value: string): string {
    return `${name}.push_back(${value});`;
  }
  listSetStmt(name: string, index: string, value: string): string {
    return `${name}.at(${index}) = ${value};`;
  }
  forEachOpen(item: string, list: string, elem: PrimitiveType): string {
    return `for (${this.typeName(elem)} ${item} : ${list}) {`;
  }
  intLiteral(n: number): string {
    return String(Math.trunc(n));
  }
  boolLiteral(v: boolean): string {
    return v ? 'true' : 'false';
  }
  stringLiteral(s: string): string {
    return escapeString(s);
  }
  localDecl(name: string, type: DataType): string {
    return `${this.typeName(type)} ${name} = ${this.defaultCode(type)};`;
  }
  assign(name: string, code: string): string {
    return `${name} = ${code};`;
  }
  cast(code: string, _from: DataType, to: DataType): string {
    return `static_cast<${this.typeName(to)}>(${code})`;
  }
  symbol(op: BinaryOp): string {
    return op;
  }
  concatExpr(e: Extract<Expr, { k: 'binary' }>, left: string, right: string, lt: DataType, rt: DataType): { code: string; prec: number } {
    const wrapOperand = (code: string, type: DataType, expr: Expr): string => {
      if (type !== 'string') return `std::to_string(${code})`;
      if (expr.k === 'str') return `std::string(${code})`;
      return code;
    };
    return {
      code: `${wrapOperand(left, lt, e.left)} + ${wrapOperand(right, rt, e.right)}`,
      prec: 5,
    };
  }
  intDivideExpr(left: string, right: string): { code: string; prec: number } {
    return { code: `${left} / ${right}`, prec: 6 };
  }
  mathExpr(fn: MathFn, args: string[], type: DataType): string {
    const a = args[0];
    const b = args[1];
    const intCast = type === 'int';
    switch (fn) {
      case 'abs':
        return `std::abs(${a})`;
      case 'min':
        return `std::min(${a}, ${b})`;
      case 'max':
        return `std::max(${a}, ${b})`;
      case 'floor':
        return intCast ? `static_cast<int>(std::floor(${a}))` : `std::floor(${a})`;
      case 'ceil':
        return intCast ? `static_cast<int>(std::ceil(${a}))` : `std::ceil(${a})`;
      case 'round':
        return intCast ? `static_cast<int>(std::round(${a}))` : `std::round(${a})`;
      case 'sqrt':
        return intCast ? `static_cast<int>(std::sqrt(${a}))` : `std::sqrt(${a})`;
      case 'pow':
        return intCast ? `static_cast<int>(std::pow(${a}, ${b}))` : `std::pow(${a}, ${b})`;
    }
  }
  callExpr(name: string, args: string[]): string {
    return `${name}(${args.join(', ')})`;
  }
  lengthExpr(arg: string): string {
    return `${arg}.size()`;
  }
  printLines(code: string): string[] {
    return [`std::cout << ${code} << std::endl;`];
  }
  exprStatement(code: string): string[] {
    return [`${code};`];
  }
  returnLine(code?: string): string {
    return code === undefined ? 'return;' : `return ${code};`;
  }
  condition(cond: string): string {
    return `(${cond})`;
  }
  ifParts(): IfParts {
    return { open: 'if ', close: ' {', elseOpen: '} else {', empty: '' };
  }
  whileOpen(cond: string): string {
    return `while (${cond}) {`;
  }
  forOpen(index: string, first: string, last: string, step: number): string {
    return `for (int ${index} = ${first}; ${index} < ${last}; ${index} += ${step}) {`;
  }
  functionHeader(fn: CompiledFunc, name?: string): string {
    const params = fn.params.map((p) => `${this.typeName(p.type)} ${p.name}`).join(', ');
    return `${this.typeName(fn.returnType)} ${name || fn.name}(${params})`;
  }
  emitProgram(program: Program): string {
    const lines: string[] = ['#include <iostream>', '#include <string>', '#include <cmath>', '#include <algorithm>', '#include <vector>'];
    lines.push('');
    for (const fn of program.functions) {
      const params = fn.params.map((p) => `${this.typeName(p.type)} ${p.name}`).join(', ');
      lines.push(`${this.typeName(fn.returnType)} ${fn.name}(${params});`);
    }
    if (program.functions.length) lines.push('');
    for (const fn of program.functions) {
      lines.push(...this.braceFunction(fn, this.functionHeader(fn)));
      lines.push('');
    }
    lines.push('int main()');
    lines.push('{');
    const body = this.functionBody(program.main);
    lines.push(...indentLines(body, 1));
    lines.push(indentLines(['return 0;'], 1)[0]);
    lines.push('}');
    return lines.join('\n') + '\n';
  }
}

/* ------------------------------------------------------------------ */
/*  Go                                                                 */
/* ------------------------------------------------------------------ */

class GoEmitter extends Emitter {
  id: LanguageId = 'go';
  filename = 'main.go';

  typeName(t: DataType | 'void'): string {
    if (isListType(t)) return this.listTypeName(listElem(t));
    switch (t) {
      case 'int':
        return 'int';
      case 'float':
        return 'float64';
      case 'bool':
        return 'bool';
      case 'string':
        return 'string';
      case 'void':
        return '';
    }
  }
  defaultCode(t: DataType): string {
    if (isListType(t)) return this.emptyListCode(listElem(t));
    switch (t) {
      case 'int':
        return '0';
      case 'float':
        return '0.0';
      case 'bool':
        return 'false';
      case 'string':
        return '""';
    }
  }
  intLiteral(n: number): string {
    return String(Math.trunc(n));
  }
  boolLiteral(v: boolean): string {
    return v ? 'true' : 'false';
  }
  stringLiteral(s: string): string {
    return escapeString(s);
  }
  localDecl(name: string, type: DataType): string {
    return `var ${name} ${this.typeName(type)} = ${this.defaultCode(type)}`;
  }
  assign(name: string, code: string): string {
    return `${name} = ${code}`;
  }
  cast(code: string, _from: DataType, to: DataType): string {
    return `${this.typeName(to)}(${code})`;
  }
  symbol(op: BinaryOp): string {
    return op;
  }
  concatExpr(_e: Expr, left: string, right: string, lt: DataType, rt: DataType): { code: string; prec: number } {
    if (lt === 'string' && rt === 'string') return { code: `${left} + ${right}`, prec: 5 };
    return { code: `fmt.Sprintf("%v%v", ${left}, ${right})`, prec: ATOM_PREC };
  }
  intDivideExpr(left: string, right: string): { code: string; prec: number } {
    return { code: `${left} / ${right}`, prec: 6 };
  }
  mathExpr(fn: MathFn, args: string[], type: DataType): string {
    const a = args[0];
    const b = args[1];
    if (type === 'int') {
      switch (fn) {
        case 'abs':
          return `int(math.Abs(float64(${a})))`;
        case 'min':
          return `min(${a}, ${b})`;
        case 'max':
          return `max(${a}, ${b})`;
        case 'floor':
          return `int(math.Floor(float64(${a})))`;
        case 'ceil':
          return `int(math.Ceil(float64(${a})))`;
        case 'round':
          return `int(math.Round(float64(${a})))`;
        case 'sqrt':
          return `int(math.Sqrt(float64(${a})))`;
        case 'pow':
          return `int(math.Pow(float64(${a}), float64(${b})))`;
      }
    }
    const names: Record<MathFn, string> = {
      abs: 'Abs',
      min: 'Min',
      max: 'Max',
      floor: 'Floor',
      ceil: 'Ceil',
      round: 'Round',
      sqrt: 'Sqrt',
      pow: 'Pow',
    };
    return `math.${names[fn]}(${args.join(', ')})`;
  }
  callExpr(name: string, args: string[]): string {
    return `${name}(${args.join(', ')})`;
  }
  lengthExpr(arg: string): string {
    return `len(${arg})`;
  }
  listTypeName(elem: PrimitiveType): string {
    return `[]${this.typeName(elem)}`;
  }
  emptyListCode(elem: PrimitiveType): string {
    return `make(${this.listTypeName(elem)}, 0)`;
  }
  listGetExpr(list: string, index: string): string {
    return `${list}[${index}]`;
  }
  listLenExpr(list: string): string {
    return `len(${list})`;
  }
  listPushStmt(name: string, value: string): string {
    return `${name} = append(${name}, ${value})`;
  }
  listSetStmt(name: string, index: string, value: string): string {
    return `${name}[${index}] = ${value}`;
  }
  forEachOpen(item: string, list: string): string {
    return `for _, ${item} := range ${list} {`;
  }
  forEachPrologue(item: string, body: Stmt[]): string | null {
    const reads = new Set<string>();
    stmtReads(body, reads);
    return reads.has(item) ? null : `_ = ${item}`;
  }
  printLines(code: string): string[] {
    return [`fmt.Println(${code})`];
  }
  exprStatement(code: string): string[] {
    return [code];
  }
  returnLine(code?: string): string {
    return code === undefined ? 'return' : `return ${code}`;
  }
  condition(cond: string): string {
    return cond;
  }
  ifParts(): IfParts {
    return { open: 'if ', close: ' {', elseOpen: '} else {', empty: '' };
  }
  whileOpen(cond: string): string {
    return `for ${cond} {`;
  }
  forOpen(index: string, first: string, last: string, step: number): string {
    return `for ${index} := ${first}; ${index} < ${last}; ${index} += ${step} {`;
  }
  localPrologue(fn: CompiledFunc): string[] {
    const reads = new Set<string>();
    stmtReads(fn.body, reads);
    const out: string[] = [];
    for (const l of fn.locals) if (!reads.has(l.name)) out.push(`_ = ${l.name}`);
    return out;
  }
  loopPrologue(index: string, _fn: CompiledFunc, body: Stmt[]): string | null {
    const reads = new Set<string>();
    stmtReads(body, reads);
    return reads.has(index) ? null : `_ = ${index}`;
  }
  functionHeader(fn: CompiledFunc, name?: string): string {
    const params = fn.params.map((p) => `${p.name} ${this.typeName(p.type)}`).join(', ');
    const ret = fn.returnType === 'void' ? '' : ` ${this.typeName(fn.returnType)}`;
    return `func ${name || fn.name}(${params})${ret}`;
  }
  emitProgram(program: Program): string {
    const allStmts = [program.main, ...program.functions];
    let needsFmt = false;
    let needsMath = false;
    const scanForGo = (e: Expr) => {
      switch (e.k) {
        case 'math':
          if (e.type === 'float' || (e.fn !== 'min' && e.fn !== 'max')) needsMath = true;
          e.args.forEach(scanForGo);
          break;
        case 'binary':
          if (e.op === '+' && e.type === 'string' && (typeOf(e.left) !== 'string' || typeOf(e.right) !== 'string')) needsFmt = true;
          scanForGo(e.left);
          scanForGo(e.right);
          break;
        case 'unary':
          scanForGo(e.expr);
          break;
        case 'len':
          scanForGo(e.arg);
          break;
        case 'call':
          e.args.forEach(scanForGo);
          break;
        case 'listGet':
          scanForGo(e.list);
          scanForGo(e.index);
          break;
        case 'listLen':
          scanForGo(e.list);
          break;
      }
    };
    const scanS = (stmts: Stmt[]) => {
      for (const s of stmts) {
        if (s.k === 'print') needsFmt = true;
        if (s.k === 'set') scanForGo(s.value);
        if (s.k === 'if') {
          scanForGo(s.cond);
          scanS(s.then);
          scanS(s.else);
        }
        if (s.k === 'for') {
          scanForGo(s.first);
          scanForGo(s.last);
          scanS(s.body);
        }
        if (s.k === 'while') {
          scanForGo(s.cond);
          scanS(s.body);
        }
        if (s.k === 'expr') scanForGo(s.value);
        if (s.k === 'return' && s.value) scanForGo(s.value);
        if (s.k === 'listPush') scanForGo(s.value);
        if (s.k === 'listSet') {
          scanForGo(s.index);
          scanForGo(s.value);
        }
        if (s.k === 'forEach') scanS(s.body);
      }
    };
    allStmts.forEach((f) => scanS(f.body));
    const imports: string[] = [];
    if (needsFmt) imports.push('"fmt"');
    if (needsMath) imports.push('"math"');
    const lines: string[] = ['package main', ''];
    if (imports.length) {
      if (imports.length === 1) {
        lines.push(`import ${imports[0]}`);
      } else {
        lines.push('import (');
        for (const im of imports) lines.push(`\t${im}`);
        lines.push(')');
      }
      lines.push('');
    }
    for (const fn of program.functions) {
      lines.push(...this.braceFunction(fn, this.functionHeader(fn)));
      lines.push('');
    }
    lines.push(...this.braceFunction(program.main, 'func main()'));
    return lines.join('\n') + '\n';
  }
}

/* ------------------------------------------------------------------ */
/*  Rust                                                               */
/* ------------------------------------------------------------------ */

class RustEmitter extends Emitter {
  id: LanguageId = 'rust';
  filename = 'main.rs';

  typeName(t: DataType | 'void'): string {
    if (isListType(t)) return this.listTypeName(listElem(t));
    switch (t) {
      case 'int':
        return 'i32';
      case 'float':
        return 'f64';
      case 'bool':
        return 'bool';
      case 'string':
        return 'String';
      case 'void':
        return '()';
    }
  }
  defaultCode(t: DataType): string {
    if (isListType(t)) return this.emptyListCode(listElem(t));
    switch (t) {
      case 'int':
        return '0';
      case 'float':
        return '0.0';
      case 'bool':
        return 'false';
      case 'string':
        return 'String::new()';
    }
  }
  intLiteral(n: number): string {
    return String(Math.trunc(n));
  }
  boolLiteral(v: boolean): string {
    return v ? 'true' : 'false';
  }
  stringLiteral(s: string): string {
    return `String::from(${escapeString(s)})`;
  }
  localDecl(name: string, type: DataType): string {
    return `let mut ${name}: ${this.typeName(type)} = ${this.defaultCode(type)};`;
  }
  assign(name: string, code: string): string {
    return `${name} = ${code};`;
  }
  cast(code: string, from: DataType, to: DataType): string {
    if (from === 'int' && to === 'float') return `(${code} as f64)`;
    return code;
  }
  symbol(op: BinaryOp): string {
    return op;
  }
  concatExpr(_e: Expr, left: string, right: string): { code: string; prec: number } {
    return { code: `format!("{}{}", ${left}, ${right})`, prec: ATOM_PREC };
  }
  intDivideExpr(left: string, right: string): { code: string; prec: number } {
    return { code: `${left} / ${right}`, prec: 6 };
  }
  mathExpr(fn: MathFn, args: string[], type: DataType): string {
    const a = args[0];
    const b = args[1];
    if (type === 'int') {
      switch (fn) {
        case 'abs':
          return `(${a}).abs()`;
        case 'min':
          return `(${a}).min(${b})`;
        case 'max':
          return `(${a}).max(${b})`;
        case 'floor':
          return `((( ${a} ) as f64).floor() as i32)`;
        case 'ceil':
          return `((( ${a} ) as f64).ceil() as i32)`;
        case 'round':
          return `((( ${a} ) as f64).round() as i32)`;
        case 'sqrt':
          return `((( ${a} ) as f64).sqrt() as i32)`;
        case 'pow':
          return `(${a}).pow(${b} as u32)`;
      }
    }
    switch (fn) {
      case 'abs':
        return `(${a}).abs()`;
      case 'min':
        return `(${a}).min(${b})`;
      case 'max':
        return `(${a}).max(${b})`;
      case 'floor':
        return `(${a}).floor()`;
      case 'ceil':
        return `(${a}).ceil()`;
      case 'round':
        return `(${a}).round()`;
      case 'sqrt':
        return `(${a}).sqrt()`;
      case 'pow':
        return `(${a}).powf(${b})`;
    }
  }
  callExpr(name: string, args: string[]): string {
    return `${name}(${args.join(', ')})`;
  }
  lengthExpr(arg: string): string {
    return `(${arg}).len()`;
  }
  listTypeName(elem: PrimitiveType): string {
    return `Vec<${this.typeName(elem)}>`;
  }
  emptyListCode(_elem: PrimitiveType): string {
    return 'Vec::new()';
  }
  listGetExpr(list: string, index: string, elem: PrimitiveType): string {
    const read = `${list}[(${index}) as usize]`;
    return elem === 'string' ? `${read}.clone()` : read;
  }
  listLenExpr(list: string): string {
    return `${list}.len()`;
  }
  listPushStmt(name: string, value: string): string {
    return `${name}.push(${value});`;
  }
  listSetStmt(name: string, index: string, value: string): string {
    return `${name}[(${index}) as usize] = ${value};`;
  }
  forEachOpen(item: string, list: string): string {
    return `for ${item} in ${list}.clone() {`;
  }
  printLines(code: string): string[] {
    return [`println!("{}", ${code});`];
  }
  exprStatement(code: string): string[] {
    return [`${code};`];
  }
  returnLine(code?: string): string {
    return code === undefined ? 'return;' : `return ${code};`;
  }
  condition(cond: string): string {
    return cond;
  }
  ifParts(): IfParts {
    return { open: 'if ', close: ' {', elseOpen: '} else {', empty: '' };
  }
  whileOpen(cond: string): string {
    return `while ${cond} {`;
  }
  forOpen(index: string, first: string, last: string, step: number): string {
    if (step === 1) return `for ${index} in ${first}..${last} {`;
    return `for ${index} in (${first}..${last}).step_by(${step}) {`;
  }
  functionHeader(fn: CompiledFunc, name?: string): string {
    const params = fn.params.map((p) => `${p.name}: ${this.typeName(p.type)}`).join(', ');
    const ret = fn.returnType === 'void' ? '' : ` -> ${this.typeName(fn.returnType)}`;
    return `fn ${name || fn.name}(${params})${ret}`;
  }
  emitProgram(program: Program): string {
    const lines: string[] = [];
    for (const fn of program.functions) {
      lines.push(...this.braceFunction(fn, this.functionHeader(fn)));
      lines.push('');
    }
    lines.push(...this.braceFunction(program.main, 'fn main()'));
    return lines.join('\n') + '\n';
  }
}

/* ------------------------------------------------------------------ */
/*  Kotlin                                                             */
/* ------------------------------------------------------------------ */

class KotlinEmitter extends Emitter {
  id: LanguageId = 'kotlin';
  filename = 'Main.kt';

  typeName(t: DataType | 'void'): string {
    if (isListType(t)) return this.listTypeName(listElem(t));
    switch (t) {
      case 'int':
        return 'Int';
      case 'float':
        return 'Double';
      case 'bool':
        return 'Boolean';
      case 'string':
        return 'String';
      case 'void':
        return 'Unit';
    }
  }
  defaultCode(t: DataType): string {
    if (isListType(t)) return this.emptyListCode(listElem(t));
    switch (t) {
      case 'int':
        return '0';
      case 'float':
        return '0.0';
      case 'bool':
        return 'false';
      case 'string':
        return '""';
    }
  }
  intLiteral(n: number): string {
    return String(Math.trunc(n));
  }
  boolLiteral(v: boolean): string {
    return v ? 'true' : 'false';
  }
  stringLiteral(s: string): string {
    return escapeString(s);
  }
  localDecl(name: string, type: DataType): string {
    return `var ${name}: ${this.typeName(type)} = ${this.defaultCode(type)}`;
  }
  assign(name: string, code: string): string {
    return `${name} = ${code}`;
  }
  cast(code: string, _from: DataType, to: DataType): string {
    if (to === 'float') return `(${code}).toDouble()`;
    if (to === 'int') return `(${code}).toInt()`;
    if (to === 'string') return `(${code}).toString()`;
    return code;
  }
  symbol(op: BinaryOp): string {
    return op;
  }
  concatExpr(_e: Expr, left: string, right: string): { code: string; prec: number } {
    return { code: `${left} + ${right}`, prec: 5 };
  }
  intDivideExpr(left: string, right: string): { code: string; prec: number } {
    return { code: `${left} / ${right}`, prec: 6 };
  }
  mathExpr(fn: MathFn, args: string[], type: DataType): string {
    const a = args[0];
    const b = args[1];
    const whole = type === 'int';
    switch (fn) {
      case 'abs':
        return `abs(${a})`;
      case 'min':
        return `min(${a}, ${b})`;
      case 'max':
        return `max(${a}, ${b})`;
      case 'floor':
        return whole ? `floor((${a}).toDouble()).toInt()` : `floor(${a})`;
      case 'ceil':
        return whole ? `ceil((${a}).toDouble()).toInt()` : `ceil(${a})`;
      case 'round':
        return whole ? `round((${a}).toDouble()).toInt()` : `round(${a})`;
      case 'sqrt':
        return whole ? `sqrt((${a}).toDouble()).toInt()` : `sqrt(${a})`;
      case 'pow':
        return whole
          ? `(${a}).toDouble().pow((${b}).toDouble()).toInt()`
          : `(${a}).pow(${b})`;
    }
  }
  callExpr(name: string, args: string[]): string {
    return `${name}(${args.join(', ')})`;
  }
  lengthExpr(arg: string): string {
    return `${arg}.length`;
  }
  listTypeName(elem: PrimitiveType): string {
    return `MutableList<${this.typeName(elem)}>`;
  }
  emptyListCode(elem: PrimitiveType): string {
    return `mutableListOf<${this.typeName(elem)}>()`;
  }
  listGetExpr(list: string, index: string): string {
    return `${list}[${index}]`;
  }
  listLenExpr(list: string): string {
    return `${list}.size`;
  }
  listPushStmt(name: string, value: string): string {
    return `${name}.add(${value})`;
  }
  listSetStmt(name: string, index: string, value: string): string {
    return `${name}[${index}] = ${value}`;
  }
  forEachOpen(item: string, list: string): string {
    return `for (${item} in ${list}) {`;
  }
  printLines(code: string): string[] {
    return [`println(${code})`];
  }
  exprStatement(code: string): string[] {
    return [code];
  }
  returnLine(code?: string): string {
    return code === undefined ? 'return' : `return ${code}`;
  }
  condition(cond: string): string {
    return `(${cond})`;
  }
  ifParts(): IfParts {
    return { open: 'if ', close: ' {', elseOpen: '} else {', empty: '' };
  }
  whileOpen(cond: string): string {
    return `while (${cond}) {`;
  }
  forOpen(index: string, first: string, last: string, step: number): string {
    const range = step === 1 ? `${first} until ${last}` : `${first} until ${last} step ${step}`;
    return `for (${index} in ${range}) {`;
  }
  functionHeader(fn: CompiledFunc, name?: string): string {
    const params = fn.params.map((p) => `${p.name}: ${this.typeName(p.type)}`).join(', ');
    const ret = fn.returnType === 'void' ? '' : `: ${this.typeName(fn.returnType)}`;
    return `fun ${name || fn.name}(${params})${ret}`;
  }
  emitProgram(program: Program): string {
    const lines: string[] = ['import kotlin.math.*', ''];
    for (const fn of program.functions) {
      lines.push(...this.braceFunction(fn, this.functionHeader(fn)));
      lines.push('');
    }
    lines.push(...this.braceFunction(program.main, 'fun main()'));
    return lines.join('\n') + '\n';
  }
}

/* ------------------------------------------------------------------ */
/*  Dart                                                               */
/* ------------------------------------------------------------------ */

class DartEmitter extends Emitter {
  id: LanguageId = 'dart';
  filename = 'main.dart';

  typeName(t: DataType | 'void'): string {
    if (isListType(t)) return this.listTypeName(listElem(t));
    switch (t) {
      case 'int':
        return 'int';
      case 'float':
        return 'double';
      case 'bool':
        return 'bool';
      case 'string':
        return 'String';
      case 'void':
        return 'void';
    }
  }
  defaultCode(t: DataType): string {
    if (isListType(t)) return this.emptyListCode(listElem(t));
    switch (t) {
      case 'int':
        return '0';
      case 'float':
        return '0.0';
      case 'bool':
        return 'false';
      case 'string':
        return '""';
    }
  }
  intLiteral(n: number): string {
    return String(Math.trunc(n));
  }
  boolLiteral(v: boolean): string {
    return v ? 'true' : 'false';
  }
  stringLiteral(s: string): string {
    return escapeString(s);
  }
  localDecl(name: string, type: DataType): string {
    return `${this.typeName(type)} ${name} = ${this.defaultCode(type)};`;
  }
  assign(name: string, code: string): string {
    return `${name} = ${code};`;
  }
  cast(code: string, _from: DataType, to: DataType): string {
    if (to === 'float') return `(${code}).toDouble()`;
    if (to === 'int') return `(${code}).toInt()`;
    if (to === 'string') return `(${code}).toString()`;
    return code;
  }
  symbol(op: BinaryOp): string {
    return op;
  }
  concatExpr(_e: Expr, left: string, right: string, lt: DataType, rt: DataType): { code: string; prec: number } {
    const l = lt === 'string' ? left : `(${left}).toString()`;
    const r = rt === 'string' ? right : `(${right}).toString()`;
    return { code: `${l} + ${r}`, prec: 5 };
  }
  intDivideExpr(left: string, right: string): { code: string; prec: number } {
    return { code: `${left} ~/ ${right}`, prec: 6 };
  }
  mathExpr(fn: MathFn, args: string[], type: DataType): string {
    const a = args[0];
    const b = args[1];
    const whole = type === 'int';
    switch (fn) {
      case 'abs':
        return `(${a}).abs()`;
      case 'min':
        return `min(${a}, ${b})`;
      case 'max':
        return `max(${a}, ${b})`;
      case 'floor':
        return whole ? `(${a}).floor()` : `(${a}).floorToDouble()`;
      case 'ceil':
        return whole ? `(${a}).ceil()` : `(${a}).ceilToDouble()`;
      case 'round':
        return whole ? `(${a}).round()` : `(${a}).roundToDouble()`;
      case 'sqrt':
        return whole ? `sqrt((${a}).toDouble()).toInt()` : `sqrt(${a})`;
      case 'pow':
        return whole ? `pow(${a}, ${b}).toInt()` : `pow(${a}, ${b}).toDouble()`;
    }
  }
  callExpr(name: string, args: string[]): string {
    return `${name}(${args.join(', ')})`;
  }
  lengthExpr(arg: string): string {
    return `${arg}.length`;
  }
  listTypeName(elem: PrimitiveType): string {
    return `List<${this.typeName(elem)}>`;
  }
  emptyListCode(elem: PrimitiveType): string {
    return `<${this.typeName(elem)}>[]`;
  }
  listGetExpr(list: string, index: string): string {
    return `${list}[${index}]`;
  }
  listLenExpr(list: string): string {
    return `${list}.length`;
  }
  listPushStmt(name: string, value: string): string {
    return `${name}.add(${value});`;
  }
  listSetStmt(name: string, index: string, value: string): string {
    return `${name}[${index}] = ${value};`;
  }
  forEachOpen(item: string, list: string): string {
    return `for (var ${item} in ${list}) {`;
  }
  printLines(code: string): string[] {
    return [`print(${code})`];
  }
  exprStatement(code: string): string[] {
    return [`${code};`];
  }
  returnLine(code?: string): string {
    return code === undefined ? 'return;' : `return ${code};`;
  }
  condition(cond: string): string {
    return `(${cond})`;
  }
  ifParts(): IfParts {
    return { open: 'if ', close: ' {', elseOpen: '} else {', empty: '' };
  }
  whileOpen(cond: string): string {
    return `while (${cond}) {`;
  }
  forOpen(index: string, first: string, last: string, step: number): string {
    return `for (int ${index} = ${first}; ${index} < ${last}; ${index} += ${step}) {`;
  }
  functionHeader(fn: CompiledFunc, name?: string): string {
    const params = fn.params.map((p) => `${this.typeName(p.type)} ${p.name}`).join(', ');
    return `${this.typeName(fn.returnType)} ${name || fn.name}(${params})`;
  }
  emitProgram(program: Program): string {
    const lines: string[] = ["import 'dart:math';", ''];
    for (const fn of program.functions) {
      lines.push(...this.braceFunction(fn, this.functionHeader(fn)));
      lines.push('');
    }
    lines.push(...this.braceFunction(program.main, 'void main()'));
    return lines.join('\n') + '\n';
  }
}

/* ------------------------------------------------------------------ */
/*  Swift                                                              */
/* ------------------------------------------------------------------ */

class SwiftEmitter extends Emitter {
  id: LanguageId = 'swift';
  filename = 'main.swift';

  typeName(t: DataType | 'void'): string {
    if (isListType(t)) return this.listTypeName(listElem(t));
    switch (t) {
      case 'int':
        return 'Int';
      case 'float':
        return 'Double';
      case 'bool':
        return 'Bool';
      case 'string':
        return 'String';
      case 'void':
        return 'Void';
    }
  }
  defaultCode(t: DataType): string {
    if (isListType(t)) return this.emptyListCode(listElem(t));
    switch (t) {
      case 'int':
        return '0';
      case 'float':
        return '0.0';
      case 'bool':
        return 'false';
      case 'string':
        return '""';
    }
  }
  intLiteral(n: number): string {
    return String(Math.trunc(n));
  }
  boolLiteral(v: boolean): string {
    return v ? 'true' : 'false';
  }
  stringLiteral(s: string): string {
    return escapeString(s);
  }
  localDecl(name: string, type: DataType): string {
    return `var ${name}: ${this.typeName(type)} = ${this.defaultCode(type)}`;
  }
  assign(name: string, code: string): string {
    return `${name} = ${code}`;
  }
  cast(code: string, _from: DataType, to: DataType): string {
    if (to === 'float') return `Double(${code})`;
    if (to === 'int') return `Int(${code})`;
    if (to === 'string') return `String(${code})`;
    return code;
  }
  symbol(op: BinaryOp): string {
    return op;
  }
  concatExpr(_e: Expr, left: string, right: string, lt: DataType, rt: DataType): { code: string; prec: number } {
    const l = lt === 'string' ? left : `String(${left})`;
    const r = rt === 'string' ? right : `String(${right})`;
    return { code: `${l} + ${r}`, prec: 5 };
  }
  intDivideExpr(left: string, right: string): { code: string; prec: number } {
    return { code: `${left} / ${right}`, prec: 6 };
  }
  mathExpr(fn: MathFn, args: string[], type: DataType): string {
    const a = args[0];
    const b = args[1];
    const whole = type === 'int';
    switch (fn) {
      case 'abs':
        return `abs(${a})`;
      case 'min':
        return `min(${a}, ${b})`;
      case 'max':
        return `max(${a}, ${b})`;
      case 'floor':
        return whole ? `Int(floor(Double(${a})))` : `floor(${a})`;
      case 'ceil':
        return whole ? `Int(ceil(Double(${a})))` : `ceil(${a})`;
      case 'round':
        return whole ? `Int(round(Double(${a})))` : `round(${a})`;
      case 'sqrt':
        return whole ? `Int(sqrt(Double(${a})))` : `sqrt(${a})`;
      case 'pow':
        return whole ? `Int(pow(Double(${a}), Double(${b})))` : `pow(${a}, ${b})`;
    }
  }
  callExpr(name: string, args: string[]): string {
    return `${name}(${args.join(', ')})`;
  }
  lengthExpr(arg: string): string {
    return `${arg}.count`;
  }
  listTypeName(elem: PrimitiveType): string {
    return `[${this.typeName(elem)}]`;
  }
  emptyListCode(elem: PrimitiveType): string {
    return `${this.listTypeName(elem)}()`;
  }
  listGetExpr(list: string, index: string): string {
    return `${list}[${index}]`;
  }
  listLenExpr(list: string): string {
    return `${list}.count`;
  }
  listPushStmt(name: string, value: string): string {
    return `${name}.append(${value})`;
  }
  listSetStmt(name: string, index: string, value: string): string {
    return `${name}[${index}] = ${value}`;
  }
  forEachOpen(item: string, list: string): string {
    return `for ${item} in ${list} {`;
  }
  printLines(code: string): string[] {
    return [`print(${code})`];
  }
  exprStatement(code: string): string[] {
    return [code];
  }
  returnLine(code?: string): string {
    return code === undefined ? 'return' : `return ${code}`;
  }
  condition(cond: string): string {
    return `(${cond})`;
  }
  ifParts(): IfParts {
    return { open: 'if ', close: ' {', elseOpen: '} else {', empty: '' };
  }
  whileOpen(cond: string): string {
    return `while (${cond}) {`;
  }
  forOpen(index: string, first: string, last: string, step: number): string {
    return `for ${index} in stride(from: ${first}, to: ${last}, by: ${step}) {`;
  }
  functionHeader(fn: CompiledFunc, name?: string): string {
    const params = fn.params.map((p) => `_ ${p.name}: ${this.typeName(p.type)}`).join(', ');
    const ret = fn.returnType === 'void' ? '' : ` -> ${this.typeName(fn.returnType)}`;
    return `func ${name || fn.name}(${params})${ret}`;
  }
  emitProgram(program: Program): string {
    const lines: string[] = ['import Foundation', ''];
    for (const fn of program.functions) {
      lines.push(...this.braceFunction(fn, this.functionHeader(fn)));
      lines.push('');
    }
    lines.push(...this.braceFunction(program.main, 'func main()'));
    lines.push('');
    lines.push('main()');
    return lines.join('\n') + '\n';
  }
}

/* ------------------------------------------------------------------ */
/*  Arduino                                                            */
/* ------------------------------------------------------------------ */

class ArduinoEmitter extends Emitter {
  id: LanguageId = 'arduino';
  filename = 'main.ino';

  typeName(t: DataType | 'void'): string {
    if (isListType(t)) return this.listTypeName(listElem(t));
    switch (t) {
      case 'int':
        return 'int';
      case 'float':
        return 'double';
      case 'bool':
        return 'bool';
      case 'string':
        return 'String';
      case 'void':
        return 'void';
    }
  }
  defaultCode(t: DataType): string {
    if (isListType(t)) return this.emptyListCode(listElem(t));
    switch (t) {
      case 'int':
        return '0';
      case 'float':
        return '0.0';
      case 'bool':
        return 'false';
      case 'string':
        return '""';
    }
  }
  intLiteral(n: number): string {
    return String(Math.trunc(n));
  }
  boolLiteral(v: boolean): string {
    return v ? 'true' : 'false';
  }
  stringLiteral(s: string): string {
    return escapeString(s);
  }
  localDecl(name: string, type: DataType): string {
    return `${this.typeName(type)} ${name} = ${this.defaultCode(type)};`;
  }
  assign(name: string, code: string): string {
    return `${name} = ${code};`;
  }
  cast(code: string, _from: DataType, to: DataType): string {
    if (to === 'string') return `String(${code})`;
    return `static_cast<${this.typeName(to)}>(${code})`;
  }
  symbol(op: BinaryOp): string {
    return op;
  }
  concatExpr(_e: Expr, left: string, right: string): { code: string; prec: number } {
    return { code: `String(${left}) + String(${right})`, prec: 5 };
  }
  intDivideExpr(left: string, right: string): { code: string; prec: number } {
    return { code: `${left} / ${right}`, prec: 6 };
  }
  mathExpr(fn: MathFn, args: string[], type: DataType): string {
    const a = args[0];
    const b = args[1];
    const whole = type === 'int';
    switch (fn) {
      case 'abs':
        return whole ? `abs(${a})` : `fabs(${a})`;
      case 'min':
        return `min(${a}, ${b})`;
      case 'max':
        return `max(${a}, ${b})`;
      case 'floor':
        return whole ? `((int)floor(${a}))` : `floor(${a})`;
      case 'ceil':
        return whole ? `((int)ceil(${a}))` : `ceil(${a})`;
      case 'round':
        return whole ? `((int)round(${a}))` : `round(${a})`;
      case 'sqrt':
        return whole ? `((int)sqrt(${a}))` : `sqrt(${a})`;
      case 'pow':
        return whole ? `((int)pow(${a}, ${b}))` : `pow(${a}, ${b})`;
    }
  }
  callExpr(name: string, args: string[]): string {
    return `${name}(${args.join(', ')})`;
  }
  lengthExpr(arg: string): string {
    return `${arg}.length()`;
  }
  listTypeName(elem: PrimitiveType): string {
    return `std::vector<${this.typeName(elem)}>`;
  }
  emptyListCode(elem: PrimitiveType): string {
    return `${this.listTypeName(elem)}()`;
  }
  listGetExpr(list: string, index: string): string {
    return `${list}.at(${index})`;
  }
  listLenExpr(list: string): string {
    return `${list}.size()`;
  }
  listPushStmt(name: string, value: string): string {
    return `${name}.push_back(${value});`;
  }
  listSetStmt(name: string, index: string, value: string): string {
    return `${name}.at(${index}) = ${value};`;
  }
  forEachOpen(item: string, list: string, elem: PrimitiveType): string {
    return `for (${this.typeName(elem)} ${item} : ${list}) {`;
  }
  printLines(code: string): string[] {
    return [`Serial.println(${code});`];
  }
  exprStatement(code: string): string[] {
    return [`${code};`];
  }
  returnLine(code?: string): string {
    return code === undefined ? 'return;' : `return ${code};`;
  }
  condition(cond: string): string {
    return `(${cond})`;
  }
  ifParts(): IfParts {
    return { open: 'if ', close: ' {', elseOpen: '} else {', empty: '' };
  }
  whileOpen(cond: string): string {
    return `while (${cond}) {`;
  }
  forOpen(index: string, first: string, last: string, step: number): string {
    return `for (int ${index} = ${first}; ${index} < ${last}; ${index} += ${step}) {`;
  }
  functionHeader(fn: CompiledFunc, name?: string): string {
    const params = fn.params.map((p) => `${this.typeName(p.type)} ${p.name}`).join(', ');
    return `${this.typeName(fn.returnType)} ${name || fn.name}(${params})`;
  }
  emitProgram(program: Program): string {
    const lines: string[] = ['#include <Arduino.h>'];
    if (programUsesLists(program)) lines.push('#include <vector>');
    lines.push('');
    for (const fn of program.functions) {
      const params = fn.params.map((p) => `${this.typeName(p.type)} ${p.name}`).join(', ');
      lines.push(`${this.typeName(fn.returnType)} ${fn.name}(${params});`);
    }
    if (program.functions.length) lines.push('');
    for (const fn of program.functions) {
      lines.push(...this.braceFunction(fn, this.functionHeader(fn)));
      lines.push('');
    }
    lines.push('void setup()');
    lines.push('{');
    const body = ['Serial.begin(115200);', ...this.functionBody(program.main)];
    lines.push(...indentLines(body, 1));
    lines.push('}');
    lines.push('');
    lines.push('void loop()');
    lines.push('{');
    lines.push('}');
    return lines.join('\n') + '\n';
  }
}

const EMITTERS: Record<LanguageId, Emitter> = {
  python: new PythonEmitter(),
  javascript: new JsEmitter(),
  typescript: new TsEmitter(),
  csharp: new CSharpEmitter(),
  java: new JavaEmitter(),
  cpp: new CppEmitter(),
  go: new GoEmitter(),
  rust: new RustEmitter(),
  kotlin: new KotlinEmitter(),
  dart: new DartEmitter(),
  swift: new SwiftEmitter(),
  arduino: new ArduinoEmitter(),
};

export function getEmitter(language: LanguageId): Emitter {
  return EMITTERS[language];
}
