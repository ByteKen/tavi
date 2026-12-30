import { useCallback, useEffect, useRef, useState } from 'react';
import { getSymbolSpec } from '@/constants/symbols';
import { dataSourceClient } from '@/lib/bridge/data-source-client';
import { mt5Client } from '@/lib/bridge/mt5-client';
import {
  clearMarketDatasets, getMarketDataset, loadMoreMarketHistory,
  setMarketDataset, subscribeMarketDataset,
} from '@/lib/market/market-history-cache';
import {
  fetchChartHistoryWithRetry, ingestNormalizedLiveTick, startRealtimeCryptoStream,
} from '@/lib/market/market-stream-utils';
import { resolveFetchPlan } from '@/lib/market/timeframe-utils';
import { getPopoutExternalSymbols, subscribePopoutExternalSymbols } from '@/lib/market/window-sync-bus';
import { loadPersistedRiskGuards } from '@/lib/persistence/risk-guards-storage';
import { ingestBrokerSymbolsCatalog, useBrokerSymbolsStore } from '@/stores/broker-symbols-state';
import { isApiDataSourceReady, resolveRealtimeWsProvider, useDataSourceStore } from '@/stores/data-source-state';
import { useWatchlistStore } from '@/stores/watchlist-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { LiveTickEvent } from '@/lib/bridge/mt5-mappers';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';

export { clearMarketDatasets, getMarketDataset, loadMoreMarketHistory, subscribeMarketDataset };

