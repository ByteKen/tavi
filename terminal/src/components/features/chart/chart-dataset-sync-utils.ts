import { CandlestickSeries, LineSeries, LineStyle } from 'lightweight-charts';
import { CHART_THEME } from '@/constants/chart-theme';
import { publishSyncedCrosshair } from '@/lib/market/chart-crosshair-bus';
import { publishDataWindowCrosshair } from '@/lib/market/chart-data-window-bus';
import { barTimeMatchesTimeframe, upsertLiveBar } from '@/lib/market/market-series-utils';
import { isPriceRangePlausible } from '@/lib/persistence/chart-state-storage';
import { useIndicatorSettingsStore } from '@/stores/indicator-settings-state';
import {
  advanceFutureWhitespaceTail,
  captureChartViewport,
  computeAnchoredLogicalRange,
  createFutureWhitespaceSeries,
} from './chart-viewport-utils';
import { isVolumeRising, mt5VolumeBarColor } from './primitives/volume-label-primitive';
import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import type { DatasetUpdateMeta } from '@/lib/market/market-history-cache';
import type { Bar, Quote, SymbolCode } from '@/lib/market/market.types';
import type { HoveredBarSnapshot } from './chart-ohlc-header';
import type { TaviDrawingsPrimitive } from './primitives/drawings-primitive';
import type { VolumeLabelPrimitive } from './primitives/volume-label-primitive';

export interface PreReplaceViewport {
  firstBarTime: number;
  logical: { from: number; to: number } | null;
  barSpacing: number;
  rightOffset: number;
  centerTimeSec: number | null;
  visibleBarCount: number;
  priceRange: { from: number; to: number } | null;
}

export function createChartBaseSeries(chart: IChartApi, initPrec: number) {
  const candles = chart.addSeries(CandlestickSeries, {
    upColor: CHART_THEME.candleBull, downColor: CHART_THEME.candleBear,
    borderUpColor: CHART_THEME.candleBull, borderDownColor: CHART_THEME.candleBear,
    wickUpColor: CHART_THEME.candleBull, wickDownColor: CHART_THEME.candleBear,
    lastValueVisible: false, priceLineVisible: true,
    priceFormat: { type: 'price', precision: initPrec, minMove: Number((1 / Math.pow(10, initPrec)).toFixed(initPrec)) },
  });
  const ema = chart.addSeries(LineSeries, {
    color: CHART_THEME.ema21, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
  });
  const vwap = chart.addSeries(LineSeries, {
    color: CHART_THEME.vwap, lineWidth: 1, lineStyle: LineStyle.Dotted, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
  });
  const futureSeries = createFutureWhitespaceSeries(chart);
  return { candles, ema, vwap, futureSeries };
}

export function buildVolumeLookup(bars: readonly Bar[]): {
  map: Map<number, { vol: number; prev?: number }>;
  firstTime: number;
  last: Bar | undefined;
  prevVol: number | undefined;
} {
  const map = new Map<number, { vol: number; prev?: number }>();
  for (let i = 0; i < bars.length; i += 1) {
    map.set(bars[i].time, { vol: bars[i].volume, prev: i > 0 ? bars[i - 1].volume : undefined });
  }
  return { map, firstTime: bars[0]?.time ?? 0, last: bars[bars.length - 1], prevVol: bars[bars.length - 2]?.volume };
}

