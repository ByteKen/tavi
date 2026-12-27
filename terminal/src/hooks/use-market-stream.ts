import { useCallback, useEffect, useRef } from 'react';
import { getSymbolSpec } from '@/constants/symbols';
import { startBinanceRealtimeStream } from '@/lib/bridge/binance-ws-stream';
import { startCoinbaseRealtimeStream, startOkxRealtimeStream } from '@/lib/bridge/crypto-ws-streams';
import { dataSourceClient } from '@/lib/bridge/data-source-client';
import { extractErrorMessage, mt5Client } from '@/lib/bridge/mt5-client';
import { recordBrokerTickTime } from '@/lib/market/chart-time-utils';
import {
  clearMarketDatasets,
  getMarketDataset,
  INITIAL_HISTORY_BARS,
  loadMoreMarketHistory,
  setMarketDataset,
  subscribeMarketDataset,
} from '@/lib/market/market-history-cache';
import { barTimeMatchesTimeframe, timeframeSeconds, upsertLiveBar } from '@/lib/market/market-series-utils';
import { tickBus } from '@/lib/market/tick-bus';
import { mergeLiveTickIntoResampledBar, resampleBars, resolveFetchPlan } from '@/lib/market/timeframe-utils';
import { loadPersistedRiskGuards } from '@/lib/persistence/risk-guards-storage';
import { ingestBrokerSymbolsCatalog, useBrokerSymbolsStore } from '@/stores/broker-symbols-state';
import { isApiDataSourceReady, resolveRealtimeWsProvider, useDataSourceStore } from '@/stores/data-source-state';
import { useWatchlistStore } from '@/stores/watchlist-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { LiveTickEvent } from '@/lib/bridge/mt5-mappers';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';

export { clearMarketDatasets, getMarketDataset, loadMoreMarketHistory, subscribeMarketDataset };

const EMPTY_BAR = { time: 0, open: 0, high: 0, low: 0, close: 0, volume: 0 };

