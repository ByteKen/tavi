import { isMapVal } from './script-map';
import { isArrayVal } from './script-objects';
import { asNum } from './script-ta';
import { ScriptFailure } from './script.types';
import type { AstExpr, AstStmt, ScriptRuntimeVal } from './script.types';

export interface RuntimeScope {
  vars: Map<string, ScriptRuntimeVal>;
  persistKeys: Map<string, string>;
}

export const BREAK_SIGNAL = { __cf: 'break' } as const;
export const CONTINUE_SIGNAL = { __cf: 'continue' } as const;

export interface LoopExecCallbacks {
  readonly scopes: RuntimeScope[];
  readonly maxLoopIters: number;
  readonly evalExpr: (e: AstExpr) => ScriptRuntimeVal;
  readonly isTruthy: (v: ScriptRuntimeVal | undefined) => boolean;
  readonly execBlock: (stmts: readonly AstStmt[]) => ScriptRuntimeVal;
  readonly onEnterLoop: () => void;
  readonly onExitLoop: () => void;
}

export function createScope(initialVars?: Map<string, ScriptRuntimeVal>): RuntimeScope {
  return { vars: initialVars ?? new Map(), persistKeys: new Map() };
}

/** Executes Pine `for ... to`, `for ... in`, and `while` loops with bounded iterations, `break`, and `continue`. */
export function execLoopStmt(
  s: Extract<AstStmt, { kind: 'for' | 'for-in' | 'while' }>,
  cb: LoopExecCallbacks,
): ScriptRuntimeVal {
  let last: ScriptRuntimeVal = null;
  const loopScope = createScope();
  cb.scopes.push(loopScope);
  cb.onEnterLoop();
  try {
    if (s.kind === 'for') {
      const st = Math.trunc(asNum(cb.evalExpr(s.start)) ?? 0);
      const en = Math.trunc(asNum(cb.evalExpr(s.end)) ?? -1);
      const step = s.step ? Math.trunc(asNum(cb.evalExpr(s.step)) ?? 1) : (st <= en ? 1 : -1);
      if (step === 0) throw new ScriptFailure('for-loop step cannot be 0', s.loc.line, s.loc.col);
      let iters = 0;
      for (let v = st; step > 0 ? v <= en : v >= en; v += step) {
        if (++iters > cb.maxLoopIters) {
          throw new ScriptFailure(`for-loop exceeded ${cb.maxLoopIters} iterations`, s.loc.line, s.loc.col);
        }
        loopScope.vars.set(s.iter, v);
        try {
          last = cb.execBlock(s.body);
        } catch (sig) {
          if (sig === BREAK_SIGNAL) break;
          if (sig === CONTINUE_SIGNAL) continue;
          throw sig;
        }
      }
      return last;
    }

    if (s.kind === 'for-in') {
      const iterable = cb.evalExpr(s.iterable);
      if (isMapVal(iterable)) {
        let iters = 0;
        for (const entry of iterable.__map.values()) {
          if (++iters > cb.maxLoopIters) {
            throw new ScriptFailure(`for-in loop exceeded ${cb.maxLoopIters} iterations`, s.loc.line, s.loc.col);
          }
          if (s.indexIter) {
            if (s.indexIter !== '_') loopScope.vars.set(s.indexIter, entry.key);
            if (s.iter !== '_') loopScope.vars.set(s.iter, entry.val);
          } else if (s.iter !== '_') {
            loopScope.vars.set(s.iter, entry.val);
          }
          try { last = cb.execBlock(s.body); } catch (sig) {
            if (sig === BREAK_SIGNAL) break;
            if (sig === CONTINUE_SIGNAL) continue;
            throw sig;
          }
        }
        return last;
      }
      if (!isArrayVal(iterable)) return null;
      const items = iterable.__array;
      let iters = 0;
      for (let i = 0; i < items.length; i += 1) {
        if (++iters > cb.maxLoopIters) {
          throw new ScriptFailure(`for-in loop exceeded ${cb.maxLoopIters} iterations`, s.loc.line, s.loc.col);
        }
        if (s.indexIter && s.indexIter !== '_') loopScope.vars.set(s.indexIter, i);
        if (s.iter !== '_') loopScope.vars.set(s.iter, items[i] ?? null);
        try {
          last = cb.execBlock(s.body);
        } catch (sig) {
          if (sig === BREAK_SIGNAL) break;
          if (sig === CONTINUE_SIGNAL) continue;
          throw sig;
        }
      }
      return last;
    }

    // `while` loop
    let iters = 0;
    while (cb.isTruthy(cb.evalExpr(s.cond))) {
      if (++iters > cb.maxLoopIters) {
        throw new ScriptFailure(`while-loop exceeded ${cb.maxLoopIters} iterations`, s.loc.line, s.loc.col);
      }
      try {
        last = cb.execBlock(s.body);
      } catch (sig) {
        if (sig === BREAK_SIGNAL) break;
        if (sig === CONTINUE_SIGNAL) continue;
        throw sig;
      }
    }
    return last;
  } finally {
    cb.onExitLoop();
    cb.scopes.pop();
  }
}
