import { timeframeSeconds } from '@/lib/market/market-series-utils';
import { readBarBuiltinVar } from './script-builtins';
import {
  evalBinaryNum, extractCallee, invokeCallNode, isNestedBuiltinNamespace, isTruthyVal, isTupleVal, resolveMemberAccess,
} from './script-call-dispatch';
import { alignCrossSymbolIndices, inferBarStepSec, resampleBarsForHtf, resolveSecondaryBars } from './script-htf-resample';
import { BREAK_SIGNAL, CONTINUE_SIGNAL, createScope, execLoopStmt } from './script-loop-exec';
import { equalsRuntimeVal } from './script-map';
import { assignUdtField } from './script-oop';
import { asStr, createOutputCollector } from './script-outputs';
import { createStrategySimState } from './script-strategy-sim';
import { asNum } from './script-ta';
import { alignSyntheticBarsToPrimary, buildHeikinAshiBars, buildRenkoBars, parseSyntheticTicker } from './script-ticker';
import { parsePineTimeframeSec } from './script-time';
import { ScriptFailure } from './script.types';
import type { Bar, Timeframe } from '@/lib/market/market.types';
import type { UserFn } from './script-call-dispatch';
import type { ImportedLibBundle } from './script-imports';
import type { RuntimeScope } from './script-loop-exec';
import type { UserEnumDef } from './script-map';
import type { UserMethodDef, UserTypeDef } from './script-oop';
import type { ArgGetter } from './script-outputs';
import type { AstExpr, AstStmt, ScriptCallArg, ScriptInputValue, ScriptRuntimeVal, SrcLoc } from './script.types';

export { parsePineTimeframeSec, resampleBarsForHtf };
export type { ResampledHtfSeries } from './script-htf-resample';

export interface SecurityEvalEnv {
  symbol: string;
  timeframe: Timeframe;
  mintick: number;
  overrides: Record<string, ScriptInputValue>;
  userFns: Map<string, UserFn>;
  userTypes: Map<string, UserTypeDef>;
  userMethods: Map<string, UserMethodDef[]>;
  userEnums?: Map<string, UserEnumDef>;
  importedLibs?: Map<string, ImportedLibBundle>;
  outerVars: ReadonlyMap<string, ScriptRuntimeVal>;
  secondaryBars?: Record<string, readonly Bar[]>;
  lowerTfBars?: Record<string, readonly Bar[]>;
  magnifierBars?: readonly Bar[];
  tickStep?: (loc: SrcLoc) => void;
}

const MAX_SEC_STEPS_PER_BAR = 25_000;

