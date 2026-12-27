import { TYPE_ANNOTATIONS } from './script-expr-parser';
import { FORBIDDEN_UDT_FIELDS } from './script-oop';
import { ScriptFailure } from './script.types';
import type { ParserCursor } from './script-expr-parser';
import type { AstEnumMember, AstExpr, AstFnParam, AstStmt, AstTypeField } from './script.types';

const OBJECT_TYPE_NAMES = new Set(['box', 'label', 'line', 'table', 'polyline', 'linefill', 'chart']);
const GENERIC_COLLECTION_TYPES = new Set(['array', 'map', 'matrix']);

export function isTypeWord(tk: { kind: string; value: string }): boolean {
  return (tk.kind === 'kw' && TYPE_ANNOTATIONS.has(tk.value))
    || (tk.kind === 'ident' && OBJECT_TYPE_NAMES.has(tk.value));
}

/** Returns token count and base type name of an optional Pine v5/v6 type prefix (UDTs, `array<T>`, `map<K,V>`, `matrix<T>`). */
export function scanTypePrefix(cur: ParserCursor, offset = 0): { count: number; baseType: string | null } {
  let k = offset;
  let baseType: string | null = null;
  while (cur.peek(k).kind === 'kw' && TYPE_ANNOTATIONS.has(cur.peek(k).value)) {
    const nxt = cur.peek(k + 1);
    if (nxt.kind === 'op' && (nxt.value === '=' || nxt.value === ':=')) break;
    const v = cur.peek(k).value;
    if (v !== 'series' && v !== 'simple' && v !== 'const') baseType = v;
    k += 1;
  }
  const tk = cur.peek(k);
  if (tk.kind === 'ident' && GENERIC_COLLECTION_TYPES.has(tk.value) && cur.peek(k + 1).kind === 'op' && cur.peek(k + 1).value === '<') {
    let j = k + 2;
    let depth = 1;
    while (cur.peek(j).kind !== 'eof' && depth > 0 && j < k + 24) {
      if (cur.peek(j).kind === 'op' && cur.peek(j).value === '<') depth += 1;
      else if (cur.peek(j).kind === 'op' && cur.peek(j).value === '>') depth -= 1;
      j += 1;
    }
    if (depth === 0) { k = j; baseType = tk.value; }
  } else if (
    tk.kind === 'ident' && tk.value === 'array'
    && cur.peek(k + 1).kind === 'punct' && cur.peek(k + 1).value === '.'
    && isTypeWord(cur.peek(k + 2)) && cur.peek(k + 3).kind === 'ident'
  ) {
    const bad = cur.peek(k + 2);
    throw new ScriptFailure(`Invalid Pine v5 type 'array.${bad.value}' - use 'array<${bad.value}>' instead`, tk.line, tk.col);
  } else if (
    tk.kind === 'ident' && OBJECT_TYPE_NAMES.has(tk.value)
    && (cur.peek(k + 1).kind === 'ident'
      || (cur.peek(k + 1).kind === 'punct' && cur.peek(k + 1).value === '[')
      || (tk.value === 'chart' && cur.peek(k + 1).kind === 'punct' && cur.peek(k + 1).value === '.' && cur.peek(k + 2).value === 'point'))
  ) {
    if (tk.value === 'chart' && cur.peek(k + 1).value === '.' && cur.peek(k + 2).value === 'point') {
      k += 3; baseType = 'chart.point';
    } else {
      k += 1; baseType = tk.value;
    }
  } else if (tk.kind === 'ident' && !baseType && cur.peek(k + 1).kind === 'ident') {
    k += 1; baseType = tk.value;
  } else if (tk.kind === 'ident' && !baseType && cur.peek(k + 1).kind === 'punct' && cur.peek(k + 1).value === '.' && cur.peek(k + 2).kind === 'ident' && cur.peek(k + 3).kind === 'ident') {
    // Imported qualified type prefix, e.g. `ru.Zone z = ...`
    baseType = cur.peek(k + 2).value;
    k += 3;
  }
  if (k > offset && cur.peek(k).kind === 'punct' && cur.peek(k).value === '[' && cur.peek(k + 1).kind === 'punct' && cur.peek(k + 1).value === ']') {
    k += 2; baseType = 'array';
  }
  return { count: k - offset, baseType };
}

export function skipTypeQualifiers(cur: ParserCursor): string | null {
  const { count, baseType } = scanTypePrefix(cur, 0);
  if (count > 0 && cur.peek(count).kind === 'ident') {
    cur.pos += count;
    return baseType;
  }
  return null;
}

