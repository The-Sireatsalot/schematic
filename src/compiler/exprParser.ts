import type { DataType, LanguageId } from '../types';

/** Types that can appear in imported source before it is lowered to the IR. */
export type RawType = DataType | 'number' | 'unknown' | 'void';

export interface RawParam {
  name: string;
  type: RawType;
}

export type RawExpr =
  | { k: 'num'; value: number; isFloat: boolean; line: number }
  | { k: 'str'; value: string; line: number }
  | { k: 'bool'; value: boolean; line: number }
  | { k: 'id'; name: string; line: number }
  | { k: 'unary'; op: 'neg' | 'not'; expr: RawExpr; line: number }
  | { k: 'binary'; op: RawBinaryOp; left: RawExpr; right: RawExpr; line: number }
  | { k: 'call'; callee: RawCallee; args: RawExpr[]; line: number }
  | { k: 'member'; object: RawExpr; name: string; line: number }
  | { k: 'index'; object: RawExpr; index: RawExpr; line: number }
  | { k: 'listEmpty'; elem: RawType; line: number }
  | { k: 'cast'; target: RawType | 'string'; expr: RawExpr; line: number };

export type RawBinaryOp =
  | '+'
  | '-'
  | '*'
  | '/'
  | '//'
  | '%'
  | '=='
  | '!='
  | '<'
  | '<='
  | '>'
  | '>='
  | '&&'
  | '||';

export type RawCallee =
  | { k: 'name'; name: string }
  | { k: 'member'; object: RawExpr; name: string };

export interface RawStmt {
  k:
    | 'decl'
    | 'assign'
    | 'print'
    | 'if'
    | 'while'
    | 'for'
    | 'return'
    | 'call'
    | 'drop'
    | 'forEach'
    | 'indexAssign'
    | 'unsupported';
  line: number;
  name?: string;
  type?: RawType;
  init?: RawExpr;
  expr?: RawExpr;
  cond?: RawExpr;
  then?: RawStmt[];
  else?: RawStmt[];
  body?: RawStmt[];
  value?: RawExpr;
  index?: string;
  first?: RawExpr;
  last?: RawExpr;
  step?: number;
  at?: RawExpr;
  text?: string;
}

export interface RawFunc {
  name: string;
  params: RawParam[];
  ret: RawType;
  body: RawStmt[];
  line: number;
  isMain: boolean;
}

export interface SourceIssue {
  message: string;
  line: number;
  column: number;
  severity: 'error';
}

interface Token {
  t: 'id' | 'num' | 'str' | 'op' | 'eof';
  v: string;
  line: number;
  col: number;
  isFloat?: boolean;
}

const TYPE_WORDS = new Set([
  'int',
  'float',
  'double',
  'bool',
  'boolean',
  'string',
  'String',
  'str',
  'number',
  'void',
  'None',
  'f64',
  'f32',
  'i32',
  'i64',
  'float64',
  'char',
  'var',
]);

function primitiveFromText(text: string): 'int' | 'float' | 'bool' | 'string' | null {
  const lower = text.trim().replace(/^std::/, '').toLowerCase();
  if (lower === 'int' || lower === 'i32' || lower === 'i64' || lower === 'integer' || lower === 'int32' || lower === 'int64') return 'int';
  if (lower === 'float' || lower === 'double' || lower === 'f64' || lower === 'f32' || lower === 'float64') return 'float';
  if (lower === 'bool' || lower === 'boolean') return 'bool';
  if (lower === 'string' || lower === 'str') return 'string';
  return null;
}

