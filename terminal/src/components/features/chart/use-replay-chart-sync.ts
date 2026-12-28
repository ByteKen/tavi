import { useEffect, useRef } from 'react';
import { getSymbolSpec } from '@/constants/symbols';
import { getMarketDataset, loadMoreMarketHistory, subscribeMarketDataset } from '@/hooks/use-market-stream';
import { getVisibleReplayBars } from '@/lib/backtest/replay-timeframe-utils';
import { futureBarCount } from '@/lib/market/chart-time-utils';
import { timeframeSeconds } from '@/lib/market/market-series-utils';
import { useIndicatorSettingsStore } from '@/stores/indicator-settings-state';
import { getEffectiveChartBars, useReplayStore } from '@/stores/replay-state';
import { setFutureWhitespaceTail } from './chart-viewport-utils';
import { buildVolumeSeriesPoints, isVolumeRising, mt5VolumeBarColor } from './primitives/volume-label-primitive';
import { computeReplayViewportRange } from './replay-viewport-utils';
import type { RefObject } from 'react';
import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import type { Bar, SymbolCode, Timeframe } from '@/lib/market/market.types';
import type { TaviDrawingsPrimitive } from './primitives/drawings-primitive';
import type { VolumeLabelPrimitive } from './primitives/volume-label-primitive';
import type { LogicalRange, ReplayViewportMode } from './replay-viewport-utils';

interface UseReplayChartSyncParams {
  chart: IChartApi | null;
  candleSeries: ISeriesApi<'Candlestick'> | null;
  primitive: TaviDrawingsPrimitive | null;
  volumeSeriesRef: RefObject<ISeriesApi<'Histogram'> | null>;
  volumeLabelRef: RefObject<VolumeLabelPrimitive | null>;
  futureSeriesRef: RefObject<ISeriesApi<'Line'> | null>;
  volumeByTimeRef: RefObject<Map<number, { vol: number; prev?: number }>>;
  latestVolRef: RefObject<{ vol: number | null; prev?: number }>;
  lastBarTimeRef: RefObject<number>;
  lastFutureTimeRef: RefObject<number>;
  hoveringRef: RefObject<boolean>;
  symbol: SymbolCode;
  timeframe: Timeframe;
  setHasBars: (v: boolean) => void;
}

const MAX_BACKFILL_PAGES = 4;

function replaySig(): string {
  const st = useReplayStore.getState();
  return `${st.status}:${st.timeframe}:${st.cursorIndex}:${st.formingBar?.close ?? 'f'}:${st.sourceBars.length}`;
}