export function parseParamList(cur: ParserCursor, parseExpr: () => AstExpr): AstFnParam[] {
  cur.expect('punct', '(');
  const params: AstFnParam[] = [];
  if (!(cur.peek().kind === 'punct' && cur.peek().value === ')')) {
    do {
      const typeHint = skipTypeQualifiers(cur);
      const name = cur.expectIdentOrType();
      params.push({ name, defaultValue: cur.match('op', '=') ? parseExpr() : null, typeHint });
    } while (cur.match('punct', ','));
  }
  cur.expect('punct', ')');
  return params;
}

export function parseTypeDecl(cur: ParserCursor, parseExpr: () => AstExpr, exported = false): Extract<AstStmt, { kind: 'type-decl' }> {
  const start = cur.expect('ident', 'type');
  const name = cur.expect('ident', undefined, 'type name').value;
  cur.skipNewlines();
  const fields: AstTypeField[] = [];
  if (cur.match('indent')) {
    cur.skipNewlines();
    while (cur.peek().kind !== 'dedent' && cur.peek().kind !== 'eof') {
      skipTypeQualifiers(cur);
      const fLoc = cur.loc();
      const fname = cur.expectIdentOrType();
      if (FORBIDDEN_UDT_FIELDS.has(fname)) {
        throw new ScriptFailure(`Forbidden type field name '${fname}'`, fLoc.line, fLoc.col);
      }
      const defaultValue = cur.match('op', '=') ? parseExpr() : null;
      fields.push({ name: fname, defaultValue });
      cur.skipNewlines();
    }
    cur.match('dedent');
  }
  return { kind: 'type-decl', name, fields, exported, loc: cur.loc(start) };
}

export function parseEnumDecl(cur: ParserCursor, exported = false): Extract<AstStmt, { kind: 'enum-decl' }> {
  const start = cur.expect('ident', 'enum');
  const name = cur.expect('ident', undefined, 'enum name').value;
  cur.skipNewlines();
  const members: AstEnumMember[] = [];
  if (cur.match('indent')) {
    cur.skipNewlines();
    while (cur.peek().kind !== 'dedent' && cur.peek().kind !== 'eof') {
      const mName = cur.expectIdentOrType();
      let title = mName;
      if (cur.match('op', '=')) {
        const lit = cur.expect('string', undefined, 'enum title string');
        title = lit.value;
      }
      members.push({ name: mName, title });
      cur.skipNewlines();
    }
    cur.match('dedent');
  }
  return { kind: 'enum-decl', name, members, exported, loc: cur.loc(start) };
}

export function parseMethodDecl(
  cur: ParserCursor, parseExpr: () => AstExpr, parseBlock: () => AstStmt[], exported = false,
): Extract<AstStmt, { kind: 'method-decl' }> {
  const start = cur.expect('ident', 'method');
  const name = cur.expectIdentOrType();
  const params = parseParamList(cur, parseExpr);
  cur.expect('op', '=>');
  const body = cur.peek().kind === 'newline'
    ? parseBlock()
    : [{ kind: 'expr' as const, expr: parseExpr(), loc: cur.loc() }];
  return { kind: 'method-decl', name, receiverType: params[0]?.typeHint ?? null, params, body, exported, loc: cur.loc(start) };
}

export function parseImportStmt(cur: ParserCursor): Extract<AstStmt, { kind: 'import' }> {
  const start = cur.expect('ident', 'import');
  let rawPath = '';
  if (cur.peek().kind === 'string') {
    rawPath = cur.advance().value.trim();
  } else {
    const parts: string[] = [];
    while (cur.peek().kind !== 'newline' && cur.peek().kind !== 'eof' && cur.peek().kind !== 'dedent') {
      const tk = cur.peek();
      if (tk.kind === 'ident' && tk.value === 'as') break;
      if (tk.kind === 'ident' || tk.kind === 'number' || (tk.kind === 'op' && tk.value === '/')) {
        parts.push(cur.advance().value);
      } else {
        break;
      }
    }
    rawPath = parts.join('');
  }
  if (!rawPath) throw new ScriptFailure('Expected library path after import', start.line, start.col);
  let alias = '';
  if (cur.peek().kind === 'ident' && cur.peek().value === 'as') {
    cur.advance();
    alias = cur.expect('ident', undefined, 'import alias').value;
  } else {
    const segs = rawPath.split('/').filter(Boolean);
    const candidate = segs.length >= 2 && /^\d+$/.test(segs[segs.length - 1]) ? segs[segs.length - 2] : (segs[segs.length - 1] ?? rawPath);
    alias = candidate.replace(/[^A-Za-z0-9_]/g, '_') || 'lib';
  }
  return { kind: 'import', path: rawPath, alias, loc: cur.loc(start) };
}
