import { timeframeSeconds } from '@/lib/market/market-series-utils';
import {
  dispatchInputCall, evalColorCall, evalMathCall, evalStrCall, isTimePartFn, readTimePartMs,
} from './script-builtins';
import { dispatchMapCall, equalsRuntimeVal } from './script-map';
import { dispatchMatrixCall } from './script-matrix';
import {
  extractCallee, invokeCallNode as invokeCallWithMember, isNestedBuiltinNamespace, makeArgGetter, resolveMemberAccess,
} from './script-member-resolve';
import { dispatchArrayCall, dispatchBoxCall, dispatchLabelCall, dispatchLineCall } from './script-objects';
import { asStr, recordFill, recordHline, recordPlot, recordShape } from './script-outputs';
import {
  dispatchChartPointCall, dispatchLinefillCall, dispatchPolylineCall, recordPlotCandle,
} from './script-primitives-extra';
import { dispatchStrategyCall, handleStrategyDecl } from './script-strategy-dispatch';
import { dispatchClosedTradesCall, dispatchOpenTradesCall } from './script-strategy-inspect';
import { asNum } from './script-ta';
import { dispatchTaCall } from './script-ta-extra';
import { dispatchTableCall } from './script-table';
import { dispatchTickerCall } from './script-ticker';
import { dispatchTimeframeCall, evalTimeCall, evalTimestampCall } from './script-time';
import { ScriptFailure } from './script.types';
import type { Bar, Timeframe } from '@/lib/market/market.types';
import type { ImportedLibBundle } from './script-imports';
import type { UserEnumDef } from './script-map';
import type { UserMethodDef, UserTypeDef } from './script-oop';
import type { ArgGetter, OutputCollector } from './script-outputs';
import type { StrategySimState } from './script-strategy-sim';
import type { AstExpr, AstFnParam, AstStmt, ScriptCallArg, ScriptInputValue, ScriptRuntimeVal, SrcLoc } from './script.types';

export { extractCallee, isNestedBuiltinNamespace, makeArgGetter, resolveMemberAccess };

export interface UserFn {
  params: AstFnParam[];
  body: AstStmt[];
  libFns?: ReadonlyMap<string, UserFn>;
  libImports?: ReadonlyMap<string, ImportedLibBundle>;
}

export interface DispatchContext {
  readonly bars: readonly Bar[];
  readonly barIdx: number;
  readonly symbol: string;
  readonly timeframe: Timeframe;
  readonly mintick: number;
  readonly callPrefix: string;
  readonly out: OutputCollector;
  readonly sim: StrategySimState;
  readonly taStore: Map<string, unknown>;
  readonly overrides: Record<string, ScriptInputValue>;
  readonly userFns: Map<string, UserFn>;
  readonly userTypes: Map<string, UserTypeDef>;
  readonly userMethods: Map<string, UserMethodDef[]>;
  readonly userEnums: Map<string, UserEnumDef>;
  readonly importedLibs: Map<string, ImportedLibBundle>;
  readonly activeLibFns?: ReadonlyMap<string, UserFn>;
  readonly activeLibImports?: ReadonlyMap<string, ImportedLibBundle>;
  readonly lookupVar: (name: string) => ScriptRuntimeVal | undefined;
  readonly evalExpr: (expr: AstExpr) => ScriptRuntimeVal;
  readonly invokeUserFn: (fn: UserFn, name: string, siteKey: string, getArg: ArgGetter, loc: SrcLoc) => ScriptRuntimeVal;
}

export function isTupleVal(v: ScriptRuntimeVal | undefined): v is { __tuple: readonly ScriptRuntimeVal[] } {
  return typeof v === 'object' && v !== null && '__tuple' in v;
}

export function isTruthyVal(v: ScriptRuntimeVal | undefined): boolean {
  if (v === null || v === undefined || v === false) return false;
  if (typeof v === 'number') return Number.isFinite(v) && v !== 0;
  if (typeof v === 'string') return v.length > 0;
  return true;
}

export function invokeCallNode(
  dc: DispatchContext, callee: AstExpr, args: readonly ScriptCallArg[], evaluated: readonly ScriptRuntimeVal[],
  recv: ScriptRuntimeVal | undefined, ns: string | null, fn: string, siteKey: string, callId: number, loc: SrcLoc,
): ScriptRuntimeVal {
  return invokeCallWithMember(dc, callee, args, evaluated, recv, ns, fn, siteKey, callId, loc, dispatchScriptCall);
}

