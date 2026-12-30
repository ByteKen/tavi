import { useEffect, useMemo, useState } from 'react';
import { getMarketDataset, subscribeMarketDataset } from '@/hooks/use-market-stream';
import { buildClosedTradeOverlays } from '@/lib/drawings/closed-trade-overlay-utils';
import { getBrokerOffsetSec, subscribeBrokerOffset } from '@/lib/market/chart-time-utils';
import { useIsPaperMode, usePaperTradingStore } from '@/stores/paper-trading-state';
import { useReplayStore } from '@/stores/replay-state';
import { useTradeReviewStore } from '@/stores/trade-review-actions';
import { useUiPrefsStore } from '@/stores/ui-prefs-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { ClosedTradeOverlayItem } from '@/lib/drawings/closed-trade-overlay-utils';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';

/** Computes visible closed-trade chart overlays for `(symbol, timeframe)` when enabled. */
export function useClosedTradeOverlays(
  symbol: SymbolCode,
  timeframe: Timeframe,
  hasBars: boolean,
): { overlays: ClosedTradeOverlayItem[]; focusedTradeId: string | null } {
  const showClosed = useUiPrefsStore((s) => s.prefs.showClosedTradesOnChart);
  const wsHistory = useWorkspaceStore((s) => s.history);
  const paperMode = useIsPaperMode();
  const paperHistory = usePaperTradingStore((s) => s.account.history);
  const replayActive = useReplayStore((s) => s.status === 'active');
  const focusedTradeId = useTradeReviewStore((s) => s.focusedTradeId);
  const [barRev, setBarRev] = useState(0);

  useEffect(() => {
    if (!showClosed || replayActive) return;
    const unsubBars = subscribeMarketDataset(symbol, timeframe, () => setBarRev((n) => n + 1));
    const unsubOff = subscribeBrokerOffset(() => setBarRev((n) => n + 1));
    return () => { unsubBars(); unsubOff(); };
  }, [showClosed, replayActive, symbol, timeframe]);

  const trades = paperMode ? paperHistory : wsHistory;

  const overlays = useMemo(() => {
    void barRev;
    if (!showClosed || replayActive || !hasBars || trades.length === 0) return [];
    const bars = getMarketDataset(symbol, timeframe).bars;
    return buildClosedTradeOverlays(trades, symbol, bars, undefined, getBrokerOffsetSec());
  }, [showClosed, replayActive, hasBars, trades, symbol, timeframe, barRev]);

  return { overlays, focusedTradeId };
}
