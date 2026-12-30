import { useEffect } from 'react';
import { agentClient } from '@/lib/bridge/agent-client';
import { registerChartSnapshotter, renderChartPng } from '@/lib/bridge/chart-snapshot-utils';
import { registerTradeChartSnapshotter, renderTradePlotPng } from '@/lib/bridge/trade-snapshot-utils';
import { useAgentStore } from '@/stores/agent-state';
import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';

/** Registers active-pane chart & trade-plot PNG snapshotters and warms the AI Coach snapshot cache on idle. */
export function useChartSnapshotRegistration(params: {
  chart: IChartApi | null;
  candleSeries: ISeriesApi<'Candlestick'> | null;
  symbol: SymbolCode;
  timeframe: Timeframe;
  hasBars: boolean;
  isActivePane: boolean;
}): void {
  const { chart, candleSeries, symbol, timeframe, hasBars, isActivePane } = params;

  useEffect(() => {
    if (!chart || !isActivePane) return;
    const unregister = registerChartSnapshotter((opts) => renderChartPng(chart, symbol, timeframe, { series: candleSeries, ...opts }));
    const unregisterTrade = registerTradeChartSnapshotter((trade) => renderTradePlotPng(chart, candleSeries, symbol, timeframe, trade));
    let warmTimer: number | null = null;
    let idleId: number | null = null;
    let pointerDown = false;
    const onDown = () => { pointerDown = true; };
    const onUp = () => { pointerDown = false; };
    window.addEventListener('pointerdown', onDown, { capture: true, passive: true });
    window.addEventListener('pointerup', onUp, { capture: true, passive: true });
    const runWarm = () => {
      warmTimer = null; idleId = null;
      if (pointerDown) { warmTimer = window.setTimeout(scheduleWarm, 1200); return; }
      renderChartPng(chart, symbol, timeframe, { series: candleSeries, allowReframe: false, allowFallback: false });
    };
    const scheduleWarm = () => {
      const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
      if (ric) idleId = ric(runWarm, { timeout: 3000 });
      else runWarm();
    };
    if (hasBars) warmTimer = window.setTimeout(scheduleWarm, 2200);
    return () => {
      window.removeEventListener('pointerdown', onDown, { capture: true });
      window.removeEventListener('pointerup', onUp, { capture: true });
      if (warmTimer !== null) window.clearTimeout(warmTimer);
      if (idleId !== null) (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(idleId);
      if (hasBars) {
        const snap = renderChartPng(chart, symbol, timeframe, { series: candleSeries, allowReframe: false, allowFallback: false });
        if (snap) void agentClient.submitSnapshot(snap).then((m) => { if (m) useAgentStore.getState().setLatestSnapshot(m); });
      }
      unregister();
      unregisterTrade();
    };
  }, [chart, candleSeries, symbol, timeframe, hasBars, isActivePane]);
}
