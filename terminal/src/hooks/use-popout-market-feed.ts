import { useCallback, useEffect, useRef } from 'react';
import { dataSourceClient } from '@/lib/bridge/data-source-client';
import { mt5Client } from '@/lib/bridge/mt5-client';
import {
  fetchChartHistoryWithRetry, ingestNormalizedLiveTick, startRealtimeCryptoStream,
} from '@/lib/market/market-stream-utils';
import { broadcastWindowSync } from '@/lib/market/window-sync-bus';
import { workspaceStorage } from '@/lib/persistence/workspace-storage';
import { ingestBrokerSymbolsCatalog } from '@/stores/broker-symbols-state';
import { isApiDataSourceReady, resolveRealtimeWsProvider, useDataSourceStore } from '@/stores/data-source-state';
import { useDrawingStore } from '@/stores/drawing-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { LiveTickEvent } from '@/lib/bridge/mt5-mappers';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';

/**
 * Lightweight market feed & state hydration exclusively for detached pop-out chart windows.
 * Shares tick normalization, crypto WS dispatch, and history retry logic with the main window.
 */
export function usePopoutMarketFeed(symbol: SymbolCode, timeframe: Timeframe): void {
  const mt5Connected = useWorkspaceStore((s) => s.bridge.connected);
  const dataConfig = useDataSourceStore((s) => s.config);
  const dataStatus = useDataSourceStore((s) => s.status);
  const dataKeys = useDataSourceStore((s) => s.keyStatuses);
  const dataHydrated = useDataSourceStore((s) => s.hydrated);
  const activeSymRef = useRef(symbol);
  const activeTfRef = useRef(timeframe);
  const activeSourceRef = useRef(dataConfig.activeSource);
  const lastTickTsRef = useRef<Map<string, number>>(new Map());
  activeSymRef.current = symbol;
  activeTfRef.current = timeframe;
  activeSourceRef.current = dataConfig.activeSource;

  const activeSource = dataConfig.activeSource;
  const apiReady = isApiDataSourceReady(dataConfig, dataKeys);
  const feedReady = activeSource === 'mt5' ? mt5Connected : (dataHydrated && apiReady);

  const handleTick = useCallback((ev: LiveTickEvent) => {
    if (ev.symbol.toUpperCase() !== activeSymRef.current.toUpperCase()) return;
    ingestNormalizedLiveTick({
      ev,
      activeSource: activeSourceRef.current,
      symbol: activeSymRef.current,
      timeframe: activeTfRef.current,
      allowExactBarMatch: true,
      lastTickTs: lastTickTsRef.current,
    });
  }, []);

  // Hydrate drawings, data source config, broker symbols, and bridge events on mount
  useEffect(() => {
    void workspaceStorage.load().then((snap) => { if (snap) useDrawingStore.getState().hydrate(snap.drawings); });
    if (!mt5Client.isNative()) return;
    let disposed = false;
    let unsubMt5 = () => {};
    let unsubData = () => {};

    void useDataSourceStore.getState().hydrate();
    void dataSourceClient.subscribeStatus((st) => { if (!disposed) useDataSourceStore.getState().applyStatus(st); })
      .then((fn) => { if (disposed) fn(); else unsubData = fn; });

    const syncTel = () => {
      void mt5Client.getTelemetry().then((st) => { if (st && !disposed) useWorkspaceStore.getState().setBridgeTelemetry(st); });
    };
    syncTel();
    void mt5Client.getSymbols(false).then(ingestBrokerSymbolsCatalog).catch(() => {});

    void mt5Client.subscribeEvents({
      onTick: handleTick,
      onAccount: (acct) => useWorkspaceStore.getState().syncLiveAccount(acct.balance, acct.equity),
      onPositions: (rows) => useWorkspaceStore.getState().syncLivePositions(rows),
      onOrders: (rows) => useWorkspaceStore.getState().syncLiveOrders(rows),
      onDeals: () => {},
      onSymbols: ingestBrokerSymbolsCatalog,
      onLog: () => {},
      onStatus: () => syncTel(),
    }).then((fn) => { if (disposed) fn(); else unsubMt5 = fn; });

    const poll = window.setInterval(syncTel, 3000);
    return () => { disposed = true; window.clearInterval(poll); unsubMt5(); unsubData(); };
  }, [handleTick]);

  // Register this pop-out's symbol with the main window's live stream so independent symbols stream too
  useEffect(() => {
    broadcastWindowSync({ kind: 'popout-symbol', symbol });
    const release = () => broadcastWindowSync({ kind: 'popout-symbol', symbol: null });
    window.addEventListener('beforeunload', release);
    return () => {
      window.removeEventListener('beforeunload', release);
      release();
    };
  }, [symbol]);

  // Real-time public crypto WS stream when API mode is active
  const wsProvider = feedReady ? resolveRealtimeWsProvider(symbol, dataConfig, dataStatus) : null;
  useEffect(() => {
    if (!wsProvider) return;
    return startRealtimeCryptoStream(wsProvider, symbol, timeframe, handleTick);
  }, [wsProvider, symbol, timeframe, handleTick]);

  // Fetch full chart history with shared retry backoff and proper open-day change calculation
  useEffect(() => {
    if (!mt5Client.isNative() || !feedReady) return;
    lastTickTsRef.current.delete(symbol);
    return fetchChartHistoryWithRetry({ symbol, timeframe, activeSource, publishHeadTick: true });
  }, [feedReady, activeSource, symbol, timeframe]);
}
