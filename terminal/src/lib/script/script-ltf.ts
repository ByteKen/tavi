import { timeframeSeconds } from '@/lib/market/market-series-utils';
import { buildBarMagnifierIndex } from './script-bar-magnifier';
import { evaluateExprOnSeries } from './script-htf';
import { inferBarStepSec } from './script-htf-resample';
import { asStr } from './script-outputs';
import { stripSyntheticTicker } from './script-ticker';
import { parsePineTimeframeSec } from './script-time';
import type { Bar } from '@/lib/market/market.types';
import type { SecurityEvalEnv } from './script-htf';
import type { AstExpr, ScriptCallArg, ScriptRuntimeVal } from './script.types';

const LTF_CALL_RE = /\brequest\.security_lower_tf\s*\(\s*([^,]+?)\s*,\s*([^,)]+?)\s*,/g;
const INPUT_STR_RE = /\b([A-Za-z_]\w*)\s*=\s*input\.(?:symbol|timeframe|string)\s*\(\s*["']([^"']+)["']/g;

export interface LowerTfRequestTarget {
  symbol: string;
  timeframe: string;
  key: string;
}

function stripExchangePrefix(raw: string): string {
  const clean = stripSyntheticTicker(raw).trim();
  return clean.includes(':') ? clean.split(':').pop()!.trim() : clean;
}

/** Canonical lookup key for `lowerTfBars` maps (`SYMBOL:SECONDS`, e.g. `GOLD:60`). */
export function makeLowerTfKey(symbol: string, tfSeconds: number): string {
  return `${stripExchangePrefix(symbol).toUpperCase()}:${Math.max(1, Math.round(tfSeconds))}`;
}

/** Extracts `request.security_lower_tf(sym, tf, ...)` targets for SQLite/cache preloading. */
export function extractLowerTfRequests(code: string, primarySymbol: string, chartStepSec: number): LowerTfRequestTarget[] {
  const bindings = new Map<string, string>();
  for (const m of code.matchAll(INPUT_STR_RE)) if (m[1] && m[2]) bindings.set(m[1], m[2]);
  const seen = new Map<string, LowerTfRequestTarget>();

  const resolveStrLitOrBinding = (raw: string, fallback: string): string => {
    const s = raw.trim();
    const q = /^["']([^"']+)["']$/.exec(s);
    if (q) return q[1];
    if (s === 'syminfo.tickerid' || s === 'syminfo.ticker') return fallback;
    const synth = /ticker\.(?:heikinashi|renko|standard)\s*\(\s*["']([^"']+)["']/.exec(s);
    if (synth) return synth[1];
    return bindings.get(s) ?? fallback;
  };

  for (const m of code.matchAll(LTF_CALL_RE)) {
    const sym = stripExchangePrefix(resolveStrLitOrBinding(m[1] ?? '', primarySymbol)) || primarySymbol;
    const tfRaw = resolveStrLitOrBinding(m[2] ?? '', '');
    if (!tfRaw) continue;
    const sec = parsePineTimeframeSec(tfRaw, chartStepSec);
    if (sec >= chartStepSec) continue;
    const key = makeLowerTfKey(sym, sec);
    if (!seen.has(key)) seen.set(key, { symbol: sym, timeframe: tfRaw, key });
    if (seen.size >= 6) break;
  }
  return [...seen.values()];
}

function findMatchingLowerTfBars(
  sym: string,
  ltfSec: number,
  env: SecurityEvalEnv,
): readonly Bar[] | null {
  const symClean = stripExchangePrefix(sym).toUpperCase();
  const primaryUpper = stripExchangePrefix(env.symbol).toUpperCase();
  const map = env.lowerTfBars;
  if (map) {
    const canonical = makeLowerTfKey(sym, ltfSec);
    if (map[canonical]?.length) return map[canonical];
    for (const [k, v] of Object.entries(map)) {
      if (!v || v.length === 0) continue;
      if (k.toUpperCase() === canonical) return v;
      const [ks, ktf] = k.split(':');
      if (ks && ktf && stripExchangePrefix(ks).toUpperCase() === symClean) {
        const parsed = /^\d+$/.test(ktf) ? Number(ktf) : parsePineTimeframeSec(ktf, ltfSec);
        if (parsed === ltfSec) return v;
      }
    }
  }
  if (symClean === primaryUpper && env.magnifierBars && env.magnifierBars.length >= 2) {
    const magStep = inferBarStepSec(env.magnifierBars, ltfSec);
    if (magStep === ltfSec) return env.magnifierBars;
  }
  return null;
}

/** Evaluates `request.security_lower_tf(symbol, tf, expr)` returning an array of LTF values per primary bar. */
export function resolveSecurityLowerTfCall(
  siteKey: string,
  args: readonly ScriptCallArg[],
  primaryBars: readonly Bar[],
  barIdx: number,
  cache: Map<string, ScriptRuntimeVal[][]>,
  evalArg: (expr: AstExpr) => ScriptRuntimeVal,
  env: SecurityEvalEnv,
): ScriptRuntimeVal {
  const symVal = asStr(evalArg(args[0].value)) ?? env.symbol;
  const tfVal = asStr(evalArg(args[1].value)) ?? '';
  const chartStep = timeframeSeconds(env.timeframe);
  const ltfSec = parsePineTimeframeSec(tfVal, chartStep);
  const cacheKey = `ltf|${siteKey}|${symVal}|${ltfSec}`;

  let buckets = cache.get(cacheKey);
  if (!buckets) {
    buckets = new Array<ScriptRuntimeVal[]>(primaryBars.length);
    if (ltfSec >= chartStep) {
      const sameSym = stripExchangePrefix(symVal).toUpperCase() === stripExchangePrefix(env.symbol).toUpperCase();
      if (ltfSec === chartStep && sameSym) {
        const vals = evaluateExprOnSeries(primaryBars, chartStep, env.symbol, args[2].value, env);
        for (let i = 0; i < primaryBars.length; i += 1) buckets[i] = [vals[i] ?? null];
      } else {
        for (let i = 0; i < primaryBars.length; i += 1) buckets[i] = [];
      }
    } else {
      const ltfBars = findMatchingLowerTfBars(symVal, ltfSec, env);
      const index = ltfBars ? buildBarMagnifierIndex(primaryBars, ltfBars, chartStep) : null;
      if (ltfBars && index) {
        const symLabel = stripExchangePrefix(symVal) || env.symbol;
        const ltfVals = evaluateExprOnSeries(ltfBars, ltfSec, symLabel, args[2].value, env);
        for (let i = 0; i < primaryBars.length; i += 1) {
          const s = index.starts[i];
          const e = index.ends[i];
          const slice: ScriptRuntimeVal[] = [];
          for (let k = s; k < e; k += 1) slice.push(ltfVals[k] ?? null);
          buckets[i] = slice;
        }
      } else {
        for (let i = 0; i < primaryBars.length; i += 1) buckets[i] = [];
      }
    }
    cache.set(cacheKey, buckets);
  }
  return { __array: [...(buckets[barIdx] ?? [])] };
}