const MAX_STRING_LEN = 65_536;

export function evalBinaryNum(op: string, l: ScriptRuntimeVal, r: ScriptRuntimeVal): ScriptRuntimeVal {
  if (op === '==') return equalsRuntimeVal(l, r);
  if (op === '!=') return !equalsRuntimeVal(l, r);
  if (op === '+' && (typeof l === 'string' || typeof r === 'string')) {
    const out = `${l ?? ''}${r ?? ''}`;
    if (out.length > MAX_STRING_LEN) throw new ScriptFailure(`String exceeded max length (${MAX_STRING_LEN})`);
    return out;
  }
  const ln = asNum(l), rn = asNum(r);
  if (ln === null || rn === null) return op === '<' || op === '>' || op === '<=' || op === '>=' ? false : null;
  if (op === '+') return ln + rn;
  if (op === '-') return ln - rn;
  if (op === '*') return ln * rn;
  if (op === '/') return rn === 0 ? null : ln / rn;
  if (op === '%') return rn === 0 ? null : ln % rn;
  if (op === '<') return ln < rn;
  if (op === '>') return ln > rn;
  if (op === '<=') return ln <= rn;
  return op === '>=' ? ln >= rn : null;
}

export function dispatchScriptCall(
  dc: DispatchContext, ns: string | null, fn: string, siteKey: string, callId: number,
  evaluated: readonly ScriptRuntimeVal[], getArg: ArgGetter, loc: SrcLoc,
): ScriptRuntimeVal {
  if (!ns && fn === 'strategy') return handleStrategyDecl(dc.sim, dc.out, dc.barIdx, getArg, dc.mintick);
  if (!ns && (fn === 'time' || fn === 'time_close')) {
    return evalTimeCall(dc.bars, dc.barIdx, timeframeSeconds(dc.timeframe), fn === 'time_close', getArg);
  }
  if (!ns && fn === 'timestamp') return evalTimestampCall(evaluated);
  if (!ns && isTimePartFn(fn)) {
    const barMs = (dc.bars[dc.barIdx]?.time ?? 0) * 1000;
    return readTimePartMs(asNum(getArg(0, 'time')) ?? barMs, fn, asStr(getArg(1, 'timezone'))) ?? null;
  }
  if (ns === 'timeframe') {
    const r = dispatchTimeframeCall(dc.bars, dc.barIdx, dc.timeframe, fn, getArg);
    if (r !== undefined) return r;
    throw new ScriptFailure(`Unsupported timeframe.${fn}()`, loc.line, loc.col);
  }
  if (ns === 'strategy') return dispatchStrategyCall(dc.sim, dc.out, fn, dc.bars[dc.barIdx], dc.barIdx, getArg, dc.mintick, false);
  if (ns === 'strategy.risk') return dispatchStrategyCall(dc.sim, dc.out, fn, dc.bars[dc.barIdx], dc.barIdx, getArg, dc.mintick, true);
  if (ns === 'strategy.closedtrades') return dispatchClosedTradesCall(dc.sim, fn, getArg);
  if (ns === 'strategy.opentrades') return dispatchOpenTradesCall(dc.sim, dc.bars[dc.barIdx], fn, getArg);
  const taCtx = { bars: dc.bars, barIdx: dc.barIdx, store: dc.taStore };
  if (ns === 'ta') {
    const r = dispatchTaCall(fn, taCtx, siteKey, getArg);
    if (r !== undefined) return r;
    throw new ScriptFailure(`Unsupported ta.${fn}()`, loc.line, loc.col);
  }
  if (ns === 'math') {
    const r = evalMathCall(fn, evaluated, dc.mintick);
    if (r !== undefined) return r;
    if (fn === 'sum') {
      const s = dispatchTaCall('sma', taCtx, siteKey, getArg);
      const l = asNum(getArg(1, 'length')) ?? 1;
      return typeof s === 'number' ? s * Math.max(1, Math.floor(l)) : null;
    }
    throw new ScriptFailure(`Unsupported math.${fn}()`, loc.line, loc.col);
  }
  if (ns === 'color') {
    const r = evalColorCall(fn, getArg);
    if (r !== undefined) return r;
    throw new ScriptFailure(`Unsupported color.${fn}()`, loc.line, loc.col);
  }
  if (ns === 'array') return dispatchArrayCall(fn, evaluated, getArg, loc);
  if (ns === 'map') return dispatchMapCall(fn, getArg, loc);
  if (ns === 'matrix') return dispatchMatrixCall(fn, getArg, loc);
  if (ns === 'ticker') return dispatchTickerCall(fn, getArg, loc);
  if (ns === 'box') return dispatchBoxCall(dc.out, fn, getArg, loc);
  if (ns === 'label') return dispatchLabelCall(dc.out, fn, getArg, loc);
  if (ns === 'line') return dispatchLineCall(dc.out, fn, getArg, loc);
  if (ns === 'table') return dispatchTableCall(dc.out, fn, getArg, loc);
  if (ns === 'linefill') return dispatchLinefillCall(dc.out, fn, getArg, loc);
  if (ns === 'polyline') return dispatchPolylineCall(dc.out, fn, getArg, loc);
  if (ns === 'chart.point') return dispatchChartPointCall(fn, dc.bars[dc.barIdx], dc.barIdx, getArg, loc);
  if (ns === 'str') {
    const r = evalStrCall(fn, evaluated, dc.mintick);
    if (r !== undefined) return r;
    throw new ScriptFailure(`Unsupported str.${fn}()`, loc.line, loc.col);
  }
  if (ns === 'input' || (!ns && fn === 'input')) {
    return dispatchInputCall(dc.out, dc.overrides, ns, fn, callId, getArg, dc.bars[dc.barIdx], dc.userEnums);
  }
  if (!ns) {
    if (fn === 'indicator' || fn === 'study' || fn === 'library') {
      if (dc.barIdx === 0) {
        dc.out.title = asStr(getArg(0, 'title')) ?? dc.out.title;
        dc.out.shortTitle = asStr(getArg(1, 'shorttitle', 'shortname')) ?? dc.out.title;
        dc.out.overlay = fn === 'library' ? false : Boolean(getArg(2, 'overlay'));
      }
      return null;
    }
    if (fn === 'plot') return recordPlot(dc.out, `p_${callId}`, dc.barIdx, dc.bars[dc.barIdx].time, dc.bars.length, getArg);
    if (fn === 'hline') return recordHline(dc.out, `h_${callId}`, getArg);
    if (fn === 'fill') return recordFill(dc.out, `f_${callId}`, dc.barIdx, dc.bars.length, getArg);
    if (fn === 'plotshape' || fn === 'plotchar') return recordShape(dc.out, `s_${callId}`, dc.barIdx, dc.bars, fn === 'plotchar', getArg);
    if (fn === 'plotcandle' || fn === 'plotbar') return recordPlotCandle(dc.out, `pc_${callId}`, dc.barIdx, dc.bars[dc.barIdx].time, dc.bars.length, fn === 'plotbar', getArg);
    if (fn === 'bgcolor') { const c = asStr(getArg(0, 'color')); if (c) dc.out.bgColors[dc.barIdx] = c; return null; }
    if (fn === 'barcolor') { const c = asStr(getArg(0, 'color')); if (c) dc.out.barColors[dc.barIdx] = c; return null; }
    if (fn === 'nz') { const x = getArg(0, 'source'); return x === null || x === undefined ? (getArg(1, 'replacement') ?? 0) : x; }
    if (fn === 'na') { const x = getArg(0, 'x'); return x === null || x === undefined || (typeof x === 'number' && !Number.isFinite(x)); }
    if (fn === 'fixnan') {
      const x = asNum(getArg(0, 'source'));
      const next = x !== null ? x : ((dc.taStore.get(siteKey) as number | null | undefined) ?? null);
      dc.taStore.set(siteKey, next);
      return next;
    }
    if (fn === 'int') { const x = asNum(evaluated[0]); return x !== null ? Math.trunc(x) : null; }
    if (fn === 'float') return asNum(evaluated[0]);
    if (fn === 'bool') return isTruthyVal(evaluated[0]);
    if (fn === 'string') return evaluated[0] === null ? '' : String(evaluated[0]);
    if (fn === 'alert' || fn === 'alertcondition') return null;

    const mathHit = evalMathCall(fn, evaluated, dc.mintick);
    if (mathHit !== undefined) return mathHit;
    const taHit = dispatchTaCall(fn, taCtx, siteKey, getArg);
    if (taHit !== undefined) return taHit;

    const ufn = dc.activeLibFns?.get(fn) ?? dc.userFns.get(fn);
    if (ufn) return dc.invokeUserFn(ufn, fn, siteKey, getArg, loc);
  }
  throw new ScriptFailure(`Unknown function '${ns ? `${ns}.` : ''}${fn}()'`, loc.line, loc.col);
}
