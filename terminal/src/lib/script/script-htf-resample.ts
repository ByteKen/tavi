import type { Bar } from '@/lib/market/market.types';

export interface ResampledHtfSeries {
  htfBars: Bar[];
  htfIdxAtBar: number[];
  closedHtfIdxAtBar: number[];
  sameOrLowerTf: boolean;
}

/** Looks up cross-symbol secondary bars (case-insensitive, stripping optional exchange prefixes like `TVC:DXY`). */
export function resolveSecondaryBars(
  requestedSym: string,
  primarySym: string,
  secondaryBars?: Record<string, readonly Bar[]>,
): { bars: readonly Bar[] | null; isCrossSymbol: boolean; symLabel: string } {
  const clean = requestedSym.trim();
  const stripped = clean.includes(':') ? clean.split(':').pop()!.trim() : clean;
  if (!stripped || stripped.toUpperCase() === primarySym.toUpperCase()) {
    return { bars: null, isCrossSymbol: false, symLabel: primarySym };
  }
  if (!secondaryBars) return { bars: null, isCrossSymbol: true, symLabel: stripped };
  const exact = secondaryBars[clean] ?? secondaryBars[stripped];
  if (exact) return { bars: exact, isCrossSymbol: true, symLabel: stripped };
  const upper = stripped.toUpperCase();
  for (const [k, v] of Object.entries(secondaryBars)) {
    const ks = (k.includes(':') ? k.split(':').pop()! : k).trim().toUpperCase();
    if (ks === upper) return { bars: v, isCrossSymbol: true, symLabel: stripped };
  }
  return { bars: null, isCrossSymbol: true, symLabel: stripped };
}

/** Locally resamples OHLCV bars into a higher timeframe bucket with closed-bar non-repainting indices. */
export function resampleBarsForHtf(bars: readonly Bar[], htfSec: number, chartStepSec: number): ResampledHtfSeries {
  if (bars.length === 0 || htfSec <= chartStepSec) {
    const idx = bars.map((_, i) => i);
    return { htfBars: [...bars], htfIdxAtBar: idx, closedHtfIdxAtBar: idx, sameOrLowerTf: true };
  }
  const htfBars: Bar[] = [];
  const htfIdxAtBar: number[] = new Array(bars.length);
  for (let i = 0; i < bars.length; i += 1) {
    const b = bars[i];
    const bucket = Math.floor(b.time / htfSec) * htfSec;
    const prev = htfBars[htfBars.length - 1];
    if (!prev || prev.time !== bucket) {
      htfBars.push({ time: bucket, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume });
    } else {
      if (b.high > prev.high) prev.high = b.high;
      if (b.low < prev.low) prev.low = b.low;
      prev.close = b.close;
      prev.volume += b.volume;
    }
    htfIdxAtBar[i] = htfBars.length - 1;
  }
  const closedHtfIdxAtBar: number[] = new Array(bars.length);
  for (let i = 0; i < bars.length; i += 1) {
    const curIdx = htfIdxAtBar[i];
    const nextIdx = i + 1 < bars.length ? htfIdxAtBar[i + 1] : curIdx;
    closedHtfIdxAtBar[i] = nextIdx > curIdx ? curIdx : curIdx - 1;
  }
  return { htfBars, htfIdxAtBar, closedHtfIdxAtBar, sameOrLowerTf: false };
}

/** Aligns secondary-symbol HTF bars onto primary chart bar timestamps via a single O(N + M) sweep. */
export function alignCrossSymbolIndices(
  primaryBars: readonly Bar[],
  htfBars: readonly Bar[],
  htfStepSec: number,
  chartStepSec: number,
  lookaheadOn: boolean,
): number[] {
  const out = new Array<number>(primaryBars.length).fill(-1);
  let ptr = -1;
  for (let i = 0; i < primaryBars.length; i += 1) {
    const t = primaryBars[i].time;
    const cutoff = lookaheadOn || htfStepSec <= chartStepSec ? t : t + chartStepSec - htfStepSec;
    while (ptr + 1 < htfBars.length && htfBars[ptr + 1].time <= cutoff) ptr += 1;
    out[i] = ptr;
  }
  return out;
}

/** Infers nominal bar step in seconds as the minimum positive gap across early bars (immune to weekend gaps). */
export function inferBarStepSec(bars: readonly Bar[], fallbackSec: number): number {
  let minStep = Number.POSITIVE_INFINITY;
  const limit = Math.min(bars.length, 26);
  for (let i = 1; i < limit; i += 1) {
    const dt = bars[i].time - bars[i - 1].time;
    if (dt > 0 && dt < minStep) minStep = dt;
  }
  return Number.isFinite(minStep) ? Math.max(60, minStep) : fallbackSec;
}
