import { useEffect, useRef, useState } from 'react';
import { createChart } from 'lightweight-charts';
import { buildChartOptions, buildTimeFormatOptions, CHART_THEME } from '@/constants/chart-theme';
import { getSymbolSpec } from '@/constants/symbols';
import { getMarketDataset, subscribeMarketDataset } from '@/hooks/use-market-stream';
import { futureBarCount, getBrokerOffsetSec, subscribeBrokerOffset } from '@/lib/market/chart-time-utils';
import { publishSyncedCrosshair, subscribePaneCrosshairSync } from '@/lib/market/chart-crosshair-bus';
import { isVisibleOnTimeframe } from '@/lib/market/indicator-settings-utils';
import { timeframeSeconds } from '@/lib/market/market-series-utils';
import { tickBus } from '@/lib/market/tick-bus';
import { loadChartViewport } from '@/lib/persistence/chart-state-storage';
import { resolveTimezoneOffsetMin, useChartAppearanceStore } from '@/stores/chart-appearance-state';
import { useIndicatorSettingsStore } from '@/stores/indicator-settings-state';
import { getEffectiveChartBars, useReplayStore } from '@/stores/replay-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import {
  applyLiveTickToSeries, bindChartCrosshairHover, buildVolumeLookup,
  capturePreReplaceState, createChartBaseSeries, restorePostReplaceViewport,
} from './chart-dataset-sync-utils';
import { restoreChartViewport, saveAndCaptureHandoff, setFutureWhitespaceTail } from './chart-viewport-utils';
import { TaviDrawingsPrimitive } from './primitives/drawings-primitive';
import { attachVolumeSubPane, buildVolumeSeriesPoints, isVolumeRising, VolumeLabelPrimitive } from './primitives/volume-label-primitive';
import { useBuiltinIndicatorSync } from './use-builtin-indicator-sync';
import { useReplayChartSync } from './use-replay-chart-sync';
import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import type { DatasetUpdateMeta } from '@/lib/market/market-history-cache';
import type { MarketDataset } from '@/lib/market/market-series-utils';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';
import type { HoveredBarSnapshot } from './chart-ohlc-header';
import type { TimeframeViewportHandoff } from './chart-viewport-utils';

interface UseChartEngineParams {
  containerRef: React.RefObject<HTMLDivElement | null>;
  symbol: SymbolCode; timeframe: Timeframe; precision: number;
  showEma: boolean; showVwap: boolean; showVolume: boolean;
  onHover: React.MutableRefObject<(snap: HoveredBarSnapshot | null) => void>;
  paneId?: string; isActivePane?: boolean; syncCrosshair?: boolean;
}

export interface ChartEngineHandles {
  chart: IChartApi | null; candleSeries: ISeriesApi<'Candlestick'> | null;
  primitive: TaviDrawingsPrimitive | null; hasBars: boolean;
  viewportRestoredRef: React.MutableRefObject<string | null>;
}

