import { asStr } from './script-outputs';
import { asNum } from './script-ta';
import { ScriptFailure } from './script.types';
import type { Bar } from '@/lib/market/market.types';
import type { ArgGetter } from './script-outputs';
import type { ScriptRuntimeVal, SrcLoc } from './script.types';

const HA_PREFIX = '__tavi_ha__|';
const RENKO_PREFIX = '__tavi_renko__|';
const MAX_BRICKS_PER_BAR = 20;
const MAX_TOTAL_BRICKS = 100_000;

export interface SyntheticTickerSpec {
  kind: 'standard' | 'heikinashi' | 'renko';
  symbol: string;
  renkoStyle?: 'ATR' | 'Traditional';
  renkoParam?: number;
}

/** Strips any internal synthetic ticker wrapper to recover the raw symbol string. */
export function stripSyntheticTicker(raw: string): string {
  const s = raw.trim();
  if (s.startsWith(HA_PREFIX)) return s.slice(HA_PREFIX.length);
  if (s.startsWith(RENKO_PREFIX)) return s.slice(RENKO_PREFIX.length).split('|')[0] ?? '';
  return s;
}

/** Parses a `request.security` symbol string into standard, Heikin-Ashi, or Renko metadata. */
export function parseSyntheticTicker(raw: string): SyntheticTickerSpec {
  const s = raw.trim();
  if (s.startsWith(HA_PREFIX)) {
    return { kind: 'heikinashi', symbol: s.slice(HA_PREFIX.length) };
  }
  if (s.startsWith(RENKO_PREFIX)) {
    const parts = s.slice(RENKO_PREFIX.length).split('|');
    const style = (parts[1] ?? 'ATR').toLowerCase() === 'traditional' ? 'Traditional' : 'ATR';
    const param = Number(parts[2]);
    return {
      kind: 'renko',
      symbol: parts[0] ?? '',
      renkoStyle: style,
      renkoParam: Number.isFinite(param) && param > 0 ? param : (style === 'ATR' ? 14 : 1),
    };
  }
  return { kind: 'standard', symbol: s };
}

/** Dispatches Pine `ticker.*` functions (`heikinashi`, `renko`, `standard`, `new`). */
export function dispatchTickerCall(fn: string, getArg: ArgGetter, loc: SrcLoc): ScriptRuntimeVal {
  switch (fn) {
    case 'heikinashi': {
      const sym = stripSyntheticTicker(asStr(getArg(0, 'symbol')) ?? '');
      return `${HA_PREFIX}${sym}`;
    }
    case 'renko': {
      const sym = stripSyntheticTicker(asStr(getArg(0, 'symbol')) ?? '');
      const styleRaw = (asStr(getArg(1, 'style')) ?? 'ATR').trim();
      const style = styleRaw.toLowerCase() === 'traditional' ? 'Traditional' : 'ATR';
      const param = asNum(getArg(2, 'param')) ?? (style === 'ATR' ? 14 : 1);
      return `${RENKO_PREFIX}${sym}|${style}|${param}`;
    }
    case 'standard': {
      return stripSyntheticTicker(asStr(getArg(0, 'symbol')) ?? '');
    }
    case 'new': {
      const prefix = (asStr(getArg(0, 'prefix')) ?? '').trim();
      const ticker = stripSyntheticTicker(asStr(getArg(1, 'ticker')) ?? '');
      return prefix ? `${prefix}:${ticker}` : ticker;
    }
    default:
      throw new ScriptFailure(`Unsupported ticker.${fn}()`, loc.line, loc.col);
  }
}

