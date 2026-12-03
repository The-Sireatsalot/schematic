import type { AddonApi } from '../../src/addons/types';
import type { Expr, Program, Stmt } from '../../src/compiler/ir';

/**
 * Lisp Lite — a reference addon target.
 *
 * It prints the IR as s-expressions. The addon only sees the plain `Program`
 * contract, exactly like the built-in emitters, and it is emit-only: Schematic
 * has no importer for it, so `capabilities.importable` is false.
 */

const OPERATORS: Record<string, string> = {
  '+': '+',
  '-': '-',
  '*': '*',
  '/': 'div',
  '%': 'mod',
  '==': '=',
  '!=': '/=',
  '<': '<',
  '<=': '<=',
  '>': '>',
  '>=': '>=',
  '&&': 'and',
  '||': 'or',
};

function expression(e: Expr): string {
  switch (e.k) {
    case 'int':
    case 'float':
      return String(e.value);
    case 'bool':
      return e.value ? '#t' : '#f';
    case 'str':
      return JSON.stringify(e.value);
    case 'var':
      return e.name;
    case 'binary':
      return `(${OPERATORS[e.op]} ${expression(e.left)} ${expression(e.right)})`;
    case 'unary':
      return `(${e.op === 'not' ? 'not' : 'neg'} ${expression(e.expr)})`;
    case 'math':
      return `(${e.fn} ${e.args.map(expression).join(' ')})`;
    case 'len':
      return `(len ${expression(e.arg)})`;
    case 'list':
      return `(list ${e.items.map(expression).join(' ')})`;
    case 'index':
      return `(at ${expression(e.target)} ${expression(e.at)})`;
    case 'call':
      return `(${e.name} ${e.args.map(expression).join(' ')})`;
  }
}

function block(statements: Stmt[], level: number): string[] {
  return statements.flatMap((statement) => statementLines(statement, level));
}

function statementLines(statement: Stmt, level: number): string[] {
  const pad = '  '.repeat(level);
  switch (statement.k) {
    case 'set':
      return [`${pad}(set! ${statement.name} ${expression(statement.value)})`];
    case 'if': {
      const lines = [`${pad}(if ${expression(statement.cond)}`, ...block(statement.then, level + 1)];
      if (statement.else.length) {
        lines.push(`${pad}  (else`, ...block(statement.else, level + 2), `${pad}  )`);
      }
      lines.push(`${pad})`);
      return lines;
    }
    case 'for':
      return [
        `${pad}(for (${statement.index} ${expression(statement.first)} ${expression(statement.last)} ${statement.step})`,
        ...block(statement.body, level + 1),
        `${pad})`,
      ];
    case 'while':
      return [`${pad}(while ${expression(statement.cond)}`, ...block(statement.body, level + 1), `${pad})`];
    case 'print':
      return [`${pad}(print ${expression(statement.value)})`];
    case 'expr':
      return [`${pad}${expression(statement.value)}`];
    case 'push':
      return [`${pad}(push! ${expression(statement.target)} ${expression(statement.value)})`];
    case 'setIndex':
      return [
        `${pad}(set-at! ${expression(statement.target)} ${expression(statement.at)} ${expression(statement.value)})`,
      ];
    case 'foreach':
      return [
        `${pad}(foreach ${statement.name} ${expression(statement.iterable)}`,
        ...block(statement.body, level + 1),
        `${pad})`,
      ];
    case 'break':
      return [`${pad}(break)`];
    case 'continue':
      return [`${pad}(continue)`];
    case 'return':
      return [statement.value ? `${pad}(return ${expression(statement.value)})` : `${pad}(return)`];
  }
}

function functionDefinition(name: string, program: Program, isMain: boolean): string[] {
  const fn = isMain ? program.main : program.functions.find((entry) => entry.name === name);
  if (!fn) return [];
  const params = fn.params.map((param) => param.name).join(' ');
  return [`(defn ${name} (${params})`, ...block(fn.body, 1), ')'];
}

export function emitLisp(program: Program, directives: string[]): string {
  const lines: string[] = directives.map((directive) => `;; ${directive}`);
  if (directives.length) lines.push('');
  for (const fn of program.functions) {
    lines.push(...functionDefinition(fn.name, program, false), '');
  }
  lines.push(...functionDefinition('main', program, true));
  return `${lines.join('\n')}\n`;
}

export function activate(api: AddonApi): void {
  api.registerLanguage({
    id: 'lisp-lite',
    label: 'Lisp Lite',
    filename: 'main.lisp',
    extension: 'lisp',
    color: '#b48ead',
    capabilities: {
      importable: false,
      lists: true,
      forEach: true,
      breakContinue: true,
      directives: [';;'],
      notes: 'Emit-only reference target; Schematic cannot import Lisp Lite back.',
    },
    emit: emitLisp,
  });
}