export function useChartEngine({
  containerRef, symbol, timeframe, precision, showEma, showVwap, showVolume, onHover,
  paneId = 'pane-0', isActivePane = true, syncCrosshair = false,
}: UseChartEngineParams): ChartEngineHandles {
  const [handles, setHandles] = useState<Omit<ChartEngineHandles, 'hasBars' | 'viewportRestoredRef'>>({
    chart: null, candleSeries: null, primitive: null,
  });
  const [hasBars, setHasBars] = useState(false);
  const activeChartRef = useRef<IChartApi | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const volumeLabelRef = useRef<VolumeLabelPrimitive | null>(null);
  const emaSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const futureSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const volumeByTimeRef = useRef<Map<number, { vol: number; prev?: number }>>(new Map());
  const latestVolRef = useRef<{ vol: number | null; prev?: number }>({ vol: null });
  const firstBarTimeRef = useRef<number>(0); const lastBarTimeRef = useRef<number>(0); const lastFutureTimeRef = useRef<number>(0);
  const hoveringRef = useRef(false); const handoffRef = useRef<TimeframeViewportHandoff | null>(null);
  const viewportRestoredRef = useRef<string | null>(null);
  const isApplyingRemoteRef = useRef(false); const pointerInsideRef = useRef(false);
  const isActivePaneRef = useRef(isActivePane); const syncCrosshairRef = useRef(syncCrosshair);
  isActivePaneRef.current = isActivePane; syncCrosshairRef.current = syncCrosshair;
  const activeKeyRef = useRef<{ symbol: SymbolCode; timeframe: Timeframe }>({ symbol, timeframe });
  activeKeyRef.current = { symbol, timeframe };

  const getTimeCtx = () => ({
    brokerOffsetSec: getBrokerOffsetSec(),
    isDailyOrHigher: timeframeSeconds(activeKeyRef.current.timeframe) >= 86_400,
    tzOverride: resolveTimezoneOffsetMin(useChartAppearanceStore.getState().appearance.timezone),
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const activeKey = activeKeyRef.current;
    const chart = createChart(el, buildChartOptions(el.clientWidth, el.clientHeight, getTimeCtx));
    activeChartRef.current = chart;
    const { candles, ema, vwap, futureSeries } = createChartBaseSeries(chart, getSymbolSpec(activeKey.symbol).precision);

    const getBars = () => getEffectiveChartBars(activeKeyRef.current.symbol, activeKeyRef.current.timeframe, getMarketDataset(activeKeyRef.current.symbol, activeKeyRef.current.timeframe).bars);
    const primitive = new TaviDrawingsPrimitive({
      drawings: [], draft: null, visible: true, selectedId: null, hoveredId: null,
      snapHint: null, ghostOrders: [], spec: getSymbolSpec(activeKey.symbol),
      stepSec: timeframeSeconds(activeKey.timeframe), getBars,
    });
    candles.attachPrimitive(primitive);
    bindChartCrosshairHover({
      paneId, getSymbol: () => activeKeyRef.current.symbol, getSyncCrosshair: () => syncCrosshairRef.current,
      isApplyingRemoteRef, pointerInsideRef, isActivePaneRef, chart, candles, primitive, volumeByTimeRef, latestVolRef, volumeLabelRef, hoveringRef, onHover,
    });
    const onPtrEnter = () => { pointerInsideRef.current = true; };
    const onPtrLeave = () => { pointerInsideRef.current = false; if (syncCrosshairRef.current) publishSyncedCrosshair({ sourcePaneId: paneId, symbol: activeKeyRef.current.symbol, timeSec: null, price: null }); };
    el.addEventListener('pointerenter', onPtrEnter); el.addEventListener('pointerleave', onPtrLeave);

    const unsubOffset = subscribeBrokerOffset(() => chart.applyOptions(buildTimeFormatOptions(getTimeCtx)));
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) chart.applyOptions({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
    });
    observer.observe(el);
    emaSeriesRef.current = ema; vwapSeriesRef.current = vwap; futureSeriesRef.current = futureSeries;
    setHandles({ chart, candleSeries: candles, primitive });
    return () => {
      activeChartRef.current = null; pointerInsideRef.current = false;
      el.removeEventListener('pointerenter', onPtrEnter); el.removeEventListener('pointerleave', onPtrLeave);
      unsubOffset(); observer.disconnect(); candles.detachPrimitive(primitive); chart.remove();
      volumeSeriesRef.current = null; volumeLabelRef.current = null;
      emaSeriesRef.current = null; vwapSeriesRef.current = null; futureSeriesRef.current = null;
      firstBarTimeRef.current = 0; lastBarTimeRef.current = 0; lastFutureTimeRef.current = 0;
      setHandles({ chart: null, candleSeries: null, primitive: null });
    };
  }, [containerRef, onHover]);

  useEffect(() => {
    if (!handles.chart || handles.chart !== activeChartRef.current) return;
    handles.candleSeries?.applyOptions({ priceFormat: { type: 'price', precision, minMove: Number((1 / Math.pow(10, precision)).toFixed(precision)) } });
  }, [handles.chart, handles.candleSeries, precision]);

  const volumePaneActive = useIndicatorSettingsStore((s) => showVolume && isVisibleOnTimeframe(s.volume.visibility, timeframe));

  useEffect(() => {
    const { chart } = handles;
    if (!chart) return;
    if (!volumePaneActive) { chart.priceScale('right').applyOptions({ scaleMargins: { top: 0.14, bottom: 0.12 } }); return; }
    const ds = getMarketDataset(activeKeyRef.current.symbol, activeKeyRef.current.timeframe);
    const v = useIndicatorSettingsStore.getState().volume;
    const sub = attachVolumeSubPane(chart, CHART_THEME.axisBorder, ds.bars, {
      upColor: v.upColor, downColor: v.downColor, visible: !v.hidden, lastValueVisible: !v.hidden && v.priceScaleLabel, showValue: v.statusLineValue,
    });
    volumeSeriesRef.current = sub.series; volumeLabelRef.current = sub.label;
    return () => { sub.dispose(); volumeSeriesRef.current = null; volumeLabelRef.current = null; };
  }, [handles, volumePaneActive]);

  useEffect(() => {
    const { chart, candleSeries, primitive } = handles;
    if (!chart || chart !== activeChartRef.current || !candleSeries || !primitive || !emaSeriesRef.current || !vwapSeriesRef.current) return;

    const stepSec = timeframeSeconds(timeframe);
    const fCount = futureBarCount(timeframe);
    const key = `${symbol}:${timeframe}`;
    const pendingHandoff = handoffRef.current?.symbol === symbol ? handoffRef.current : null;
    handoffRef.current = null;
    viewportRestoredRef.current = null;
    chart.applyOptions(buildTimeFormatOptions(getTimeCtx));
    if (!pendingHandoff?.priceRange || useWorkspaceStore.getState().chartPanMode !== 'free') {
      chart.priceScale('right').setAutoScale(true);
    }
    let disposed = false; let viewportRestored = false; let restorePainted = false;
    let paintRafId: number | null = null; let cancelRestore: (() => void) | null = null;
    const readPaneH = () => chart.panes()[0]?.getHeight() ?? Math.max(40, (containerRef.current?.clientHeight ?? 400) - 26);

    // Clear auxiliary series before loading the next timeframe so prior-TF timestamps never pollute TimeScale during restore
    emaSeriesRef.current.setData([]); vwapSeriesRef.current.setData([]);
    volumeSeriesRef.current?.setData([]); futureSeriesRef.current?.setData([]);

    const applyDataset = (ds: MarketDataset, meta?: DatasetUpdateMeta) => {
      const prevReplace = viewportRestored && restorePainted && ds.bars.length > 0
        ? capturePreReplaceState(chart, candleSeries, readPaneH(), firstBarTimeRef.current, fCount)
        : null;
      const prevLastTime = lastBarTimeRef.current;
      const isPrepend = meta?.reason === 'prepend' && meta.addedCount > 0 && viewportRestored;

      const { map, firstTime, last, prevVol } = buildVolumeLookup(ds.bars);
      volumeByTimeRef.current = map;
      latestVolRef.current = { vol: last ? last.volume : null, prev: prevVol };
      firstBarTimeRef.current = firstTime;
      lastBarTimeRef.current = last?.time ?? 0;

      candleSeries.setData(ds.bars.map((b) => ({ time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close })));
      if (!isPrepend || (last?.time ?? 0) !== prevLastTime) {
        lastFutureTimeRef.current = setFutureWhitespaceTail(futureSeriesRef.current, last?.time ?? 0, stepSec, fCount);
      }
      const vc = useIndicatorSettingsStore.getState().volume;
      volumeSeriesRef.current?.setData(buildVolumeSeriesPoints(ds.bars, vc.upColor, vc.downColor).map((p) => ({ ...p, time: p.time as UTCTimestamp })));
      volumeLabelRef.current?.setReadout(last ? last.volume : null, last ? isVolumeRising(last.volume, prevVol) : true);
      primitive.updateState({ spec: getSymbolSpec(symbol), stepSec, getBars: () => getEffectiveChartBars(symbol, timeframe, getMarketDataset(symbol, timeframe).bars) });
      setHasBars(ds.bars.length > 0);
      if (ds.bars.length > 0) {
        if (!viewportRestored || !restorePainted) {
          viewportRestored = true; restorePainted = false; cancelRestore?.();
          if (paintRafId !== null) cancelAnimationFrame(paintRafId);
          cancelRestore = restoreChartViewport(chart, candleSeries, readPaneH(), ds.bars, useWorkspaceStore.getState().chartPanMode, loadChartViewport(symbol, timeframe), fCount, pendingHandoff);
          viewportRestoredRef.current = key;
          paintRafId = requestAnimationFrame(() => { paintRafId = null; if (!disposed) { restorePainted = true; primitive.requestRedraw(); } });
        } else {
          if (prevReplace) restorePostReplaceViewport(chart, ds.bars, prevReplace, fCount, meta);
          requestAnimationFrame(() => { if (!disposed) primitive.requestRedraw(); });
        }
      }
    };

    applyDataset({ ...getMarketDataset(symbol, timeframe), bars: getEffectiveChartBars(symbol, timeframe, getMarketDataset(symbol, timeframe).bars) });
    const unsubDs = subscribeMarketDataset(symbol, timeframe, (ds, meta) => { if (useReplayStore.getState().status !== 'active') applyDataset(ds, meta); });

    const tickRefs = {
      candleSeries, primitive, volumeSeriesRef, volumeLabelRef, futureSeriesRef, volumeByTimeRef, latestVolRef,
      lastBarTimeRef, lastFutureTimeRef, hoveringRef, getDatasetBars: () => getMarketDataset(symbol, timeframe).bars,
    };
    const unsubTick = tickBus.subscribe(symbol, (quote) => {
      if (useReplayStore.getState().status !== 'active') {
        applyLiveTickToSeries(quote, stepSec, fCount, tickRefs, () => setHasBars((prev) => (prev ? prev : true)));
      }
    });

    return () => {
      disposed = true;
      if (paintRafId !== null) cancelAnimationFrame(paintRafId);
      if (useReplayStore.getState().status === 'idle') {
        if (viewportRestored && restorePainted && lastBarTimeRef.current > 0) {
          handoffRef.current = saveAndCaptureHandoff(chart, candleSeries, readPaneH(), symbol, timeframe, useWorkspaceStore.getState().chartPanMode, fCount);
        } else if (pendingHandoff) handoffRef.current = pendingHandoff;
      }
      viewportRestoredRef.current = null; cancelRestore?.(); unsubDs(); unsubTick();
    };
  }, [handles, symbol, timeframe]);

  useEffect(() => {
    if (!handles.chart || !handles.candleSeries || !syncCrosshair) return;
    return subscribePaneCrosshairSync({
      paneId, chart: handles.chart, candleSeries: handles.candleSeries, isApplyingRemoteRef, pointerInsideRef,
      getTargetContext: () => {
        const { symbol: s, timeframe: tf } = activeKeyRef.current;
        return { symbol: s, stepSec: timeframeSeconds(tf), bars: getEffectiveChartBars(s, tf, getMarketDataset(s, tf).bars) };
      },
    });
  }, [handles, paneId, syncCrosshair]);

  useReplayChartSync({
    chart: handles.chart, candleSeries: handles.candleSeries, primitive: handles.primitive,
    volumeSeriesRef, volumeLabelRef, futureSeriesRef, volumeByTimeRef, latestVolRef,
    lastBarTimeRef, lastFutureTimeRef, hoveringRef, symbol, timeframe, setHasBars,
  });

  useBuiltinIndicatorSync({
    emaSeries: emaSeriesRef.current, vwapSeries: vwapSeriesRef.current,
    volumeSeriesRef, volumeLabelRef, volumePaneActive, symbol, timeframe, precision, showEma, showVwap,
  });

  return { ...handles, hasBars, viewportRestoredRef };
}
