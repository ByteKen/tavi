import { NAMESPACE_CONSTANTS, registerInput, SOURCE_NAMES } from './script-builtins';
import { resolveImportedFn } from './script-imports';
import { isMapVal } from './script-map';
import { isMatrixVal } from './script-matrix';
import { isArrayVal } from './script-objects';
import { constructUdt, copyUdt, findMatchingUserMethod, FORBIDDEN_UDT_FIELDS, isUdtVal } from './script-oop';
import { asStr, isHandle } from './script-outputs';
import { isChartPointVal, resolveCollectionAllProp } from './script-primitives-extra';
import { resolveStrategyMember } from './script-strategy-dispatch';
import { dispatchTaCall } from './script-ta-extra';
import { resolveTimeframeProp } from './script-time';
import { ScriptFailure } from './script.types';
import type { DispatchContext } from './script-call-dispatch';
import type { ImportedLibBundle } from './script-imports';
import type { AstExpr, ScriptCallArg, ScriptRuntimeVal, SrcLoc } from './script.types';

const NESTED_BUILTIN_NS = new Set(['strategy.risk', 'strategy.closedtrades', 'strategy.opentrades', 'chart.point']);
const HANDLE_METHOD_KINDS = new Set(['box', 'label', 'line', 'table', 'linefill', 'polyline']);

export function isNestedBuiltinNamespace(
  ns: string | null,
  importedLibs?: ReadonlyMap<string, ImportedLibBundle>,
  activeLibImports?: ReadonlyMap<string, ImportedLibBundle>,
): boolean {
  if (ns === null) return false;
  if (NESTED_BUILTIN_NS.has(ns)) return true;
  if (ns.includes('.')) {
    const alias = ns.split('.')[0];
    if (activeLibImports?.has(alias) || importedLibs?.has(alias)) return true;
  }
  return false;
}

export function extractCallee(callee: AstExpr): { ns: string | null; fn: string } {
  if (callee.kind === 'ident') return { ns: null, fn: callee.name };
  if (callee.kind !== 'member') return { ns: null, fn: '' };
  const obj = callee.object;
  const ns = obj.kind === 'ident'
    ? obj.name
    : obj.kind === 'member' && obj.object.kind === 'ident' ? `${obj.object.name}.${obj.prop}` : null;
  return { ns, fn: callee.prop };
}

export function sourceNameFromExpr(expr: AstExpr): string {
  return expr.kind === 'ident' && (SOURCE_NAMES as readonly string[]).includes(expr.name) ? expr.name : 'close';
}

export function makeArgGetter(rawArgs: readonly ScriptCallArg[], evaluated: readonly ScriptRuntimeVal[]) {
  return (idx: number, ...names: string[]): ScriptRuntimeVal | undefined => {
    for (const n of names) {
      const hit = rawArgs.findIndex((a) => a.name === n);
      if (hit !== -1) return evaluated[hit];
    }
    let pos = 0;
    for (let i = 0; i < rawArgs.length; i += 1) {
      if (rawArgs[i].name === null) {
        if (pos === idx) return evaluated[i];
        pos += 1;
      }
    }
    return undefined;
  };
}

/** Resolves member access on built-in namespaces, enums, imported libs, `*.all`, UDT fields, and `chart.point`. */
export function resolveMemberAccess(dc: DispatchContext, obj: AstExpr, prop: string, loc: SrcLoc): ScriptRuntimeVal {
  if (obj.kind === 'ident') {
    if (prop === 'all') {
      const col = resolveCollectionAllProp(dc.out, obj.name);
      if (col !== undefined) return col;
    }
    const localEnum = dc.userEnums.get(obj.name);
    if (localEnum) {
      const mem = localEnum.byName.get(prop);
      if (mem) return mem;
      throw new ScriptFailure(`Unknown enum member '${obj.name}.${prop}'`, loc.line, loc.col);
    }
    if (Object.prototype.hasOwnProperty.call(NAMESPACE_CONSTANTS, obj.name)) {
      const nsTable = NAMESPACE_CONSTANTS[obj.name];
      if (Object.prototype.hasOwnProperty.call(nsTable, prop)) return nsTable[prop];
    }
    if (obj.name === 'syminfo') {
      if (prop === 'ticker' || prop === 'tickerid' || prop === 'root') return dc.symbol;
      if (prop === 'timezone') return 'Etc/UTC';
      if (prop === 'pointvalue') return dc.sim.pnlMult;
      return prop === 'mintick' ? dc.mintick : '';
    }
    if (obj.name === 'timeframe') return resolveTimeframeProp(dc.timeframe, prop);
    if (obj.name === 'barstate') {
      if (prop === 'isfirst') return dc.barIdx === 0;
      if (prop === 'islast') return dc.barIdx === dc.bars.length - 1;
      return prop === 'isconfirmed' ? dc.barIdx < dc.bars.length - 1 : false;
    }
    if (obj.name === 'strategy') {
      const sv = resolveStrategyMember(dc.sim, dc.bars[dc.barIdx], prop);
      if (sv !== undefined) return sv;
    }
    if (obj.name === 'ta' && (prop === 'tr' || prop === 'vwap' || prop === 'obv')) {
      return dispatchTaCall(prop, { bars: dc.bars, barIdx: dc.barIdx, store: dc.taStore }, `${dc.callPrefix}:ta.${prop}`, () => undefined) ?? null;
    }
  }
  if (obj.kind === 'member' && obj.object.kind === 'ident') {
    if (obj.object.name === 'strategy') {
      const sv = resolveStrategyMember(dc.sim, dc.bars[dc.barIdx], prop, obj.prop);
      if (sv !== undefined) return sv;
    }
    const lib = dc.activeLibImports?.get(obj.object.name) ?? dc.importedLibs.get(obj.object.name);
    if (lib) {
      const libEnum = lib.enums.get(obj.prop);
      if (libEnum) {
        const mem = libEnum.byName.get(prop);
        if (mem) return mem;
        throw new ScriptFailure(`Unknown enum member '${obj.object.name}.${obj.prop}.${prop}'`, loc.line, loc.col);
      }
    }
  }

  // User-Defined Type (UDT) and `chart.point` field reads (including nested `a.b.c` and `arr.get(0).field`)
  const targetVal = obj.kind === 'ident' ? dc.lookupVar(obj.name) : dc.evalExpr(obj);
  if (targetVal === null) return null;
  if (isUdtVal(targetVal) && !FORBIDDEN_UDT_FIELDS.has(prop) && Object.prototype.hasOwnProperty.call(targetVal.fields, prop)) {
    return targetVal.fields[prop];
  }
  if (isChartPointVal(targetVal)) {
    if (prop === 'time') return targetVal.__point.time;
    if (prop === 'index') return targetVal.__point.index;
    if (prop === 'price') return targetVal.__point.price;
  }
  throw new ScriptFailure(`Unknown property '.${prop}'`, loc.line, loc.col);
}

