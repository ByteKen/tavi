import {
  parseEnumDecl, parseImportStmt, parseMethodDecl, parseParamList, parseTypeDecl, scanTypePrefix, skipTypeQualifiers,
} from './script-decl-parser';
import { parseExpression, ParserCursor } from './script-expr-parser';
import { tokenizeScript } from './script-lexer';
import { ScriptFailure } from './script.types';
import type { AstExpr, AstStmt, AstSwitchArm } from './script.types';

const MAX_PARSE_DEPTH = 96;

export function parseScript(source: string): AstStmt[] {
  const cur = new ParserCursor(tokenizeScript(source));
  let depth = 0;
  const withDepth = <T,>(fn: () => T): T => {
    if (depth >= MAX_PARSE_DEPTH) {
      const tk = cur.peek();
      throw new ScriptFailure(`Maximum nesting depth (${MAX_PARSE_DEPTH}) exceeded`, tk.line, tk.col);
    }
    depth += 1;
    try { return fn(); } finally { depth -= 1; }
  };
  const parseExpr = (): AstExpr => withDepth(() => parseExpression(cur, {
    parseIf: parseIfStmt, parseSwitch: parseSwitchExpr, parseFor: parseForStmt, parseWhile: parseWhileStmt,
  }));

  const parseBlock = (): AstStmt[] => withDepth(() => {
    cur.skipNewlines();
    if (cur.match('indent')) {
      const body: AstStmt[] = [];
      cur.skipNewlines();
      while (cur.peek().kind !== 'dedent' && cur.peek().kind !== 'eof') {
        body.push(parseStmt());
        cur.skipNewlines();
      }
      cur.match('dedent');
      return body;
    }
    return [parseStmt()];
  });

  const looksLikeTypedDecl = (): boolean => {
    const { count } = scanTypePrefix(cur, 0);
    return count > 0 && cur.peek(count).kind === 'ident' && cur.peek(count + 1).kind === 'op' && cur.peek(count + 1).value === '=';
  };

  const looksLikeTupleDecl = (): boolean => {
    let k = 1;
    while (cur.peek(k).kind !== 'eof') {
      const tk = cur.peek(k);
      if (tk.kind === 'punct' && tk.value === ']') return cur.peek(k + 1).kind === 'op' && cur.peek(k + 1).value === '=';
      if (tk.kind !== 'ident' && tk.kind !== 'kw' && !(tk.kind === 'punct' && tk.value === ',')) return false;
      k += 1;
    }
    return false;
  };

  const looksLikeFnDecl = (): boolean => {
    let k = 1, depth = 0;
    while (cur.peek(k).kind !== 'eof') {
      const tk = cur.peek(k);
      if (tk.kind === 'punct' && tk.value === '(') depth += 1;
      else if (tk.kind === 'punct' && tk.value === ')') {
        depth -= 1;
        if (depth === 0) return cur.peek(k + 1).kind === 'op' && cur.peek(k + 1).value === '=>';
      } else if (tk.kind === 'newline' && depth === 0) return false;
      k += 1;
    }
    return false;
  };

  const parseIfStmt = (): Extract<AstStmt, { kind: 'if' }> => {
    const start = cur.expect('kw', 'if');
    const cond = parseExpr();
    const thenBody = parseBlock();
    cur.skipNewlines();
    let elseBody: AstStmt[] | null = null;
    if (cur.match('kw', 'else')) {
      elseBody = cur.peek().kind === 'kw' && cur.peek().value === 'if' ? [parseIfStmt()] : parseBlock();
    }
    return { kind: 'if', cond, thenBody, elseBody, loc: cur.loc(start) };
  };

  const parseSwitchExpr = (): Extract<AstExpr, { kind: 'switch' }> => {
    const start = cur.expect('kw', 'switch');
    const subject = cur.peek().kind === 'newline' || cur.peek().kind === 'indent' ? null : parseExpr();
    cur.skipNewlines();
    const arms: AstSwitchArm[] = [];
    if (cur.match('indent')) {
      cur.skipNewlines();
      while (cur.peek().kind !== 'dedent' && cur.peek().kind !== 'eof') {
        const match = cur.match('op', '=>')
          ? null
          : (() => { const m = parseExpr(); cur.expect('op', '=>', "'=>' in switch arm"); return m; })();
        const body = cur.peek().kind === 'newline' ? parseBlock() : [parseStmt()];
        arms.push({ match, body });
        cur.skipNewlines();
      }
      cur.match('dedent');
    }
    return { kind: 'switch', subject, arms, loc: cur.loc(start) };
  };

  const parseForStmt = (): Extract<AstStmt, { kind: 'for' | 'for-in' }> => {
    const start = cur.expect('kw', 'for');
    if (cur.match('punct', '[')) {
      const indexIter = cur.expectIdentOrType();
      cur.expect('punct', ',');
      const iter = cur.expectIdentOrType();
      cur.expect('punct', ']', "']'");
      cur.expect('kw', 'in', "'in'");
      return { kind: 'for-in', iter, indexIter, iterable: parseExpr(), body: parseBlock(), loc: cur.loc(start) };
    }
    const iter = cur.expect('ident', undefined, 'loop variable').value;
    if (cur.match('kw', 'in')) {
      return { kind: 'for-in', iter, indexIter: null, iterable: parseExpr(), body: parseBlock(), loc: cur.loc(start) };
    }
    cur.expect('op', '=');
    const rangeStart = parseExpr();
    cur.expect('kw', 'to');
    const rangeEnd = parseExpr();
    const step = cur.match('kw', 'by') ? parseExpr() : null;
    return { kind: 'for', iter, start: rangeStart, end: rangeEnd, step, body: parseBlock(), loc: cur.loc(start) };
  };

  const parseWhileStmt = (): Extract<AstStmt, { kind: 'while' }> => {
    const start = cur.expect('kw', 'while');
    return { kind: 'while', cond: parseExpr(), body: parseBlock(), loc: cur.loc(start) };
  };

  const parseFnDecl = (exported = false): AstStmt => {
    const start = cur.advance();
    const params = parseParamList(cur, parseExpr);
    cur.expect('op', '=>');
    const body = cur.peek().kind === 'newline' ? parseBlock() : [{ kind: 'expr' as const, expr: parseExpr(), loc: cur.loc() }];
    return { kind: 'fn-decl', name: start.value, params, body, exported, loc: cur.loc(start) };
  };

  const parseStmt = (): AstStmt => {
    const t = cur.peek();
    if (t.kind === 'kw' && t.value === 'if') return parseIfStmt();
    if (t.kind === 'kw' && t.value === 'for') return parseForStmt();
    if (t.kind === 'kw' && t.value === 'while') return parseWhileStmt();
    if (t.kind === 'ident' && t.value === 'import' && (cur.peek(1).kind === 'ident' || cur.peek(1).kind === 'string')) {
      return parseImportStmt(cur);
    }
    const isExport = t.kind === 'ident' && t.value === 'export'
      && (cur.peek(1).kind === 'ident')
      && (cur.peek(1).value === 'type' || cur.peek(1).value === 'enum' || cur.peek(1).value === 'method' || cur.peek(2).value === '(');
    if (isExport) cur.advance();
    const d = cur.peek();
    if (d.kind === 'ident' && d.value === 'type' && cur.peek(1).kind === 'ident'
      && (cur.peek(2).kind === 'newline' || cur.peek(2).kind === 'indent' || cur.peek(2).kind === 'eof')) {
      return parseTypeDecl(cur, parseExpr, isExport);
    }
    if (d.kind === 'ident' && d.value === 'enum' && cur.peek(1).kind === 'ident'
      && (cur.peek(2).kind === 'newline' || cur.peek(2).kind === 'indent' || cur.peek(2).kind === 'eof')) {
      return parseEnumDecl(cur, isExport);
    }
    if (d.kind === 'ident' && d.value === 'method'
      && (cur.peek(1).kind === 'ident' || cur.peek(1).kind === 'kw')
      && cur.peek(2).kind === 'punct' && cur.peek(2).value === '(') {
      return parseMethodDecl(cur, parseExpr, parseBlock, isExport);
    }
    if (isExport && d.kind === 'ident' && cur.peek(1).kind === 'punct' && cur.peek(1).value === '(' && looksLikeFnDecl()) {
      return parseFnDecl(true);
    }
    if (t.kind === 'kw' && t.value === 'break') { cur.advance(); return { kind: 'break', loc: cur.loc(t) }; }
    if (t.kind === 'kw' && t.value === 'continue') { cur.advance(); return { kind: 'continue', loc: cur.loc(t) }; }

    if (t.kind === 'punct' && t.value === '[' && looksLikeTupleDecl()) {
      const startLoc = cur.loc(t);
      cur.advance();
      const names: string[] = [];
      do { names.push(cur.expectIdentOrType()); } while (cur.match('punct', ','));
      cur.expect('punct', ']', "']'");
      cur.expect('op', '=', "'='");
      return { kind: 'tuple-decl', names, value: parseExpr(), loc: startLoc };
    }

    if (t.kind === 'kw' && (t.value === 'var' || t.value === 'varip')) {
      const startLoc = cur.loc(t);
      cur.advance();
      skipTypeQualifiers(cur);
      const name = cur.expect('ident', undefined, 'variable name').value;
      cur.expect('op', '=', "'='");
      return { kind: 'var-decl', stmtId: cur.allocCallId(), name, persistent: true, value: parseExpr(), loc: startLoc };
    }

    if (looksLikeTypedDecl()) {
      const startLoc = cur.loc(t);
      skipTypeQualifiers(cur);
      const name = cur.expect('ident', undefined, 'variable name').value;
      cur.expect('op', '=', "'='");
      return { kind: 'var-decl', stmtId: cur.allocCallId(), name, persistent: false, value: parseExpr(), loc: startLoc };
    }

    if (t.kind === 'ident' && cur.peek(1).kind === 'punct' && cur.peek(1).value === '(' && looksLikeFnDecl()) {
      return parseFnDecl();
    }

    if (t.kind === 'ident') {
      const next = cur.peek(1);
      if (next.kind === 'op' && next.value === '=') {
        cur.pos += 2;
        return { kind: 'var-decl', stmtId: cur.allocCallId(), name: t.value, persistent: false, value: parseExpr(), loc: cur.loc(t) };
      }
      if (next.kind === 'op' && next.value === ':=') {
        cur.pos += 2;
        return { kind: 'reassign', name: t.value, value: parseExpr(), loc: cur.loc(t) };
      }
      if (next.kind === 'op' && (next.value === '+=' || next.value === '-=' || next.value === '*=' || next.value === '/=')) {
        const op = next.value[0];
        cur.pos += 2;
        const loc = cur.loc(t);
        return { kind: 'reassign', name: t.value, value: { kind: 'binary', op, left: { kind: 'ident', name: t.value, loc }, right: parseExpr(), loc }, loc };
      }
    }

    const expr = parseExpr();
    if (expr.kind === 'member' && cur.peek().kind === 'op') {
      const op = cur.peek().value;
      if (op === ':=') {
        cur.advance();
        return { kind: 'member-reassign', target: expr.object, prop: expr.prop, value: parseExpr(), loc: expr.loc };
      }
      if (op === '+=' || op === '-=' || op === '*=' || op === '/=') {
        cur.advance();
        return {
          kind: 'member-reassign', target: expr.object, prop: expr.prop, loc: expr.loc,
          value: { kind: 'binary', op: op[0], left: expr, right: parseExpr(), loc: expr.loc },
        };
      }
    }
    return { kind: 'expr', expr, loc: cur.loc(t) };
  };

  const stmts: AstStmt[] = [];
  cur.skipNewlines();
  while (cur.peek().kind !== 'eof') {
    if (cur.peek().kind === 'dedent') { cur.pos += 1; cur.skipNewlines(); continue; }
    stmts.push(parseStmt());
    cur.skipNewlines();
  }
  return stmts;
}