/** Evaluates a Pine expression bar-by-bar across an arbitrary bar series (shared by `request.security` & `security_lower_tf`). */
export function evaluateExprOnSeries(
  seriesBars: readonly Bar[], effStep: number, symLabel: string, expr: AstExpr, env: SecurityEvalEnv,
): ScriptRuntimeVal[] {
  const out = createOutputCollector(seriesBars.length), sim = createStrategySimState();
  const taStore = new Map<string, unknown>(), callHistory = new Map<string, ScriptRuntimeVal[]>();
  const varHistory = new Map<string, ScriptRuntimeVal[]>(), persistentInit = new Set<string>(), persistentVal = new Map<string, ScriptRuntimeVal>();
  const scopes: RuntimeScope[] = [];
  let barIdx = 0, callDepth = 0, loopDepth = 0, secBarSteps = 0, callPrefix = 'sec';

  const tickSecStep = (loc: SrcLoc) => {
    secBarSteps += 1;
    if (secBarSteps > MAX_SEC_STEPS_PER_BAR) {
      throw new ScriptFailure('Execution limit exceeded (possible infinite loop)', loc.line, loc.col);
    }
    env.tickStep?.(loc);
  };

  const recordVar = (k: string, v: ScriptRuntimeVal) => {
    let arr = varHistory.get(k);
    if (!arr) { arr = new Array<ScriptRuntimeVal>(barIdx).fill(null); varHistory.set(k, arr); }
    arr[barIdx] = v;
  };
  const lookupVar = (n: string): ScriptRuntimeVal | undefined => {
    for (let i = scopes.length - 1; i >= 0; i -= 1) if (scopes[i].vars.has(n)) return scopes[i].vars.get(n);
    return undefined;
  };
  const invokeUserFn = (ufn: UserFn, name: string, siteKey: string, getArg: ArgGetter, loc: SrcLoc): ScriptRuntimeVal => {
    if (callDepth >= 24) throw new ScriptFailure(`Max call depth exceeded in '${name}'`, loc.line, loc.col);
    const local = createScope();
    ufn.params.forEach((p, idx) => {
      const passed = getArg(idx, p.name);
      const pv = passed !== undefined ? passed : (p.defaultValue ? evalNode(p.defaultValue) : null);
      local.vars.set(p.name, pv); recordVar(`${siteKey}:${p.name}`, pv);
    });
    const prev = callPrefix; callPrefix = siteKey; callDepth += 1; scopes.push(local);
    try { return execBlock(ufn.body); } finally { scopes.pop(); callDepth -= 1; callPrefix = prev; }
  };

  const makeDc = () => ({
    bars: seriesBars, barIdx, symbol: symLabel, timeframe: env.timeframe, mintick: env.mintick,
    callPrefix, out, sim, taStore, overrides: env.overrides, userFns: env.userFns,
    userTypes: env.userTypes, userMethods: env.userMethods,
    userEnums: env.userEnums ?? new Map(), importedLibs: env.importedLibs ?? new Map(),
    lookupVar, evalExpr: evalNode, invokeUserFn,
  });

  const evalNode = (e: AstExpr): ScriptRuntimeVal => {
    tickSecStep(e.loc);
    switch (e.kind) {
      case 'number': case 'string': case 'color': case 'bool': return e.value;
      case 'na': return null;
      case 'ident': {
        const lv = lookupVar(e.name);
        if (lv !== undefined) return lv;
        const b = readBarBuiltinVar(seriesBars, effStep, e.name, barIdx);
        return b !== undefined ? b : (env.outerVars.get(e.name) ?? null);
      }
      case 'member': return resolveMemberAccess(makeDc(), e.object, e.prop, e.loc);
      case 'index': {
        const off = asNum(evalNode(e.index));
        const back = off !== null && off >= 0 ? Math.floor(off) : -1, target = barIdx - back;
        if (e.target.kind === 'call') {
          const cur = evalNode(e.target);
          return back < 0 || target < 0 ? null : back === 0 ? cur : (callHistory.get(`${callPrefix}:${e.target.callId}`)?.[target] ?? null);
        }
        if (back < 0 || target < 0) return null;
        if (e.target.kind === 'ident') {
          if (back === 0) return evalNode(e.target);
          const vh = varHistory.get(`${callPrefix}:${e.target.name}`) ?? varHistory.get(e.target.name);
          return vh ? (vh[target] ?? null) : (readBarBuiltinVar(seriesBars, effStep, e.target.name, target) ?? env.outerVars.get(e.target.name) ?? null);
        }
        return back === 0 ? evalNode(e.target) : null;
      }
      case 'unary': { const v = evalNode(e.expr); if (e.op === 'not') return !isTruthyVal(v); const n = asNum(v); return n === null ? null : e.op === '-' ? -n : n; }
      case 'binary':
        if (e.op === 'and') return isTruthyVal(evalNode(e.left)) && isTruthyVal(evalNode(e.right));
        if (e.op === 'or') return isTruthyVal(evalNode(e.left)) || isTruthyVal(evalNode(e.right));
        return evalBinaryNum(e.op, evalNode(e.left), evalNode(e.right));
      case 'ternary': return isTruthyVal(evalNode(e.cond)) ? evalNode(e.thenExpr) : evalNode(e.elseExpr);
      case 'tuple': return { __tuple: e.items.map(evalNode) };
      case 'if-expr': return isTruthyVal(evalNode(e.cond)) ? execBlock(e.thenBody) : (e.elseBody ? execBlock(e.elseBody) : null);
      case 'switch': {
        const subj = e.subject ? evalNode(e.subject) : null;
        for (const arm of e.arms) { if (arm.match === null) return execBlock(arm.body); const mv = evalNode(arm.match); if (e.subject ? equalsRuntimeVal(subj, mv) : isTruthyVal(mv)) return execBlock(arm.body); }
        return null;
      }
      case 'loop-expr': return execLoopStmt(e.stmt, loopCb);
      case 'call': {
        const siteKey = `${callPrefix}:${e.callId}`, { ns, fn } = extractCallee(e.callee);
        const evaluated = e.args.map((a) => evalNode(a.value));
        const recv = e.callee.kind === 'member'
          ? (e.callee.object.kind === 'ident' ? lookupVar(e.callee.object.name) : !isNestedBuiltinNamespace(ns, env.importedLibs) ? evalNode(e.callee.object) : undefined)
          : undefined;
        const res = invokeCallNode(makeDc(), e.callee, e.args, evaluated, recv, ns, fn, siteKey, e.callId, e.loc);
        let hist = callHistory.get(siteKey);
        if (!hist) { hist = new Array<ScriptRuntimeVal>(barIdx).fill(null); callHistory.set(siteKey, hist); }
        hist[barIdx] = res;
        return res;
      }
    }
  };

  const execBlock = (stmts: readonly AstStmt[]): ScriptRuntimeVal => {
    let last: ScriptRuntimeVal = null;
    for (const s of stmts) {
      tickSecStep(s.loc);
      if (s.kind === 'break' || s.kind === 'continue') { if (loopDepth <= 0) throw new ScriptFailure(`'${s.kind}' outside loop`, s.loc.line, s.loc.col); throw s.kind === 'break' ? BREAK_SIGNAL : CONTINUE_SIGNAL; }
      if (s.kind === 'var-decl') {
        const sc = scopes[scopes.length - 1];
        let v: ScriptRuntimeVal;
        if (s.persistent) { const pk = `${callPrefix}:${s.stmtId}:${s.name}`; v = persistentInit.has(pk) ? (persistentVal.get(pk) ?? null) : evalNode(s.value); if (!persistentInit.has(pk)) { persistentInit.add(pk); persistentVal.set(pk, v); } sc.persistKeys.set(s.name, pk); }
        else v = evalNode(s.value);
        sc.vars.set(s.name, v); recordVar(`${callPrefix}:${s.name}`, v); last = v;
      } else if (s.kind === 'tuple-decl') {
        const v = evalNode(s.value), items = isTupleVal(v) ? v.__tuple : [v], sc = scopes[scopes.length - 1];
        s.names.forEach((n, i) => { if (n !== '_') { sc.vars.set(n, items[i] ?? null); recordVar(`${callPrefix}:${n}`, items[i] ?? null); } });
        last = v;
      } else if (s.kind === 'reassign') {
        last = evalNode(s.value);
        for (let i = scopes.length - 1; i >= 0; i -= 1) if (scopes[i].vars.has(s.name)) { scopes[i].vars.set(s.name, last); const pk = scopes[i].persistKeys.get(s.name); if (pk) persistentVal.set(pk, last); recordVar(`${callPrefix}:${s.name}`, last); break; }
      } else if (s.kind === 'member-reassign') {
        const t = evalNode(s.target); last = evalNode(s.value); assignUdtField(t, s.prop, last, s.loc);
      } else if (s.kind === 'if') { last = isTruthyVal(evalNode(s.cond)) ? execBlock(s.thenBody) : (s.elseBody ? execBlock(s.elseBody) : null); }
      else if (s.kind === 'for' || s.kind === 'for-in' || s.kind === 'while') { last = execLoopStmt(s, loopCb); }
      else if (s.kind === 'expr') last = evalNode(s.expr);
    }
    return last;
  };
  const loopCb = { scopes, maxLoopIters: 5_000, evalExpr: evalNode, isTruthy: isTruthyVal, execBlock, onEnterLoop: () => { loopDepth += 1; }, onExitLoop: () => { loopDepth -= 1; } };

  const vals: ScriptRuntimeVal[] = new Array(seriesBars.length);
  for (barIdx = 0; barIdx < seriesBars.length; barIdx += 1) {
    secBarSteps = 0;
    scopes.length = 0; scopes.push(createScope());
    vals[barIdx] = evalNode(expr);
  }
  return vals;
}