export function useMarketStream(activeSymbol: SymbolCode, activeTimeframe: Timeframe): void {
  const mt5Connected = useWorkspaceStore((s) => s.bridge.connected);
  const dataConfig = useDataSourceStore((s) => s.config);
  const dataStatus = useDataSourceStore((s) => s.status);
  const dataKeys = useDataSourceStore((s) => s.keyStatuses);
  const dataHydrated = useDataSourceStore((s) => s.hydrated);
  const switchVersion = useDataSourceStore((s) => s.switchVersion);
  const enabledKey = `${dataConfig.enabledSources.join(',')}|${(dataConfig.disabledSources ?? []).join(',')}`;
  const watchlistSymbols = useWatchlistStore((s) => s.symbols);
  const watchlistKey = watchlistSymbols.join(',');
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
    // Strictly isolate MT5 broker ticks from external Market Data API ticks to prevent price collisions
    const isMt5Mode = activeSourceRef.current === 'mt5';
    if (ev.source === 'mt5' && !isMt5Mode) return;
    if (ev.source === 'api' && isMt5Mode) return;
    const prevTs = lastTickTsRef.current.get(ev.symbol) ?? 0;
    if (ev.timestampMs > 0 && prevTs > 0 && ev.timestampMs + 250 < prevTs) return;
    if (ev.timestampMs > 0) {
      lastTickTsRef.current.set(ev.symbol, ev.timestampMs);
      recordBrokerTickTime(ev.timestampMs, Date.now(), ev.symbol);
    }
    const code = ev.symbol as SymbolCode;
    const spec = getSymbolSpec(code);
    const tf = activeTfRef.current;
    const plan = resolveFetchPlan(tf);
    const stepSec = timeframeSeconds(plan.nativeTf);
    const mid = Number(((ev.bid + ev.ask) / 2).toFixed(spec.precision));

    const ds = getMarketDataset(code, tf);
    const lastExisting = ds.bars.length > 0 ? ds.bars[ds.bars.length - 1] : null;
    const exactBarMatch =
      syncedTfRef.current === tf &&
      lastExisting !== null &&
      barTimeMatchesTimeframe(ev.bar.time, stepSec, plan.isResampled ? 0 : lastExisting.time, ev.timestampMs);

    const openDay = ds.openDayPrice || getMarketDataset(code, '15m').openDayPrice || lastExisting?.open || mid;
    let finalBar = EMPTY_BAR;
    if (lastExisting) {
      finalBar = exactBarMatch
        ? (plan.isResampled ? mergeLiveTickIntoResampledBar(lastExisting, ev.bar, ev.bid, tf) : ev.bar)
        : { ...lastExisting, high: Math.max(lastExisting.high, ev.bid), low: Math.min(lastExisting.low, ev.bid), close: ev.bid };
      upsertLiveBar(ds.bars, finalBar);
    }

    tickBus.publish({
      symbol: code, bid: ev.bid, ask: ev.ask, mid, spreadPips: ev.spreadPips, timestampMs: ev.timestampMs,
      bar: finalBar, change: mid - openDay, changePct: openDay > 0 ? ((mid - openDay) / openDay) * 100 : 0, ema21: mid, vwap: mid,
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
        lastApiLog = st.detail; useWorkspaceStore.getState().appendBridgeLog(st.lastError ? 'WARN' : 'INFO', `Data API · ${st.detail}`);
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
          if (isUp) { void useWorkspaceStore.getState().requestMt5DealsSync(90); void mt5Client.getSymbols(false).then(ingestBrokerSymbolsCatalog).catch(() => {}); }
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
    const plan = resolveFetchPlan(activeTimeframe);
    if (wsProvider === 'binance') return startBinanceRealtimeStream(activeSymbol, plan.wireTf, handleIncomingTick);
    if (wsProvider === 'coinbase') return startCoinbaseRealtimeStream(activeSymbol, plan.wireTf, handleIncomingTick);
    return startOkxRealtimeStream(activeSymbol, plan.wireTf, handleIncomingTick);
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
    let cancelled = false;
    let retryTimer: number | null = null;
    lastTickTsRef.current.delete(activeSymbol);
    const plan = resolveFetchPlan(activeTimeframe);
    const reqCount = Math.min(10_000, Math.max(INITIAL_HISTORY_BARS, INITIAL_HISTORY_BARS * plan.ratio));
    syncedTfRef.current = null;

    const retryDelays = activeSource === 'mt5' ? [900, 1_800, 3_000, 5_000] : [1_200];
    const loadPrimary = (attempt: number) => {
      void dataSourceClient
        .fetchHistory(activeSymbol, plan.wireTf, reqCount)
        .then((rawBars) => {
          if (cancelled) return;
          if (rawBars.length === 0 && attempt < retryDelays.length) {
            retryTimer = window.setTimeout(() => { if (!cancelled) loadPrimary(attempt + 1); }, retryDelays[attempt]);
            return;
          }
          const bars = plan.isResampled ? resampleBars(rawBars, activeTimeframe) : rawBars;
          const spec = getSymbolSpec(activeSymbol);
          const ds = setMarketDataset(activeSymbol, activeTimeframe, bars, spec.precision, true);
          const last = ds.bars[ds.bars.length - 1];
          if (last) {
            const prev = tickBus.getLatest(activeSymbol);
            const bid = prev?.bid ?? last.close;
            const ask = prev?.ask ?? last.close;
            const mid = Number(((bid + ask) / 2).toFixed(spec.precision));
            const openDay = ds.openDayPrice || last.open || mid;
            tickBus.publish({
              symbol: activeSymbol, bid, ask, mid,
              spreadPips: prev?.spreadPips ?? 0, timestampMs: prev?.timestampMs ?? last.time * 1000,
              bar: last, change: mid - openDay, changePct: openDay > 0 ? ((mid - openDay) / openDay) * 100 : 0,
              ema21: ds.ema21[ds.ema21.length - 1]?.value ?? last.close,
              vwap: ds.vwap[ds.vwap.length - 1]?.value ?? last.close,
            }, true);
          }
        })
        .catch((err) => {
          if (cancelled) return;
          const msg = extractErrorMessage(err);
          const nonRetryable = /rate limit|quota|credit|429|api key|not configured|invalid/i.test(msg);
          if (attempt < retryDelays.length && !nonRetryable) {
            retryTimer = window.setTimeout(() => { if (!cancelled) loadPrimary(attempt + 1); }, retryDelays[attempt]);
            return;
          }
          useWorkspaceStore.getState().appendBridgeLog('WARN', `History load failed (${activeSymbol} ${activeTimeframe}): ${msg}`);
          if (activeSource !== 'mt5') {
            const cur = useDataSourceStore.getState().status;
            useDataSourceStore.getState().applyStatus({ ...cur, connected: false, streaming: false, lastError: msg, detail: msg });
          }
        });
    };

    loadPrimary(0);
    return () => { cancelled = true; if (retryTimer !== null) window.clearTimeout(retryTimer); };
  }, [feedReady, activeSource, switchVersion, dataConfig.oandaEnv, enabledKey, activeSymbol, activeTimeframe]);
}
