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

export class CSharpEmitter extends Emitter {
  id: LanguageId = 'csharp';
  filename = 'Program.cs';

  typeName(t: DataType | 'void'): string {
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
      case 'list':
        return 'List<int>';
    }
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
        return 'new List<int>()';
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
  symbol(op: BinaryOp): string {
    if (op === '&&') return '&&';
    if (op === '||') return '||';
    return op;
  }
  concatExpr(_e: Expr, left: string, right: string, lt: DataType, rt: DataType): { code: string; prec: number } {
    const l = lt === 'bool' ? this.boolText(left) : left;
    const r = rt === 'bool' ? this.boolText(right) : right;
    return { code: `${l} + ${r}`, prec: 5 };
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
  lengthExpr(arg: string, type: DataType): string {
    return type === 'list' ? `${arg}.Count` : `${arg}.Length`;
  }
  listLiteral(items: string[]): string {
    return items.length ? `new List<int> { ${items.join(', ')} }` : 'new List<int>()';
  }
  indexExpr(target: string, at: string): string {
    return `${target}[${at}]`;
  }
  pushStatement(target: string, value: string): string {
    return `${target}.Add(${value});`;
  }
  setIndexStatement(target: string, at: string, value: string): string {
    return `${target}[${at}] = ${value};`;
  }
  foreachOpen(name: string, iterable: string): string {
    return `foreach (int ${name} in ${iterable}) {`;
  }
  breakStatement(): string {
    return 'break;';
  }
  continueStatement(): string {
    return 'continue;';
  }
  boolText(code: string): string {
    return `${BOOL_TEXT_FN}(${code})`;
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
  emitProgram(program: Program, directives: string[]): string {
    const flags = analyze(program);
    const lines: string[] = [...directives];
    if (!directives.some((line) => line.trim() === 'using System;')) lines.push('using System;');
    if (
      (flags.list || declaresList(program)) &&
      !directives.some((line) => line.trim() === 'using System.Collections.Generic;')
    ) {
      lines.push('using System.Collections.Generic;');
    }
    lines.push('', 'class Program', '{');
    if (flags.boolText) {
      lines.push(
        `    static string ${BOOL_TEXT_FN}(bool value)`,
        '    {',
        '        if (value)',
        '        {',
        '            return "true";',
        '        }',
        '        return "false";',
        '    }',
        ''
      );
    }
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

