import {
  Emitter,
  ATOM_PREC,
  PRECEDENCE,
  analyze,
  declaresList,
  indentLines,
  pad,
  wrapCode,
  type IfParts,
} from '../../compiler/emitterBase';
import {
  BOOL_TEXT_FN,
  type CompiledFunc,
  type Expr,
  type Program,
  type Stmt,
  defaultValue,
  stmtReads,
  typeOf,
} from '../../compiler/ir';
import type { BinaryOp, DataType, LanguageId, MathFn } from '../../types';
import { escapeString, formatFloat } from '../../util';

export class PythonEmitter extends Emitter {
  id: LanguageId = 'python';
  filename = 'main.py';

  typeName(t: DataType | 'void'): string {
    if (t === 'string') return 'str';
    if (t === 'void') return 'None';
    if (t === 'list') return 'list[int]';
    return t;
  }
  defaultCode(t: DataType): string {
    switch (t) {
      case 'int':
        return '0';
      case 'float':
        return '0.0';
      case 'bool':
        return 'False';
      case 'string':
        return '""';
      case 'list':
        return '[]';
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
    const stringify = (code: string, type: DataType) =>
      type === 'string' ? code : type === 'bool' ? this.boolText(code) : `str(${code})`;
    const l = stringify(left, lt);
    const r = stringify(right, rt);
    return { code: `${l} + ${r}`, prec: 5 };
  }
  intDivideExpr(left: string, right: string): { code: string; prec: number } {
    // Schematic defines integer division as truncation toward zero, which six of
    // the eight targets do natively. Python's `//` floors, so convert explicitly.
    // The quotient of two 32-bit-range ints is exact in float64.
    return { code: `int(${left} / ${right})`, prec: ATOM_PREC };
  }
  moduloExpr(left: string, right: string): { code: string; prec: number } {
    // a - b * trunc(a / b): the same remainder rule as C, Go, Rust, C# and Java.
    // Precedence 5 lets the caller add parentheses only where they are needed,
    // which keeps the emitted form stable across a re-import.
    return { code: `${left} - ${right} * int(${left} / ${right})`, prec: 5 };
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
  lengthExpr(arg: string, type: DataType): string {
    return `len(${arg})`;
  }
  listLiteral(items: string[]): string {
    return `[${items.join(', ')}]`;
  }
  indexExpr(target: string, at: string): string {
    return `${target}[${at}]`;
  }
  pushStatement(target: string, value: string): string {
    return `${target}.append(${value})`;
  }
  setIndexStatement(target: string, at: string, value: string): string {
    return `${target}[${at}] = ${value}`;
  }
  foreachOpen(name: string, iterable: string): string {
    return `for ${name} in ${iterable}:`;
  }
  breakStatement(): string {
    return 'break';
  }
  continueStatement(): string {
    return 'continue';
  }
  boolText(code: string): string {
    return `${BOOL_TEXT_FN}(${code})`;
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
  emitProgram(program: Program, directives: string[]): string {
    const flags = analyze(program);
    const lines: string[] = [...directives];
    if (flags.math && !directives.some((line) => /^import\s+math\b/.test(line.trim()))) {
      lines.push('import math');
    }
    if (lines.length) lines.push('');
    if (flags.boolText) {
      lines.push(`def ${BOOL_TEXT_FN}(value: bool) -> str:`);
      lines.push('    if value:');
      lines.push('        return "true"');
      lines.push('    return "false"');
      lines.push('');
    }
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

