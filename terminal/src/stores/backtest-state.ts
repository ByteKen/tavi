import { create } from 'zustand';
import { getSymbolSpec } from '@/constants/symbols';
import { loadBacktestConfig, saveBacktestConfig } from '@/lib/backtest/backtest-config-storage';
import {
  getWarehouseStats,
  loadWarehouseBars,
  syncDeepMt5History,
} from '@/lib/backtest/backtest-engine-client';
import { loadBacktestAuxBars } from '@/lib/backtest/backtest-secondary-loader';
import { runStrategyBacktestAsync } from '@/lib/backtest/backtest-worker-client';
import { DEFAULT_BACKTEST_CONFIG } from '@/lib/backtest/backtest.types';
import { extractErrorMessage, isTauriRuntime } from '@/lib/bridge/mt5-client';
import {
  getMarketDataset, loadMoreMarketHistory, MAX_CACHED_BARS,
} from '@/lib/market/market-history-cache';
import { buildWorkspaceLibrariesMap } from '@/lib/script/script-imports';
import { useBacktestStressStore } from './backtest-stress-state';
import { formatActiveFeedLabel, useDataSourceStore } from './data-source-state';
import { useReplayStore } from './replay-state';
import { useScriptStore } from './script-state';
import type { BarWarehouseStats } from '@/lib/backtest/backtest-stress.types';
import type { BacktestConfig, BacktestReport, CsvOhlcvDataset } from '@/lib/backtest/backtest.types';
import type { DataSourceKind } from '@/lib/bridge/data-source-client';
import type { Bar, SymbolCode, Timeframe } from '@/lib/market/market.types';
import type { SavedScript } from '@/lib/script/script.types';

export const MAX_DEEP_WAREHOUSE_BARS = 200_000;

export function backtestSeriesKey(source: DataSourceKind, symbol: SymbolCode, timeframe: Timeframe): string {
  return `${source}:${symbol}:${timeframe}`;
}

const currentSeriesKey = (symbol: SymbolCode, timeframe: Timeframe) =>
  backtestSeriesKey(useDataSourceStore.getState().config.activeSource, symbol, timeframe);

interface BacktestStore {
  config: BacktestConfig;
  dataSource: 'mt5' | 'csv';
  csvDataset: CsvOhlcvDataset | null;
  selectedScriptId: string | null;
  report: BacktestReport | null;
  running: boolean;
  loadingHistory: boolean;
  historyProgress: string | null;
  historyNotice: string | null;
  warehouseKey: string | null;
  warehouseStats: BarWarehouseStats | null;
  warehouseBars: Bar[];
  jumpTarget: { time: number; seq: number } | null;

  updateConfig: (patch: Partial<BacktestConfig>) => void;
  resetConfig: () => void;
  setSelectedScriptId: (id: string | null) => void;
  setDataSource: (src: 'mt5' | 'csv') => void;
  setCsvDataset: (ds: CsvOhlcvDataset) => void;
  clearCsvDataset: () => void;
  hydrateWarehouse: (symbol: SymbolCode, timeframe: Timeframe) => Promise<void>;
  runBacktest: (params: {
    symbol: SymbolCode;
    timeframe: Timeframe;
    script: SavedScript;
    overrideCode?: string;
    mt5Bars?: readonly Bar[];
  }) => Promise<BacktestReport>;
  clearReport: () => void;
  loadMoreHistory: (symbol: SymbolCode, timeframe: Timeframe, targetBars: number) => Promise<number>;
  loadHistoryUntilDate: (symbol: SymbolCode, timeframe: Timeframe, targetUnixSec: number) => Promise<number>;
  clearHistoryNotice: () => void;
  requestJumpToTime: (unixSec: number) => void;
}

const initialConfig = loadBacktestConfig();
useReplayStore.getState().updateConfig(initialConfig);
let backtestRunSeq = 0;

