import { broadcastWindowSync } from './window-sync-bus';
import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import type { Bar, SymbolCode } from './market.types';

export interface SyncedCrosshairEvent {
  sourcePaneId: string;
  symbol: SymbolCode;
  timeSec: number | null;
  price: number | null;
}

type Listener = (event: SyncedCrosshairEvent) => void;
const listeners = new Set<Listener>();

/** Synchronous 120 FPS crosshair bus across split panes & pop-out windows (zero React re-renders). */
export function publishSyncedCrosshair(event: SyncedCrosshairEvent, fromRemote = false): void {
  for (const fn of listeners) fn(event);
  if (!fromRemote) {
    broadcastWindowSync({
      kind: 'crosshair',
      paneId: event.sourcePaneId,
      symbol: event.symbol,
      timeSec: event.timeSec,
      price: event.price,
    });
  }
}

export function subscribeSyncedCrosshair(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * Finds the latest bar whose open timestamp is `<= timeSec` (maps LTF <-> HTF cleanly).
 * When `stepSec` is provided, timestamps beyond the last bar's closing window (`last.time + stepSec`)
 * return `null` so hovering future whitespace doesn't snap remote panes to the live bar.
 */
export function findNearestBarAtOrBefore(bars: readonly Bar[], timeSec: number, stepSec?: number): Bar | null {
  if (bars.length === 0 || !Number.isFinite(timeSec)) return null;
  if (timeSec < bars[0].time) return null;
  const last = bars[bars.length - 1];
  if (stepSec && stepSec > 0 && timeSec >= last.time + stepSec) return null;
  let lo = 0;
  let hi = bars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (bars[mid].time <= timeSec) lo = mid;
    else hi = mid - 1;
  }
  return bars[lo] ?? null;
}

/** Binds a split/pop-out chart pane to mirror remote crosshair timestamps without feedback or tick-echo loops. */
export function subscribePaneCrosshairSync(params: {
  paneId: string;
  chart: IChartApi;
  candleSeries: ISeriesApi<'Candlestick'>;
  isApplyingRemoteRef: React.MutableRefObject<boolean>;
  pointerInsideRef: React.RefObject<boolean>;
  getTargetContext: () => { symbol: SymbolCode; stepSec: number; bars: readonly Bar[] };
}): () => void {
  return subscribeSyncedCrosshair((ev) => {
    if (ev.sourcePaneId === params.paneId) return;
    // Never hijack or snap the pane the user's physical mouse pointer is currently inside
    if (params.pointerInsideRef.current) return;
    params.isApplyingRemoteRef.current = true;
    try {
      if (ev.timeSec === null) { params.chart.clearCrosshairPosition(); return; }
      const { symbol, stepSec, bars } = params.getTargetContext();
      const match = findNearestBarAtOrBefore(bars, ev.timeSec, stepSec);
      if (!match) { params.chart.clearCrosshairPosition(); return; }
      const coord = params.chart.timeScale().timeToCoordinate(match.time as UTCTimestamp);
      if (coord === null) { params.chart.clearCrosshairPosition(); return; }
      const price = ev.symbol === symbol && ev.price !== null && Number.isFinite(ev.price) ? ev.price : match.close;
      params.chart.setCrosshairPosition(price, match.time as UTCTimestamp, params.candleSeries);
    } catch { /* disposed */ } finally {
      params.isApplyingRemoteRef.current = false;
    }
  });
}
