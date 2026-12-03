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

export class JavaEmitter extends Emitter {
  id: LanguageId = 'java';
  filename = 'Main.java';

  typeName(t: DataType | 'void'): string {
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
      case 'list':
        return 'List<Integer>';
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
        return 'new ArrayList<>()';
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
  lengthExpr(arg: string, type: DataType): string {
    return type === 'list' ? `${arg}.size()` : `${arg}.length()`;
  }
  listLiteral(items: string[]): string {
    return items.length ? `new ArrayList<>(List.of(${items.join(', ')}))` : 'new ArrayList<>()';
  }
  indexExpr(target: string, at: string): string {
    return `${target}.get(${at})`;
  }
  pushStatement(target: string, value: string): string {
    return `${target}.add(${value});`;
  }
  setIndexStatement(target: string, at: string, value: string): string {
    return `${target}.set(${at}, ${value});`;
  }
  foreachOpen(name: string, iterable: string): string {
    return `for (int ${name} : ${iterable}) {`;
  }
  breakStatement(): string {
    return 'break;';
  }
  continueStatement(): string {
    return 'continue;';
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
  emitProgram(program: Program, directives: string[]): string {
    const flags = analyze(program);
    const lines: string[] = [...directives];
    if (flags.list || declaresList(program)) {
      for (const im of ['import java.util.ArrayList;', 'import java.util.List;']) {
        if (!directives.some((line) => line.trim() === im)) lines.push(im);
      }
    }
    if (lines.length) lines.push('');
    lines.push('public class Main', '{');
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

