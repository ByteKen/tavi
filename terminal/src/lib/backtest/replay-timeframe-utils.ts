import { stepPaperBrokerBar } from '@/lib/backtest/replay-broker-engine';
import { getTimeframeSeconds, resampleBars } from '@/lib/market/timeframe-utils';
import type { BacktestConfig, PaperAccountState } from '@/lib/backtest/backtest.types';
import type { Bar, SymbolSpec, Timeframe } from '@/lib/market/market.types';

export type CachedReplaySeriesMap = Partial<Record<Timeframe, Bar[]>>;

export type ReplayProjectionResult =
  | { ok: true; cursorIndex: number; formingBar: Bar | null }
  | { ok: false; reason: 'insufficient-bars' | 'before-history-start' };

export function inferSeriesStepSec(bars: readonly Bar[], fallbackTf: Timeframe): number {
  if (bars.length < 2) return getTimeframeSeconds(fallbackTf);
  const diffs: number[] = [];
  for (let i = Math.max(1, bars.length - 25); i < bars.length; i += 1) {
    const d = bars[i].time - bars[i - 1].time;
    if (d > 0) diffs.push(d);
  }
  if (diffs.length === 0) return getTimeframeSeconds(fallbackTf);
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)];
}

export function getVisibleReplayBars(sourceBars: readonly Bar[], cursorIndex: number, formingBar: Bar | null): Bar[] {
  if (sourceBars.length === 0) return [];
  const clamped = Math.max(0, Math.min(sourceBars.length - 1, cursorIndex));
  return formingBar ? [...sourceBars.slice(0, clamped), formingBar] : sourceBars.slice(0, clamped + 1);
}

export function getCurrentReplayBar(sourceBars: readonly Bar[], cursorIndex: number, formingBar: Bar | null): Bar | null {
  if (formingBar) return formingBar;
  if (sourceBars.length === 0) return null;
  return sourceBars[Math.max(0, Math.min(sourceBars.length - 1, cursorIndex))] ?? null;
}

