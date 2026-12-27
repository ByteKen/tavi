import { asNum, pushBuf, taAtr, taChange, taEma, taHighest, taLowest, taRma } from './script-ta';
import type { TaSeriesStore } from './script-ta';
import type { ScriptRuntimeVal } from './script.types';

/** Arnaud Legoux Moving Average (`ta.alma`). */
function taAlma(ctx: TaSeriesStore, key: string, src: number | null, lenRaw: number, offset: number, sigma: number): number | null {
  const len = Math.max(1, Math.floor(lenRaw));
  const buf = pushBuf(ctx.store, key, src);
  if (buf.length < len || sigma <= 0) return null;
  const m = Math.floor(offset * (len - 1));
  const s = len / sigma;
  const denom = 2 * s * s;
  let norm = 0, sum = 0;
  for (let i = 0; i < len; i += 1) {
    const v = buf[buf.length - len + i];
    if (v === null) return null;
    const w = Math.exp(-((i - m) * (i - m)) / denom);
    norm += w;
    sum += v * w;
  }
  return norm === 0 ? null : sum / norm;
}

/** True Strength Index (`ta.tsi`, normalized to [-1, +1] matching Pine v5/v6). */
function taTsi(ctx: TaSeriesStore, key: string, src: number | null, shortLen: number, longLen: number): number | null {
  const pc = taChange(ctx, `${key}:pc`, src, 1);
  const ds1 = taEma(ctx, `${key}:d1`, pc, longLen);
  const ds2 = taEma(ctx, `${key}:d2`, ds1, shortLen);
  const ads1 = taEma(ctx, `${key}:a1`, pc !== null ? Math.abs(pc) : null, longLen);
  const ads2 = taEma(ctx, `${key}:a2`, ads1, shortLen);
  if (ds2 === null || ads2 === null) return null;
  return ads2 === 0 ? 0 : ds2 / ads2;
}

/** Chande Momentum Oscillator (`ta.cmo`). */
function taCmo(ctx: TaSeriesStore, key: string, src: number | null, lenRaw: number): number | null {
  const len = Math.max(1, Math.floor(lenRaw));
  const diff = taChange(ctx, `${key}:d`, src, 1);
  const buf = pushBuf(ctx.store, `${key}:b`, diff);
  if (buf.length < len) return null;
  let up = 0, dn = 0;
  for (let i = buf.length - len; i < buf.length; i += 1) {
    const v = buf[i];
    if (v === null) return null;
    if (v > 0) up += v;
    else if (v < 0) dn += -v;
  }
  return up + dn === 0 ? 0 : (100 * (up - dn)) / (up + dn);
}

/** Pearson correlation coefficient (`ta.correlation`). */
function taCorrelation(ctx: TaSeriesStore, key: string, x: number | null, y: number | null, lenRaw: number): number | null {
  const len = Math.max(1, Math.floor(lenRaw));
  const bx = pushBuf(ctx.store, `${key}:x`, x);
  const by = pushBuf(ctx.store, `${key}:y`, y);
  if (bx.length < len || by.length < len) return null;
  let sx = 0, sy = 0;
  for (let i = 0; i < len; i += 1) {
    const xv = bx[bx.length - len + i], yv = by[by.length - len + i];
    if (xv === null || yv === null) return null;
    sx += xv; sy += yv;
  }
  const mx = sx / len, my = sy / len;
  let cov = 0, vx = 0, vy = 0;
  for (let i = 0; i < len; i += 1) {
    const dx = (bx[bx.length - len + i] as number) - mx;
    const dy = (by[by.length - len + i] as number) - my;
    cov += dx * dy; vx += dx * dx; vy += dy * dy;
  }
  const den = Math.sqrt(vx * vy);
  return den === 0 ? 0 : cov / den;
}

/** Rolling percent rank (`ta.percentrank`). */
function taPercentRank(ctx: TaSeriesStore, key: string, src: number | null, lenRaw: number): number | null {
  const len = Math.max(1, Math.floor(lenRaw));
  const buf = pushBuf(ctx.store, key, src);
  if (src === null || buf.length <= len) return null;
  let count = 0;
  for (let i = 1; i <= len; i += 1) {
    const prev = buf[buf.length - 1 - i];
    if (prev === null) return null;
    if (prev <= src) count += 1;
  }
  return (count / len) * 100;
}

