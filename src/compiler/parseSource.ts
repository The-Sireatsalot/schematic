import type { LanguageId, ListType, PrimitiveType } from '../types';
import { isListType, listElem } from '../types';
import type { RawExpr, RawFunc, RawParam, RawStmt, RawType, SourceIssue } from './exprParser';
import { parseExpressionText, rawTypeFromText } from './exprParser';

export interface LineInfo {
  text: string;
  num: number;
  indent: number;
}

function leadingIndent(text: string): number {
  let n = 0;
  for (const ch of text) {
    if (ch === ' ') n++;
    else if (ch === '\t') n += 4;
    else break;
  }
  return n;
}

export function stripComment(text: string, lang: LanguageId): string {
  let inString: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      continue;
    }
    if (lang === 'python' && ch === '#') return text.slice(0, i);
    if (lang !== 'python' && ch === '/' && text[i + 1] === '/') return text.slice(0, i);
  }
  return text;
}

/** Replace string contents with spaces so braces in strings do not affect block matching. */
function codeMask(text: string): string {
  let out = '';
  let inString: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') {
        out += '  ';
        i++;
        continue;
      }
      if (ch === inString) {
        inString = null;
        out += ch;
      } else {
        out += ' ';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      out += ch;
      continue;
    }
    out += ch;
  }
  return out;
}

function stripTrailingSemicolon(text: string): string {
  return text.trim().replace(/;\s*$/, '').trim();
}

function expandBraceLine(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  let braceDepth = 0;
  let parenDepth = 0;
  let inString: string | null = null;
  const push = (fragment: string) => {
    if (fragment.trim()) out.push(fragment);
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      continue;
    }
    if (ch === '(' || ch === '[') parenDepth++;
    else if (ch === ')' || ch === ']') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '{') {
      push(text.slice(start, i));
      out.push('{');
      braceDepth++;
      start = i + 1;
    } else if (ch === '}') {
      push(text.slice(start, i));
      out.push('}');
      braceDepth = Math.max(0, braceDepth - 1);
      start = i + 1;
    } else if (ch === ';' && braceDepth > 0 && parenDepth === 0) {
      // Multiple statements inside an inline brace body. Leave top-level
      // semicolons alone so C++ prototypes are still recognizable.
      push(text.slice(start, i));
      out.push(';');
      start = i + 1;
    }
  }
  push(text.slice(start));
  return out.length ? out : [text];
}