export function rawTypeFromText(text: string, lang: LanguageId): RawType {
  const t = text.trim().replace(/\s+/g, ' ').replace(/^const\s+/, '');
  const stripped = t.replace(/^std::/, '');
  const arrayForm = stripped.match(/^(.+)\[\]$/);
  if (arrayForm) {
    const elem = primitiveFromText(arrayForm[1]);
    if (elem) return `list<${elem}>`;
    return 'unknown';
  }
  const pyList = stripped.match(/^(?:list|List)\[(.+)\]$/);
  if (pyList) {
    const elem = primitiveFromText(pyList[1]);
    return elem ? `list<${elem}>` : 'unknown';
  }
  const listForm = stripped.match(/^(?:list|List|MutableList|ArrayList|vector|Vec|Array)<(.+)>$/);
  if (listForm) {
    const elem = primitiveFromText(listForm[1]);
    if (elem) {
      if (stripped.startsWith('Array<') && elem === 'int') return 'list<float>';
      return `list<${elem}>`;
    }
    return 'unknown';
  }
  const goForm = stripped.match(/^\[\](.+)$/);
  if (goForm) {
    const elem = primitiveFromText(goForm[1]);
    if (elem) return `list<${elem}>`;
    return 'unknown';
  }
  const swiftForm = stripped.match(/^\[(.+)\]$/);
  if (swiftForm) {
    const elem = primitiveFromText(swiftForm[1]);
    if (elem) return `list<${elem}>`;
    return 'unknown';
  }
  const base = stripped;
  const lower = base.toLowerCase();
  if (lower === 'void' || base === 'None' || lower === 'null') return 'void';
  if (lower === 'bool' || lower === 'boolean') return 'bool';
  if (lower === 'string' || lower === 'str' || base === 'String') return 'string';
  if (lower === 'float' || lower === 'double' || lower === 'f64' || lower === 'f32' || lower === 'float64') return 'float';
  if (lower === 'int' || lower === 'i32' || lower === 'i64' || lower === 'number') {
    return lang === 'javascript' || lang === 'typescript' ? 'number' : 'int';
  }
  return 'unknown';
}

/* ------------------------------------------------------------------ */
/*  Lexer                                                              */
/* ------------------------------------------------------------------ */

const MULTI_OPS = ['===', '!==', '==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '/=', ':=', '->', '::', '..', '//', '**', '~/'];

function isIdStart(ch: string): boolean {
  return /[A-Za-z_]/.test(ch);
}
function isIdChar(ch: string): boolean {
  return /[A-Za-z0-9_]/.test(ch);
}
function isDigit(ch: string): boolean {
  return /[0-9]/.test(ch);
}

function decodeString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = raw[++i];
    switch (next) {
      case 'n':
        out += '\n';
        break;
      case 't':
        out += '\t';
        break;
      case 'r':
        out += '\r';
        break;
      case '\\':
        out += '\\';
        break;
      case '"':
        out += '"';
        break;
      case "'":
        out += "'";
        break;
      default:
        out += next ?? '';
    }
  }
  return out;
}

