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

export class GoEmitter extends Emitter {
  id: LanguageId = 'go';
  filename = 'main.go';

  typeName(t: DataType | 'void'): string {
    switch (t) {
      case 'int':
        return 'int';
      case 'float':
        return 'float64';
      case 'bool':
        return 'bool';
      case 'string':
        return 'string';
      case 'list':
        return '[]int';
      case 'void':
        return '';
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
        return '[]int{}';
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
  lengthExpr(arg: string, type: DataType): string {
    return `len(${arg})`;
  }
  listLiteral(items: string[]): string {
    return `[]int{${items.join(', ')}}`;
  }
  indexExpr(target: string, at: string): string {
    return `${target}[${at}]`;
  }
  pushStatement(target: string, value: string): string {
    return `${target} = append(${target}, ${value})`;
  }
  setIndexStatement(target: string, at: string, value: string): string {
    return `${target}[${at}] = ${value}`;
  }
  foreachOpen(name: string, iterable: string): string {
    return `for _, ${name} := range ${iterable} {`;
  }
  breakStatement(): string {
    return 'break';
  }
  continueStatement(): string {
    return 'continue';
  }
  foreachPrologue(name: string, body: Stmt[]): string | null {
    const reads = new Set<string>();
    stmtReads(body, reads);
    return reads.has(name) ? null : `_ = ${name}`;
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
  emitProgram(program: Program, directives: string[]): string {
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
      }
    };
    allStmts.forEach((f) => scanS(f.body));
    const lines: string[] = ['package main', ''];
    const header = directives.join('\n');
    const imports: string[] = [];
    if (needsFmt && !header.includes('"fmt"')) imports.push('"fmt"');
    if (needsMath && !header.includes('"math"')) imports.push('"math"');
    if (imports.length === 1) {
      lines.push(`import ${imports[0]}`);
    } else if (imports.length > 1) {
      lines.push('import (');
      for (const im of imports) lines.push(`\t${im}`);
      lines.push(')');
    }
    // Synthesised imports come first, then the user's header, so a re-import
    // captures a stable order and re-emits byte-identically.
    if (directives.length) lines.push(...directives);
    if (imports.length || directives.length) lines.push('');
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