/** Syncs Bar Replay state onto the chart while preserving sessions seamlessly across timeframe switches. */
export function useReplayChartSync(params: UseReplayChartSyncParams): void {
  const { chart, candleSeries, primitive, symbol, timeframe, setHasBars } = params;
  const pRef = useRef(params);
  pRef.current = params;
  const prevSymTfRef = useRef(`${symbol}:${timeframe}`);

  useEffect(() => {
    const key = `${symbol}:${timeframe}`;
    if (prevSymTfRef.current === key) return;
    prevSymTfRef.current = key;
    const st = useReplayStore.getState();
    if (st.status === 'idle') return;
    if (st.symbol !== symbol) { st.exitReplay(); return; }
    if (st.timeframe === timeframe) return;
    if (st.switchTimeframe(timeframe, getMarketDataset(symbol, timeframe).bars) !== 'pending') return;

    let cancelled = false;
    let backfilling = false;
    let pages = 0;

    const tryComplete = () => {
      if (cancelled) return;
      const cur = useReplayStore.getState();
      if (cur.status !== 'active' || cur.symbol !== symbol || cur.timeframe === timeframe) return;
      const bars = getMarketDataset(symbol, timeframe).bars;
      if (cur.switchTimeframe(timeframe, bars) === 'switched') return;
      if (bars.length < 2 || backfilling) return;
      if (pages >= MAX_BACKFILL_PAGES) {
        cur.setReplayNotice(`${timeframe} history does not reach back to the replay cut. Switch back to ${cur.timeframe} or pick a later bar.`);
        return;
      }
      backfilling = true;
      pages += 1;
      void loadMoreMarketHistory(symbol, timeframe).then((added) => {
        backfilling = false;
        if (cancelled) return;
        const latest = useReplayStore.getState();
        if (latest.status !== 'active' || latest.symbol !== symbol || latest.timeframe === timeframe) return;
        if (latest.switchTimeframe(timeframe, getMarketDataset(symbol, timeframe).bars) === 'switched') return;
        if (added > 0 && pages < MAX_BACKFILL_PAGES) tryComplete();
        else latest.setReplayNotice(`${timeframe} history does not reach back to the replay cut. Switch back to ${latest.timeframe} or pick a later bar.`);
      });
    };

    const unsubDs = subscribeMarketDataset(symbol, timeframe, tryComplete);
    tryComplete();
    return () => { cancelled = true; unsubDs(); };
  }, [symbol, timeframe]);

  useEffect(() => {
    if (!chart || !candleSeries || !primitive) return;
    const stepSec = timeframeSeconds(timeframe);
    const fCount = futureBarCount(timeframe);
    const ts = chart.timeScale();
    const ps = chart.priceScale('right');

    let disposed = false;
    let syncingViewport = false;
    let syncEpoch = 0;
    let knownSig = replaySig();
    let stableLogical: LogicalRange | null = null;
    let stablePrice: { from: number; to: number } | null = null;

    const captureCurrentViewport = () => {
      try {
        const lr = ts.getVisibleLogicalRange();
        if (lr && Number.isFinite(lr.from) && Number.isFinite(lr.to)) stableLogical = { from: lr.from, to: lr.to };
        stablePrice = ps.options().autoScale === false ? ps.getVisibleRange() : null;
      } catch { /* Chart not ready */ }
    };
    captureCurrentViewport();

    const onLogicalChange = (range: { from: number; to: number } | null) => {
      if (syncingViewport || replaySig() !== knownSig || !range) return;
      if (Number.isFinite(range.from) && Number.isFinite(range.to)) stableLogical = { from: range.from, to: range.to };
      try { stablePrice = ps.options().autoScale === false ? ps.getVisibleRange() : null; } catch { /* disposed */ }
    };
    ts.subscribeVisibleLogicalRangeChange(onLogicalChange);

    const scheduleViewportLock = (mode: ReplayViewportMode, cursorIndex: number, prevCursorIndex: number) => {
      const target = computeReplayViewportRange({ mode, cursorIndex, prevCursorIndex, prevRange: stableLogical });
      const prevPrice = stablePrice;
      const epoch = ++syncEpoch;
      syncingViewport = true;
      queueMicrotask(() => {
        if (disposed || epoch !== syncEpoch) return;
        try {
          ts.setVisibleLogicalRange(target);
          if (prevPrice && ps.options().autoScale === false) ps.setVisibleRange(prevPrice);
        } catch { /* disposed */ }
        stableLogical = target;
        knownSig = replaySig();
        syncingViewport = false;
        requestAnimationFrame(() => { if (!disposed) primitive.requestRedraw(); });
      });
    };

    const paintFullBars = (
      bars: Bar[], withFutureTail: boolean, mode: ReplayViewportMode, cursorIndex: number, prevCursorIndex: number,
    ) => {
      const p = pRef.current;
      const map = new Map<number, { vol: number; prev?: number }>();
      bars.forEach((b, i) => map.set(b.time, { vol: b.volume, prev: i > 0 ? bars[i - 1].volume : undefined }));
      p.volumeByTimeRef.current = map;
      const last = bars[bars.length - 1];
      const prevVol = bars[bars.length - 2]?.volume;
      p.latestVolRef.current = { vol: last ? last.volume : null, prev: prevVol };
      p.lastBarTimeRef.current = last?.time ?? 0;

      candleSeries.setData(bars.map((b) => ({ time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close })));
      p.lastFutureTimeRef.current = withFutureTail
        ? setFutureWhitespaceTail(p.futureSeriesRef.current, last?.time ?? 0, stepSec, fCount)
        : setFutureWhitespaceTail(p.futureSeriesRef.current, 0, stepSec, 0);

      const vc = useIndicatorSettingsStore.getState().volume;
      p.volumeSeriesRef.current?.setData(
        buildVolumeSeriesPoints(bars, vc.upColor, vc.downColor).map((pt) => ({ ...pt, time: pt.time as UTCTimestamp })),
      );
      p.volumeLabelRef.current?.setReadout(last ? last.volume : null, last ? isVolumeRising(last.volume, prevVol) : true);
      primitive.updateState({
        spec: getSymbolSpec(symbol), stepSec,
        getBars: () => getEffectiveChartBars(symbol, timeframe, getMarketDataset(symbol, timeframe).bars),
      });
      setHasBars(bars.length > 0);
      if (bars.length > 0) scheduleViewportLock(mode, cursorIndex, prevCursorIndex);
      else knownSig = replaySig();
    };

    // If a timeframe switch completed synchronously in Effect #1 before subscribe attached, sync viewport & whitespace now.
    const cur = useReplayStore.getState();
    if (cur.status === 'active' && cur.symbol === symbol && cur.timeframe === timeframe && cur.sourceBars.length > 0) {
      paintFullBars(getVisibleReplayBars(cur.sourceBars, cur.cursorIndex, cur.formingBar), false, 'launch', cur.cursorIndex, cur.cursorIndex);
    }

    const unsub = useReplayStore.subscribe((st, prev) => {
      const sameCtx = st.symbol === symbol && st.timeframe === timeframe;
      const p = pRef.current;

      if (st.status === 'active' && sameCtx && st.sourceBars.length > 0) {
        const isAdvanceStep =
          prev.status === 'active' && prev.timeframe === timeframe && st.lastAction === 'step-forward' && st.sourceBars === prev.sourceBars &&
          ((st.cursorIndex === prev.cursorIndex + 1 && !st.formingBar) ||
            (st.cursorIndex === prev.cursorIndex && prev.formingBar !== null && st.formingBar === null));

        if (isAdvanceStep) {
          const b = st.sourceBars[st.cursorIndex];
          const prevVol = st.sourceBars[st.cursorIndex - 1]?.volume;
          p.lastBarTimeRef.current = b.time;
          p.volumeByTimeRef.current.set(b.time, { vol: b.volume, prev: prevVol });
          p.latestVolRef.current = { vol: b.volume, prev: prevVol };
          candleSeries.update({ time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close });
          const vc = useIndicatorSettingsStore.getState().volume;
          p.volumeSeriesRef.current?.update({ time: b.time as UTCTimestamp, value: b.volume, color: mt5VolumeBarColor(b.volume, prevVol, vc.upColor, vc.downColor) });
          if (!p.hoveringRef.current) p.volumeLabelRef.current?.setReadout(b.volume, isVolumeRising(b.volume, prevVol));
          scheduleViewportLock('step-forward', st.cursorIndex, prev.cursorIndex);
          return;
        }

        if (st.cursorIndex !== prev.cursorIndex || st.status !== prev.status || st.sourceBars !== prev.sourceBars || st.formingBar !== prev.formingBar || st.timeframe !== prev.timeframe) {
          const mode: ReplayViewportMode =
            prev.status === 'picking' && st.lastAction === 'init' ? 'pick-cut'
              : prev.status === 'picking' ? 'restore-full'
                : st.lastAction === 'init' || st.sourceBars !== prev.sourceBars || st.timeframe !== prev.timeframe ? 'launch' : 'seek';
          paintFullBars(getVisibleReplayBars(st.sourceBars, st.cursorIndex, st.formingBar), false, mode, st.cursorIndex, prev.cursorIndex);
        }
      } else if (prev.status === 'active' && st.status === 'picking' && sameCtx && st.sourceBars.length > 0) {
        paintFullBars(st.sourceBars, false, 'restore-full', st.cursorIndex, prev.cursorIndex);
      } else if ((prev.status === 'active' || prev.status === 'picking') && st.status === 'idle') {
        const liveBars = getMarketDataset(symbol, timeframe).bars;
        paintFullBars(liveBars, true, 'restore-full', Math.max(0, liveBars.length - 1), prev.cursorIndex);
      } else {
        knownSig = replaySig();
      }
    });

    return () => {
      disposed = true;
      unsub();
      try { ts.unsubscribeVisibleLogicalRangeChange(onLogicalChange); } catch { /* disposed */ }
    };
  }, [chart, candleSeries, primitive, symbol, timeframe, setHasBars]);
}
