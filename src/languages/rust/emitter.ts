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

export class RustEmitter extends Emitter {
  id: LanguageId = 'rust';
  filename = 'main.rs';

  typeName(t: DataType | 'void'): string {
    switch (t) {
      case 'int':
        return 'i32';
      case 'float':
        return 'f64';
      case 'bool':
        return 'bool';
      case 'string':
        return 'String';
      case 'list':
        return 'Vec<i32>';
      case 'void':
        return '()';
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
        return 'String::new()';
      case 'list':
        return 'Vec::new()';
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
  lengthExpr(arg: string, type: DataType): string {
    return `(${arg}).len()`;
  }
  listLiteral(items: string[]): string {
    return `vec![${items.join(', ')}]`;
  }
  indexExpr(target: string, at: string): string {
    return `${target}[(${at}) as usize]`;
  }
  pushStatement(target: string, value: string): string {
    return `${target}.push(${value});`;
  }
  setIndexStatement(target: string, at: string, value: string): string {
    return `${target}[(${at}) as usize] = ${value};`;
  }
  foreachOpen(name: string, iterable: string): string {
    return `for ${name} in ${iterable}.clone() {`;
  }
  breakStatement(): string {
    return 'break;';
  }
  continueStatement(): string {
    return 'continue;';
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
  emitProgram(program: Program, directives: string[]): string {
    const lines: string[] = [...directives];
    if (directives.length) lines.push('');
    for (const fn of program.functions) {
      lines.push(...this.braceFunction(fn, this.functionHeader(fn)));
      lines.push('');
    }
    lines.push(...this.braceFunction(program.main, 'fn main()'));
    return lines.join('\n') + '\n';
  }
}