/** Dispatches method calls, UDT constructors/copies, imported library calls, `input.source`, and built-in/user calls. */
export function invokeCallNode(
  dc: DispatchContext,
  callee: AstExpr,
  args: readonly ScriptCallArg[],
  evaluated: readonly ScriptRuntimeVal[],
  recv: ScriptRuntimeVal | undefined,
  ns: string | null,
  fn: string,
  siteKey: string,
  callId: number,
  loc: SrcLoc,
  dispatchBuiltin: (
    dc: DispatchContext, ns: string | null, fn: string, siteKey: string, callId: number,
    evaluated: readonly ScriptRuntimeVal[], getArg: ReturnType<typeof makeArgGetter>, loc: SrcLoc,
  ) => ScriptRuntimeVal,
): ScriptRuntimeVal {
  // 1) User-Defined Type constructor: `MyType.new(...)` or `libAlias.MyType.new(...)`
  if (ns && fn === 'new') {
    const udtDef = dc.userTypes.get(ns);
    if (udtDef) return constructUdt(udtDef, args, evaluated, dc.evalExpr);
    if (ns.includes('.')) {
      const [alias, typeName] = ns.split('.');
      const lib = dc.activeLibImports?.get(alias) ?? dc.importedLibs.get(alias);
      const libType = lib?.types.get(typeName);
      if (libType) return constructUdt(libType, args, evaluated, dc.evalExpr);
    }
  }
  // 2) Imported library function call: `libAlias.fn(...)`
  if (ns && !ns.includes('.')) {
    const activeLibs = dc.activeLibImports && dc.activeLibImports.has(ns) ? dc.activeLibImports : dc.importedLibs;
    if (activeLibs.has(ns)) {
      const libFn = resolveImportedFn(activeLibs, ns, fn, loc);
      if (libFn) return dc.invokeUserFn(libFn, `${ns}.${fn}`, siteKey, makeArgGetter(args, evaluated), loc);
    }
  }
  // 3) Receiver method dispatch (UDT `.copy()`, user `method`, built-in collection/handle methods)
  if (callee.kind === 'member' && recv !== undefined) {
    if (isUdtVal(recv) && fn === 'copy') return copyUdt(recv);
    const matchedMethod = findMatchingUserMethod(dc.userMethods, fn, recv);
    if (matchedMethod) {
      const mVals = [recv, ...evaluated];
      const mArgs: ScriptCallArg[] = [{ name: null, value: callee }, ...args];
      return dc.invokeUserFn(
        { params: [...matchedMethod.params], body: [...matchedMethod.body] },
        fn, siteKey, makeArgGetter(mArgs, mVals), loc,
      );
    }
    const builtinMethodNs = isArrayVal(recv) ? 'array'
      : isMapVal(recv) ? 'map'
        : isMatrixVal(recv) ? 'matrix'
          : isChartPointVal(recv) ? 'chart.point'
            : (isHandle(recv) && HANDLE_METHOD_KINDS.has(recv.handleKind) ? recv.handleKind : null);
    if (builtinMethodNs) {
      const mVals = [recv, ...evaluated];
      return dispatchBuiltin(dc, builtinMethodNs, fn, siteKey, callId, mVals, makeArgGetter([{ name: null, value: callee }, ...args], mVals), loc);
    }
  }
  const getArg = makeArgGetter(args, evaluated);
  const defArg = (ns === 'input' && fn === 'source') || (!ns && fn === 'input')
    ? (args.find((a) => a.name === 'defval') ?? args.find((a) => a.name === null)) : undefined;
  const isSrc = (ns === 'input' && fn === 'source')
    || (!ns && fn === 'input' && defArg?.value.kind === 'ident' && (SOURCE_NAMES as readonly string[]).includes(defArg.value.name));
  if (isSrc) {
    const title = asStr(getArg(1, 'title')) ?? `Source ${dc.out.inputs.size + 1}`;
    return registerInput(dc.out, dc.overrides, `in_${callId}`, 'source', defArg ? sourceNameFromExpr(defArg.value) : 'close', title, { options: [...SOURCE_NAMES] }, dc.bars[dc.barIdx]);
  }
  return dispatchBuiltin(dc, ns, fn, siteKey, callId, evaluated, getArg, loc);
}