/** Symmetrically Weighted Moving Average (`ta.swma`). */
function taSwma(ctx: TaSeriesStore, key: string, src: number | null): number | null {
  const buf = pushBuf(ctx.store, key, src);
  if (buf.length < 4) return null;
  const n = buf.length;
  const a = buf[n - 4], b = buf[n - 3], c = buf[n - 2], d = buf[n - 1];
  if (a === null || b === null || c === null || d === null) return null;
  return (a + 2 * b + 2 * c + d) / 6;
}

/** Rolling median (`ta.median`). */
function taMedian(ctx: TaSeriesStore, key: string, src: number | null, lenRaw: number): number | null {
  const len = Math.max(1, Math.floor(lenRaw));
  const buf = pushBuf(ctx.store, key, src);
  if (buf.length < len) return null;
  const slice: number[] = [];
  for (let i = buf.length - len; i < buf.length; i += 1) {
    const v = buf[i];
    if (v === null) return null;
    slice.push(v);
  }
  slice.sort((a, b) => a - b);
  const mid = len >> 1;
  return len % 2 === 1 ? slice[mid] : (slice[mid - 1] + slice[mid]) / 2;
}

/** Dispatches Phase 3 `ta.*` indicators (`alma`, `wpr`, `tsi`, `cmo`, `correlation`, `percentrank`, `kcw`, `swma`, `median`). */
export function dispatchTaPhase3Call(
  fn: string,
  ctx: TaSeriesStore,
  key: string,
  getArg: (idx: number, ...names: string[]) => ScriptRuntimeVal | undefined,
): ScriptRuntimeVal | undefined {
  const bar = ctx.bars[ctx.barIdx];
  switch (fn) {
    case 'alma':
      return taAlma(
        ctx, key, asNum(getArg(0, 'series', 'source')),
        asNum(getArg(1, 'length')) ?? 9, asNum(getArg(2, 'offset')) ?? 0.85, asNum(getArg(3, 'sigma')) ?? 6,
      );
    case 'wpr': {
      const len = asNum(getArg(0, 'length')) ?? 14;
      const hh = taHighest(ctx, `${key}:h`, bar?.high ?? null, len);
      const ll = taLowest(ctx, `${key}:l`, bar?.low ?? null, len);
      if (!bar || hh === null || ll === null) return null;
      return hh === ll ? 0 : (100 * (bar.close - hh)) / (hh - ll);
    }
    case 'tsi':
      return taTsi(ctx, key, asNum(getArg(0, 'source')), asNum(getArg(1, 'short_length')) ?? 13, asNum(getArg(2, 'long_length')) ?? 25);
    case 'cmo':
      return taCmo(ctx, key, asNum(getArg(0, 'series', 'source')), asNum(getArg(1, 'length')) ?? 9);
    case 'correlation':
      return taCorrelation(ctx, key, asNum(getArg(0, 'source1')), asNum(getArg(1, 'source2')), asNum(getArg(2, 'length')) ?? 20);
    case 'percentrank':
      return taPercentRank(ctx, key, asNum(getArg(0, 'source')), asNum(getArg(1, 'length')) ?? 20);
    case 'kcw': {
      const src = asNum(getArg(0, 'series', 'source'));
      const len = asNum(getArg(1, 'length')) ?? 20;
      const mult = asNum(getArg(2, 'mult')) ?? 1.5;
      const mid = taEma(ctx, `${key}:m`, src, len);
      const rng = getArg(3, 'useTrueRange') !== false
        ? taAtr(ctx, `${key}:r`, len)
        : taRma(ctx, `${key}:r`, bar ? bar.high - bar.low : null, len);
      return mid && rng !== null ? (2 * mult * rng) / mid : null;
    }
    case 'swma': return taSwma(ctx, key, asNum(getArg(0, 'source')));
    case 'median': return taMedian(ctx, key, asNum(getArg(0, 'source')), asNum(getArg(1, 'length')) ?? 14);
    default: return undefined;
  }
}
