import type { Bar, SymbolCode, Timeframe } from '@/lib/market/market.types';

export const MIN_SNAPSHOT_WIDTH = 320;
export const MIN_SNAPSHOT_HEIGHT = 180;
export const REFRAME_BAR_COUNT = 120;
export const REFRAME_RIGHT_GAP = 14;

const MIN_VISIBLE_BARS = 5;
const MIN_HORIZONTAL_COVERAGE = 0.12;
const MIN_VERTICAL_OVERLAP = 0.15;
const HISTORICAL_LAG_BARS = 15;

export type ViewportStatus = 'ok' | 'no_bars' | 'squished' | 'out_of_bars' | 'out_of_price';
export type SnapshotMode = 'live' | 'historical' | 'auto-framed' | 'cached';

export interface LogicalRangeLike {
  from: number;
  to: number;
}

export interface PriceRangeLike {
  from: number;
  to: number;
}

export interface ViewportCaptureAssessment {
  status: ViewportStatus;
  visibleBarCount: number;
  isHistoricalView: boolean;
  visiblePriceOverlap: number;
}

export interface AssessViewportParams {
  bars: readonly Bar[];
  logicalRange: LogicalRangeLike | null;
  priceRange: PriceRangeLike | null;
  paneWidth: number;
  paneHeight: number;
}

/**
 * Inspects whether the live chart viewport actually shows readable candles
 * (non-empty bars, non-squished canvas, candles inside horizontal & vertical bounds).
 */
export function assessChartViewport(params: AssessViewportParams): ViewportCaptureAssessment {
  const { bars, logicalRange, priceRange, paneWidth, paneHeight } = params;
  if (bars.length === 0) {
    return { status: 'no_bars', visibleBarCount: 0, isHistoricalView: false, visiblePriceOverlap: 0 };
  }
  if (!Number.isFinite(paneWidth) || !Number.isFinite(paneHeight) || paneWidth < MIN_SNAPSHOT_WIDTH || paneHeight < MIN_SNAPSHOT_HEIGHT) {
    return { status: 'squished', visibleBarCount: 0, isHistoricalView: false, visiblePriceOverlap: 0 };
  }
  if (!logicalRange || !Number.isFinite(logicalRange.from) || !Number.isFinite(logicalRange.to) || logicalRange.to <= logicalRange.from) {
    return { status: 'out_of_bars', visibleBarCount: 0, isHistoricalView: false, visiblePriceOverlap: 0 };
  }

  const lastIdx = bars.length - 1;
  const start = Math.max(0, Math.ceil(logicalRange.from));
  const end = Math.min(lastIdx, Math.floor(logicalRange.to));
  const visibleBarCount = end >= start ? end - start + 1 : 0;
  const minNeeded = Math.min(MIN_VISIBLE_BARS, bars.length);
  const rangeSpan = Math.max(1, logicalRange.to - logicalRange.from);
  const coverage = visibleBarCount / rangeSpan;
  const isHistoricalView = logicalRange.to < lastIdx - HISTORICAL_LAG_BARS;

  if (visibleBarCount < minNeeded || (bars.length >= 15 && coverage < MIN_HORIZONTAL_COVERAGE)) {
    return { status: 'out_of_bars', visibleBarCount, isHistoricalView, visiblePriceOverlap: 0 };
  }

  let minLow = Infinity;
  let maxHigh = -Infinity;
  for (let i = start; i <= end; i += 1) {
    if (bars[i].low < minLow) minLow = bars[i].low;
    if (bars[i].high > maxHigh) maxHigh = bars[i].high;
  }

  if (priceRange && Number.isFinite(priceRange.from) && Number.isFinite(priceRange.to) && priceRange.to > priceRange.from) {
    const overlapLo = Math.max(minLow, priceRange.from);
    const overlapHi = Math.min(maxHigh, priceRange.to);
    if (overlapHi <= overlapLo) {
      return { status: 'out_of_price', visibleBarCount, isHistoricalView, visiblePriceOverlap: 0 };
    }
    const candleSpan = Math.max(1e-9, maxHigh - minLow);
    const viewSpan = priceRange.to - priceRange.from;
    const overlap = Math.min(1, (overlapHi - overlapLo) / Math.min(candleSpan, viewSpan));
    if (overlap < MIN_VERTICAL_OVERLAP) {
      return { status: 'out_of_price', visibleBarCount, isHistoricalView, visiblePriceOverlap: overlap };
    }
    return { status: 'ok', visibleBarCount, isHistoricalView, visiblePriceOverlap: overlap };
  }

  return { status: 'ok', visibleBarCount, isHistoricalView, visiblePriceOverlap: 1 };
}

/** Builds a clean default logical range showing the latest bars with right breathing room. */
export function buildReframeLogicalRange(
  barCount: number,
  windowBars = REFRAME_BAR_COUNT,
  rightGap = REFRAME_RIGHT_GAP,
): LogicalRangeLike {
  const lastIdx = Math.max(0, barCount - 1);
  return { from: Math.max(0, barCount - windowBars), to: lastIdx + rightGap };
}

/** Computes a padded vertical price range synchronously for silent reframe captures. */
export function computeReframePriceRange(
  bars: readonly Bar[],
  logicalRange: LogicalRangeLike,
): PriceRangeLike | null {
  if (bars.length === 0) return null;
  const lastIdx = bars.length - 1;
  const start = Math.max(0, Math.floor(logicalRange.from));
  const end = Math.min(lastIdx, Math.ceil(logicalRange.to));
  if (end < start) return null;

  let minLow = Infinity;
  let maxHigh = -Infinity;
  for (let i = start; i <= end; i += 1) {
    if (bars[i].low < minLow) minLow = bars[i].low;
    if (bars[i].high > maxHigh) maxHigh = bars[i].high;
  }
  if (!Number.isFinite(minLow) || !Number.isFinite(maxHigh)) return null;
  const span = Math.max(maxHigh - minLow, Math.abs(maxHigh) * 0.002, 1e-6);
  return { from: minLow - span * 0.12, to: maxHigh + span * 0.14 };
}

/** Formats the top-left vision identifier stamped on captured chart PNGs. */
export function formatSnapshotBadgeLabel(
  symbol: SymbolCode,
  timeframe: Timeframe,
  mode: Exclude<SnapshotMode, 'cached'>,
): string {
  const tag = mode === 'historical' ? 'Historical' : mode === 'auto-framed' ? 'Auto-framed' : 'MT5';
  return `Tavi · ${symbol} · ${timeframe} · ${tag}`;
}