export const useBacktestStore = create<BacktestStore>((set, get) => ({
  config: initialConfig,
  dataSource: 'mt5',
  csvDataset: null,
  selectedScriptId: null,
  report: null,
  running: false,
  loadingHistory: false,
  historyProgress: null,
  historyNotice: null,
  warehouseKey: null,
  warehouseStats: null,
  warehouseBars: [],
  jumpTarget: null,

  updateConfig: (patch) => {
    const next = { ...get().config, ...patch };
    saveBacktestConfig(next);
    useReplayStore.getState().updateConfig(next);
    set({ config: next });
  },

  resetConfig: () => {
    const fresh = { ...DEFAULT_BACKTEST_CONFIG };
    saveBacktestConfig(fresh);
    useReplayStore.getState().updateConfig(fresh);
    set({ config: fresh });
  },

  setSelectedScriptId: (selectedScriptId) => set({ selectedScriptId }),
  setDataSource: (dataSource) => set({ dataSource }),
  setCsvDataset: (csvDataset) => set({ csvDataset, dataSource: 'csv' }),
  clearCsvDataset: () => set({ csvDataset: null, dataSource: 'mt5' }),

  clearHistoryNotice: () => set({ historyNotice: null }),

  hydrateWarehouse: async (symbol, timeframe) => {
    const key = currentSeriesKey(symbol, timeframe);
    if (get().warehouseKey !== key) set({ historyNotice: null, warehouseBars: [], warehouseStats: null, warehouseKey: key });
    if (!isTauriRuntime()) return;
    const stats = await getWarehouseStats(symbol, timeframe);
    if (currentSeriesKey(symbol, timeframe) !== key) return;
    const liveLen = getMarketDataset(symbol, timeframe).bars.length;
    if (!stats || stats.barCount === 0) {
      set({ warehouseKey: key, warehouseStats: stats, warehouseBars: [] });
      return;
    }
    const cur = get();
    const shouldLoad = stats.barCount > liveLen && (cur.warehouseKey !== key || cur.warehouseBars.length < stats.barCount);
    if (shouldLoad) {
      const bars = await loadWarehouseBars(symbol, timeframe, { maxBars: MAX_DEEP_WAREHOUSE_BARS });
      if (currentSeriesKey(symbol, timeframe) === key) set({ warehouseKey: key, warehouseStats: stats, warehouseBars: bars });
    } else {
      set({ warehouseKey: key, warehouseStats: stats, warehouseBars: cur.warehouseKey === key ? cur.warehouseBars : [] });
    }
  },

  runBacktest: async ({ symbol, timeframe, script, overrideCode, mt5Bars }) => {
    const seq = ++backtestRunSeq;
    const { config, dataSource, csvDataset, warehouseKey, warehouseBars } = get();
    const dsState = useDataSourceStore.getState();
    const key = backtestSeriesKey(dsState.config.activeSource, symbol, timeframe);
    const useCsv = dataSource === 'csv' && csvDataset !== null && csvDataset.bars.length > 0;
    const liveBars = mt5Bars ?? getMarketDataset(symbol, timeframe).bars;
    const useWarehouse = !useCsv && warehouseKey === key && warehouseBars.length > liveBars.length;
    const bars = useCsv ? csvDataset.bars : useWarehouse ? warehouseBars : liveBars;
    const feedName = formatActiveFeedLabel(dsState.config, dsState.status, true);
    const label = useCsv ? `CSV: ${csvDataset.name}` : useWarehouse ? `SQLite ${feedName} ${symbol} ${timeframe}` : `${feedName} ${symbol} ${timeframe}`;

    set({ running: true, selectedScriptId: script.id });
    const effectiveCode = overrideCode ?? script.code;
    const aux = await loadBacktestAuxBars({ code: effectiveCode, symbol, timeframe, config, primaryBars: bars });
    const libraries = buildWorkspaceLibrariesMap(useScriptStore.getState().scripts);
    const report = await runStrategyBacktestAsync({
      scriptId: script.id, scriptName: script.name, code: effectiveCode,
      inputOverrides: script.inputOverrides, bars, symbol, timeframe,
      spec: getSymbolSpec(symbol), dataSourceLabel: label, config,
      secondaryBars: aux.secondaryBars, lowerTfBars: aux.lowerTfBars,
      magnifierBars: aux.magnifierBars, magnifierTimeframe: aux.magnifierTimeframe, libraries,
    });
    if (seq === backtestRunSeq) set({ report, running: false, selectedScriptId: script.id });
    return report;
  },

  clearReport: () => {
    backtestRunSeq += 1;
    useBacktestStressStore.getState().clear();
    set({ report: null, running: false });
  },

  loadMoreHistory: async (symbol, timeframe, targetBars) => {
    if (get().loadingHistory) return getMarketDataset(symbol, timeframe).bars.length;
    const dsState = useDataSourceStore.getState();
    const isMt5 = dsState.config.activeSource === 'mt5';
    const feedName = formatActiveFeedLabel(dsState.config, dsState.status, true);
    const key = backtestSeriesKey(dsState.config.activeSource, symbol, timeframe);
    const useDeepRust = isTauriRuntime();
    const cap = Math.min(useDeepRust ? MAX_DEEP_WAREHOUSE_BARS : MAX_CACHED_BARS, Math.max(1500, targetBars));
    set({ loadingHistory: true, historyProgress: `Syncing up to ${cap.toLocaleString()} bars...`, historyNotice: null });
    let finalCount = 0;
    try {
      if (useDeepRust) {
        const stats = await syncDeepMt5History(symbol, timeframe, { targetBars: cap }, (prog) => {
          set({ historyProgress: `SQLite ${prog.barCount.toLocaleString()} / ${cap.toLocaleString()}...` });
        });
        const bars = await loadWarehouseBars(symbol, timeframe, { maxBars: MAX_DEEP_WAREHOUSE_BARS });
        set({ warehouseKey: key, warehouseStats: stats, warehouseBars: bars });
        finalCount = Math.max(bars.length, getMarketDataset(symbol, timeframe).bars.length);
      } else {
        for (let page = 0; page < 14; page += 1) {
          const curLen = getMarketDataset(symbol, timeframe).bars.length;
          if (curLen >= cap) break;
          set({ historyProgress: `Loaded ${curLen.toLocaleString()} / ${cap.toLocaleString()} bars...` });
          const added = await loadMoreMarketHistory(symbol, timeframe, 1500);
          if (added <= 0) break;
        }
        const stats = await getWarehouseStats(symbol, timeframe);
        if (stats) set({ warehouseKey: key, warehouseStats: stats });
        finalCount = getMarketDataset(symbol, timeframe).bars.length;
      }
      if (finalCount < cap) {
        set({
          historyNotice: isMt5
            ? `MT5 returned max ${finalCount.toLocaleString()} ${symbol} ${timeframe} bars. Set MT5 Tools -> Options -> Charts -> Max bars to Unlimited, or import CSV for deeper history.`
            : `${feedName} synced ${finalCount.toLocaleString()} ${symbol} ${timeframe} bars in this batch. Click + again for deeper history (quota-paced), or import CSV for unlimited depth.`,
        });
      }
      return finalCount;
    } catch (err) {
      set({ historyNotice: `History sync failed (${feedName}): ${extractErrorMessage(err)}` });
      return Math.max(get().warehouseBars.length, getMarketDataset(symbol, timeframe).bars.length);
    } finally {
      set({ loadingHistory: false, historyProgress: null });
    }
  },

  loadHistoryUntilDate: async (symbol, timeframe, targetUnixSec) => {
    if (get().loadingHistory) return getMarketDataset(symbol, timeframe).bars.length;
    const key = currentSeriesKey(symbol, timeframe);
    set({ loadingHistory: true, historyProgress: 'Fetching history to From Date...', historyNotice: null });
    try {
      if (isTauriRuntime()) {
        const stats = await syncDeepMt5History(symbol, timeframe, { targetBars: MAX_DEEP_WAREHOUSE_BARS, targetFromTime: targetUnixSec }, (prog) => {
          const d = prog.earliestTime ? new Date(prog.earliestTime * 1000).toISOString().slice(0, 10) : '';
          set({ historyProgress: d ? `SQLite ${prog.barCount.toLocaleString()} (to ${d})...` : 'Syncing...' });
        });
        const bars = await loadWarehouseBars(symbol, timeframe, { maxBars: MAX_DEEP_WAREHOUSE_BARS });
        set({ warehouseKey: key, warehouseStats: stats, warehouseBars: bars });
        return bars.length;
      }
      for (let page = 0; page < 14; page += 1) {
        const bars = getMarketDataset(symbol, timeframe).bars;
        if (bars.length >= MAX_CACHED_BARS) break;
        const warmupIdx = Math.min(200, Math.max(0, bars.length - 1));
        if (bars.length > 0 && bars[warmupIdx].time <= targetUnixSec) break;
        const earliestLabel = bars.length > 0 ? new Date(bars[0].time * 1000).toISOString().slice(0, 10) : '';
        set({ historyProgress: earliestLabel ? `${bars.length.toLocaleString()} bars (to ${earliestLabel})...` : 'Loading...' });
        const added = await loadMoreMarketHistory(symbol, timeframe, 1500);
        if (added <= 0) break;
      }
      return getMarketDataset(symbol, timeframe).bars.length;
    } catch (err) {
      set({ historyNotice: `History sync failed: ${extractErrorMessage(err)}` });
      return Math.max(get().warehouseBars.length, getMarketDataset(symbol, timeframe).bars.length);
    } finally {
      set({ loadingHistory: false, historyProgress: null });
    }
  },

  requestJumpToTime: (time) =>
    set((s) => ({ jumpTarget: { time, seq: (s.jumpTarget?.seq ?? 0) + 1 } })),
}));