/** Transforms OHLCV bars into standard TradingView Heikin-Ashi bars (1-to-1 timestamps). */
export function buildHeikinAshiBars(bars: readonly Bar[]): Bar[] {
  const out: Bar[] = new Array(bars.length);
  for (let i = 0; i < bars.length; i += 1) {
    const b = bars[i];
    const haClose = (b.open + b.high + b.low + b.close) / 4;
    const haOpen = i === 0 ? (b.open + b.close) / 2 : (out[i - 1].open + out[i - 1].close) / 2;
    const haHigh = Math.max(b.high, haOpen, haClose);
    const haLow = Math.min(b.low, haOpen, haClose);
    out[i] = { time: b.time, open: haOpen, high: haHigh, low: haLow, close: haClose, volume: b.volume };
  }
  return out;
}

function computeSeriesAtr(bars: readonly Bar[], period: number): number {
  const len = Math.max(1, Math.floor(period));
  if (bars.length === 0) return 1;
  let rma: number | null = null;
  let seedSum = 0;
  let rangeSum = 0;
  for (let i = 0; i < bars.length; i += 1) {
    const cur = bars[i];
    const tr = i === 0
      ? cur.high - cur.low
      : Math.max(cur.high - cur.low, Math.abs(cur.high - bars[i - 1].close), Math.abs(cur.low - bars[i - 1].close));
    rangeSum += Math.max(0, tr);
    if (rma === null) {
      seedSum += tr;
      if (i + 1 === len) rma = seedSum / len;
    } else {
      rma = (tr + (len - 1) * rma) / len;
    }
  }
  const fallback = rangeSum / bars.length;
  const val = rma !== null && rma > 0 ? rma : fallback;
  return val > 0 ? val : Math.max(1e-6, bars[0].close * 0.002);
}

/** Transforms OHLCV bars into closed Renko bricks using Traditional box size or Wilder ATR sizing. */
export function buildRenkoBars(bars: readonly Bar[], style: 'ATR' | 'Traditional', param: number): Bar[] {
  if (bars.length === 0) return [];
  const brickSize = style === 'Traditional' && param > 0 ? param : computeSeriesAtr(bars, param > 0 ? param : 14);
  if (!Number.isFinite(brickSize) || brickSize <= 0) return [...bars];

  const out: Bar[] = [];
  let ref = Math.floor(bars[0].close / brickSize) * brickSize;
  let lastDir: 1 | -1 | 0 = 0;

  for (let i = 0; i < bars.length && out.length < MAX_TOTAL_BRICKS; i += 1) {
    const b = bars[i];
    let emitted = 0;
    while (emitted < MAX_BRICKS_PER_BAR && out.length < MAX_TOTAL_BRICKS) {
      const upThresh = lastDir === -1 ? ref + 2 * brickSize : ref + brickSize;
      const dnThresh = lastDir === 1 ? ref - 2 * brickSize : ref - brickSize;
      if (b.close >= upThresh) {
        const open = lastDir === -1 ? ref + brickSize : ref;
        const close = open + brickSize;
        out.push({ time: b.time, open, high: close, low: open, close, volume: b.volume });
        ref = close; lastDir = 1; emitted += 1;
      } else if (b.close <= dnThresh) {
        const open = lastDir === 1 ? ref - brickSize : ref;
        const close = open - brickSize;
        out.push({ time: b.time, open, high: open, low: close, close, volume: b.volume });
        ref = close; lastDir = -1; emitted += 1;
      } else {
        break;
      }
    }
  }

  if (out.length === 0) {
    const b0 = bars[0];
    out.push({ time: b0.time, open: b0.open, high: b0.high, low: b0.low, close: b0.close, volume: b0.volume });
  }
  return out;
}

/** Maps each primary bar to the most recent synthetic brick closed at or before `bar.time` (zero lookahead). */
export function alignSyntheticBarsToPrimary(primaryBars: readonly Bar[], synthBars: readonly Bar[]): number[] {
  const out = new Array<number>(primaryBars.length).fill(-1);
  let ptr = -1;
  for (let i = 0; i < primaryBars.length; i += 1) {
    const t = primaryBars[i].time;
    while (ptr + 1 < synthBars.length && synthBars[ptr + 1].time <= t) ptr += 1;
    out[i] = ptr;
  }
  return out;
}
