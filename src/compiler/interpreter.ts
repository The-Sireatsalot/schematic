import type { DataType } from '../types';
import { isListType } from '../types';
import type { CompiledFunc, Expr, Program, Stmt } from './ir';
import { typeOf } from './ir';

export interface RunResult {
  lines: string[];
  steps: number;
  error: string | null;
  finished: boolean;
}

type Value = number | string | boolean | Value[];

const MAX_STEPS = 200_000;
const MAX_LINES = 5_000;
const MAX_DEPTH = 64;

class RuntimeError extends Error {}

function defaultFor(type: DataType): Value {
  if (isListType(type)) return [];
  switch (type) {
    case 'int':
    case 'float':
      return 0;
    case 'bool':
      return false;
    case 'string':
      return '';
  }
}

function text(value: Value): string {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) return value.map((v) => text(v)).join(', ');
  return String(value);
}

function display(value: Value, type: DataType): string {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) return `[${value.map((v) => text(v)).join(', ')}]`;
  if (typeof value === 'number' && type === 'float' && Number.isInteger(value)) return value.toFixed(1);
  return String(value);
}

function number(value: Value): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Runs the compiled program inside the app. This is a simulation of the graph
 * logic, not the target language runtime, so every language gives the same
 * result. It has hard limits so a bad graph cannot freeze the app.
 */