/** Evaluates `request.security(symbol, tf, expr, gaps, lookahead)` with cross-symbol, synthetic tickers, UDFs, and gap mode. */
export function evaluateSecuritySeries(
  bars: readonly Bar[], symStr: string, tfStr: string, expr: AstExpr,
  gapsOn: boolean, lookaheadOn: boolean, env: SecurityEvalEnv,
): ScriptRuntimeVal[] {
  const chartStep = timeframeSeconds(env.timeframe);
  const htfSec = parsePineTimeframeSec(tfStr, chartStep);
  const synth = parseSyntheticTicker(symStr);
  const secLookup = resolveSecondaryBars(synth.symbol, env.symbol, env.secondaryBars);
  if (secLookup.isCrossSymbol && (!secLookup.bars || secLookup.bars.length === 0)) {
    return new Array<ScriptRuntimeVal>(bars.length).fill(null);
  }
  const srcBars = secLookup.bars ?? bars;
  const srcStep = secLookup.isCrossSymbol ? inferBarStepSec(srcBars, chartStep) : chartStep;
  const { htfBars: baseHtfBars, htfIdxAtBar, closedHtfIdxAtBar, sameOrLowerTf } = resampleBarsForHtf(srcBars, htfSec, srcStep);
  const effStep = sameOrLowerTf ? srcStep : htfSec;

  const evalBars = synth.kind === 'heikinashi'
    ? buildHeikinAshiBars(baseHtfBars)
    : synth.kind === 'renko'
      ? buildRenkoBars(baseHtfBars, synth.renkoStyle ?? 'ATR', synth.renkoParam ?? 14)
      : baseHtfBars;

  const htfVals = evaluateExprOnSeries(evalBars, effStep, secLookup.symLabel, expr, env);
  const indices = synth.kind === 'renko'
    ? alignSyntheticBarsToPrimary(bars, evalBars)
    : secLookup.isCrossSymbol
      ? alignCrossSymbolIndices(bars, evalBars, effStep, chartStep, lookaheadOn)
      : bars.map((_, i) => (sameOrLowerTf || lookaheadOn ? htfIdxAtBar[i] : closedHtfIdxAtBar[i]));

  let prevMapped = -1;
  return indices.map((idx) => {
    const val = idx >= 0 && idx < htfVals.length ? htfVals[idx] : null;
    if (gapsOn) {
      const fresh = idx >= 0 && idx !== prevMapped;
      if (idx >= 0) prevMapped = idx;
      return fresh ? val : null;
    }
    return val;
  });
}

