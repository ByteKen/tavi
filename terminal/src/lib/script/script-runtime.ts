import { timeframeSeconds } from '@/lib/market/market-series-utils';
import { buildBarMagnifierIndex } from './script-bar-magnifier';
import { readBarBuiltinVar } from './script-builtins';
import {
  evalBinaryNum, extractCallee, invokeCallNode, isNestedBuiltinNamespace, isTruthyVal, isTupleVal, resolveMemberAccess,
} from './script-call-dispatch';
import { resolveSecurityCall } from './script-htf';
import { loadImportedLibraries } from './script-imports';
import { BREAK_SIGNAL, CONTINUE_SIGNAL, createScope, execLoopStmt } from './script-loop-exec';
import { resolveSecurityLowerTfCall } from './script-ltf';
import { createUserEnumDef, equalsRuntimeVal } from './script-map';
import { assignUdtField, registerUserMethod } from './script-oop';
import { applyZeroBarMeta, buildErrorEvalResult, buildSuccessEvalResult, createOutputCollector } from './script-outputs';
import { parseScript } from './script-parser';
import {
  createStrategySimState, finalizeStrategySummary, recordStrategyEquityBar, stepStrategyBar,
} from './script-strategy-sim';
import { asNum } from './script-ta';
import { collectFinalTables } from './script-table';
import { ScriptFailure } from './script.types';
import type { Bar, Timeframe } from '@/lib/market/market.types';
import type { UserFn } from './script-call-dispatch';
import type { ImportedLibBundle } from './script-imports';
import type { RuntimeScope } from './script-loop-exec';
import type { UserEnumDef } from './script-map';
import type { UserMethodDef, UserTypeDef } from './script-oop';
import type { ArgGetter } from './script-outputs';
import type {
  AstExpr, AstStmt, ScriptEvalResult, ScriptInputValue, ScriptRuntimeVal, SrcLoc, StrategyCostOptions,
} from './script.types';

const MAX_STEPS_PER_BAR = 25_000, MIN_TOTAL_STEPS = 2_000_000, MAX_TOTAL_STEPS = 500_000_000;
const STEPS_BUDGET_PER_BAR = 2_500, MAX_EVAL_WALL_MS = 30_000, MAX_LOOP_ITERS = 5_000, MAX_CALL_DEPTH = 28;

export interface ScriptRunOptions {
  symbol: string;
  timeframe: Timeframe;
  mintick: number;
  inputOverrides?: Record<string, ScriptInputValue>;
  strategyCosts?: StrategyCostOptions;
  secondaryBars?: Record<string, readonly Bar[]>;
  lowerTfBars?: Record<string, readonly Bar[]>;
  magnifierBars?: readonly Bar[];
  libraries?: Record<string, string>;
}

/**
 * Compiles and executes a clean-room indicator/strategy script bar-by-bar against local bars.
 * Strictly read-only: zero eval, zero network, zero live MT5 order execution, bounded step budget.
 */