export function prepareLines(code: string, lang: LanguageId): LineInfo[] {
  const raw = code.replace(/\r\n?/g, '\n').split('\n');
  const lines: LineInfo[] = [];
  let inGoImport = false;
  let inJsImport = false;
  let skipIndent = -1;
  for (let i = 0; i < raw.length; i++) {
    let text = stripComment(raw[i], lang);
    const indent = leadingIndent(text);
    const trim = text.trim();
    if ((lang === 'cpp' || lang === 'arduino') && trim.startsWith('#')) continue;
    if ((lang === 'csharp' || lang === 'java') && /^(using|package|import)\b/.test(trim)) continue;
    if (lang === 'cpp' && /^using\b/.test(trim)) continue;
    if ((lang === 'kotlin' || lang === 'dart' || lang === 'swift') && /^import\b/.test(trim)) continue;
    if (lang === 'javascript' || lang === 'typescript') {
      if (inJsImport) {
        if (trim.includes('}')) inJsImport = false;
        continue;
      }
      if (/^import\b/.test(trim)) {
        if (trim.includes('{') && !trim.includes('}')) inJsImport = true;
        continue;
      }
    }
    if (lang === 'rust' && (/^use\b/.test(trim) || /^#!?\[/.test(trim))) continue;
    if (lang === 'go') {
      if (inGoImport) {
        if (trim.startsWith(')')) inGoImport = false;
        continue;
      }
      if (trim.startsWith('import (')) {
        inGoImport = true;
        continue;
      }
      if (/^import\s+/.test(trim)) continue;
      if (/^package\s+/.test(trim)) continue;
    }
    if (lang === 'python') {
      if (skipIndent >= 0) {
        if (trim && indent <= skipIndent) skipIndent = -1;
        else if (!trim) {
          /* blank inside a skipped guard */
        } else continue;
      }
      if (/^import\s+/.test(trim) || /^from\s+/.test(trim)) continue;
      if (/^if\s+__name__\s*==\s*["']__main__["']\s*:/.test(trim)) {
        skipIndent = indent;
        continue;
      }
    }
    if (lang === 'python') {
      lines.push({ text, num: i + 1, indent });
      continue;
    }
    for (const fragment of expandBraceLine(text)) {
      const fragIndent = leadingIndent(fragment);
      lines.push({ text: fragment, num: i + 1, indent: fragIndent });
    }
  }
  return lines;
}

/* ------------------------------------------------------------------ */
/*  Shared header helpers                                              */
/* ------------------------------------------------------------------ */

function splitTopLevel(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let inString: string | null = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      continue;
    }
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === sep && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

function parseParams(text: string, lang: LanguageId, isMain: boolean): RawParam[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const parts = splitTopLevel(trimmed, ',').map((p) => p.trim()).filter(Boolean);
  const params: RawParam[] = [];
  for (const part of parts) {
    let name = '';
    let type: RawType = 'unknown';
    if (lang === 'go') {
      const m = part.match(/^([A-Za-z_]\w*)\s+(.+)$/);
      if (m) {
        name = m[1];
        type = rawTypeFromText(m[2], lang);
      } else name = part;
    } else if (
      lang === 'rust' ||
      lang === 'python' ||
      lang === 'typescript' ||
      lang === 'kotlin' ||
      lang === 'swift'
    ) {
      const colon = part.indexOf(':');
      if (colon >= 0) {
        name = part.slice(0, colon).trim().replace(/^_\s+/, '');
        type = rawTypeFromText(part.slice(colon + 1), lang);
      } else name = part.replace(/=.*$/, '').trim();
    } else if (lang === 'javascript') {
      name = part.replace(/=.*$/, '').trim();
    } else {
      const m = part.match(/^(.+?)\s+([A-Za-z_]\w*)(?:\s*=\s*.*)?$/);
      if (m) {
        type = rawTypeFromText(m[1], lang);
        name = m[2];
      } else {
        name = part;
      }
    }
    if (!name || !/^[A-Za-z_]\w*$/.test(name)) continue;
    if (isMain && /^(args|argv|argc)$/.test(name)) continue;
    params.push({ name, type });
  }
  return params;
}

export interface ParsedHeader {
  name: string;
  params: RawParam[];
  ret: RawType;
  isMain: boolean;
  prototype?: boolean;
}

export function parseFunctionHeader(line: string, lang: LanguageId): ParsedHeader | null {
  let text = line.trim();
  if (!text) return null;
  if (lang !== 'python') text = text.replace(/\{\s*$/, '').trim();
  const isMainName = (n: string) => n.toLowerCase() === 'main' || (lang === 'arduino' && n === 'setup');
  if (lang === 'python') {
    const m = text.match(/^def\s+([A-Za-z_]\w*)\s*\((.*)\)\s*(?:->\s*([^:]+))?\s*:\s*$/);
    if (!m) return null;
    const isMain = isMainName(m[1]);
    return {
      name: m[1],
      params: isMain ? [] : parseParams(m[2], lang, isMain),
      ret: isMain ? 'void' : m[3] ? rawTypeFromText(m[3], lang) : 'unknown',
      isMain,
    };
  }
  if (lang === 'javascript' || lang === 'typescript') {
    const m = text.match(/^(?:export\s+(?:default\s+)?)?function\s+([A-Za-z_]\w*)\s*\((.*)\)\s*(?::\s*([^{]+?))?\s*$/);
    if (!m) return null;
    const isMain = isMainName(m[1]);
    return {
      name: m[1],
      params: isMain ? [] : parseParams(m[2], lang, isMain),
      ret: isMain ? 'void' : m[3] ? rawTypeFromText(m[3], lang) : 'unknown',
      isMain,
    };
  }
  if (lang === 'go') {
    const m = text.match(/^func\s+([A-Za-z_]\w*)\s*\((.*)\)\s*([A-Za-z_][\w\[\]]*)?\s*$/);
    if (!m) return null;
    const isMain = isMainName(m[1]);
    return {
      name: m[1],
      params: isMain ? [] : parseParams(m[2], lang, isMain),
      ret: isMain ? 'void' : m[3] ? rawTypeFromText(m[3], lang) : 'void',
      isMain,
    };
  }
  if (lang === 'rust') {
    const m = text.match(/^(?:pub\s+)?fn\s+([A-Za-z_]\w*)\s*\((.*)\)\s*(?:->\s*([^{]+?))?\s*$/);
    if (!m) return null;
    const isMain = isMainName(m[1]);
    return {
      name: m[1],
      params: isMain ? [] : parseParams(m[2], lang, isMain),
      ret: isMain ? 'void' : m[3] ? rawTypeFromText(m[3], lang) : 'void',
      isMain,
    };
  }
  if (lang === 'kotlin') {
    const m = text.match(
      /^(?:(?:private|public|internal|open|override|suspend)\s+)*fun\s+([A-Za-z_]\w*)\s*\((.*)\)\s*(?::\s*([^{]+?))?\s*$/
    );
    if (!m) return null;
    const isMain = isMainName(m[1]);
    return {
      name: m[1],
      params: isMain ? [] : parseParams(m[2], lang, isMain),
      ret: isMain ? 'void' : m[3] ? rawTypeFromText(m[3], lang) : 'void',
      isMain,
    };
  }
  if (lang === 'swift') {
    const m = text.match(
      /^(?:(?:public|private|internal|static|final|override)\s+)*func\s+([A-Za-z_]\w*)\s*\((.*)\)\s*(?:->\s*([^{]+?))?\s*$/
    );
    if (!m) return null;
    const isMain = isMainName(m[1]);
    return {
      name: m[1],
      params: isMain ? [] : parseParams(m[2], lang, isMain),
      ret: isMain ? 'void' : m[3] ? rawTypeFromText(m[3], lang) : 'void',
      isMain,
    };
  }
  // C#, Java, C++
  const prototype = /;\s*$/.test(line.trim());
  const m = text.match(
    /^((?:(?:public|private|protected|internal|static|final|sealed|override|virtual|synchronized|unsafe|async)\s+)*)([A-Za-z_][\w:<>\[\]]*)\s+([A-Za-z_]\w*)\s*\((.*)\)\s*;?\s*$/
  );
  if (!m) return null;
  const isMain = isMainName(m[3]);
  return {
    name: m[3],
    params: isMain ? [] : parseParams(m[4], lang, isMain),
    ret: isMain ? 'void' : rawTypeFromText(m[2], lang),
    isMain,
    prototype,
  };
}

/* ------------------------------------------------------------------ */
/*  Brace matching                                                    */
/* ------------------------------------------------------------------ */

interface OpenPos {
  line: number;
  char: number;
}

function findOpen(lines: LineInfo[], headerIndex: number): OpenPos | null {
  for (let i = headerIndex; i < lines.length && i <= headerIndex + 2; i++) {
    const masked = codeMask(lines[i].text);
    const idx = masked.indexOf('{');
    if (idx >= 0) return { line: i, char: idx };
    if (i === headerIndex && masked.trim().endsWith(';')) return null;
    if (i > headerIndex && masked.trim() !== '' && !masked.trim().startsWith('{')) return null;
  }
  return null;
}

interface CloseInfo {
  close: OpenPos;
  body: LineInfo[];
}

function findClose(lines: LineInfo[], open: OpenPos): CloseInfo | null {
  let depth = 0;
  for (let i = open.line; i < lines.length; i++) {
    const masked = codeMask(lines[i].text);
    const start = i === open.line ? open.char : 0;
    for (let c = start; c < masked.length; c++) {
      const ch = masked[c];
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const body: LineInfo[] = [];
          const openLine = lines[open.line].text;
          const afterOpen = openLine.slice(open.char + 1);
          if (afterOpen.trim() && !afterOpen.trim().startsWith('//')) {
            body.push({ text: afterOpen, num: lines[open.line].num, indent: 0 });
          }
          for (let j = open.line + 1; j < i; j++) body.push(lines[j]);
          if (i === open.line) {
            const beforeClose = openLine.slice(open.char + 1, c);
            if (beforeClose.trim()) {
              body.length = 0;
              body.push({ text: beforeClose, num: lines[i].num, indent: 0 });
            }
          } else {
            const beforeClose = lines[i].text.slice(0, c);
            if (beforeClose.trim()) body.push({ text: beforeClose, num: lines[i].num, indent: 0 });
          }
          return { close: { line: i, char: c }, body };
        }
      }
    }
  }
  return null;
}

interface IfBlocks {
  open: OpenPos;
  close: OpenPos;
  thenBody: LineInfo[];
  elseBody: LineInfo[] | null;
  finalClose: OpenPos;
}

function findIfBlocks(lines: LineInfo[], headerIndex: number): IfBlocks | null {
  const open = findOpen(lines, headerIndex);
  if (!open) return null;
  const first = findClose(lines, open);
  if (!first) return null;
  const closeLineText = lines[first.close.line].text;
  const afterClose = closeLineText.slice(first.close.char + 1);
  let elseBody: LineInfo[] | null = null;
  let finalClose = first.close;
  if (/^\s*else\b/.test(afterClose)) {
    if (/^\s*else\s+if\b/.test(afterClose)) {
      return { open, close: first.close, thenBody: first.body, elseBody: null, finalClose: first.close };
    }
    const braceInRest = codeMask(afterClose).indexOf('{');
    let elseOpen: OpenPos | null = null;
    if (braceInRest >= 0) {
      elseOpen = { line: first.close.line, char: first.close.char + 1 + braceInRest };
    } else {
      elseOpen = findOpen(lines, first.close.line + 1);
    }
    if (elseOpen) {
      const second = findClose(lines, elseOpen);
      if (second) {
        elseBody = second.body;
        finalClose = second.close;
      }
    }
  } else {
    // Support a newline before else, as some formatters produce.
    let next = first.close.line + 1;
    while (next < lines.length && !lines[next].text.trim()) next++;
    if (next < lines.length && /^\s*else\b/.test(lines[next].text)) {
      const elseHeader = lines[next].text;
      if (!/^\s*else\s+if\b/.test(elseHeader)) {
        const braceHere = codeMask(elseHeader).indexOf('{');
        const elseOpen = braceHere >= 0 ? { line: next, char: braceHere } : findOpen(lines, next);
        if (elseOpen) {
          const second = findClose(lines, elseOpen);
          if (second) {
            elseBody = second.body;
            finalClose = second.close;
          }
        }
      }
    }
  }
  return { open, close: first.close, thenBody: first.body, elseBody, finalClose };
}

/* ------------------------------------------------------------------ */
/*  Expressions in statements                                         */
/* ------------------------------------------------------------------ */

function parseExpr(text: string, lang: LanguageId, line: number, issues: SourceIssue[]): RawExpr | null {
  const res = parseExpressionText(text, lang, line);
  if (res.errors.length) {
    issues.push(...res.errors);
    return null;
  }
  return res.expr;
}

/** Reads the empty-list forms that the emitters produce for each language. */
function emptyListExpr(text: string, declared: RawType | undefined, lang: LanguageId, line: number): RawExpr | null {
  const t = stripTrailingSemicolon(text).trim();
  const declaredElem: PrimitiveType | null =
    declared && isListType(declared) ? listElem(declared) : null;
  const make = (elemText: string | null): RawExpr => {
    const parsed = elemText ? rawTypeFromText(elemText, lang) : 'unknown';
    const elem: RawType = parsed === 'int' || parsed === 'float' || parsed === 'bool' || parsed === 'string' ? parsed : declaredElem ?? 'unknown';
    return { k: 'listEmpty', elem, line };
  };
  if (t === '[]') return make(null);
  let m = t.match(/^new\s+(?:List|ArrayList)\s*<(.+)>\s*\(\s*\)$/);
  if (m) return make(m[1] === '' ? null : m[1]);
  m = t.match(/^(?:std::)?vector\s*<(.+)>\s*(?:\{\s*\}|\(\s*\))$/);
  if (m) return make(m[1]);
  m = t.match(/^\[\](.+)\s*\{\s*\}$/);
  if (m) return make(m[1]);
  m = t.match(/^make\(\[\](.+),\s*0\)$/);
  if (m) return make(m[1]);
  if (t === 'Vec::new()') return make(null);
  m = t.match(/^mutableListOf\s*<(.+)>\s*\(\s*\)$/);
  if (m) return make(m[1]);
  m = t.match(/^<(.+)>\[\s*\]$/);
  if (m) return make(m[1]);
  m = t.match(/^\[(.+)\]\s*\(\s*\)$/);
  if (m) return make(m[1]);
  return null;
}

function parseInitExpr(
  text: string,
  declared: RawType | undefined,
  lang: LanguageId,
  line: number,
  issues: SourceIssue[]
): RawExpr | null {
  return emptyListExpr(text, declared, lang, line) ?? parseExpr(text, lang, line, issues);
}

function parenContent(text: string): string | null {
  const masked = codeMask(text);
  const start = masked.indexOf('(');
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < masked.length; i++) {
    if (masked[i] === '(') depth++;
    else if (masked[i] === ')') {
      depth--;
      if (depth === 0) return text.slice(start + 1, i);
    }
  }
  return null;
}

function headerCondition(header: string, keyword: string, lang: LanguageId): string | null {
  let text = header.trim();
  text = text.replace(/\{\s*$/, '').trim();
  if (!text.startsWith(keyword)) return null;
  text = text.slice(keyword.length).trim();
  if (
    lang === 'cpp' ||
    lang === 'arduino' ||
    lang === 'csharp' ||
    lang === 'java' ||
    lang === 'javascript' ||
    lang === 'typescript' ||
    lang === 'kotlin' ||
    lang === 'dart' ||
    lang === 'swift'
  ) {
    return parenContent(text);
  }
  return text.trim();
}

/* ------------------------------------------------------------------ */
/*  Brace-language statement parser                                   */
/* ------------------------------------------------------------------ */

interface BraceCtx {
  lang: LanguageId;
  isMain: boolean;
  issues: SourceIssue[];
}

function parseBraceStatements(lines: LineInfo[], ctx: BraceCtx): RawStmt[] {
  const out: RawStmt[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trim = line.text.trim();
    if (!trim || trim === '{' || trim === '}' || trim === ';') {
      i++;
      continue;
    }
    if (trim === 'pass' || /^_\s*=\s*/.test(trim)) {
      i++;
      continue;
    }
    if (ctx.lang === 'arduino' && /^Serial\.begin\s*\(/.test(trim)) {
      i++;
      continue;
    }
    if (/^if\b/.test(trim)) {
      const blocks = findIfBlocks(lines, i);
      if (!blocks) {
        ctx.issues.push({ message: 'Could not find the body of this if statement.', line: line.num, column: line.indent + 1, severity: 'error' });
        i++;
        continue;
      }
      const headerText = lines.slice(i, blocks.open.line + 1).map((l) => l.text).join(' ');
      const condText = headerCondition(headerText, 'if', ctx.lang);
      const cond = condText ? parseExpr(condText, ctx.lang, line.num, ctx.issues) : null;
      const thenStmts = cond ? parseBraceStatements(blocks.thenBody, ctx) : [];
      let elseStmts: RawStmt[] | undefined;
      if (blocks.elseBody) elseStmts = parseBraceStatements(blocks.elseBody, ctx);
      out.push({
        k: 'if',
        line: line.num,
        cond: cond ?? { k: 'bool', value: false, line: line.num },
        then: thenStmts,
        else: elseStmts,
      });
      i = blocks.finalClose.line + 1;
      continue;
    }
    if (/^while\b/.test(trim)) {
      const open = findOpen(lines, i);
      if (!open) {
        ctx.issues.push({ message: 'Could not find the body of this while loop.', line: line.num, column: line.indent + 1, severity: 'error' });
        i++;
        continue;
      }
      const close = findClose(lines, open);
      if (!close) {
        ctx.issues.push({ message: 'Unclosed while loop body.', line: line.num, column: line.indent + 1, severity: 'error' });
        i++;
        continue;
      }
      const headerText = lines.slice(i, open.line + 1).map((l) => l.text).join(' ');
      const condText = headerCondition(headerText, 'while', ctx.lang);
      const cond = condText ? parseExpr(condText, ctx.lang, line.num, ctx.issues) : null;
      out.push({
        k: 'while',
        line: line.num,
        cond: cond ?? { k: 'bool', value: false, line: line.num },
        body: cond ? parseBraceStatements(close.body, ctx) : [],
      });
      i = close.close.line + 1;
      continue;
    }
    if (/^foreach\b/.test(trim) || /^for\b/.test(trim)) {
      const each = parseForEachHeader(trim, ctx.lang, line.num, ctx.issues);
      if (each) {
        const open = findOpen(lines, i);
        const close = open ? findClose(lines, open) : null;
        if (!open || !close) {
          ctx.issues.push({ message: 'Could not find the body of this loop.', line: line.num, column: line.indent + 1, severity: 'error' });
          i++;
          continue;
        }
        out.push({
          k: 'forEach',
          line: line.num,
          name: each.item,
          expr: each.list,
          body: parseBraceStatements(close.body, ctx),
        });
        i = close.close.line + 1;
        continue;
      }
    }
    if (ctx.lang === 'go' && /^for\b/.test(trim)) {
      const header = trim.replace(/\{\s*$/, '').trim().slice(3).trim();
      if (!header.includes(';') && !header.includes(':=')) {
        const open = findOpen(lines, i);
        const close = open ? findClose(lines, open) : null;
        if (!open || !close) {
          ctx.issues.push({ message: 'Could not find the body of this for loop.', line: line.num, column: line.indent + 1, severity: 'error' });
          i++;
          continue;
        }
        const cond = parseExpr(header, ctx.lang, line.num, ctx.issues);
        out.push({
          k: 'while',
          line: line.num,
          cond: cond ?? { k: 'bool', value: false, line: line.num },
          body: parseBraceStatements(close.body, ctx),
        });
        i = close.close.line + 1;
        continue;
      }
    }
    if (/^for\b/.test(trim)) {
      const parsed = parseForHeader(trim, ctx.lang, line.num, ctx.issues);
      const open = findOpen(lines, i);
      const close = open ? findClose(lines, open) : null;
      if (!parsed || !open || !close) {
        ctx.issues.push({ message: 'Unsupported for-loop form.', line: line.num, column: line.indent + 1, severity: 'error' });
        i = close ? close.close.line + 1 : i + 1;
        continue;
      }
      out.push({
        k: 'for',
        line: line.num,
        index: parsed.index,
        first: parsed.first,
        last: parsed.last,
        step: parsed.step,
        body: parseBraceStatements(close.body, ctx),
      });
      i = close.close.line + 1;
      continue;
    }
    if (/^else\b/.test(trim)) {
      ctx.issues.push({ message: 'Unexpected else block.', line: line.num, column: line.indent + 1, severity: 'error' });
      i++;
      continue;
    }

    const print = parsePrintLine(trim, ctx, line.num);
    if (print) {
      out.push(print);
      i++;
      continue;
    }
    if (/^return\b/.test(trim)) {
      const rest = stripTrailingSemicolon(trim.replace(/^return\b/, ''));
      if (ctx.isMain && (rest === '' || rest === '0')) {
        i++;
        continue;
      }
      const value = rest ? parseExpr(rest, ctx.lang, line.num, ctx.issues) : undefined;
      out.push({ k: 'return', line: line.num, value: value ?? undefined });
      i++;
      continue;
    }
    if (/^(break|continue)\b/.test(trim)) {
      ctx.issues.push({ message: 'break and continue are not supported.', line: line.num, column: line.indent + 1, severity: 'error' });
      i++;
      continue;
    }
    const decl = parseDeclLine(trim, ctx, line.num);
    if (decl) {
      out.push(decl);
      i++;
      continue;
    }
    const assign = parseAssignLine(trim, ctx, line.num);
    if (assign) {
      out.push(assign);
      i++;
      continue;
    }
    const callExpr = parseExpr(stripTrailingSemicolon(trim), ctx.lang, line.num, ctx.issues);
    if (callExpr) {
      const isRustTail =
        ctx.lang === 'rust' &&
        !ctx.isMain &&
        lines.slice(i + 1).every((later) => !later.text.trim()) &&
        !trim.endsWith(';');
      if (isRustTail) {
        out.push({ k: 'return', line: line.num, value: callExpr });
        i++;
        continue;
      }
      if (callExpr.k === 'call') {
        out.push({ k: 'call', line: line.num, expr: callExpr });
        i++;
        continue;
      }
    }
    ctx.issues.push({ message: `Unsupported statement: ${trim.slice(0, 80)}`, line: line.num, column: line.indent + 1, severity: 'error' });
    i++;
  }
  return out;
}

function parseForEachHeader(
  header: string,
  lang: LanguageId,
  line: number,
  issues: SourceIssue[]
): { item: string; list: RawExpr } | null {
  const text = header.replace(/\{\s*$/, '').trim();
  let item = '';
  let listText = '';
  if (lang === 'javascript' || lang === 'typescript') {
    const m = text.match(/^for\s*\(\s*(?:const|let|var)\s+([A-Za-z_]\w*)\s+of\s+(.+)\)$/);
    if (m) {
      item = m[1];
      listText = m[2];
    }
  } else if (lang === 'csharp') {
    const m = text.match(/^foreach\s*\(\s*[A-Za-z_][\w<>\[\]]*\s+([A-Za-z_]\w*)\s+in\s+(.+)\)$/);
    if (m) {
      item = m[1];
      listText = m[2];
    }
  } else if (lang === 'java' || lang === 'cpp' || lang === 'arduino') {
    const inner = parenContent(text);
    if (inner) {
      const m = inner.match(/^[A-Za-z_][\w:<>\[\]]*\s+([A-Za-z_]\w*)\s*:\s*(.+)$/);
      if (m) {
        item = m[1];
        listText = m[2];
      }
    }
  } else if (lang === 'go') {
    const m = text.match(/^for\s+_\s*,\s*([A-Za-z_]\w*)\s*:=\s*range\s+(.+)$/);
    if (m) {
      item = m[1];
      listText = m[2];
    }
  } else if (lang === 'rust') {
    const m = text.match(/^for\s+([A-Za-z_]\w*)\s+in\s+(.+)$/);
    if (m && !m[2].includes('..') && !m[2].includes('.step_by(')) {
      item = m[1];
      listText = m[2].replace(/\.clone\(\s*\)$/, '').trim();
    }
  } else if (lang === 'kotlin') {
    const inner = parenContent(text);
    if (inner) {
      const m = inner.match(/^([A-Za-z_]\w*)\s+in\s+(.+)$/);
      if (m && !m[2].includes(' until ') && !m[2].includes(' step ') && !m[2].includes('..')) {
        item = m[1];
        listText = m[2];
      }
    }
  } else if (lang === 'dart') {
    const inner = parenContent(text);
    if (inner) {
      const m = inner.match(/^(?:var|final|int|double|bool|String|dynamic|List<[^>]+>)\s+([A-Za-z_]\w*)\s+in\s+(.+)$/);
      if (m) {
        item = m[1];
        listText = m[2];
      }
    }
  } else if (lang === 'swift') {
    const m = text.match(/^for\s+([A-Za-z_]\w*)\s+in\s+(.+)$/);
    if (m && !m[2].startsWith('stride(') && !m[2].includes('..<') && !m[2].includes('...')) {
      item = m[1];
      listText = m[2];
    }
  }
  if (!item || !listText) return null;
  const list = parseExpr(listText, lang, line, issues);
  return list ? { item, list } : null;
}

function parseForHeader(
  header: string,
  lang: LanguageId,
  line: number,
  issues: SourceIssue[]
): { index: string; first: RawExpr; last: RawExpr; step: number } | null {
  const text = header.replace(/\{\s*$/, '').trim();
  if (lang === 'kotlin') {
    const inner = parenContent(text);
    if (!inner) return null;
    let range = inner.trim();
    let step = 1;
    const stepM = range.match(/\s+step\s+(\d+)\s*$/);
    if (stepM) {
      step = Number(stepM[1]);
      range = range.slice(0, stepM.index).trim();
    }
    const loopM = range.match(/^([A-Za-z_]\w*)\s+in\s+(.+)$/);
    if (!loopM) return null;
    const untilM = loopM[2].match(/^(.+?)\s+until\s+(.+)$/);
    if (!untilM) return null;
    if (step < 1) return null;
    const first = parseExpr(untilM[1], lang, line, issues);
    const last = parseExpr(untilM[2], lang, line, issues);
    if (!first || !last) return null;
    return { index: loopM[1], first, last, step };
  }
  if (lang === 'swift') {
    const m = text.match(
      /^for\s+([A-Za-z_]\w*)\s+in\s+stride\s*\(\s*from:\s*(.+?)\s*,\s*to:\s*(.+?)\s*,\s*by:\s*(\d+)\s*\)$/
    );
    if (!m) return null;
    const step = Number(m[4]);
    if (step < 1) return null;
    const first = parseExpr(m[2], lang, line, issues);
    const last = parseExpr(m[3], lang, line, issues);
    if (!first || !last) return null;
    return { index: m[1], first, last, step };
  }
  if (lang === 'rust') {
    const m = text.match(/^for\s+([A-Za-z_]\w*)\s+in\s+(.+)$/);
    if (!m) return null;
    let rangeText = m[2].trim();
    let step = 1;
    const stepM = rangeText.match(/^\(?(.+?)\)?\.step_by\((\d+)\)$/);
    if (stepM) {
      rangeText = stepM[1].replace(/^\(/, '').replace(/\)$/, '');
      step = Number(stepM[2]);
    }
    rangeText = rangeText.replace(/^\(/, '').replace(/\)$/, '');
    if (step < 1) return null;
    const dots = rangeText.indexOf('..');
    if (dots < 0) return null;
    const first = parseExpr(rangeText.slice(0, dots), lang, line, issues);
    const last = parseExpr(rangeText.slice(dots + 2), lang, line, issues);
    if (!first || !last) return null;
    return { index: m[1], first, last, step };
  }
  let inside = text;
  if (text.startsWith('for')) {
    const p = parenContent(text);
    if (p !== null) inside = p;
    else inside = text.slice(3).trim().replace(/\{\s*$/, '').trim();
  }
  const parts = splitTopLevel(inside, ';').map((p) => p.trim());
  if (parts.length !== 3) return null;
  const [init, cond, inc] = parts;
  let index = '';
  let firstText = '';
  const initGo = init.match(/^([A-Za-z_]\w*)\s*:=\s*(.+)$/);
  const initJs = init.match(/^(?:let|const|var)\s+([A-Za-z_]\w*)\s*=\s*(.+)$/);
  const initTyped = init.match(/^(?:int|long|i32)\s+([A-Za-z_]\w*)\s*=\s*(.+)$/);
  if (initGo) {
    index = initGo[1];
    firstText = initGo[2];
  } else if (initJs) {
    index = initJs[1];
    firstText = initJs[2];
  } else if (initTyped) {
    index = initTyped[1];
    firstText = initTyped[2];
  } else return null;
  const condM = cond.match(/^([A-Za-z_]\w*)\s*<\s*(.+)$/);
  if (!condM || condM[1] !== index) return null;
  let step = 1;
  const incM = inc.match(/^([A-Za-z_]\w*)\s*\+=\s*(\d+)$/);
  const incPlus = inc.match(/^([A-Za-z_]\w*)\+\+$/);
  if (incM && incM[1] === index) step = Number(incM[2]);
  else if (incPlus && incPlus[1] === index) step = 1;
  else return null;
  if (step < 1) return null;
  const first = parseExpr(firstText, lang, line, issues);
  const last = parseExpr(condM[2], lang, line, issues);
  if (!first || !last) return null;
  return { index, first, last, step };
}

function parsePrintLine(trim: string, ctx: BraceCtx, lineNum: number): RawStmt | null {
  let inner: string | null = null;
  let rustFormat = false;
  if (/^console\.log\s*\(/.test(trim)) {
    inner = parenContent(trim);
  } else if (/^Console\.WriteLine\s*\(/.test(trim)) {
    inner = parenContent(trim);
  } else if (/^System\.out\.println\s*\(/.test(trim)) {
    inner = parenContent(trim);
  } else if (/^fmt\.Println\s*\(/.test(trim)) {
    inner = parenContent(trim);
  } else if (/^println!\s*\(/.test(trim)) {
    inner = parenContent(trim);
    rustFormat = true;
  } else if (/^Serial\.println\s*\(/.test(trim)) {
    inner = parenContent(trim);
  } else if (/^Serial\.print\s*\(/.test(trim)) {
    inner = parenContent(trim);
  } else if (/^println\s*\(/.test(trim)) {
    inner = parenContent(trim);
  } else if (/^print\s*\(/.test(trim)) {
    inner = parenContent(trim);
  } else if (/^(?:std::)?cout\b/.test(trim)) {
    const m = trim.match(/^(?:std::)?cout\s*<<\s*(.*?)\s*<<\s*(?:std::)?endl\s*;?\s*$/);
    if (m) inner = m[1];
  }
  if (inner === null) return null;
  let exprText = inner;
  if (rustFormat) {
    const args = splitTopLevel(inner, ',').map((a) => a.trim());
    if (args.length >= 2) {
      const fmt = args[0];
      if (fmt.startsWith('"')) {
        const placeholders = (fmt.match(/\{\}/g) || []).length;
        if (placeholders === 1 && args.length === 2) exprText = args[1];
        else if (placeholders === 0) exprText = fmt;
        else exprText = args.slice(1).join(', ');
      } else exprText = args[1];
    } else exprText = args[0] ?? '""';
  }
  const expr = parseExpr(exprText, ctx.lang, lineNum, ctx.issues);
  if (!expr) return null;
  return { k: 'print', line: lineNum, value: expr };
}

function isTypeStart(text: string, lang: LanguageId): boolean {
  const first = text.trim().split(/\s+/)[0];
  if (!first) return false;
  if (lang === 'cpp' && /^(std::)?string$/.test(first)) return true;
  return /^(int|long|short|float|double|bool|boolean|string|String|var|let|auto)$/.test(first) ||
    rawTypeFromText(first, lang) !== 'unknown';
}

function parseDeclLine(trim: string, ctx: BraceCtx, lineNum: number): RawStmt | null {
  const stripped = stripTrailingSemicolon(trim);
  const lang = ctx.lang;
  if (lang === 'javascript' || lang === 'typescript') {
    const m = stripped.match(/^(?:let|const|var)\s+([A-Za-z_]\w*)\s*(?::\s*([^=]+?))?\s*(?:=\s*(.+))?$/);
    if (!m) return null;
    const type = m[2] ? rawTypeFromText(m[2], lang) : 'unknown';
    const init = m[3] ? parseInitExpr(m[3], type, lang, lineNum, ctx.issues) : undefined;
    return { k: 'decl', line: lineNum, name: m[1], type, init: init ?? undefined };
  }
  if (lang === 'go') {
    const short = stripped.match(/^([A-Za-z_]\w*)\s*:=\s*(.+)$/);
    if (short) {
      const init = parseExpr(short[2], lang, lineNum, ctx.issues);
      return { k: 'decl', line: lineNum, name: short[1], type: 'unknown', init: init ?? undefined };
    }
    const untyped = stripped.match(/^var\s+([A-Za-z_]\w*)\s*=\s*(.+)$/);
    if (untyped) {
      const init = parseExpr(untyped[2], lang, lineNum, ctx.issues);
      return { k: 'decl', line: lineNum, name: untyped[1], type: 'unknown', init: init ?? undefined };
    }
    const m = stripped.match(/^var\s+([A-Za-z_]\w*)\s+([\[\]A-Za-z_][\w\[\]]*)\s*(?:=\s*(.+))?$/);
    if (!m) return null;
    const type = rawTypeFromText(m[2], lang);
    const init = m[3] ? parseInitExpr(m[3], type, lang, lineNum, ctx.issues) : undefined;
    return { k: 'decl', line: lineNum, name: m[1], type, init: init ?? undefined };
  }
  if (lang === 'rust') {
    const m = stripped.match(/^let\s+(?:mut\s+)?([A-Za-z_]\w*)\s*(?::\s*([^=]+?))?\s*(?:=\s*(.+))?$/);
    if (!m) return null;
    const type = m[2] ? rawTypeFromText(m[2], lang) : 'unknown';
    const init = m[3] ? parseInitExpr(m[3], type, lang, lineNum, ctx.issues) : undefined;
    return { k: 'decl', line: lineNum, name: m[1], type, init: init ?? undefined };
  }
  if (lang === 'kotlin' || lang === 'swift') {
    const m = stripped.match(/^(?:var|val|let)\s+([A-Za-z_]\w*)\s*(?::\s*([^=]+?))?\s*(?:=\s*(.+))?$/);
    if (!m) return null;
    const type = m[2] ? rawTypeFromText(m[2], lang) : 'unknown';
    const init = m[3] ? parseInitExpr(m[3], type, lang, lineNum, ctx.issues) : undefined;
    return { k: 'decl', line: lineNum, name: m[1], type, init: init ?? undefined };
  }
  if (lang === 'dart') {
    const m = stripped.match(/^(?:var|final|const)\s+([A-Za-z_]\w*)\s*(?::\s*([^=]+?))?\s*(?:=\s*(.+))?$/);
    if (m) {
      const type = m[2] ? rawTypeFromText(m[2], lang) : 'unknown';
      const init = m[3] ? parseInitExpr(m[3], type, lang, lineNum, ctx.issues) : undefined;
      return { k: 'decl', line: lineNum, name: m[1], type, init: init ?? undefined };
    }
  }
  if (lang === 'csharp' || lang === 'java' || lang === 'cpp' || lang === 'dart' || lang === 'arduino') {
    const m = stripped.match(/^([A-Za-z_][\w:.<>\[\]]*)\s+([A-Za-z_]\w*)\s*(?:=\s*(.+))?$/);
    if (!m) return null;
    if (!isTypeStart(m[1], lang)) return null;
    const type = rawTypeFromText(m[1], lang);
    const init = m[3] ? parseInitExpr(m[3], type, lang, lineNum, ctx.issues) : undefined;
    return { k: 'decl', line: lineNum, name: m[2], type, init: init ?? undefined };
  }
  return null;
}

function parseAssignLine(trim: string, ctx: BraceCtx, lineNum: number): RawStmt | null {
  const stripped = stripTrailingSemicolon(trim);
  const indexM = stripped.match(/^([A-Za-z_]\w*)\s*\[([^\]]+)\]\s*=\s*(.+)$/);
  if (indexM) {
    const at = parseExpr(indexM[2].replace(/\s+as\s+usize$/, ''), ctx.lang, lineNum, ctx.issues);
    const expr = parseExpr(indexM[3], ctx.lang, lineNum, ctx.issues);
    return at && expr
      ? { k: 'indexAssign', line: lineNum, name: indexM[1], at, expr }
      : null;
  }
  const atM = stripped.match(/^([A-Za-z_]\w*)\.at\((.*)\)\s*=\s*(.+)$/);
  if (atM) {
    const at = parseExpr(atM[2], ctx.lang, lineNum, ctx.issues);
    const expr = parseExpr(atM[3], ctx.lang, lineNum, ctx.issues);
    return at && expr
      ? { k: 'indexAssign', line: lineNum, name: atM[1], at, expr }
      : null;
  }
  const setM = stripped.match(/^([A-Za-z_]\w*)\.set\((.*)\)$/);
  if (setM) {
    const args = splitTopLevel(setM[2], ',').map((a) => a.trim());
    if (args.length === 2) {
      const at = parseExpr(args[0], ctx.lang, lineNum, ctx.issues);
      const expr = parseExpr(args[1], ctx.lang, lineNum, ctx.issues);
      return at && expr
        ? { k: 'indexAssign', line: lineNum, name: setM[1], at, expr }
        : null;
    }
  }
  const m = stripped.match(/^([A-Za-z_]\w*)\s*=\s*(.+)$/);
  if (m) {
    const expr = parseInitExpr(m[2], undefined, ctx.lang, lineNum, ctx.issues);
    return expr ? { k: 'assign', line: lineNum, name: m[1], expr } : null;
  }
  const compound = stripped.match(/^([A-Za-z_]\w*)\s*([+\-*/])=\s*(.+)$/);
  if (compound) {
    const rhs = parseExpr(compound[3], ctx.lang, lineNum, ctx.issues);
    if (!rhs) return null;
    const left: RawExpr = { k: 'id', name: compound[1], line: 0 };
    return {
      k: 'assign',
      line: lineNum,
      name: compound[1],
      expr: { k: 'binary', op: compound[2] as '+' | '-' | '*' | '/', left, right: rhs, line: lineNum },
    };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/*  JavaScript / TypeScript arrows                                     */
/* ------------------------------------------------------------------ */

interface ArrowResult {
  func: RawFunc;
  next: number;
}

function parseArrowFunction(
  lines: LineInfo[],
  index: number,
  lang: LanguageId,
  issues: SourceIssue[]
): ArrowResult | null {
  if (lang !== 'javascript' && lang !== 'typescript') return null;
  const line = lines[index];
  const match = line.text
    .trim()
    .match(/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_]\w*)\s*=\s*(?:\(([^)]*)\)|([A-Za-z_]\w*))\s*(?::\s*([^=]+?))?\s*=>\s*(.*)$/);
  if (!match) return null;
  const name = match[1];
  const paramText = match[2] ?? match[3] ?? '';
  const retText = match[4]?.trim();
  const rest = match[5].trim();
  const isMain = name.toLowerCase() === 'main';
  const params = isMain ? [] : parseParams(paramText, lang, isMain);
  const ret: RawType = retText ? rawTypeFromText(retText, lang) : 'unknown';
  const ctx: BraceCtx = { lang, isMain, issues };

  if (rest) {
    // Expression-bodied arrow: const add = (a, b) => a + b;
    const expression = parseExpr(stripTrailingSemicolon(rest), lang, line.num, issues);
    if (!expression) return null;
    return {
      func: {
        name,
        params,
        ret,
        body: [{ k: 'return', line: line.num, value: expression }],
        line: line.num,
        isMain,
      },
      next: index + 1,
    };
  }

  const open = findOpen(lines, index);
  const close = open ? findClose(lines, open) : null;
  if (!open || !close) {
    issues.push({ message: 'Could not find the body of this arrow function.', line: line.num, column: line.indent + 1, severity: 'error' });
    return null;
  }
  return {
    func: {
      name,
      params,
      ret,
      body: parseBraceStatements(close.body, ctx),
      line: line.num,
      isMain,
    },
    next: close.close.line + 1,
  };
}

/* ------------------------------------------------------------------ */
/*  Python                                                             */
/* ------------------------------------------------------------------ */

function isPyBlockEnd(lines: LineInfo[], i: number, end: number, indent: number): boolean {
  for (let j = i; j < end; j++) {
    if (!lines[j].text.trim()) continue;
    return lines[j].indent <= indent;
  }
  return true;
}

function parsePySuite(
  lines: LineInfo[],
  start: number,
  end: number,
  parentIndent: number,
  ctx: BraceCtx
): { stmts: RawStmt[]; next: number } {
  let bodyIndent = -1;
  for (let i = start; i < end; i++) {
    if (!lines[i].text.trim()) continue;
    if (lines[i].indent > parentIndent) bodyIndent = lines[i].indent;
    break;
  }
  const stmts: RawStmt[] = [];
  if (bodyIndent < 0) return { stmts, next: start };
  let i = start;
  while (i < end) {
    const line = lines[i];
    if (!line.text.trim()) {
      i++;
      continue;
    }
    if (line.indent <= parentIndent) break;
    if (line.indent > bodyIndent) {
      ctx.issues.push({ message: 'Unexpected indentation.', line: line.num, column: line.indent + 1, severity: 'error' });
      i++;
      continue;
    }
    const parsed = parsePyStatement(lines, i, end, bodyIndent, ctx);
    if (parsed.stmt) stmts.push(parsed.stmt);
    i = parsed.next;
  }
  return { stmts, next: i };
}

function parsePyHeaderTail(
  lines: LineInfo[],
  start: number,
  end: number,
  indent: number
): { elifCond?: string; elseLine?: number; next: number } {
  let i = start;
  while (i < end && !lines[i].text.trim()) i++;
  if (i < end && lines[i].indent === indent) {
    const t = lines[i].text.trim();
    if (/^elif\b/.test(t)) {
      const m = t.match(/^elif\s+(.+):\s*$/);
      return { elifCond: m ? m[1].trim() : undefined, next: i };
    }
    if (/^else\s*:\s*$/.test(t)) return { elseLine: i, next: i };
  }
  return { next: i };
}

function parsePyIf(
  lines: LineInfo[],
  index: number,
  end: number,
  ctx: BraceCtx
): { stmt: RawStmt; next: number } {
  const line = lines[index];
  const indent = line.indent;
  const m = line.text.trim().match(/^if\s+(.+):\s*$/);
  const cond = m ? parseExpr(m[1], ctx.lang, line.num, ctx.issues) : null;
  const thenRes = parsePySuite(lines, index + 1, end, indent, ctx);
  let elseStmts: RawStmt[] | undefined;
  let next = thenRes.next;
  for (;;) {
    const tail = parsePyHeaderTail(lines, next, end, indent);
    if (tail.elifCond !== undefined) {
      const elifLine = lines[tail.next];
      const cond2 = parseExpr(tail.elifCond, ctx.lang, elifLine.num, ctx.issues);
      const body2 = parsePySuite(lines, tail.next + 1, end, indent, ctx);
      const nested: RawStmt = { k: 'if', line: elifLine.num, cond: cond2 ?? { k: 'bool', value: false, line: elifLine.num }, then: body2.stmts };
      elseStmts = [nested];
      next = body2.next;
      // Continue looking for a final else after an elif chain.
      const tail2 = parsePyHeaderTail(lines, next, end, indent);
      if (tail2.elseLine !== undefined) {
        const elseRes = parsePySuite(lines, tail2.elseLine + 1, end, indent, ctx);
        nested.else = elseRes.stmts;
        next = elseRes.next;
      }
      break;
    }
    if (tail.elseLine !== undefined) {
      const elseRes = parsePySuite(lines, tail.elseLine + 1, end, indent, ctx);
      elseStmts = elseRes.stmts;
      next = elseRes.next;
      break;
    }
    break;
  }
  return {
    stmt: { k: 'if', line: line.num, cond: cond ?? { k: 'bool', value: false, line: line.num }, then: thenRes.stmts, else: elseStmts },
    next,
  };
}

function parsePyStatement(
  lines: LineInfo[],
  index: number,
  end: number,
  indent: number,
  ctx: BraceCtx
): { stmt: RawStmt | null; next: number } {
  const line = lines[index];
  const trim = line.text.trim();
  if (/^if\b/.test(trim) && /:\s*$/.test(trim)) {
    return parsePyIf(lines, index, end, ctx);
  }
  if (/^while\b/.test(trim) && /:\s*$/.test(trim)) {
    const m = trim.match(/^while\s+(.+):\s*$/);
    const cond = m ? parseExpr(m[1], ctx.lang, line.num, ctx.issues) : null;
    const body = parsePySuite(lines, index + 1, end, indent, ctx);
    return { stmt: { k: 'while', line: line.num, cond: cond ?? { k: 'bool', value: false, line: line.num }, body: body.stmts }, next: body.next };
  }
  if (/^for\b/.test(trim) && /:\s*$/.test(trim)) {
    const m = trim.match(/^for\s+([A-Za-z_]\w*)\s+in\s+range\s*\((.*)\)\s*:\s*$/);
    if (!m) {
      const each = trim.match(/^for\s+([A-Za-z_]\w*)\s+in\s+(.+):\s*$/);
      if (each) {
        const list = parseExpr(each[2], ctx.lang, line.num, ctx.issues);
        const body = parsePySuite(lines, index + 1, end, indent, ctx);
        if (!list) return { stmt: null, next: body.next };
        return { stmt: { k: 'forEach', line: line.num, name: each[1], expr: list, body: body.stmts }, next: body.next };
      }
      ctx.issues.push({ message: 'Unsupported Python for-loop form.', line: line.num, column: indent + 1, severity: 'error' });
      return { stmt: null, next: index + 1 };
    }
    const args = splitTopLevel(m[2], ',').map((a) => a.trim());
    const first = args[0] ? parseExpr(args[0], ctx.lang, line.num, ctx.issues) : null;
    const last = args[1] ? parseExpr(args[1], ctx.lang, line.num, ctx.issues) : null;
    const step = args[2] ? Number(stripTrailingSemicolon(args[2])) : 1;
    if (!first || !last || !Number.isInteger(step) || step < 1) {
      ctx.issues.push({ message: 'For-loop bounds must be two expressions and the step a positive whole number.', line: line.num, column: indent + 1, severity: 'error' });
      return { stmt: null, next: index + 1 };
    }
    const body = parsePySuite(lines, index + 1, end, indent, ctx);
    return { stmt: { k: 'for', line: line.num, index: m[1], first, last, step, body: body.stmts }, next: body.next };
  }
  if (/^elif\b/.test(trim) || /^else\s*:\s*$/.test(trim)) {
    ctx.issues.push({ message: 'Unexpected elif/else.', line: line.num, column: indent + 1, severity: 'error' });
    return { stmt: null, next: index + 1 };
  }
  if (/^return\b/.test(trim)) {
    const rest = trim.replace(/^return\b/, '').replace(/;\s*$/, '').trim();
    if (ctx.isMain && rest === '') return { stmt: null, next: index + 1 };
    const value = rest ? parseExpr(rest, ctx.lang, line.num, ctx.issues) : undefined;
    return { stmt: { k: 'return', line: line.num, value: value ?? undefined }, next: index + 1 };
  }
  if (/^print\s*\(/.test(trim)) {
    const inner = parenContent(trim);
    if (inner !== null) {
      const value = parseExpr(inner, ctx.lang, line.num, ctx.issues);
      if (value) return { stmt: { k: 'print', line: line.num, value }, next: index + 1 };
    }
    ctx.issues.push({ message: 'Could not parse this print statement.', line: line.num, column: indent + 1, severity: 'error' });
    return { stmt: null, next: index + 1 };
  }
  if (trim === 'pass') return { stmt: null, next: index + 1 };
  if (/^(break|continue)\b/.test(trim)) {
    ctx.issues.push({ message: 'break and continue are not supported.', line: line.num, column: indent + 1, severity: 'error' });
    return { stmt: null, next: index + 1 };
  }
  if (/^def\b/.test(trim)) {
    ctx.issues.push({ message: 'Nested function definitions are not supported.', line: line.num, column: indent + 1, severity: 'error' });
    return { stmt: null, next: index + 1 };
  }
  const decl = trim.match(/^([A-Za-z_]\w*)\s*:\s*([^=]+?)\s*(?:=\s*(.+))?$/);
  if (decl) {
    const type = rawTypeFromText(decl[2], ctx.lang);
    const init = decl[3] ? parseInitExpr(decl[3], type, ctx.lang, line.num, ctx.issues) : undefined;
    return { stmt: { k: 'decl', line: line.num, name: decl[1], type, init: init ?? undefined }, next: index + 1 };
  }
  const indexAssign = trim.match(/^([A-Za-z_]\w*)\[([^\]]+)\]\s*=\s*(.+)$/);
  if (indexAssign) {
    const at = parseExpr(indexAssign[2], ctx.lang, line.num, ctx.issues);
    const expr = parseExpr(indexAssign[3], ctx.lang, line.num, ctx.issues);
    return {
      stmt: at && expr ? { k: 'indexAssign', line: line.num, name: indexAssign[1], at, expr } : null,
      next: index + 1,
    };
  }
  const assign = trim.match(/^([A-Za-z_]\w*)\s*=\s*(.+)$/);
  if (assign) {
    const expr = parseExpr(assign[2], ctx.lang, line.num, ctx.issues);
    return { stmt: expr ? { k: 'assign', line: line.num, name: assign[1], expr } : null, next: index + 1 };
  }
  const expr = parseExpr(stripTrailingSemicolon(trim), ctx.lang, line.num, ctx.issues);
  if (expr && expr.k === 'call') return { stmt: { k: 'call', line: line.num, expr }, next: index + 1 };
  ctx.issues.push({ message: `Unsupported statement: ${trim.slice(0, 80)}`, line: line.num, column: indent + 1, severity: 'error' });
  return { stmt: null, next: index + 1 };
}

function parsePythonProgram(lines: LineInfo[]): { funcs: RawFunc[]; issues: SourceIssue[] } {
  const funcs: RawFunc[] = [];
  const issues: SourceIssue[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trim = line.text.trim();
    if (!trim) {
      i++;
      continue;
    }
    const inlineDef = trim.match(/^(def\s+[A-Za-z_]\w*\s*\([^)]*\)\s*(?:->\s*[^:]+)?\s*:)\s*(.+)$/);
    if (inlineDef) {
      const header = parseFunctionHeader(inlineDef[1], 'python');
      if (header) {
        const ctx: BraceCtx = { lang: 'python', isMain: header.isMain, issues };
        const bodyLine: LineInfo = {
          text: `${' '.repeat(line.indent + 4)}${inlineDef[2]}`,
          num: line.num,
          indent: line.indent + 4,
        };
        const suite = parsePySuite([bodyLine], 0, 1, line.indent, ctx);
        funcs.push({ name: header.name, params: header.params, ret: header.ret, body: suite.stmts, line: line.num, isMain: header.isMain });
        i++;
        continue;
      }
    }
    if (/^def\b/.test(trim)) {
      const header = parseFunctionHeader(trim, 'python');
      if (!header) {
        issues.push({ message: 'Could not parse function signature.', line: line.num, column: line.indent + 1, severity: 'error' });
        i++;
        continue;
      }
      const ctx: BraceCtx = { lang: 'python', isMain: header.isMain, issues };
      const suite = parsePySuite(lines, i + 1, lines.length, line.indent, ctx);
      funcs.push({ name: header.name, params: header.params, ret: header.ret, body: suite.stmts, line: line.num, isMain: header.isMain });
      i = suite.next;
      continue;
    }
    if (/^if\s+__name__\s*==/.test(trim)) {
      i++;
      while (i < lines.length && (lines[i].indent > line.indent || !lines[i].text.trim())) i++;
      continue;
    }
    issues.push({ message: 'Top-level statements are not supported. Put code inside a function.', line: line.num, column: line.indent + 1, severity: 'error' });
    i++;
  }
  return { funcs, issues };
}

/* ------------------------------------------------------------------ */
/*  Program                                                           */
/* ------------------------------------------------------------------ */

export function parseSource(code: string, lang: LanguageId): { funcs: RawFunc[]; issues: SourceIssue[] } {
  const lines = prepareLines(code, lang);
  if (lang === 'python') return parsePythonProgram(lines);
  const funcs: RawFunc[] = [];
  const issues: SourceIssue[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trim = line.text.trim();
    if (!trim || trim === '{' || trim === '}' || trim === ';') {
      i++;
      continue;
    }
    if (/^main\s*\(\s*\)\s*;?\s*$/.test(trim)) {
      i++;
      continue;
    }
    const arrow = parseArrowFunction(lines, i, lang, issues);
    if (arrow) {
      funcs.push(arrow.func);
      i = arrow.next;
      continue;
    }
    const header = parseFunctionHeader(trim, lang);
    if (header) {
      if (header.prototype) {
        i++;
        continue;
      }
      const open = findOpen(lines, i);
      if (!open) {
        issues.push({ message: 'Could not find this function body.', line: line.num, column: line.indent + 1, severity: 'error' });
        i++;
        continue;
      }
      const close = findClose(lines, open);
      if (!close) {
        issues.push({ message: 'Unclosed function body.', line: line.num, column: line.indent + 1, severity: 'error' });
        break;
      }
      if (lang === 'arduino' && header.name === 'loop' && !header.isMain) {
        const hasCode = close.body.some((l) => {
          const t = l.text.trim();
          return Boolean(t) && t !== ';' && t !== '{}';
        });
        if (hasCode) {
          issues.push({ message: 'The Arduino loop() function is not supported. Put code in setup().', line: line.num, column: line.indent + 1, severity: 'error' });
        }
        i = close.close.line + 1;
        continue;
      }
      const ctx: BraceCtx = { lang, isMain: header.isMain, issues };
      const body = parseBraceStatements(close.body, ctx);
      funcs.push({ name: header.name, params: header.params, ret: header.ret, body, line: line.num, isMain: header.isMain });
      i = close.close.line + 1;
      continue;
    }
    if (
      /^(?:(?:public|private|protected|internal|abstract|sealed|static|final|partial|strictfp)\s+)*(?:class|namespace|interface|enum|record|struct)\b/.test(
        trim
      ) ||
      trim === '}' ||
      trim === '{'
    ) {
      i++;
      continue;
    }
    issues.push({ message: 'Top-level statements are not supported. Put code inside a function.', line: line.num, column: line.indent + 1, severity: 'error' });
    i++;
  }
  return { funcs, issues };
}
