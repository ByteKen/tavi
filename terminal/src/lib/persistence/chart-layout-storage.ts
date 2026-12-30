import { isValidTimeframe } from '@/lib/market/timeframe-utils';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';

export type ChartLayoutMode = '1' | '2v' | '2h' | '3';
export type ChartPaneId = 'pane-0' | 'pane-1' | 'pane-2';

export interface ChartPaneConfig {
  id: ChartPaneId;
  symbol: SymbolCode;
  timeframe: Timeframe;
}

export interface PersistedChartLayout {
  mode: ChartLayoutMode;
  activePaneId: ChartPaneId;
  syncSymbol: boolean;
  syncCrosshair: boolean;
  splitMain: number;
  splitSub: number;
  panes: Record<ChartPaneId, ChartPaneConfig>;
}

const STORAGE_KEY = 'tavi.chart.layout.v1';
const VALID_MODES: ReadonlySet<string> = new Set(['1', '2v', '2h', '3']);
const VALID_PANES: ReadonlySet<string> = new Set(['pane-0', 'pane-1', 'pane-2']);

export function visiblePaneIds(mode: ChartLayoutMode): readonly ChartPaneId[] {
  if (mode === '1') return ['pane-0'];
  if (mode === '3') return ['pane-0', 'pane-1', 'pane-2'];
  return ['pane-0', 'pane-1'];
}

export function pickCompanionTimeframes(primaryTf: Timeframe): [Timeframe, Timeframe] {
  const candidates: readonly Timeframe[] =
    primaryTf === '1m' || primaryTf === '5m' ? ['15m', '1H', '4H']
      : primaryTf === '15m' || primaryTf === '30m' ? ['1H', '5m', '4H']
        : primaryTf === '1H' ? ['15m', '5m', '4H']
          : ['1H', '15m', '5m'];
  const distinct = candidates.filter((tf) => tf !== primaryTf);
  return [distinct[0] ?? '1H', distinct[1] ?? '5m'];
}

export function clampSplitRatio(v: number): number {
  return Number.isFinite(v) ? Math.min(0.78, Math.max(0.22, Number(v.toFixed(4)))) : 0.5;
}

export function setAllPanesSymbol(
  panes: Record<ChartPaneId, ChartPaneConfig>,
  symbol: SymbolCode,
): Record<ChartPaneId, ChartPaneConfig> {
  return {
    'pane-0': { ...panes['pane-0'], symbol },
    'pane-1': { ...panes['pane-1'], symbol },
    'pane-2': { ...panes['pane-2'], symbol },
  };
}

export function buildDefaultChartLayout(symbol: SymbolCode, timeframe: Timeframe): PersistedChartLayout {
  const [tf1, tf2] = pickCompanionTimeframes(timeframe);
  return {
    mode: '1',
    activePaneId: 'pane-0',
    syncSymbol: true,
    syncCrosshair: true,
    splitMain: 0.5,
    splitSub: 0.5,
    panes: {
      'pane-0': { id: 'pane-0', symbol, timeframe },
      'pane-1': { id: 'pane-1', symbol, timeframe: tf1 },
      'pane-2': { id: 'pane-2', symbol, timeframe: tf2 },
    },
  };
}

export function loadChartLayout(fallbackSymbol: SymbolCode, fallbackTf: Timeframe): PersistedChartLayout {
  const fallback = buildDefaultChartLayout(fallbackSymbol, fallbackTf);
  if (typeof window === 'undefined' || !window.localStorage) return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const p = JSON.parse(raw) as Partial<PersistedChartLayout>;
    const mode = typeof p.mode === 'string' && VALID_MODES.has(p.mode) ? (p.mode as ChartLayoutMode) : fallback.mode;
    const vis = visiblePaneIds(mode);
    const activePaneId = typeof p.activePaneId === 'string' && VALID_PANES.has(p.activePaneId) && vis.includes(p.activePaneId as ChartPaneId)
      ? (p.activePaneId as ChartPaneId)
      : 'pane-0';
    const sanitize = (id: ChartPaneId): ChartPaneConfig => {
      const src = p.panes?.[id];
      const def = fallback.panes[id];
      return {
        id,
        symbol: typeof src?.symbol === 'string' && src.symbol.trim() ? src.symbol.trim() : def.symbol,
        timeframe: typeof src?.timeframe === 'string' && isValidTimeframe(src.timeframe) ? (src.timeframe as Timeframe) : def.timeframe,
      };
    };
    return {
      mode,
      activePaneId,
      syncSymbol: typeof p.syncSymbol === 'boolean' ? p.syncSymbol : true,
      syncCrosshair: typeof p.syncCrosshair === 'boolean' ? p.syncCrosshair : true,
      splitMain: clampSplitRatio(p.splitMain ?? 0.5),
      splitSub: clampSplitRatio(p.splitSub ?? 0.5),
      panes: { 'pane-0': sanitize('pane-0'), 'pane-1': sanitize('pane-1'), 'pane-2': sanitize('pane-2') },
    };
  } catch {
    return fallback;
  }
}

export function persistChartLayout(st: PersistedChartLayout): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      mode: st.mode, activePaneId: st.activePaneId, syncSymbol: st.syncSymbol,
      syncCrosshair: st.syncCrosshair, splitMain: st.splitMain, splitSub: st.splitSub, panes: st.panes,
    }));
  } catch {
    // Ignore storage quota errors
  }
}