export function findLastBarIndexBefore(bars: readonly Bar[], targetTimeSec: number): number {
  if (bars.length === 0 || bars[0].time >= targetTimeSec) return -1;
  let lo = 0;
  let hi = bars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (bars[mid].time < targetTimeSec) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function finerCachedSeries(cachedByTf: CachedReplaySeriesMap, targetStepSec: number): Array<{ step: number; bars: Bar[] }> {
  return (Object.entries(cachedByTf) as Array<[Timeframe, Bar[] | undefined]>)
    .filter((entry): entry is [Timeframe, Bar[]] => Boolean(entry[1] && entry[1].length > 0))
    .map(([tf, bars]) => ({ step: getTimeframeSeconds(tf), bars }))
    .filter((item) => item.step < targetStepSec)
    .sort((a, b) => a.step - b.step);
}

function synthesizeFormingBar(
  bucketStartSec: number, clockEndSec: number, targetStepSec: number, cachedByTf: CachedReplaySeriesMap,
): Bar | null {
  for (const { step, bars } of finerCachedSeries(cachedByTf, targetStepSec)) {
    let first: Bar | null = null;
    let last: Bar | null = null;
    let high = -Infinity;
    let low = Infinity;
    let volume = 0;
    for (let i = 0; i < bars.length; i += 1) {
      const b = bars[i];
      if (b.time < bucketStartSec) continue;
      if (b.time >= clockEndSec || b.time + step > clockEndSec) break;
      if (!first) first = b;
      last = b;
      if (b.high > high) high = b.high;
      if (b.low < low) low = b.low;
      volume += b.volume;
    }
    if (first && last) return { time: bucketStartSec, open: first.open, high, low, close: last.close, volume };
  }
  return null;
}

/** Projects a replay pinned at `clockEndSec` onto `targetTf` with zero future-bar lookahead. */
export function projectReplayToTimeframe(
  targetBars: readonly Bar[], targetTf: Timeframe, clockEndSec: number, cachedByTf: CachedReplaySeriesMap,
): ReplayProjectionResult {
  if (targetBars.length < 2) return { ok: false, reason: 'insufficient-bars' };
  const idx = findLastBarIndexBefore(targetBars, clockEndSec);
  if (idx < 0) return { ok: false, reason: 'before-history-start' };

  const targetStep = getTimeframeSeconds(targetTf);
  const bar = targetBars[idx];
  if (bar.time + targetStep <= clockEndSec) {
    return { ok: true, cursorIndex: Math.max(1, idx), formingBar: null };
  }
  const forming = synthesizeFormingBar(bar.time, clockEndSec, targetStep, cachedByTf);
  if (forming && idx >= 1) return { ok: true, cursorIndex: idx, formingBar: forming };
  if (idx >= 2) return { ok: true, cursorIndex: idx - 1, formingBar: null };
  return { ok: false, reason: 'before-history-start' };
}

export function extractSubBarsInWindow(
  cachedByTf: CachedReplaySeriesMap, targetStepSec: number, fromSec: number, toSec: number,
): Bar[] {
  for (const { step, bars } of finerCachedSeries(cachedByTf, targetStepSec)) {
    const slice = bars.filter((b) => b.time >= fromSec && b.time + step <= toSec);
    if (slice.length > 0) return slice;
  }
  return [];
}

export function resolveCsvReplayBars(
  cachedByTf: CachedReplaySeriesMap, baseResolutionSec: number, targetTf: Timeframe,
): Bar[] | null {
  const targetStep = getTimeframeSeconds(targetTf);
  if (targetStep < baseResolutionSec) return null;
  const finest = (Object.entries(cachedByTf) as Array<[Timeframe, Bar[] | undefined]>)
    .filter((entry): entry is [Timeframe, Bar[]] => Boolean(entry[1] && entry[1].length > 0))
    .sort((a, b) => getTimeframeSeconds(a[0]) - getTimeframeSeconds(b[0]))[0];
  if (!finest) return null;
  return targetStep === baseResolutionSec ? finest[1] : resampleBars(finest[1], targetTf);
}

/** Advances the simulated broker across one replay step, using finer cached sub-bars when available. */
export function advanceReplayBrokerStep(params: {
  sourceBars: readonly Bar[];
  cachedBarsByTf: CachedReplaySeriesMap;
  timeframe: Timeframe;
  cursorIndex: number;
  clockEndSec: number;
  formingBar: Bar | null;
  paper: PaperAccountState;
  spec: SymbolSpec;
  config: BacktestConfig;
  playing: boolean;
}): { cursorIndex: number; clockEndSec: number; formingBar: Bar | null; paper: PaperAccountState; playing: boolean } | null {
  const { sourceBars, cachedBarsByTf, timeframe, cursorIndex, clockEndSec, formingBar, paper, spec, config, playing } = params;
  const stepSec = getTimeframeSeconds(timeframe);

  if (formingBar !== null) {
    const fullBar = sourceBars[cursorIndex];
    const nextClockEnd = fullBar.time + stepSec;
    const subBars = extractSubBarsInWindow(cachedBarsByTf, stepSec, clockEndSec, nextClockEnd);
    let nextPaper = paper;
    for (const b of subBars.length > 0 ? subBars : [fullBar]) {
      nextPaper = stepPaperBrokerBar(nextPaper, b, cursorIndex, spec, config);
    }
    return {
      cursorIndex, clockEndSec: nextClockEnd, formingBar: null, paper: nextPaper,
      playing: cursorIndex >= sourceBars.length - 1 ? false : playing,
    };
  }

  if (cursorIndex >= sourceBars.length - 1) return null;
  const nextIdx = cursorIndex + 1;
  const nextBar = sourceBars[nextIdx];
  const nextClockEnd = nextBar.time + stepSec;
  const subBars = extractSubBarsInWindow(cachedBarsByTf, stepSec, nextBar.time, nextClockEnd);
  let nextPaper = paper;
  for (const b of subBars.length > 0 ? subBars : [nextBar]) {
    nextPaper = stepPaperBrokerBar(nextPaper, b, nextIdx, spec, config);
  }
  return {
    cursorIndex: nextIdx, clockEndSec: nextClockEnd, formingBar: null, paper: nextPaper,
    playing: nextIdx >= sourceBars.length - 1 ? false : playing,
  };
}
