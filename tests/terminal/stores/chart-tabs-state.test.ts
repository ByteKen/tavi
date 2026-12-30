import { beforeEach, describe, expect, it } from 'vitest';
import { isTabDragTornOff } from '@/components/features/terminal/use-tab-drag-detach';
import { MAX_CHART_TABS, useChartTabsStore } from '@/stores/chart-tabs-state';
import { useWorkspaceStore } from '@/stores/workspace-state';

describe('useChartTabsStore', () => {
  beforeEach(() => {
    useWorkspaceStore.setState({ symbol: 'GOLD', timeframe: '15m' });
    useChartTabsStore.setState({
      tabs: [{ id: 'tab-1', symbol: 'GOLD', timeframe: '15m' }],
      activeTabId: 'tab-1',
    });
  });

  it('adds tabs preserving per-tab symbol and timeframe and switches workspace on activate', () => {
    useChartTabsStore.getState().addTab('EURUSD', '1H');
    const st1 = useChartTabsStore.getState();
    expect(st1.tabs).toHaveLength(2);
    expect(useWorkspaceStore.getState().symbol).toBe('EURUSD');
    expect(useWorkspaceStore.getState().timeframe).toBe('1H');

    useChartTabsStore.getState().activateTab('tab-1');
    expect(useWorkspaceStore.getState().symbol).toBe('GOLD');
    expect(useWorkspaceStore.getState().timeframe).toBe('15m');
  });

  it('syncs external workspace symbol/timeframe changes onto the active tab only', () => {
    useChartTabsStore.getState().addTab('EURUSD', '1H');
    useChartTabsStore.getState().syncActiveTab('NAS100', '5m');
    const tabs = useChartTabsStore.getState().tabs;
    expect(tabs[0]).toMatchObject({ symbol: 'GOLD', timeframe: '15m' });
    expect(tabs[1]).toMatchObject({ symbol: 'NAS100', timeframe: '5m' });
  });

  it('keeps at least one tab open and activates neighbor when closing the active tab', () => {
    useChartTabsStore.getState().closeTab('tab-1');
    expect(useChartTabsStore.getState().tabs).toHaveLength(1);

    useChartTabsStore.getState().addTab('EURUSD', '1H');
    const secondId = useChartTabsStore.getState().activeTabId;
    useChartTabsStore.getState().closeTab(secondId);
    expect(useChartTabsStore.getState().tabs).toHaveLength(1);
    expect(useChartTabsStore.getState().activeTabId).toBe('tab-1');
    expect(useWorkspaceStore.getState().symbol).toBe('GOLD');
  });

  it('cycles tabs cleanly and respects MAX_CHART_TABS cap', () => {
    useChartTabsStore.getState().addTab('EURUSD', '1H');
    useChartTabsStore.getState().addTab('USDJPY', '4H');
    useChartTabsStore.getState().cycleTab(1);
    expect(useWorkspaceStore.getState().symbol).toBe('GOLD');
    useChartTabsStore.getState().cycleTab(-1);
    expect(useWorkspaceStore.getState().symbol).toBe('USDJPY');

    for (let i = 0; i < MAX_CHART_TABS + 4; i++) {
      useChartTabsStore.getState().addTab(`SYM${i}`, '15m');
    }
    expect(useChartTabsStore.getState().tabs.length).toBeLessThanOrEqual(MAX_CHART_TABS);
  });

  it('opens a new tab for an unseen symbol and focuses existing tab without duplicating', () => {
    useChartTabsStore.getState().openOrActivateTab('BTCUSD');
    expect(useChartTabsStore.getState().tabs).toHaveLength(2);
    expect(useWorkspaceStore.getState().symbol).toBe('BTCUSD');

    useChartTabsStore.getState().openOrActivateTab('gold');
    expect(useChartTabsStore.getState().tabs).toHaveLength(2);
    expect(useChartTabsStore.getState().activeTabId).toBe('tab-1');
    expect(useWorkspaceStore.getState().symbol).toBe('GOLD');
  });

  it('reorders tabs live, docks returning pop-out tabs by exact symbol+TF, and detects vertical tear-off', () => {
    useChartTabsStore.getState().addTab('BTCUSD', '1H');
    useChartTabsStore.getState().addTab('EURUSD', '4H');
    const [t0, t1, t2] = useChartTabsStore.getState().tabs;
    useChartTabsStore.getState().reorderTab(t2.id, t0.id);
    expect(useChartTabsStore.getState().tabs.map((t) => t.symbol)).toEqual(['EURUSD', 'GOLD', 'BTCUSD']);

    // Docking an existing (symbol, timeframe) activates it; a different timeframe on the same symbol creates a new tab
    useChartTabsStore.getState().dockTab('BTCUSD', '1H');
    expect(useChartTabsStore.getState().activeTabId).toBe(t1.id);
    useChartTabsStore.getState().dockTab('GOLD', '4H');
    expect(useChartTabsStore.getState().tabs).toHaveLength(4);
    expect(useWorkspaceStore.getState()).toMatchObject({ symbol: 'GOLD', timeframe: '4H' });

    const strip = { top: 42, bottom: 76 };
    expect(isTabDragTornOff(220, 60, strip, 1440, 900)).toBe(false);
    expect(isTabDragTornOff(220, 120, strip, 1440, 900)).toBe(true);
    expect(isTabDragTornOff(-20, 60, strip, 1440, 900)).toBe(true);
  });
});
