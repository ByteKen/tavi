import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parsePopoutWindowParams } from '@/lib/bridge/popout-window-client';
import {
  findNearestBarAtOrBefore,
  publishSyncedCrosshair,
  subscribePaneCrosshairSync,
  subscribeSyncedCrosshair,
} from '@/lib/market/chart-crosshair-bus';
import { getPopoutExternalSymbols, updatePopoutExternalSymbol } from '@/lib/market/window-sync-bus';
import {
  describeDockPreview,
  pickCompanionTimeframes,
  useChartLayoutStore,
  visiblePaneIds,
} from '@/stores/chart-layout-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { Bar } from '@/lib/market/market.types';

describe('chart-layout-state & chart-crosshair-bus', () => {
  beforeEach(() => {
    useWorkspaceStore.setState({ symbol: 'GOLD', timeframe: '15m' });
    useChartLayoutStore.getState().resetLayout();
  });

  it('resolves visible pane lists and non-duplicate companion timeframes cleanly', () => {
    expect(visiblePaneIds('1')).toEqual(['pane-0']);
    expect(visiblePaneIds('2v')).toEqual(['pane-0', 'pane-1']);
    expect(visiblePaneIds('2h')).toEqual(['pane-0', 'pane-1']);
    expect(visiblePaneIds('3')).toEqual(['pane-0', 'pane-1', 'pane-2']);

    const [c1, c2] = pickCompanionTimeframes('15m');
    expect(c1).not.toBe('15m');
    expect(c2).not.toBe('15m');
    expect(c1).not.toBe(c2);
  });

  it('anchors pane-0 to workspace chart when splitting and falls back active pane when collapsing', () => {
    const store = useChartLayoutStore.getState();
    store.setMode('3');
    expect(useChartLayoutStore.getState().panes['pane-0']).toEqual({ id: 'pane-0', symbol: 'GOLD', timeframe: '15m' });
    expect(useChartLayoutStore.getState().panes['pane-1'].symbol).toBe('GOLD');
    expect(useChartLayoutStore.getState().panes['pane-1'].timeframe).not.toBe('15m');

    // Focus pane-2 and collapse back to 2v -> active pane falls back to pane-0 cleanly
    useChartLayoutStore.getState().setActivePane('pane-2');
    expect(useChartLayoutStore.getState().activePaneId).toBe('pane-2');
    useChartLayoutStore.getState().setMode('2v');
    expect(useChartLayoutStore.getState().activePaneId).toBe('pane-0');
  });

  it('propagates symbol across all panes when syncSymbol is ON and scopes to active pane when OFF', () => {
    useChartLayoutStore.getState().setMode('2v');
    useChartLayoutStore.getState().setActivePane('pane-1');

    // syncSymbol ON -> both panes update to EURUSD
    useChartLayoutStore.getState().applyWorkspaceSymbol('EURUSD');
    expect(useChartLayoutStore.getState().panes['pane-0'].symbol).toBe('EURUSD');
    expect(useChartLayoutStore.getState().panes['pane-1'].symbol).toBe('EURUSD');

    // syncSymbol OFF -> only active pane (pane-1) changes to GBPUSD for SMT comparison
    useChartLayoutStore.getState().toggleSyncSymbol();
    useChartLayoutStore.getState().applyWorkspaceSymbol('GBPUSD');
    expect(useChartLayoutStore.getState().panes['pane-0'].symbol).toBe('EURUSD');
    expect(useChartLayoutStore.getState().panes['pane-1'].symbol).toBe('GBPUSD');

    // Maximizing pane-1 collapses to single pane with pane-1's symbol & timeframe
    const p1Tf = useChartLayoutStore.getState().panes['pane-1'].timeframe;
    useChartLayoutStore.getState().maximizePane('pane-1');
    expect(useChartLayoutStore.getState().mode).toBe('1');
    expect(useWorkspaceStore.getState().symbol).toBe('GBPUSD');
    expect(useWorkspaceStore.getState().timeframe).toBe(p1Tf);
  });

  it('maps cross-timeframe crosshair timestamps to the containing bar and broadcasts synchronously', () => {
    const h1Bars: Bar[] = [
      { time: 3600, open: 100, high: 105, low: 98, close: 102, volume: 10 },
      { time: 7200, open: 102, high: 110, low: 101, close: 108, volume: 12 },
      { time: 10800, open: 108, high: 112, low: 106, close: 111, volume: 14 },
    ];
    // 15m bar at 02:45 (7200 + 2700 = 9900) belongs to the 02:00 (7200) 1H bar
    expect(findNearestBarAtOrBefore(h1Bars, 9900, 3600)?.time).toBe(7200);
    expect(findNearestBarAtOrBefore(h1Bars, 3000, 3600)).toBeNull();
    // Future whitespace beyond last 1H bar's closing window (10800 + 3600 = 14400) returns null instead of snapping
    expect(findNearestBarAtOrBefore(h1Bars, 14400, 3600)).toBeNull();
    expect(findNearestBarAtOrBefore(h1Bars, 14399, 3600)?.time).toBe(10800);

    const listener = vi.fn();
    const unsub = subscribeSyncedCrosshair(listener);
    publishSyncedCrosshair({ sourcePaneId: 'pane-0', symbol: 'GOLD', timeSec: 9900, price: 3605 });
    expect(listener).toHaveBeenCalledTimes(1);
    unsub();
    publishSyncedCrosshair({ sourcePaneId: 'pane-0', symbol: 'GOLD', timeSec: null, price: null });
    expect(listener).toHaveBeenCalledTimes(1);

    // Remote events never hijack or snap the pane the user's pointer is currently inside
    const setCrosshairPosition = vi.fn();
    const clearCrosshairPosition = vi.fn();
    const fakeChart = {
      setCrosshairPosition,
      clearCrosshairPosition,
      timeScale: () => ({ timeToCoordinate: () => 120 }),
    } as unknown as Parameters<typeof subscribePaneCrosshairSync>[0]['chart'];
    const pointerInsideRef = { current: true };
    const unsubPane = subscribePaneCrosshairSync({
      paneId: 'pane-1',
      chart: fakeChart,
      candleSeries: {} as Parameters<typeof subscribePaneCrosshairSync>[0]['candleSeries'],
      isApplyingRemoteRef: { current: false },
      pointerInsideRef,
      getTargetContext: () => ({ symbol: 'GOLD', stepSec: 3600, bars: h1Bars }),
    });
    publishSyncedCrosshair({ sourcePaneId: 'pane-0', symbol: 'GOLD', timeSec: 9900, price: 3605 });
    expect(setCrosshairPosition).not.toHaveBeenCalled();

    pointerInsideRef.current = false;
    publishSyncedCrosshair({ sourcePaneId: 'pane-0', symbol: 'GOLD', timeSec: 9900, price: 3605 });
    expect(setCrosshairPosition).toHaveBeenCalledTimes(1);
    expect(setCrosshairPosition).toHaveBeenCalledWith(3605, 7200, expect.anything());
    unsubPane();
  });

  it('swaps split panes cleanly, parses pop-out query params, and tracks external pop-out symbols', () => {
    useChartLayoutStore.getState().setMode('2v');
    useChartLayoutStore.getState().setPaneTimeframe('pane-0', '1H');
    useChartLayoutStore.getState().setPaneTimeframe('pane-1', '5m');
    useChartLayoutStore.getState().setActivePane('pane-0');
    useChartLayoutStore.getState().swapPanes('pane-0', 'pane-1');

    expect(useChartLayoutStore.getState().panes['pane-0'].timeframe).toBe('5m');
    expect(useChartLayoutStore.getState().panes['pane-1'].timeframe).toBe('1H');
    expect(useChartLayoutStore.getState().activePaneId).toBe('pane-1');

    expect(parsePopoutWindowParams('')).toBeNull();
    expect(parsePopoutWindowParams('?window=chart&winId=chart-popout-2&symbol=BTCUSD&tf=4H&syncSymbol=0&syncCrosshair=1')).toEqual({
      winId: 'chart-popout-2',
      symbol: 'BTCUSD',
      timeframe: '4H',
      syncSymbol: false,
      syncCrosshair: true,
    });

    // Native Rust initialization_script payload takes precedence over empty query string
    const w = globalThis as unknown as { window?: Record<string, unknown> };
    const hadWindow = typeof w.window !== 'undefined';
    if (!hadWindow) w.window = {};
    w.window!.__TAVI_POPOUT__ = {
      winId: 'chart-popout-9',
      symbol: 'ETHUSD',
      timeframe: '1H',
      syncSymbol: true,
      syncCrosshair: false,
    };
    try {
      expect(parsePopoutWindowParams('')).toEqual({
        winId: 'chart-popout-9',
        symbol: 'ETHUSD',
        timeframe: '1H',
        syncSymbol: true,
        syncCrosshair: false,
      });
    } finally {
      delete w.window!.__TAVI_POPOUT__;
      if (!hadWindow) delete w.window;
    }

    updatePopoutExternalSymbol('chart-popout-2', 'BTCUSD');
    expect(getPopoutExternalSymbols()).toContain('BTCUSD');
    updatePopoutExternalSymbol('chart-popout-2', null);
    expect(getPopoutExternalSymbols()).not.toContain('BTCUSD');
  });

  it('auto-collapses 3-pane to 2v and 2v to 1 on detachPane, and smart-snaps same-symbol TF back into split on re-dock', () => {
    // Start in 3-pane: GOLD 15m | GOLD 1H | GOLD 5m
    useChartLayoutStore.getState().setMode('3');
    useChartLayoutStore.getState().setPaneTimeframe('pane-0', '15m');
    useChartLayoutStore.getState().setPaneTimeframe('pane-1', '1H');
    useChartLayoutStore.getState().setPaneTimeframe('pane-2', '5m');

    // Dragging GOLD 5m (pane-2) out automatically collapses to 2v (15m | 1H)
    useChartLayoutStore.getState().detachPane('pane-2');
    expect(useChartLayoutStore.getState().mode).toBe('2v');
    expect(useChartLayoutStore.getState().panes['pane-0'].timeframe).toBe('15m');
    expect(useChartLayoutStore.getState().panes['pane-1'].timeframe).toBe('1H');

    // Dragging GOLD 5m back onto main chart expands 2v -> 3 cleanly
    expect(describeDockPreview('GOLD', '5m', 'chart').target).toBe('pane');
    expect(useChartLayoutStore.getState().dockChartIntoSplit('GOLD', '5m')).toBe('pane');
    expect(useChartLayoutStore.getState().mode).toBe('3');
    expect(useChartLayoutStore.getState().panes['pane-2']).toMatchObject({ symbol: 'GOLD', timeframe: '5m' });

    // Different symbol (BTCUSD) routes to tab bar instead of overwriting GOLD split
    expect(describeDockPreview('BTCUSD', '1H', 'chart').target).toBe('tab');
    expect(useChartLayoutStore.getState().dockChartIntoSplit('BTCUSD', '1H')).toBe('tab');

    // Detaching pane-0 from 3-pane promotes pane-1 & pane-2 to 2v, then detaching pane-0 collapses to 1
    useChartLayoutStore.getState().detachPane('pane-0');
    expect(useChartLayoutStore.getState().mode).toBe('2v');
    expect(useChartLayoutStore.getState().panes['pane-0'].timeframe).toBe('1H');
    expect(useChartLayoutStore.getState().panes['pane-1'].timeframe).toBe('5m');
    useChartLayoutStore.getState().detachPane('pane-0');
    expect(useChartLayoutStore.getState().mode).toBe('1');
    expect(useWorkspaceStore.getState().timeframe).toBe('5m');

    // Dragging GOLD 15m back onto single-pane GOLD 5m expands 1 -> 2v
    expect(useChartLayoutStore.getState().dockChartIntoSplit('GOLD', '15m')).toBe('pane');
    expect(useChartLayoutStore.getState().mode).toBe('2v');
    expect(useChartLayoutStore.getState().panes['pane-0'].timeframe).toBe('5m');
    expect(useChartLayoutStore.getState().panes['pane-1'].timeframe).toBe('15m');
  });
});
