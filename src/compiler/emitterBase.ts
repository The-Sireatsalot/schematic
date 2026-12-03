import type {
  DataType,
  LanguageId,
  BinaryOp,
  MathFn,
} from '../types';
import { formatFloat, escapeString } from '../util';
import {
  BOOL_TEXT_FN,
  type CompiledFunc,
  type Expr,
  type Program,
  type Stmt,
  defaultValue,
  stmtReads,
  typeOf,
} from './ir';

const IND = '    ';

export function pad(level: number): string {
  return IND.repeat(level);
}

export function indentLines(lines: string[], levels = 1): string[] {
  return lines.map((line) => (line.length ? pad(levels) + line : line));
}

interface EmitFlags {
  math: boolean;
  print: boolean;
  concat: boolean;
  fmt: boolean;
  string: boolean;
  list: boolean;
  boolText: boolean;
}

function scanExpr(e: Expr, flags: EmitFlags) {
  switch (e.k) {
    case 'math':
      flags.math = true;
      e.args.forEach((a) => scanExpr(a, flags));
      break;
    case 'binary':
      if (e.op === '+' && e.type === 'string') {
        flags.concat = true;
        if (typeOf(e.left) === 'bool' || typeOf(e.right) === 'bool') flags.boolText = true;
      }
      scanExpr(e.left, flags);
      scanExpr(e.right, flags);
      break;
    case 'unary':
      scanExpr(e.expr, flags);
      break;
    case 'len':
      flags.string = true;
      if (typeOf(e.arg) === 'list') flags.list = true;
      scanExpr(e.arg, flags);
      break;
    case 'list':
      flags.list = true;
      e.items.forEach((item) => scanExpr(item, flags));
      break;
    case 'index':
      flags.list = true;
      scanExpr(e.target, flags);
      scanExpr(e.at, flags);
      break;
    case 'call':
      e.args.forEach((a) => scanExpr(a, flags));
      break;
    case 'str':
      flags.string = true;
      break;
    default:
      break;
  }
}

function scanStmts(stmts: Stmt[], flags: EmitFlags) {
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
      case 'foreach':
        flags.list = true;
        scanExpr(s.iterable, flags);
        scanStmts(s.body, flags);
        break;
      case 'push':
      case 'setIndex':
        flags.list = true;
        scanExpr(s.target, flags);
        if (s.k === 'setIndex') scanExpr(s.at, flags);
        scanExpr(s.value, flags);
        break;
      case 'set':
        scanExpr(s.value, flags);
        break;
      case 'print':
        flags.print = true;
        if (typeOf(s.value) === 'bool') flags.boolText = true;
        scanExpr(s.value, flags);
        break;
      case 'expr':
        scanExpr(s.value, flags);
        break;
      case 'return':
        if (s.value) {
          if (typeOf(s.value) === 'bool') flags.boolText = true;
          scanExpr(s.value, flags);
        }
        break;
      default:
        break;
    }
  }
}

export function analyze(program: Program) {
  const flags: EmitFlags = {
    math: false,
    print: false,
    concat: false,
    fmt: false,
    string: false,
    list: false,
    boolText: false,
  };
  scanStmts(program.main.body, flags);
  for (const fn of program.functions) scanStmts(fn.body, flags);
  return flags;
}

export function declaresList(program: Program): boolean {
  const all = [program.main, ...program.functions];
  return all.some(
    (fn) =>
      fn.locals.some((l) => l.type === 'list') ||
      fn.params.some((p) => p.type === 'list') ||
      fn.returnType === 'list'
  );
}

export const PRECEDENCE: Record<BinaryOp, number> = {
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

export const ATOM_PREC = 9;

export function wrapCode(code: string, prec: number, parent: number): string {
  return prec < parent ? `(${code})` : code;
}

export interface IfParts {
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
  abstract lengthExpr(arg: string, type: DataType): string;
  abstract listLiteral(items: string[]): string;
  abstract indexExpr(target: string, at: string): string;
  abstract pushStatement(target: string, value: string): string;
  abstract setIndexStatement(target: string, at: string, value: string): string;
  abstract foreachOpen(name: string, iterable: string): string;
  abstract breakStatement(): string;
  abstract continueStatement(): string;
  abstract printLines(code: string, type: DataType): string[];
  abstract exprStatement(code: string): string[];
  abstract returnLine(code?: string): string;
  abstract condition(cond: string): string;
  abstract ifParts(): IfParts;
  abstract whileOpen(cond: string): string;
  abstract forOpen(index: string, first: string, last: string, step: number): string;
  abstract functionHeader(fn: CompiledFunc, name?: string): string;
  abstract emitProgram(program: Program, directives: string[]): string;

  loopPrologue(_index: string, _fn: CompiledFunc, _body: Stmt[]): string | null {
    return null;
  }

  foreachPrologue(_name: string, _body: Stmt[]): string | null {
    return null;
  }

  /**
   * Most targets already spell booleans as `true`/`false`. Python, C# and C++
   * do not, so they route printed/converted booleans through a generated
   * helper (see BOOL_TEXT_FN) and override this.
   */
  boolText(code: string): string {
    return code;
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
        return this.lengthExpr(this.renderExpr(e.arg), typeOf(e.arg));
      case 'list':
        return this.listLiteral(e.items.map((item) => this.renderExpr(item)));
      case 'index':
        return this.indexExpr(this.renderExpr(e.target), this.renderExpr(e.at));
      case 'call':
        return this.callExpr(e.name, this.renderArgs(e.args, e.argTypes));
      case 'math':
        return this.mathExpr(
          e.fn,
          e.args.map((a) => this.coerce(a, e.type)),
          e.type
        );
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
        if (e.op === '%' && e.type === 'int') {
          const out = this.moduloExpr(this.renderExpr(e.left, 7), this.renderExpr(e.right, 7));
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

  /** Truncation-based integer remainder. Overridden where `%` floors. */
  moduloExpr(left: string, right: string): { code: string; prec: number } {
    return { code: `${left} % ${right}`, prec: PRECEDENCE['%'] };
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
          const type = typeOf(s.value);
          const rendered = this.renderExpr(s.value);
          const shown = type === 'bool' ? this.boolText(rendered) : rendered;
          for (const line of this.printLines(shown, type)) out.push(pad(level) + line);
          break;
        }
        case 'expr': {
          const rendered = this.exprStatement(this.renderExpr(s.value));
          for (const line of rendered) out.push(pad(level) + line);
          break;
        }
        case 'push': {
          out.push(pad(level) + this.pushStatement(this.renderExpr(s.target), this.renderExpr(s.value)));
          break;
        }
        case 'setIndex': {
          out.push(
            pad(level) +
              this.setIndexStatement(this.renderExpr(s.target), this.renderExpr(s.at), this.renderExpr(s.value))
          );
          break;
        }
        case 'foreach': {
          out.push(pad(level) + this.foreachOpen(s.name, this.renderExpr(s.iterable)));
          const pro = this.foreachPrologue(s.name, s.body);
          const body = this.emitStatements(s.body, fn, level + 1, vars);
          if (pro) body.unshift(pad(level + 1) + pro);
          if (body.length) out.push(...body);
          else if (this.emptyBody()) out.push(pad(level + 1) + this.emptyBody());
          if (this.blockClose()) out.push(pad(level) + this.blockClose());
          break;
        }
        case 'break': {
          out.push(pad(level) + this.breakStatement());
          break;
        }
        case 'continue': {
          out.push(pad(level) + this.continueStatement());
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

