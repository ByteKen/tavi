export interface ScriptCallArg {
  name: string | null;
  value: AstExpr;
}

export interface SrcLoc {
  line: number;
  col: number;
}

export interface AstSwitchArm {
  match: AstExpr | null;
  body: AstStmt[];
}

export type AstExpr =
  | { kind: 'number'; value: number; loc: SrcLoc }
  | { kind: 'string'; value: string; loc: SrcLoc }
  | { kind: 'color'; value: string; loc: SrcLoc }
  | { kind: 'bool'; value: boolean; loc: SrcLoc }
  | { kind: 'na'; loc: SrcLoc }
  | { kind: 'ident'; name: string; loc: SrcLoc }
  | { kind: 'member'; object: AstExpr; prop: string; loc: SrcLoc }
  | { kind: 'index'; target: AstExpr; index: AstExpr; loc: SrcLoc }
  | { kind: 'unary'; op: '-' | '+' | 'not'; expr: AstExpr; loc: SrcLoc }
  | { kind: 'binary'; op: string; left: AstExpr; right: AstExpr; loc: SrcLoc }
  | { kind: 'ternary'; cond: AstExpr; thenExpr: AstExpr; elseExpr: AstExpr; loc: SrcLoc }
  | { kind: 'call'; callee: AstExpr; args: ScriptCallArg[]; callId: number; loc: SrcLoc }
  | { kind: 'tuple'; items: AstExpr[]; loc: SrcLoc }
  | { kind: 'if-expr'; cond: AstExpr; thenBody: AstStmt[]; elseBody: AstStmt[] | null; loc: SrcLoc }
  | { kind: 'switch'; subject: AstExpr | null; arms: AstSwitchArm[]; loc: SrcLoc }
  | { kind: 'loop-expr'; stmt: Extract<AstStmt, { kind: 'for' | 'for-in' | 'while' }>; loc: SrcLoc };

export interface AstFnParam {
  name: string;
  defaultValue: AstExpr | null;
  typeHint?: string | null;
}

export interface AstTypeField {
  name: string;
  defaultValue: AstExpr | null;
}

export interface AstEnumMember {
  name: string;
  title: string;
}

export type AstStmt =
  | { kind: 'var-decl'; stmtId: number; name: string; persistent: boolean; value: AstExpr; loc: SrcLoc }
  | { kind: 'tuple-decl'; names: string[]; value: AstExpr; loc: SrcLoc }
  | { kind: 'reassign'; name: string; value: AstExpr; loc: SrcLoc }
  | { kind: 'member-reassign'; target: AstExpr; prop: string; value: AstExpr; loc: SrcLoc }
  | { kind: 'type-decl'; name: string; fields: AstTypeField[]; exported?: boolean; loc: SrcLoc }
  | { kind: 'enum-decl'; name: string; members: AstEnumMember[]; exported?: boolean; loc: SrcLoc }
  | { kind: 'fn-decl'; name: string; params: AstFnParam[]; body: AstStmt[]; exported?: boolean; loc: SrcLoc }
  | { kind: 'method-decl'; name: string; receiverType: string | null; params: AstFnParam[]; body: AstStmt[]; exported?: boolean; loc: SrcLoc }
  | { kind: 'import'; path: string; alias: string; loc: SrcLoc }
  | { kind: 'if'; cond: AstExpr; thenBody: AstStmt[]; elseBody: AstStmt[] | null; loc: SrcLoc }
  | { kind: 'for'; iter: string; start: AstExpr; end: AstExpr; step: AstExpr | null; body: AstStmt[]; loc: SrcLoc }
  | { kind: 'for-in'; iter: string; indexIter: string | null; iterable: AstExpr; body: AstStmt[]; loc: SrcLoc }
  | { kind: 'while'; cond: AstExpr; body: AstStmt[]; loc: SrcLoc }
  | { kind: 'break'; loc: SrcLoc }
  | { kind: 'continue'; loc: SrcLoc }
  | { kind: 'expr'; expr: AstExpr; loc: SrcLoc };
