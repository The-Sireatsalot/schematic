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

export class JsEmitter extends Emitter {
  id: LanguageId = 'javascript';
  filename = 'main.js';
  ts = false;

  typeName(t: DataType | 'void'): string {
    if (this.ts) {
      if (t === 'int' || t === 'float') return 'number';
      if (t === 'void') return 'void';
      if (t === 'bool') return 'boolean';
      if (t === 'list') return 'number[]';
      return t;
    }
    return '';
  }
  defaultCode(t: DataType): string {
    switch (t) {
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
  lengthExpr(arg: string, type: DataType): string {
    return `${arg}.length`;
  }
  listLiteral(items: string[]): string {
    return `[${items.join(', ')}]`;
  }
  indexExpr(target: string, at: string): string {
    return `${target}[${at}]`;
  }
  pushStatement(target: string, value: string): string {
    return `${target}.push(${value});`;
  }
  setIndexStatement(target: string, at: string, value: string): string {
    return `${target}[${at}] = ${value};`;
  }
  foreachOpen(name: string, iterable: string): string {
    return `for (const ${name} of ${iterable}) {`;
  }
  breakStatement(): string {
    return 'break;';
  }
  continueStatement(): string {
    return 'continue;';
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
  emitProgram(program: Program, directives: string[]): string {
    const lines: string[] = [...directives];
    if (directives.length) lines.push('');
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