export function runProgram(program: Program): RunResult {
  const lines: string[] = [];
  let steps = 0;
  let error: string | null = null;

  const functions = new Map<string, CompiledFunc>();
  for (const fn of program.functions) functions.set(fn.name, fn);

  const tick = () => {
    steps += 1;
    if (steps > MAX_STEPS) throw new RuntimeError('Stopped: possible infinite loop.');
  };

  const emit = (line: string) => {
    if (lines.length >= MAX_LINES) throw new RuntimeError('Stopped: output limit reached (5,000 lines). Check for an infinite loop.');
    lines.push(line);
  };

  const callFunction = (fn: CompiledFunc, args: Value[], depth: number): Value => {
    if (depth > MAX_DEPTH) throw new RuntimeError('Call stack is too deep.');
    const scope = new Map<string, Value>();
    fn.params.forEach((param, index) => {
      scope.set(param.name, args[index] ?? defaultFor(param.type));
    });
    for (const local of fn.locals) scope.set(local.name, defaultFor(local.type));
    const result = exec(fn.body, scope, depth);
    if (fn.returnType === 'void') return 0;
    return result.returned ? (result.value ?? 0) : defaultFor(fn.returnType);
  };

  const evalExpr = (expr: Expr, scope: Map<string, Value>, depth: number): Value => {
    switch (expr.k) {
      case 'int':
      case 'float':
        return expr.value;
      case 'bool':
        return expr.value;
      case 'str':
        return expr.value;
      case 'var':
        return scope.get(expr.name) ?? defaultFor(expr.type);
      case 'len':
        return text(evalExpr(expr.arg, scope, depth)).length;
      case 'listEmpty':
        return [];
      case 'listLen': {
        const list = evalExpr(expr.list, scope, depth);
        if (!Array.isArray(list)) throw new RuntimeError('List Length needs a list.');
        return list.length;
      }
      case 'listGet': {
        const list = evalExpr(expr.list, scope, depth);
        if (!Array.isArray(list)) throw new RuntimeError('List Get needs a list.');
        const index = Math.trunc(number(evalExpr(expr.index, scope, depth)));
        if (index < 0 || index >= list.length) {
          throw new RuntimeError(`List index ${index} is out of range (length ${list.length}).`);
        }
        return list[index];
      }
      case 'unary': {
        const value = evalExpr(expr.expr, scope, depth);
        return expr.op === 'not' ? !value : -number(value);
      }
      case 'call': {
        const fn = functions.get(expr.name);
        if (!fn) throw new RuntimeError(`Unknown function "${expr.name}".`);
        const args = expr.args.map((arg) => evalExpr(arg, scope, depth));
        return callFunction(fn, args, depth + 1);
      }
      case 'math': {
        const a = number(evalExpr(expr.args[0], scope, depth));
        const b = expr.args[1] === undefined ? 0 : number(evalExpr(expr.args[1], scope, depth));
        let out: number;
        switch (expr.fn) {
          case 'abs':
            out = Math.abs(a);
            break;
          case 'min':
            out = Math.min(a, b);
            break;
          case 'max':
            out = Math.max(a, b);
            break;
          case 'floor':
            out = Math.floor(a);
            break;
          case 'ceil':
            out = Math.ceil(a);
            break;
          case 'round':
            out = Math.round(a);
            break;
          case 'sqrt':
            if (a < 0) throw new RuntimeError('Square root of a negative number.');
            out = Math.sqrt(a);
            break;
          case 'pow':
            out = Math.pow(a, b);
            break;
        }
        return expr.type === 'int' ? Math.trunc(out) : out;
      }
      case 'binary': {
        if (expr.op === '&&') {
          return Boolean(evalExpr(expr.left, scope, depth)) && Boolean(evalExpr(expr.right, scope, depth));
        }
        if (expr.op === '||') {
          return Boolean(evalExpr(expr.left, scope, depth)) || Boolean(evalExpr(expr.right, scope, depth));
        }
        const left = evalExpr(expr.left, scope, depth);
        const right = evalExpr(expr.right, scope, depth);
        if (expr.op === '+' && expr.type === 'string') return text(left) + text(right);
        if (expr.op === '==') return left === right;
        if (expr.op === '!=') return left !== right;
        if (expr.op === '<') return number(left) < number(right);
        if (expr.op === '<=') return number(left) <= number(right);
        if (expr.op === '>') return number(left) > number(right);
        if (expr.op === '>=') return number(left) >= number(right);
        const a = number(left);
        const b = number(right);
        switch (expr.op) {
          case '+':
            return a + b;
          case '-':
            return a - b;
          case '*':
            return a * b;
          case '/':
            if (b === 0) throw new RuntimeError('Division by zero.');
            return expr.type === 'int' ? Math.trunc(a / b) : a / b;
          case '%':
            if (b === 0) throw new RuntimeError('Division by zero.');
            return a % b;
        }
        return 0;
      }
    }
  };

  const exec = (stmts: Stmt[], scope: Map<string, Value>, depth: number): { returned: boolean; value?: Value } => {
    for (const stmt of stmts) {
      tick();
      switch (stmt.k) {
        case 'set':
          scope.set(stmt.name, evalExpr(stmt.value, scope, depth));
          break;
        case 'print':
          emit(display(evalExpr(stmt.value, scope, depth), typeOf(stmt.value)));
          break;
        case 'expr':
          evalExpr(stmt.value, scope, depth);
          break;
        case 'if': {
          const cond = Boolean(evalExpr(stmt.cond, scope, depth));
          const result = exec(cond ? stmt.then : stmt.else, scope, depth);
          if (result.returned) return result;
          break;
        }
        case 'for': {
          const first = number(evalExpr(stmt.first, scope, depth));
          const last = number(evalExpr(stmt.last, scope, depth));
          const step = stmt.step > 0 ? stmt.step : 1;
          for (let index = first; index < last; index += step) {
            tick();
            scope.set(stmt.index, index);
            const result = exec(stmt.body, scope, depth);
            if (result.returned) return result;
          }
          break;
        }
        case 'while': {
          while (Boolean(evalExpr(stmt.cond, scope, depth))) {
            tick();
            const result = exec(stmt.body, scope, depth);
            if (result.returned) return result;
          }
          break;
        }
        case 'listPush': {
          const list = scope.get(stmt.name);
          if (!Array.isArray(list)) throw new RuntimeError(`"${stmt.name}" is not a list.`);
          list.push(evalExpr(stmt.value, scope, depth));
          break;
        }
        case 'listSet': {
          const list = scope.get(stmt.name);
          if (!Array.isArray(list)) throw new RuntimeError(`"${stmt.name}" is not a list.`);
          const index = Math.trunc(number(evalExpr(stmt.index, scope, depth)));
          if (index < 0 || index >= list.length) {
            throw new RuntimeError(`List index ${index} is out of range (length ${list.length}).`);
          }
          list[index] = evalExpr(stmt.value, scope, depth);
          break;
        }
        case 'forEach': {
          const listValue = scope.get(stmt.name);
          if (!Array.isArray(listValue)) throw new RuntimeError(`"${stmt.name}" is not a list.`);
          const previous = scope.has(stmt.item) ? scope.get(stmt.item) : undefined;
          for (const item of [...listValue]) {
            tick();
            scope.set(stmt.item, item);
            const result = exec(stmt.body, scope, depth);
            if (result.returned) return result;
          }
          if (previous === undefined) scope.delete(stmt.item);
          else scope.set(stmt.item, previous);
          break;
        }
        case 'return':
          return { returned: true, value: stmt.value ? evalExpr(stmt.value, scope, depth) : 0 };
      }
    }
    return { returned: false };
  };

  try {
    callFunction(program.main, [], 0);
  } catch (err) {
    error = err instanceof RuntimeError ? err.message : `Run failed: ${err instanceof Error ? err.message : String(err)}`;
  }

  return { lines, steps, error, finished: error === null };
}