export function tokenizeExpression(
  text: string,
  line: number,
  baseCol = 1,
  lang?: LanguageId
): { tokens: Token[]; error?: string } {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++;
      continue;
    }
    // Python uses // for integer division; a double slash is a comment elsewhere.
    if (ch === '/' && text[i + 1] === '/' && lang !== 'python') break;
    if (ch === '#' && text[i + 1] !== undefined) {
      // A stray comment marker; expressions never contain #.
      break;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      let raw = '';
      let closed = false;
      while (j < text.length) {
        if (text[j] === '\\') {
          raw += text[j] + (text[j + 1] ?? '');
          j += 2;
          continue;
        }
        if (text[j] === quote) {
          closed = true;
          break;
        }
        raw += text[j];
        j++;
      }
      if (!closed) return { tokens, error: 'Unterminated string literal.' };
      // Interpolation would silently become a literal after import, so reject it.
      if ((lang === 'kotlin' || lang === 'dart') && /(^|[^\\])\$\{?[A-Za-z_]/.test(raw)) {
        return { tokens, error: 'String interpolation is not supported. Join text with +.' };
      }
      const swiftInterp = raw.indexOf('\\(');
      if (lang === 'swift' && swiftInterp >= 0 && raw[swiftInterp - 1] !== '\\') {
        return { tokens, error: 'String interpolation is not supported. Join text with +.' };
      }
      tokens.push({ t: 'str', v: decodeString(raw), line, col: baseCol + i });
      i = j + 1;
      continue;
    }
    if (isDigit(ch) || (ch === '.' && isDigit(text[i + 1]) && text[i + 1] !== '.')) {
      let j = i;
      let sawDot = false;
      while (j < text.length) {
        const c = text[j];
        if (isDigit(c)) {
          j++;
          continue;
        }
        if (c === '.' && !sawDot && text[j + 1] !== '.' && isDigit(text[j + 1] ?? '')) {
          sawDot = true;
          j++;
          continue;
        }
        if ((c === 'e' || c === 'E') && /[0-9+-]/.test(text[j + 1] ?? '')) {
          j++;
          if (text[j] === '+' || text[j] === '-') j++;
          while (isDigit(text[j] ?? '')) j++;
          continue;
        }
        break;
      }
      const raw = text.slice(i, j);
      tokens.push({ t: 'num', v: raw, line, col: baseCol + i, isFloat: raw.includes('.') || /e/i.test(raw) });
      i = j;
      continue;
    }
    if (isIdStart(ch)) {
      let j = i + 1;
      while (j < text.length && isIdChar(text[j])) j++;
      tokens.push({ t: 'id', v: text.slice(i, j), line, col: baseCol + i });
      i = j;
      continue;
    }
    const three = text.slice(i, i + 3);
    const two = text.slice(i, i + 2);
    const multi = MULTI_OPS.find((op) => (op.length === 3 ? three === op : two === op));
    if (multi) {
      tokens.push({ t: 'op', v: multi, line, col: baseCol + i });
      i += multi.length;
      continue;
    }
    if ('(){}[],;:.+-*/%<>=!&|?'.includes(ch)) {
      tokens.push({ t: 'op', v: ch, line, col: baseCol + i });
      i++;
      continue;
    }
    return { tokens, error: `Unexpected character "${ch}".` };
  }
  tokens.push({ t: 'eof', v: '', line, col: baseCol + text.length });
  return { tokens };
}

/* ------------------------------------------------------------------ */
/*  Expression parser                                                  */
/* ------------------------------------------------------------------ */

const PRECEDENCE: Record<string, number> = {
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
  '//': 6,
  '%': 6,
};

class ExprParser {
  private tokens: Token[];
  private pos = 0;
  private lang: LanguageId;
  errors: SourceIssue[] = [];