/** Binary search for an exact bar timestamp inside a sorted bar array. */
export function findExactBarIndex(bars: readonly Bar[], timeSec: number): number {
  if (bars.length === 0 || timeSec <= 0) return -1;
  let lo = 0;
  let hi = bars.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = bars[mid].time;
    if (t === timeSec) return mid;
    if (t < timeSec) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

export function capturePreReplaceState(
  chart: IChartApi, series: ISeriesApi<'Candlestick'>, paneHeight: number, firstBarTime: number, futureCount: number,
): PreReplaceViewport | null {
  try {
    const ts = chart.timeScale();
    const ps = chart.priceScale('right');
    const isFree = ps.options().autoScale === false;
    const snap = captureChartViewport(chart, series, paneHeight, isFree, futureCount);
    if (!snap) return null;
    const lr = ts.getVisibleLogicalRange();
    const logical = lr && Number.isFinite(lr.from) && Number.isFinite(lr.to) ? { from: lr.from, to: lr.to } : null;
    return {
      firstBarTime,
      logical,
      barSpacing: snap.barSpacing,
      rightOffset: snap.rightOffset,
      centerTimeSec: snap.timeRange ? (snap.timeRange.from + snap.timeRange.to) / 2 : null,
      visibleBarCount: logical ? Math.max(10, logical.to - logical.from) : 80,
      priceRange: isFree ? snap.priceRange ?? null : null,
    };
  } catch {
    return null;
  }
}

/** Preserves the live viewport across post-restore prepends and background history refreshes. */
export function restorePostReplaceViewport(
  chart: IChartApi, bars: Bar[], prev: PreReplaceViewport, futureCount: number, meta?: DatasetUpdateMeta,
): void {
  if (bars.length === 0) return;
  const ts = chart.timeScale();
  const ps = chart.priceScale('right');

  if (meta?.reason === 'prepend' && meta.addedCount > 0 && prev.logical) {
    ts.setVisibleLogicalRange({ from: prev.logical.from + meta.addedCount, to: prev.logical.to + meta.addedCount });
  } else if (prev.rightOffset >= -5) {
    ts.applyOptions({ barSpacing: prev.barSpacing });
    ts.scrollToPosition(prev.rightOffset - futureCount, false);
  } else {
    const exactShift = findExactBarIndex(bars, prev.firstBarTime);
    if (exactShift >= 0 && prev.logical) {
      ts.setVisibleLogicalRange({ from: prev.logical.from + exactShift, to: prev.logical.to + exactShift });
    } else if (prev.centerTimeSec !== null) {
      const anchored = computeAnchoredLogicalRange(bars, prev.centerTimeSec, prev.visibleBarCount);
      if (anchored) ts.setVisibleLogicalRange(anchored);
    }
  }

  if (prev.priceRange && isPriceRangePlausible(prev.priceRange, bars)) {
    ps.setAutoScale(false);
    ps.setVisibleRange(prev.priceRange);
  }
}

export interface LiveTickSeriesRefs {
  candleSeries: ISeriesApi<'Candlestick'>;
  primitive: TaviDrawingsPrimitive;
  volumeSeriesRef: React.RefObject<ISeriesApi<'Histogram'> | null>;
  volumeLabelRef: React.RefObject<VolumeLabelPrimitive | null>;
  futureSeriesRef: React.RefObject<ISeriesApi<'Line'> | null>;
  volumeByTimeRef: React.MutableRefObject<Map<number, { vol: number; prev?: number }>>;
  latestVolRef: React.MutableRefObject<{ vol: number | null; prev?: number }>;
  lastBarTimeRef: React.MutableRefObject<number>;
  lastFutureTimeRef: React.MutableRefObject<number>;
  hoveringRef: React.RefObject<boolean>;
  getDatasetBars?: () => Bar[];
}

function resolveLiveBarForTimeframe(quote: Quote, stepSec: number, lastBarTime: number, dsBars?: Bar[]): Bar | null {
  const b = quote.bar;
  if (b.time > 0 && barTimeMatchesTimeframe(b.time, stepSec, lastBarTime, quote.timestampMs)) return b;
  // Synthesize live bid update for secondary split-chart panes whose TF differs from MT5's active TF
  if (!dsBars || dsBars.length === 0 || !Number.isFinite(quote.bid) || quote.bid <= 0) return null;
  const last = dsBars[dsBars.length - 1];
  const tickSec = quote.timestampMs > 0 ? Math.floor(quote.timestampMs / 1000) : last.time;
  const slotTime = stepSec <= 86_400 ? Math.floor(tickSec / stepSec) * stepSec : last.time;
  const next: Bar = slotTime > last.time && stepSec <= 86_400
    ? { time: slotTime, open: quote.bid, high: quote.bid, low: quote.bid, close: quote.bid, volume: 1 }
    : { ...last, high: Math.max(last.high, quote.bid), low: Math.min(last.low, quote.bid), close: quote.bid };
  upsertLiveBar(dsBars, next);
  return next;
}

/** Applies a single incoming live quote bar onto the active chart series in-place. */
export function applyLiveTickToSeries(
  quote: Quote, stepSec: number, fCount: number, refs: LiveTickSeriesRefs, onHasBars: () => void,
): void {
  if (refs.lastBarTimeRef.current <= 0) return;
  const b = resolveLiveBarForTimeframe(quote, stepSec, refs.lastBarTimeRef.current, refs.getDatasetBars?.());
  if (!b) return;
  const isNewBar = b.time > refs.lastBarTimeRef.current;
  const prevVol = isNewBar ? refs.volumeByTimeRef.current.get(refs.lastBarTimeRef.current)?.vol : refs.volumeByTimeRef.current.get(b.time)?.prev;
  refs.lastBarTimeRef.current = b.time;
  refs.volumeByTimeRef.current.set(b.time, { vol: b.volume, prev: prevVol });
  refs.latestVolRef.current = { vol: b.volume, prev: prevVol };
  refs.candleSeries.update({ time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close });
  if (isNewBar) {
    refs.lastFutureTimeRef.current = advanceFutureWhitespaceTail(refs.futureSeriesRef.current, b.time, refs.lastFutureTimeRef.current, stepSec, fCount);
  }
  const vc = useIndicatorSettingsStore.getState().volume;
  refs.volumeSeriesRef.current?.update({ time: b.time as UTCTimestamp, value: b.volume, color: mt5VolumeBarColor(b.volume, prevVol, vc.upColor, vc.downColor) });
  if (!refs.hoveringRef.current) refs.volumeLabelRef.current?.setReadout(b.volume, isVolumeRising(b.volume, prevVol));
  refs.primitive.requestRedraw();
  onHasBars();
}

export interface CrosshairHoverRefs {
  paneId: string;
  getSymbol: () => SymbolCode;
  getSyncCrosshair: () => boolean;
  isApplyingRemoteRef: React.RefObject<boolean>;
  pointerInsideRef: React.RefObject<boolean>;
  isActivePaneRef: React.RefObject<boolean>;
  chart: IChartApi;
  candles: ISeriesApi<'Candlestick'>;
  primitive: TaviDrawingsPrimitive;
  volumeByTimeRef: React.RefObject<Map<number, { vol: number; prev?: number }>>;
  latestVolRef: React.RefObject<{ vol: number | null; prev?: number }>;
  volumeLabelRef: React.RefObject<VolumeLabelPrimitive | null>;
  hoveringRef: React.MutableRefObject<boolean>;
  onHover: React.MutableRefObject<(snap: HoveredBarSnapshot | null) => void>;
}

/** Wires crosshair movement to volume readout, OHLC header hover, Data Window, and synced split panes. */
export function bindChartCrosshairHover(r: CrosshairHoverRefs): void {
  const restoreLatestVol = () => {
    r.hoveringRef.current = false;
    const lv = r.latestVolRef.current;
    r.volumeLabelRef.current?.setReadout(lv.vol, lv.vol !== null ? isVolumeRising(lv.vol, lv.prev) : true);
  };
  r.chart.subscribeCrosshairMove((param) => {
    const onMainPane = param.point !== undefined && (param.paneIndex === undefined || param.paneIndex === 0);
    r.primitive.updateCrosshairY(onMainPane ? param.point!.y : null);
    const isUserPointer = Boolean(param.sourceEvent) && r.pointerInsideRef.current && !r.isApplyingRemoteRef.current;
    if (!param.time || !param.seriesData) {
      restoreLatestVol();
      r.onHover.current(null);
      if (r.isActivePaneRef.current) publishDataWindowCrosshair(null);
      if (isUserPointer && r.getSyncCrosshair()) {
        publishSyncedCrosshair({ sourcePaneId: r.paneId, symbol: r.getSymbol(), timeSec: null, price: null });
      }
      return;
    }
    const timeSec = Number(param.time);
    const vEntry = r.volumeByTimeRef.current.get(timeSec);
    if (vEntry) { r.hoveringRef.current = true; r.volumeLabelRef.current?.setReadout(vEntry.vol, isVolumeRising(vEntry.vol, vEntry.prev)); }
    else restoreLatestVol();
    const data = param.seriesData.get(r.candles) as { open: number; high: number; low: number; close: number } | undefined;
    const snap = data ? { open: data.open, high: data.high, low: data.low, close: data.close, volume: vEntry?.vol ?? 0 } : null;
    r.onHover.current(snap);
    if (r.isActivePaneRef.current) publishDataWindowCrosshair(snap ? { time: timeSec, ...snap } : null);
    // Only broadcast genuine human pointer events (`param.sourceEvent`) so live-tick `_internal_updateCrosshair` never echoes back
    if (isUserPointer && r.getSyncCrosshair()) {
      const hoverPrice = onMainPane && param.point ? Number(r.candles.coordinateToPrice(param.point.y) ?? data?.close ?? NaN) : (data?.close ?? NaN);
      publishSyncedCrosshair({
        sourcePaneId: r.paneId,
        symbol: r.getSymbol(),
        timeSec: data ? timeSec : null,
        price: data && Number.isFinite(hoverPrice) ? hoverPrice : null,
      });
    }
  });
}
