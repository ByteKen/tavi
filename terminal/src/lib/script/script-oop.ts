import { isEnumVal, isMapVal } from './script-map';
import { isMatrixVal } from './script-matrix';
import { isArrayVal } from './script-objects';
import { isHandle } from './script-outputs';
import { ScriptFailure } from './script.types';
import type { AstExpr, AstFnParam, AstStmt, AstTypeField, ScriptCallArg, ScriptRuntimeVal, SrcLoc } from './script.types';

export const FORBIDDEN_UDT_FIELDS = new Set([
  '__proto__', 'constructor', 'prototype', '__udt', '__array', '__tuple', '__handle', '__point',
]);

export interface UserTypeDef {
  name: string;
  fields: readonly AstTypeField[];
}

export interface UserMethodDef {
  name: string;
  receiverType: string | null;
  params: readonly AstFnParam[];
  body: readonly AstStmt[];
}

export type ScriptUdtVal = {
  readonly __udt: string;
  readonly fields: Record<string, ScriptRuntimeVal>;
};

export function isUdtVal(v: ScriptRuntimeVal | undefined): v is ScriptUdtVal {
  return typeof v === 'object' && v !== null && '__udt' in v;
}

/** Instantiates a Pine UDT via `TypeName.new(...)` honoring positional, named, and default field values. */
export function constructUdt(
  def: UserTypeDef,
  rawArgs: readonly ScriptCallArg[],
  evaluated: readonly ScriptRuntimeVal[],
  evalDefault: (expr: AstExpr) => ScriptRuntimeVal,
): ScriptUdtVal {
  const fields = Object.create(null) as Record<string, ScriptRuntimeVal>;
  const positional: ScriptRuntimeVal[] = [];
  const named = new Map<string, ScriptRuntimeVal>();
  for (let i = 0; i < rawArgs.length; i += 1) {
    const nm = rawArgs[i].name;
    if (nm !== null) named.set(nm, evaluated[i]);
    else positional.push(evaluated[i]);
  }
  for (let i = 0; i < def.fields.length; i += 1) {
    const f = def.fields[i];
    if (FORBIDDEN_UDT_FIELDS.has(f.name)) continue;
    if (named.has(f.name)) fields[f.name] = named.get(f.name) ?? null;
    else if (i < positional.length) fields[f.name] = positional[i] ?? null;
    else fields[f.name] = f.defaultValue ? evalDefault(f.defaultValue) : null;
  }
  return { __udt: def.name, fields };
}

/** Shallow copy matching Pine `obj.copy()` semantics (null-prototype field storage). */
export function copyUdt(val: ScriptUdtVal): ScriptUdtVal {
  const fields = Object.create(null) as Record<string, ScriptRuntimeVal>;
  for (const key of Object.keys(val.fields)) fields[key] = val.fields[key];
  return { __udt: val.__udt, fields };
}

/** Safely mutates a declared UDT field, blocking prototype-pollution keys and undeclared properties. */
export function assignUdtField(
  target: ScriptRuntimeVal | undefined, prop: string, val: ScriptRuntimeVal, loc: SrcLoc,
): void {
  if (target === null || target === undefined) return;
  if (!isUdtVal(target)) throw new ScriptFailure(`Cannot assign field '.${prop}' on non-object value`, loc.line, loc.col);
  if (FORBIDDEN_UDT_FIELDS.has(prop) || !Object.prototype.hasOwnProperty.call(target.fields, prop)) {
    throw new ScriptFailure(`Unknown field '.${prop}' on type '${target.__udt}'`, loc.line, loc.col);
  }
  target.fields[prop] = val;
}

/** Resolves a runtime value's receiver type name for Pine `method` overload dispatch. */
export function resolveReceiverTypeName(val: ScriptRuntimeVal | undefined): string | null {
  if (val === undefined || val === null) return null;
  if (isUdtVal(val)) return val.__udt;
  if (isEnumVal(val)) return val.__enum;
  if (isArrayVal(val)) return 'array';
  if (isMapVal(val)) return 'map';
  if (isMatrixVal(val)) return 'matrix';
  if (isHandle(val)) return val.handleKind;
  if (typeof val === 'object' && '__point' in val) return 'chart.point';
  if (typeof val === 'number') return 'float';
  if (typeof val === 'string') return 'string';
  if (typeof val === 'boolean') return 'bool';
  return null;
}

function receiverMatches(declared: string | null, actual: string | null): number {
  if (!declared) return 1;
  if (!actual) return 0;
  if (declared === actual) return 3;
  if (declared === 'int' && actual === 'float') return 2;
  if (declared === 'float' && actual === 'int') return 2;
  return 0;
}

/** Finds the highest-specificity user-defined `method` for `(fnName, receiverVal)`. */
export function findMatchingUserMethod(
  methods: ReadonlyMap<string, UserMethodDef[]>,
  fnName: string,
  recv: ScriptRuntimeVal | undefined,
): UserMethodDef | null {
  const candidates = methods.get(fnName);
  if (!candidates || candidates.length === 0) return null;
  const actual = resolveReceiverTypeName(recv);
  let best: UserMethodDef | null = null;
  let bestScore = 0;
  for (const m of candidates) {
    const score = receiverMatches(m.receiverType, actual);
    if (score > bestScore) { best = m; bestScore = score; }
  }
  return best;
}

export function registerUserMethod(
  methods: Map<string, UserMethodDef[]>,
  def: UserMethodDef,
): void {
  const list = methods.get(def.name) ?? [];
  const existing = list.findIndex((m) => m.receiverType === def.receiverType);
  if (existing >= 0) list[existing] = def;
  else list.push(def);
  methods.set(def.name, list);
}