  constructor(tokens: Token[], lang: LanguageId) {
    this.tokens = tokens;
    this.lang = lang;
  }

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }
  private next(): Token {
    return this.tokens[this.pos++];
  }
  private atOp(...ops: string[]): boolean {
    const t = this.peek();
    return t.t === 'op' && ops.includes(t.v);
  }
  private atId(...ids: string[]): boolean {
    const t = this.peek();
    return t.t === 'id' && ids.includes(t.v);
  }
  private expectOp(v: string): boolean {
    if (this.atOp(v)) {
      this.pos++;
      return true;
    }
    this.fail(`Expected "${v}" but found "${this.peek().v || 'end of line'}".`, this.peek());
    return false;
  }
  private fail(message: string, tok = this.peek()) {
    this.errors.push({ message, line: tok.line, column: tok.col, severity: 'error' });
  }

  parseFull(): RawExpr | null {
    if (this.peek().t === 'eof') {
      this.fail('Expected an expression.');
      return null;
    }
    const expr = this.parseExpression(0);
    if (this.peek().t !== 'eof') {
      this.fail(`Unexpected token "${this.peek().v}".`, this.peek());
      return null;
    }
    return expr;
  }

  private binaryOp(): { op: RawBinaryOp; prec: number } | null {
    const t = this.peek();
    if (t.t === 'id' && t.v === 'and') return { op: '&&', prec: 2 };
    if (t.t === 'id' && t.v === 'or') return { op: '||', prec: 1 };
    if (t.t !== 'op') return null;
    // Dart uses ~/ for truncating integer division; the IR has one form.
    const op = t.v === '~/' ? '//' : t.v;
    if (op === '=' || op === '+=' || op === '-=' || op === '*=' || op === '/=') return null;
    const prec = PRECEDENCE[op];
    if (prec === undefined) return null;
    return { op: op as RawBinaryOp, prec };
  }

  parseExpression(minPrec = 0): RawExpr {
    let left = this.parseUnary();
    for (;;) {
      const opInfo = this.binaryOp();
      if (!opInfo || opInfo.prec < minPrec) break;
      const opTok = this.next();
      const right = this.parseExpression(opInfo.prec + 1);
      left = { k: 'binary', op: opInfo.op, left, right, line: opTok.line };
    }
    return left;
  }

  private parseUnary(): RawExpr {
    if (this.atOp('-')) {
      const tok = this.next();
      return { k: 'unary', op: 'neg', expr: this.parseUnary(), line: tok.line };
    }
    if (this.atOp('!')) {
      const tok = this.next();
      return { k: 'unary', op: 'not', expr: this.parseUnary(), line: tok.line };
    }
    if (this.atId('not')) {
      const tok = this.next();
      return { k: 'unary', op: 'not', expr: this.parseUnary(), line: tok.line };
    }
    if (this.atOp('+')) {
      this.next();
      return this.parseUnary();
    }
    const cast = this.tryCStyleCast();
    if (cast) return cast;
    if (this.atId('static_cast')) {
      return this.parseStaticCast();
    }
    let expr = this.parsePrimary();
    return this.parsePostfix(expr);
  }

  private tryCStyleCast(): RawExpr | null {
    if (this.lang !== 'csharp' && this.lang !== 'java' && this.lang !== 'cpp' && this.lang !== 'arduino') return null;
    if (!this.atOp('(')) return null;
    const save = this.pos;
    this.next();
    const typeParts: string[] = [];
    if (this.peek().t === 'id') {
      typeParts.push(this.next().v);
      while (this.atOp('::')) {
        this.next();
        if (this.peek().t === 'id') typeParts.push('::', this.next().v);
      }
    } else {
      this.pos = save;
      return null;
    }
    if (!this.atOp(')')) {
      this.pos = save;
      return null;
    }
    this.next();
    const typeText = typeParts.join('');
    const type = rawTypeFromText(typeText, this.lang);
    if (type === 'unknown') {
      this.pos = save;
      return null;
    }
    const tok = this.tokens[save];
    return { k: 'cast', target: type, expr: this.parseUnary(), line: tok.line };
  }

  private parseStaticCast(): RawExpr {
    const tok = this.next();
    this.expectOp('<');
    const parts: string[] = [];
    while (this.peek().t === 'id' || this.atOp('::') || this.atOp('[') || this.atOp(']')) {
      parts.push(this.next().v);
    }
    this.expectOp('>');
    this.expectOp('(');
    const expr = this.parseExpression(0);
    this.expectOp(')');
    return { k: 'cast', target: rawTypeFromText(parts.join(''), this.lang), expr, line: tok.line };
  }

  private parsePrimary(): RawExpr {
    const tok = this.peek();
    if (tok.t === 'num') {
      this.next();
      return { k: 'num', value: Number(tok.v), isFloat: !!tok.isFloat, line: tok.line };
    }
    if (tok.t === 'str') {
      this.next();
      return { k: 'str', value: tok.v, line: tok.line };
    }
    if (tok.t === 'id') {
      if (tok.v === 'true' || tok.v === 'True') {
        this.next();
        return { k: 'bool', value: true, line: tok.line };
      }
      if (tok.v === 'false' || tok.v === 'False') {
        this.next();
        return { k: 'bool', value: false, line: tok.line };
      }
      if (tok.v === 'None' || tok.v === 'null' || tok.v === 'nullptr') {
        this.next();
        this.fail('Null values are not supported.', tok);
        return { k: 'id', name: tok.v, line: tok.line };
      }
      this.next();
      return { k: 'id', name: tok.v, line: tok.line };
    }
    if (tok.t === 'op' && tok.v === '(') {
      this.next();
      const expr = this.parseExpression(0);
      this.expectOp(')');
      return expr;
    }
    if (tok.t === 'op' && tok.v === '[') {
      this.next();
      if (this.atOp(']')) {
        this.next();
        return { k: 'listEmpty', elem: 'unknown', line: tok.line };
      }
      this.fail('List literals with items are not supported. Use New List and List Push.', tok);
      while (this.peek().t !== 'eof' && !this.atOp(']')) this.next();
      if (this.atOp(']')) this.next();
      return { k: 'listEmpty', elem: 'unknown', line: tok.line };
    }
    this.fail(`Expected an expression but found "${tok.v || 'end of line'}".`, tok);
    if (tok.t !== 'eof') this.next();
    return { k: 'num', value: 0, isFloat: false, line: tok.line };
  }

  private parsePostfix(initial: RawExpr): RawExpr {
    let expr = initial;
    for (;;) {
      if (this.atOp('(')) {
        const tok = this.peek();
        const args = this.parseArgs();
        const callee: RawCallee =
          expr.k === 'id'
            ? { k: 'name', name: expr.name }
            : expr.k === 'member'
              ? { k: 'member', object: expr.object, name: expr.name }
              : { k: 'name', name: expressionName(expr) };
        expr = { k: 'call', callee, args, line: tok.line };
        continue;
      }
      if (this.atOp('[')) {
        const tok = this.next();
        const index = this.parseExpression(0);
        this.expectOp(']');
        expr = { k: 'index', object: expr, index, line: tok.line };
        continue;
      }
      if (this.atOp('.') || this.atOp('::')) {
        this.next();
        const nameTok = this.peek();
        if (nameTok.t !== 'id') {
          this.fail('Expected a member name.', nameTok);
          return expr;
        }
        this.next();
        expr = { k: 'member', object: expr, name: nameTok.v, line: nameTok.line };
        continue;
      }
      if (this.atId('as')) {
        this.next();
        const parts: string[] = [];
        while (this.peek().t === 'id' || this.atOp('::')) {
          parts.push(this.next().v);
        }
        expr = { k: 'cast', target: rawTypeFromText(parts.join(''), this.lang), expr, line: expr.line };
        continue;
      }
      if (this.atOp('!') && this.peek(1).t === 'op' && this.peek(1).v === '(') {
        // Rust macro call such as format!(...)
        this.next();
        const tok = this.peek();
        const args = this.parseArgs();
        expr = { k: 'call', callee: { k: 'name', name: `${expressionName(expr)}!` }, args, line: tok.line };
        continue;
      }
      if (this.atOp('++') || this.atOp('--')) {
        this.fail('Increment and decrement expressions are not supported.', this.peek());
        this.next();
        continue;
      }
      break;
    }
    return expr;
  }

  private parseArgs(): RawExpr[] {
    this.expectOp('(');
    const args: RawExpr[] = [];
    if (this.atOp(')')) {
      this.next();
      return args;
    }
    for (;;) {
      args.push(this.parseExpression(0));
      if (this.atOp(',')) {
        this.next();
        continue;
      }
      this.expectOp(')');
      break;
    }
    return args;
  }
}

export function expressionName(expr: RawExpr): string {
  if (expr.k === 'id') return expr.name;
  if (expr.k === 'member') return expr.name;
  return '';
}

export function parseExpressionText(
  text: string,
  lang: LanguageId,
  line: number,
  baseCol = 1
): { expr: RawExpr | null; errors: SourceIssue[] } {
  const tok = tokenizeExpression(text, line, baseCol, lang);
  if (tok.error) {
    return { expr: null, errors: [{ message: tok.error, line, column: baseCol, severity: 'error' }] };
  }
  const parser = new ExprParser(tok.tokens, lang);
  const expr = parser.parseFull();
  return { expr, errors: parser.errors };
}