export function evaluateScript(source: string, bars: readonly Bar[], opts: ScriptRunOptions): ScriptEvalResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const overrides = opts.inputOverrides ?? {};
  try {
    const ast = parseScript(source);
    const out = createOutputCollector(bars.length), sim = createStrategySimState(opts.strategyCosts);
    const taStore = new Map<string, unknown>(), securityCache = new Map<string, ScriptRuntimeVal[]>(), ltfCache = new Map<string, ScriptRuntimeVal[][]>();
    const varHistory = new Map<string, ScriptRuntimeVal[]>(), callHistory = new Map<string, ScriptRuntimeVal[]>();
    const persistentInit = new Set<string>(), persistentVal = new Map<string, ScriptRuntimeVal>();
    const userFns = new Map<string, UserFn>(), userTypes = new Map<string, UserTypeDef>(), userMethods = new Map<string, UserMethodDef[]>(), userEnums = new Map<string, UserEnumDef>();
    const importedLibs = loadImportedLibraries(ast, opts.libraries, userMethods, userEnums);
    const scopes: RuntimeScope[] = [];
    const chartStepSec = timeframeSeconds(opts.timeframe);
    const magIndex = buildBarMagnifierIndex(bars, opts.magnifierBars, chartStepSec);

    let steps = 0, barSteps = 0, callDepth = 0, loopDepth = 0, barIdx = 0, callPrefix = 'root';
    let activeLibFns: ReadonlyMap<string, UserFn> | undefined, activeLibImports: ReadonlyMap<string, ImportedLibBundle> | undefined;
    const maxTotalSteps = Math.max(MIN_TOTAL_STEPS, Math.min(MAX_TOTAL_STEPS, bars.length * STEPS_BUDGET_PER_BAR));
    const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

    const tickStep = (loc: SrcLoc, chargeBar = true) => {
      steps += 1; if (chargeBar) barSteps += 1;
      if ((chargeBar && barSteps > MAX_STEPS_PER_BAR) || steps > maxTotalSteps) throw new ScriptFailure('Execution limit exceeded (possible infinite loop)', loc.line, loc.col);
      if ((steps & 4095) === 0 && nowMs() - t0 > MAX_EVAL_WALL_MS) throw new ScriptFailure('Script execution timed out (exceeded 30s budget)', loc.line, loc.col);
    };
    const recordVarBar = (key: string, val: ScriptRuntimeVal) => {
      let arr = varHistory.get(key);
      if (!arr) { arr = new Array<ScriptRuntimeVal>(barIdx).fill(null); varHistory.set(key, arr); }
      arr[barIdx] = val;
    };
    const lookupVar = (name: string): ScriptRuntimeVal | undefined => {
      for (let i = scopes.length - 1; i >= 0; i -= 1) if (scopes[i].vars.has(name)) return scopes[i].vars.get(name);
      return undefined;
    };
    const assignVar = (name: string, val: ScriptRuntimeVal, loc: SrcLoc) => {
      for (let i = scopes.length - 1; i >= 0; i -= 1) {
        if (scopes[i].vars.has(name)) {
          scopes[i].vars.set(name, val);
          const pKey = scopes[i].persistKeys.get(name);
          if (pKey) persistentVal.set(pKey, val);
          recordVarBar(i === 0 ? name : `${callPrefix}:${name}`, val);
          return;
        }
      }
      throw new ScriptFailure(`Cannot reassign undeclared variable '${name}' with ':='`, loc.line, loc.col);
    };

    const invokeUserFn = (ufn: UserFn, name: string, siteKey: string, getArg: ArgGetter, loc: SrcLoc): ScriptRuntimeVal => {
      if (callDepth >= MAX_CALL_DEPTH) throw new ScriptFailure(`Max call depth (${MAX_CALL_DEPTH}) exceeded in '${name}'`, loc.line, loc.col);
      const local = createScope();
      ufn.params.forEach((p, idx) => {
        const passed = getArg(idx, p.name);
        const pv = passed !== undefined ? passed : (p.defaultValue ? evalExpr(p.defaultValue) : null);
        local.vars.set(p.name, pv); recordVarBar(`${siteKey}:${p.name}`, pv);
      });
      const prevPrefix = callPrefix, prevLibFns = activeLibFns, prevLibImports = activeLibImports;
      callPrefix = siteKey; activeLibFns = ufn.libFns; activeLibImports = ufn.libImports; callDepth += 1; scopes.push(local);
      try { return execBlock(ufn.body); } finally { scopes.pop(); callDepth -= 1; callPrefix = prevPrefix; activeLibFns = prevLibFns; activeLibImports = prevLibImports; }
    };

    const makeSecEnv = () => ({
      symbol: opts.symbol, timeframe: opts.timeframe, mintick: opts.mintick, overrides, userFns,
      userTypes, userMethods, userEnums, importedLibs, outerVars: scopes[0]?.vars ?? new Map(),
      secondaryBars: opts.secondaryBars, lowerTfBars: opts.lowerTfBars, magnifierBars: opts.magnifierBars, tickStep: (loc: SrcLoc) => tickStep(loc, false),
    });

    const evalExpr = (e: AstExpr): ScriptRuntimeVal => {
      tickStep(e.loc);
      switch (e.kind) {
        case 'number': case 'string': case 'color': case 'bool': return e.value;
        case 'na': return null;
        case 'ident': {
          const v = lookupVar(e.name);
          if (v !== undefined) return v;
          const b = readBarBuiltinVar(bars, chartStepSec, e.name, barIdx);
          if (b !== undefined) return b;
          throw new ScriptFailure(`Undefined identifier '${e.name}'`, e.loc.line, e.loc.col);
        }
        case 'member': return resolveMemberAccess(syncDc(), e.object, e.prop, e.loc);
        case 'index': {
          const off = asNum(evalExpr(e.index));
          const back = off !== null && off >= 0 ? Math.floor(off) : -1, targetBar = barIdx - back;
          if (e.target.kind === 'call') {
            const cur = evalExpr(e.target);
            return back < 0 || targetBar < 0 ? null : back === 0 ? cur : (callHistory.get(`${callPrefix}:${e.target.callId}`)?.[targetBar] ?? null);
          }
          if (back < 0 || targetBar < 0) return null;
          if (e.target.kind === 'ident') {
            if (back === 0) return evalExpr(e.target);
            const h = (callPrefix !== 'root' ? varHistory.get(`${callPrefix}:${e.target.name}`) : undefined) ?? varHistory.get(e.target.name);
            return h ? (h[targetBar] ?? null) : (readBarBuiltinVar(bars, chartStepSec, e.target.name, targetBar) ?? null);
          }
          return back === 0 ? evalExpr(e.target) : null;
        }
        case 'unary': {
          const v = evalExpr(e.expr);
          if (e.op === 'not') return !isTruthyVal(v);
          const n = asNum(v);
          return n === null ? null : (e.op === '-' ? -n : n);
        }
        case 'binary':
          if (e.op === 'and') return isTruthyVal(evalExpr(e.left)) && isTruthyVal(evalExpr(e.right));
          if (e.op === 'or') return isTruthyVal(evalExpr(e.left)) || isTruthyVal(evalExpr(e.right));
          return evalBinaryNum(e.op, evalExpr(e.left), evalExpr(e.right));
        case 'ternary': return isTruthyVal(evalExpr(e.cond)) ? evalExpr(e.thenExpr) : evalExpr(e.elseExpr);
        case 'tuple': return { __tuple: e.items.map(evalExpr) };
        case 'if-expr': return isTruthyVal(evalExpr(e.cond)) ? execBlock(e.thenBody) : (e.elseBody ? execBlock(e.elseBody) : null);
        case 'switch': {
          const subj = e.subject ? evalExpr(e.subject) : null;
          for (const arm of e.arms) {
            if (arm.match === null) return execBlock(arm.body);
            const mv = evalExpr(arm.match);
            if (e.subject ? equalsRuntimeVal(subj, mv) : isTruthyVal(mv)) return execBlock(arm.body);
          }
          return null;
        }
        case 'loop-expr': return execLoopStmt(e.stmt, loopCb);
        case 'call': {
          const siteKey = `${callPrefix}:${e.callId}`, { ns, fn } = extractCallee(e.callee);
          let res: ScriptRuntimeVal;
          if (ns === 'request' && fn === 'security' && e.args.length >= 3) {
            res = resolveSecurityCall(siteKey, e.args, bars, barIdx, securityCache, evalExpr, makeSecEnv());
          } else if (ns === 'request' && fn === 'security_lower_tf' && e.args.length >= 3) {
            res = resolveSecurityLowerTfCall(siteKey, e.args, bars, barIdx, ltfCache, evalExpr, makeSecEnv());
          } else {
            const evaluated = e.args.map((a) => evalExpr(a.value));
            const recv = e.callee.kind === 'member'
              ? (e.callee.object.kind === 'ident' ? lookupVar(e.callee.object.name) : !isNestedBuiltinNamespace(ns, importedLibs, activeLibImports) ? evalExpr(e.callee.object) : undefined)
              : undefined;
            res = invokeCallNode(syncDc(), e.callee, e.args, evaluated, recv, ns, fn, siteKey, e.callId, e.loc);
          }
          let hist = callHistory.get(siteKey);
          if (!hist) { hist = new Array<ScriptRuntimeVal>(barIdx).fill(null); callHistory.set(siteKey, hist); }
          hist[barIdx] = res;
          return res;
        }
      }
    };

    const dc = {
      bars, barIdx: 0, symbol: opts.symbol, timeframe: opts.timeframe, mintick: opts.mintick,
      callPrefix: 'root', out, sim, taStore, overrides, userFns, userTypes, userMethods, userEnums, importedLibs,
      activeLibFns: undefined as ReadonlyMap<string, UserFn> | undefined,
      activeLibImports: undefined as ReadonlyMap<string, ImportedLibBundle> | undefined,
      lookupVar, evalExpr, invokeUserFn,
    };
    const syncDc = () => { dc.barIdx = barIdx; dc.callPrefix = callPrefix; dc.activeLibFns = activeLibFns; dc.activeLibImports = activeLibImports; return dc; };

    const execBlock = (stmts: readonly AstStmt[]): ScriptRuntimeVal => {
      let last: ScriptRuntimeVal = null;
      for (const s of stmts) {
        tickStep(s.loc);
        if (s.kind === 'import') continue;
        if (s.kind === 'fn-decl') { userFns.set(s.name, { params: s.params, body: s.body }); continue; }
        if (s.kind === 'type-decl') { userTypes.set(s.name, { name: s.name, fields: s.fields }); continue; }
        if (s.kind === 'enum-decl') { userEnums.set(s.name, createUserEnumDef(s.name, s.members)); continue; }
        if (s.kind === 'method-decl') { registerUserMethod(userMethods, { name: s.name, receiverType: s.receiverType, params: s.params, body: s.body }); continue; }
        if (s.kind === 'break' || s.kind === 'continue') {
          if (loopDepth <= 0) throw new ScriptFailure(`'${s.kind}' used outside of a loop`, s.loc.line, s.loc.col);
          throw s.kind === 'break' ? BREAK_SIGNAL : CONTINUE_SIGNAL;
        }
        if (s.kind === 'var-decl') {
          const curScope = scopes[scopes.length - 1];
          let val: ScriptRuntimeVal;
          if (s.persistent) {
            const pKey = `${callPrefix}:${s.stmtId}:${s.name}`;
            val = persistentInit.has(pKey) ? (persistentVal.get(pKey) ?? null) : evalExpr(s.value);
            if (!persistentInit.has(pKey)) { persistentInit.add(pKey); persistentVal.set(pKey, val); }
            curScope.persistKeys.set(s.name, pKey);
          } else val = evalExpr(s.value);
          curScope.vars.set(s.name, val);
          recordVarBar(scopes.length === 1 ? s.name : `${callPrefix}:${s.name}`, val);
          last = val;
        } else if (s.kind === 'tuple-decl') {
          const val = evalExpr(s.value), items = isTupleVal(val) ? val.__tuple : [val], curScope = scopes[scopes.length - 1];
          s.names.forEach((n, i) => { if (n !== '_') { const v = items[i] ?? null; curScope.vars.set(n, v); recordVarBar(scopes.length === 1 ? n : `${callPrefix}:${n}`, v); } });
          last = val;
        } else if (s.kind === 'reassign') { last = evalExpr(s.value); assignVar(s.name, last, s.loc); }
        else if (s.kind === 'member-reassign') { const target = evalExpr(s.target); last = evalExpr(s.value); assignUdtField(target, s.prop, last, s.loc); }
        else if (s.kind === 'if') { last = isTruthyVal(evalExpr(s.cond)) ? execBlock(s.thenBody) : (s.elseBody ? execBlock(s.elseBody) : null); }
        else if (s.kind === 'for' || s.kind === 'for-in' || s.kind === 'while') { last = execLoopStmt(s, loopCb); }
        else last = evalExpr(s.expr);
      }
      return last;
    };

    const loopCb = { scopes, maxLoopIters: MAX_LOOP_ITERS, evalExpr, isTruthy: isTruthyVal, execBlock, onEnterLoop: () => { loopDepth += 1; }, onExitLoop: () => { loopDepth -= 1; } };

    for (barIdx = 0; barIdx < bars.length; barIdx += 1) {
      barSteps = 0;
      stepStrategyBar(sim, out, bars[barIdx], barIdx, opts.mintick, magIndex);
      scopes.length = 0; scopes.push(createScope()); execBlock(ast);
      if (out.isStrategy) recordStrategyEquityBar(sim, bars[barIdx], barIdx, opts.mintick);
    }
    if (bars.length === 0) applyZeroBarMeta(ast, out);
    return buildSuccessEvalResult(out, collectFinalTables(out.tables), out.isStrategy ? finalizeStrategySummary(sim, bars) : undefined, Math.max(0, nowMs() - t0));
  } catch (err) {
    return buildErrorEvalResult(err, Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0));
  }
}
