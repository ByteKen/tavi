import { useEffect } from 'react';
import { mt5Client } from '@/lib/bridge/mt5-client';
import { fetchChartHistoryWithRetry } from '@/lib/market/market-stream-utils';
import { isApiDataSourceReady, useDataSourceStore } from '@/stores/data-source-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';

export interface PaneSeriesTarget {
  symbol: SymbolCode;
  timeframe: Timeframe;
}

/**
 * Hydrates market bar history for visible secondary split-chart panes using the shared
 * retry backoff (aborting cleanly on non-retryable quota/auth errors).
 */
export function useSecondaryPaneStreams(targets: readonly PaneSeriesTarget[]): void {
  const mt5Connected = useWorkspaceStore((s) => s.bridge.connected);
  const dataConfig = useDataSourceStore((s) => s.config);
  const dataKeys = useDataSourceStore((s) => s.keyStatuses);
  const dataHydrated = useDataSourceStore((s) => s.hydrated);
  const switchVersion = useDataSourceStore((s) => s.switchVersion);

  const activeSource = dataConfig.activeSource;
  const apiReady = isApiDataSourceReady(dataConfig, dataKeys);
  const feedReady = activeSource === 'mt5' ? mt5Connected : (dataHydrated && apiReady);
  const targetKey = targets.map((t) => `${t.symbol}:${t.timeframe}`).join('|');

  useEffect(() => {
    if (!mt5Client.isNative() || !feedReady || !targetKey) return;
    const cleanups = targetKey
      .split('|')
      .filter(Boolean)
      .map((pair) => {
        const [symbol, timeframe] = pair.split(':') as [SymbolCode, Timeframe];
        return fetchChartHistoryWithRetry({ symbol, timeframe, activeSource, skipIfMinBars: 200 });
      });
    return () => { for (const stop of cleanups) stop(); };
  }, [feedReady, activeSource, switchVersion, dataConfig.oandaEnv, targetKey]);
}