/** Resolves and caches a `request.security(symbol, tf, expr, gaps, lookahead)` call for the current bar. */
export function resolveSecurityCall(
  siteKey: string, args: readonly ScriptCallArg[], bars: readonly Bar[], barIdx: number,
  cache: Map<string, ScriptRuntimeVal[]>, evalArg: (expr: AstExpr) => ScriptRuntimeVal, env: SecurityEvalEnv,
): ScriptRuntimeVal {
  const symVal = asStr(evalArg(args[0].value)) ?? env.symbol;
  const tfVal = asStr(evalArg(args[1].value)) ?? '';
  const gapsArg = args.find((a) => a.name === 'gaps') ?? args[3];
  const rawGaps = gapsArg ? evalArg(gapsArg.value) : null;
  const gapsOn = rawGaps === 'gaps_on' || rawGaps === true;
  const laArg = args.find((a) => a.name === 'lookahead') ?? args[4];
  const rawLa = laArg ? evalArg(laArg.value) : null;
  const laOn = rawLa === 'lookahead_on' || rawLa === 1 || rawLa === true;
  const cacheKey = `${siteKey}|${symVal}|${tfVal}|${gapsOn ? 1 : 0}|${laOn ? 1 : 0}`;
  let series = cache.get(cacheKey);
  if (!series) {
    series = evaluateSecuritySeries(bars, symVal, tfVal, args[2].value, gapsOn, laOn, env);
    cache.set(cacheKey, series);
  }
  return series[barIdx] ?? null;
}
