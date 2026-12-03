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

export class CppEmitter extends Emitter {
  id: LanguageId = 'cpp';
  filename = 'main.cpp';

  typeName(t: DataType | 'void'): string {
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
      case 'list':
        return 'std::vector<int>';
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
        return '{}';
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
    return `static_cast<${this.typeName(to)}>(${code})`;
  }
  symbol(op: BinaryOp): string {
    return op;
  }
  concatExpr(e: Extract<Expr, { k: 'binary' }>, left: string, right: string, lt: DataType, rt: DataType): { code: string; prec: number } {
    const wrapOperand = (code: string, type: DataType, expr: Expr): string => {
      if (type === 'bool') return this.boolText(code);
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
  lengthExpr(arg: string, type: DataType): string {
    return `${arg}.size()`;
  }
  listLiteral(items: string[]): string {
    return `std::vector<int>{${items.join(', ')}}`;
  }
  indexExpr(target: string, at: string): string {
    return `${target}[${at}]`;
  }
  pushStatement(target: string, value: string): string {
    return `${target}.push_back(${value});`;
  }
  setIndexStatement(target: string, at: string, value: string): string {
    return `${target}[${at}] = ${value};`;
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
  boolText(code: string): string {
    return `${BOOL_TEXT_FN}(${code})`;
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
  emitProgram(program: Program, directives: string[]): string {
    const flags = analyze(program);
    const standard = ['#include <iostream>', '#include <string>', '#include <cmath>', '#include <algorithm>'];
    if (flags.list || declaresList(program)) standard.push('#include <vector>');
    const lines: string[] = [...directives];
    for (const include of standard) {
      if (!directives.some((line) => line.trim() === include)) lines.push(include);
    }
    lines.push('');
    if (flags.boolText) {
      lines.push(
        `std::string ${BOOL_TEXT_FN}(bool value)`,
        '{',
        '    if (value)',
        '    {',
        '        return "true";',
        '    }',
        '    return "false";',
        '}',
        ''
      );
    }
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

