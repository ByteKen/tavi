import { create } from 'zustand';
import {
  buildDefaultChartLayout,
  clampSplitRatio,
  loadChartLayout,
  persistChartLayout,
  pickCompanionTimeframes,
  setAllPanesSymbol,
  visiblePaneIds,
} from '@/lib/persistence/chart-layout-storage';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';
import type {
  ChartLayoutMode,
  ChartPaneConfig,
  ChartPaneId,
  PersistedChartLayout,
} from '@/lib/persistence/chart-layout-storage';

export { pickCompanionTimeframes, visiblePaneIds };
export type { ChartLayoutMode, ChartPaneConfig, ChartPaneId };

interface ChartLayoutStore extends PersistedChartLayout {
  setMode: (mode: ChartLayoutMode) => void;
  setActivePane: (paneId: ChartPaneId) => void;
  setPaneTimeframe: (paneId: ChartPaneId, timeframe: Timeframe) => void;
  setPaneSymbol: (paneId: ChartPaneId, symbol: SymbolCode) => void;
  applyWorkspaceSymbol: (symbol: SymbolCode) => void;
  applyWorkspaceTimeframe: (timeframe: Timeframe) => void;
  maximizePane: (paneId: ChartPaneId) => void;
  detachPane: (paneId: ChartPaneId) => void;
  dockChartIntoSplit: (symbol: SymbolCode, timeframe: Timeframe) => 'pane' | 'tab';
  swapPanes: (a: ChartPaneId, b: ChartPaneId) => void;
  toggleSyncSymbol: () => void;
  toggleSyncCrosshair: () => void;
  setSplitMain: (ratio: number) => void;
  setSplitSub: (ratio: number) => void;
  resetSplits: () => void;
  resetLayout: () => void;
}

const bootWs = useWorkspaceStore.getState();
const initial = loadChartLayout(bootWs.symbol, bootWs.timeframe);

function syncWorkspaceToPane(pane: ChartPaneConfig): void {
  const ws = useWorkspaceStore.getState();
  if (ws.symbol !== pane.symbol) ws.setSymbol(pane.symbol);
  if (ws.timeframe !== pane.timeframe) ws.setTimeframe(pane.timeframe);
}

/** Pure preview helper describing whether dropping `(symbol, timeframe)` snaps into a split pane or docks into tabs. */
export function describeDockPreview(
  symbol: SymbolCode,
  timeframe: Timeframe,
  zone: 'tab' | 'chart' | 'auto',
): { target: 'pane' | 'tab'; headline: string; detail: string } {
  if (zone === 'tab') {
    return { target: 'tab', headline: `Dock ${symbol} · ${timeframe} to Tabs`, detail: 'Adds or focuses tab in the chart tab strip' };
  }
  const cur = useChartLayoutStore.getState();
  const ws = useWorkspaceStore.getState();
  const up = symbol.toUpperCase();

  if (cur.mode === '1') {
    if (ws.symbol.toUpperCase() === up && ws.timeframe !== timeframe) {
      return { target: 'pane', headline: `Snap ${symbol} · ${timeframe} into 2-Pane Split`, detail: `Pairs alongside ${ws.symbol} · ${ws.timeframe}` };
    }
    if (ws.symbol.toUpperCase() === up) {
      return { target: 'pane', headline: `Focus ${symbol} · ${timeframe}`, detail: 'Already active in the main chart' };
    }
  } else {
    const vis = visiblePaneIds(cur.mode);
    const exact = vis.find((id) => cur.panes[id].symbol.toUpperCase() === up && cur.panes[id].timeframe === timeframe);
    if (exact) return { target: 'pane', headline: `Focus ${symbol} · ${timeframe} Pane`, detail: 'Already open in split layout' };
    const sameSym = vis.some((id) => cur.panes[id].symbol.toUpperCase() === up);
    if (sameSym && (cur.mode === '2v' || cur.mode === '2h')) {
      return { target: 'pane', headline: `Snap ${symbol} · ${timeframe} into 3-Pane Split`, detail: 'Expands current 2-pane MTF workspace to 3 panes' };
    }
  }
  return { target: 'tab', headline: `Dock ${symbol} · ${timeframe} to Tabs`, detail: 'Opens in the chart tab bar' };
}

