import type { Bar } from '@/lib/market/market.types';

export interface BarMagnifierIndex {
  readonly ltfBars: readonly Bar[];
  readonly starts: Int32Array;
  readonly ends: Int32Array;
  readonly coveredPrimaryBars: number;
}

/**
 * Pre-indexes lower-timeframe bars (e.g. 1m or 5m from SQLite bars_warehouse.db) onto each primary
 * chart bar in O(N + M) time so Bar Magnifier can step real intrabar candles with zero allocations.
 */
export function buildBarMagnifierIndex(
  primaryBars: readonly Bar[],
  magnifierBars: readonly Bar[] | undefined,
  chartStepSec: number,
): BarMagnifierIndex | null {
  if (!magnifierBars || magnifierBars.length < 2 || primaryBars.length === 0) return null;
  const starts = new Int32Array(primaryBars.length);
  const ends = new Int32Array(primaryBars.length);
  let ptr = 0;
  let coveredPrimaryBars = 0;
  const step = Math.max(60, chartStepSec);

  const isMonthly = step >= 28 * 86_400;

  for (let i = 0; i < primaryBars.length; i += 1) {
    const tStart = primaryBars[i].time;
    const nextTime = i + 1 < primaryBars.length ? primaryBars[i + 1].time : tStart + (isMonthly ? 32 * 86_400 : step);
    const tEnd = isMonthly ? Math.min(nextTime, tStart + 32 * 86_400) : Math.min(nextTime, tStart + step);
    while (ptr < magnifierBars.length && magnifierBars[ptr].time < tStart) ptr += 1;
    starts[i] = ptr;
    while (ptr < magnifierBars.length && magnifierBars[ptr].time < tEnd) ptr += 1;
    ends[i] = ptr;
    if (ends[i] - starts[i] >= 2) coveredPrimaryBars += 1;
  }

  return coveredPrimaryBars > 0 ? { ltfBars: magnifierBars, starts, ends, coveredPrimaryBars } : null;
}

/** Returns the inclusive-start / exclusive-end LTF bar slice bounds for `barIdx`, or null if unavailable. */
export function getMagnifierSliceBounds(
  index: BarMagnifierIndex | null,
  barIdx: number,
): { start: number; end: number } | null {
  if (!index || barIdx < 0 || barIdx >= index.starts.length) return null;
  const start = index.starts[barIdx];
  const end = index.ends[barIdx];
  return end - start >= 2 ? { start, end } : null;
}