export function useMarketStream(activeSymbol: SymbolCode, activeTimeframe: Timeframe): void {
  const mt5Connected = useWorkspaceStore((s) => s.bridge.connected);
  const dataConfig = useDataSourceStore((s) => s.config);
  const dataStatus = useDataSourceStore((s) => s.status);
  const dataKeys = useDataSourceStore((s) => s.keyStatuses);
  const dataHydrated = useDataSourceStore((s) => s.hydrated);
  const switchVersion = useDataSourceStore((s) => s.switchVersion);
  const enabledKey = `${dataConfig.enabledSources.join(',')}|${(dataConfig.disabledSources ?? []).join(',')}`;
  const watchlistSymbols = useWatchlistStore((s) => s.symbols);
  const [popoutSymbols, setPopoutSymbols] = useState<SymbolCode[]>(() => getPopoutExternalSymbols());
  useEffect(() => subscribePopoutExternalSymbols(() => setPopoutSymbols(getPopoutExternalSymbols())), []);
  const watchlistKey = Array.from(new Set([...watchlistSymbols, ...popoutSymbols])).join(',');
  const activeTfRef = useRef<Timeframe>(activeTimeframe);
  const activeSourceRef = useRef(dataConfig.activeSource);
  const syncedTfRef = useRef<Timeframe | null>(null);
  const lastTickTsRef = useRef<Map<string, number>>(new Map());
  activeTfRef.current = activeTimeframe;
  activeSourceRef.current = dataConfig.activeSource;

  const activeSource = dataConfig.activeSource;
  const apiReady = isApiDataSourceReady(dataConfig, dataKeys);
  const feedReady = activeSource === 'mt5' ? mt5Connected : (dataHydrated && apiReady);

  const handleIncomingTick = useCallback((ev: LiveTickEvent) => {
    const tf = activeTfRef.current;
    ingestNormalizedLiveTick({
      ev,
      activeSource: activeSourceRef.current,
      symbol: ev.symbol as SymbolCode,
      timeframe: tf,
      allowExactBarMatch: syncedTfRef.current === tf,
      lastTickTs: lastTickTsRef.current,
    });
  }, []);

  // Hydrate Data Source settings & subscribe to status + native MT5 bridge event stream
  useEffect(() => {
    if (!mt5Client.isNative()) return;
    let disposed = false;
    let unsubMt5 = () => {};
    let unsubDataStatus = () => {};
    let lastApiLog = '';

    void useDataSourceStore.getState().hydrate();
    void dataSourceClient.subscribeStatus((st) => {
      if (disposed) return;
      useDataSourceStore.getState().applyStatus(st);
      if (st.activeSource !== 'mt5' && st.detail && st.detail !== lastApiLog) {
        lastApiLog = st.detail;
        useWorkspaceStore.getState().appendBridgeLog(st.lastError ? 'WARN' : 'INFO', `Data API · ${st.detail}`);
      }
    }).then((fn) => { if (disposed) fn(); else unsubDataStatus = fn; });

    const syncTelemetry = () => {
      void mt5Client.getTelemetry().then((status) => {
        if (status && !disposed) useWorkspaceStore.getState().setBridgeTelemetry(status);
      });
    };

    syncTelemetry();
    const savedGuards = loadPersistedRiskGuards();
    if (savedGuards) {
      useWorkspaceStore.getState().updateRiskGuards(savedGuards);
      void mt5Client.updateRiskGuards(savedGuards).catch(() => {});
    } else {
      void mt5Client.getRiskGuards().then((g) => { if (g && !disposed) useWorkspaceStore.getState().updateRiskGuards(g); });
    }

    void mt5Client
      .subscribeEvents({
        onTick: handleIncomingTick,
        onAccount: (acct) => useWorkspaceStore.getState().syncLiveAccount(acct.balance, acct.equity),
        onPositions: (rows) => useWorkspaceStore.getState().syncLivePositions(rows),
        onOrders: (rows) => useWorkspaceStore.getState().syncLiveOrders(rows),
        onDeals: (rows) => useWorkspaceStore.getState().syncLiveDeals(rows),
        onSymbols: ingestBrokerSymbolsCatalog,
        onLog: (ev) => useWorkspaceStore.getState().appendBridgeLog(ev.level, ev.message, ev.rttMs),
        onStatus: (isUp) => {
          syncTelemetry();
          if (isUp) {
            void useWorkspaceStore.getState().requestMt5DealsSync(90);
            void mt5Client.getSymbols(false).then(ingestBrokerSymbolsCatalog).catch(() => {});
          }
        },
      })
      .then((fn) => { if (disposed) fn(); else unsubMt5 = fn; });

    const poll = window.setInterval(syncTelemetry, 2000);
    return () => { disposed = true; window.clearInterval(poll); unsubMt5(); unsubDataStatus(); };
  }, [handleIncomingTick]);

  // Isolate API-mode watchlist from MT5 broker watchlists whenever the active feed mode changes
  useEffect(() => {
    useWatchlistStore.getState().syncForDataSourceMode(activeSource !== 'mt5', useBrokerSymbolsStore.getState().server);
  }, [activeSource, dataHydrated]);

  // Fetch MT5 blotter + catalog once per connect
  useEffect(() => {
    if (!mt5Client.isNative() || !mt5Connected) return;
    void useWorkspaceStore.getState().requestMt5DealsSync(90);
    void mt5Client.getSymbols(false).then(ingestBrokerSymbolsCatalog).catch(() => {});
  }, [mt5Connected]);

  // Real-time public WebSocket stream for zero-key crypto venues (Binance, Coinbase, OKX)
  const wsProvider = feedReady ? resolveRealtimeWsProvider(activeSymbol, dataConfig, dataStatus) : null;
  useEffect(() => {
    if (!wsProvider) return;
    return startRealtimeCryptoStream(wsProvider, activeSymbol, activeTimeframe, handleIncomingTick);
  }, [wsProvider, activeSymbol, activeTimeframe, handleIncomingTick]);

  // Subscribe watchlist ticks & lazily prefetch sparklines without reloading active chart history
  useEffect(() => {
    if (!mt5Client.isNative() || !feedReady) return;
    let cancelled = false;
    const plan = resolveFetchPlan(activeTimeframe);
    const allCodes = Array.from(new Set([activeSymbol, ...watchlistKey.split(',').filter(Boolean)]));
    void dataSourceClient.subscribeStream(allCodes, plan.wireTf).then(() => { if (!cancelled) syncedTfRef.current = activeTimeframe; }).catch(() => {});

    const prefetchTimer = window.setTimeout(() => {
      if (cancelled || (activeSource !== 'mt5' && activeSource !== 'binance')) return;
      const queue = allCodes.filter((code) => !(code === activeSymbol && activeTimeframe === '15m') && getMarketDataset(code, '15m').bars.length === 0);
      let cursor = 0;
      const runWorker = async () => {
        while (!cancelled && cursor < queue.length) {
          const code = queue[cursor++];
          try {
            const bars = await dataSourceClient.fetchHistory(code, '15m', 48);
            if (!cancelled && bars.length > 0) setMarketDataset(code, '15m', bars, getSymbolSpec(code).precision, false);
          } catch { /* non-fatal background sparkline miss */ }
        }
      };
      for (let i = 0; i < Math.min(2, queue.length); i += 1) void runWorker();
    }, 1600);
    return () => { cancelled = true; window.clearTimeout(prefetchTimer); };
  }, [feedReady, activeSource, switchVersion, dataConfig.oandaEnv, enabledKey, activeSymbol, activeTimeframe, watchlistKey]);

  // Fetch active chart history strictly on feed/symbol/timeframe changes (never on watchlist churn)
  useEffect(() => {
    if (!mt5Client.isNative() || !feedReady) return;
    lastTickTsRef.current.delete(activeSymbol);
    syncedTfRef.current = null;
    return fetchChartHistoryWithRetry({
      symbol: activeSymbol,
      timeframe: activeTimeframe,
      activeSource,
      publishHeadTick: true,
      onError: (msg) => {
        useWorkspaceStore.getState().appendBridgeLog('WARN', `History load failed (${activeSymbol} ${activeTimeframe}): ${msg}`);
        if (activeSource !== 'mt5') {
          const cur = useDataSourceStore.getState().status;
          useDataSourceStore.getState().applyStatus({ ...cur, connected: false, streaming: false, lastError: msg, detail: msg });
        }
      },
    });
  }, [feedReady, activeSource, switchVersion, dataConfig.oandaEnv, enabledKey, activeSymbol, activeTimeframe]);
}