export const useChartLayoutStore = create<ChartLayoutStore>((set, get) => {
  const commit = (next: PersistedChartLayout) => { persistChartLayout(next); set(next); };

  return {
    ...initial,

    setMode: (mode) => {
      const cur = get();
      if (cur.mode === mode) return;
      const ws = useWorkspaceStore.getState();
      const vis = visiblePaneIds(mode);
      const nextActive = vis.includes(cur.activePaneId) ? cur.activePaneId : 'pane-0';
      let panes = { ...cur.panes };

      if (cur.mode === '1' && mode !== '1') {
        const [c1, c2] = pickCompanionTimeframes(ws.timeframe);
        panes = {
          'pane-0': { id: 'pane-0', symbol: ws.symbol, timeframe: ws.timeframe },
          'pane-1': { id: 'pane-1', symbol: cur.syncSymbol ? ws.symbol : panes['pane-1'].symbol, timeframe: panes['pane-1'].timeframe === ws.timeframe ? c1 : panes['pane-1'].timeframe },
          'pane-2': { id: 'pane-2', symbol: cur.syncSymbol ? ws.symbol : panes['pane-2'].symbol, timeframe: panes['pane-2'].timeframe === ws.timeframe ? c2 : panes['pane-2'].timeframe },
        };
      } else if (cur.syncSymbol) {
        panes = setAllPanesSymbol(panes, ws.symbol);
      }

      commit({ ...cur, mode, activePaneId: nextActive, panes });
      syncWorkspaceToPane(panes[nextActive]);
    },

    setActivePane: (paneId) => {
      const cur = get();
      if (!visiblePaneIds(cur.mode).includes(paneId)) return;
      if (cur.activePaneId !== paneId) commit({ ...cur, activePaneId: paneId });
      syncWorkspaceToPane(cur.panes[paneId]);
    },

    setPaneTimeframe: (paneId, timeframe) => {
      const cur = get();
      if (cur.panes[paneId].timeframe === timeframe) return;
      const panes = { ...cur.panes, [paneId]: { ...cur.panes[paneId], timeframe } };
      commit({ ...cur, panes });
      if (cur.activePaneId === paneId && useWorkspaceStore.getState().timeframe !== timeframe) {
        useWorkspaceStore.getState().setTimeframe(timeframe);
      }
    },

    setPaneSymbol: (paneId, symbol) => {
      const cur = get();
      const panes = cur.syncSymbol ? setAllPanesSymbol(cur.panes, symbol) : { ...cur.panes, [paneId]: { ...cur.panes[paneId], symbol } };
      commit({ ...cur, panes });
      if ((cur.syncSymbol || cur.activePaneId === paneId) && useWorkspaceStore.getState().symbol !== symbol) {
        useWorkspaceStore.getState().setSymbol(symbol);
      }
    },

    applyWorkspaceSymbol: (symbol) => {
      const cur = get();
      if (cur.syncSymbol) {
        if (cur.panes['pane-0'].symbol === symbol && cur.panes['pane-1'].symbol === symbol && cur.panes['pane-2'].symbol === symbol) return;
        commit({ ...cur, panes: setAllPanesSymbol(cur.panes, symbol) });
      } else if (cur.panes[cur.activePaneId].symbol !== symbol) {
        commit({ ...cur, panes: { ...cur.panes, [cur.activePaneId]: { ...cur.panes[cur.activePaneId], symbol } } });
      }
    },

    applyWorkspaceTimeframe: (timeframe) => {
      const cur = get();
      if (cur.panes[cur.activePaneId].timeframe === timeframe) return;
      commit({ ...cur, panes: { ...cur.panes, [cur.activePaneId]: { ...cur.panes[cur.activePaneId], timeframe } } });
    },

    maximizePane: (paneId) => {
      const cur = get();
      const target = cur.panes[paneId];
      const panes = { ...cur.panes, 'pane-0': { id: 'pane-0' as const, symbol: target.symbol, timeframe: target.timeframe } };
      commit({ ...cur, mode: '1', activePaneId: 'pane-0', panes });
      syncWorkspaceToPane(target);
    },

    detachPane: (paneId) => {
      const cur = get();
      if (cur.mode === '1') return;
      if (cur.mode === '3') {
        const kept = (['pane-0', 'pane-1', 'pane-2'] as ChartPaneId[]).filter((id) => id !== paneId);
        const panes = {
          ...cur.panes,
          'pane-0': { ...cur.panes[kept[0]], id: 'pane-0' as const },
          'pane-1': { ...cur.panes[kept[1]], id: 'pane-1' as const },
        };
        const nextActive: ChartPaneId = cur.activePaneId === kept[1] ? 'pane-1' : 'pane-0';
        commit({ ...cur, mode: '2v', activePaneId: nextActive, panes });
        syncWorkspaceToPane(panes[nextActive]);
        return;
      }
      const keptId: ChartPaneId = paneId === 'pane-0' ? 'pane-1' : 'pane-0';
      const kept = cur.panes[keptId];
      const panes = { ...cur.panes, 'pane-0': { ...kept, id: 'pane-0' as const } };
      commit({ ...cur, mode: '1', activePaneId: 'pane-0', panes });
      syncWorkspaceToPane(panes['pane-0']);
    },

    dockChartIntoSplit: (symbol, timeframe) => {
      const cur = get();
      const ws = useWorkspaceStore.getState();
      const up = symbol.toUpperCase();

      if (cur.mode === '1') {
        if (ws.symbol.toUpperCase() !== up) return 'tab';
        if (ws.timeframe === timeframe) return 'pane';
        const panes = {
          ...cur.panes,
          'pane-0': { id: 'pane-0' as const, symbol: ws.symbol, timeframe: ws.timeframe },
          'pane-1': { id: 'pane-1' as const, symbol, timeframe },
        };
        commit({ ...cur, mode: '2v', activePaneId: 'pane-1', panes });
        syncWorkspaceToPane(panes['pane-1']);
        return 'pane';
      }

      const vis = visiblePaneIds(cur.mode);
      const exact = vis.find((id) => cur.panes[id].symbol.toUpperCase() === up && cur.panes[id].timeframe === timeframe);
      if (exact) {
        get().setActivePane(exact);
        return 'pane';
      }

      const sameSym = vis.some((id) => cur.panes[id].symbol.toUpperCase() === up);
      if (sameSym && (cur.mode === '2v' || cur.mode === '2h')) {
        const panes = { ...cur.panes, 'pane-2': { id: 'pane-2' as const, symbol, timeframe } };
        commit({ ...cur, mode: '3', activePaneId: 'pane-2', panes });
        syncWorkspaceToPane(panes['pane-2']);
        return 'pane';
      }
      return 'tab';
    },

    swapPanes: (a, b) => {
      if (a === b) return;
      const cur = get();
      const pa = cur.panes[a];
      const pb = cur.panes[b];
      const panes = { ...cur.panes, [a]: { ...pb, id: a }, [b]: { ...pa, id: b } };
      const nextActive = cur.activePaneId === a ? b : cur.activePaneId === b ? a : cur.activePaneId;
      commit({ ...cur, activePaneId: nextActive, panes });
    },

    toggleSyncSymbol: () => {
      const cur = get();
      const syncSymbol = !cur.syncSymbol;
      const panes = syncSymbol ? setAllPanesSymbol(cur.panes, cur.panes[cur.activePaneId].symbol) : cur.panes;
      commit({ ...cur, syncSymbol, panes });
    },

    toggleSyncCrosshair: () => { const cur = get(); commit({ ...cur, syncCrosshair: !cur.syncCrosshair }); },
    setSplitMain: (ratio) => commit({ ...get(), splitMain: clampSplitRatio(ratio) }),
    setSplitSub: (ratio) => commit({ ...get(), splitSub: clampSplitRatio(ratio) }),
    resetSplits: () => commit({ ...get(), splitMain: 0.5, splitSub: 0.5 }),
    resetLayout: () => { const ws = useWorkspaceStore.getState(); commit(buildDefaultChartLayout(ws.symbol, ws.timeframe)); },
  };
});
