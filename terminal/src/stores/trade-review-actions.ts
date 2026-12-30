import { create } from 'zustand';
import { getSymbolSpec } from '@/constants/symbols';
import { getMarketDataset } from '@/hooks/use-market-stream';
import { dataSourceClient } from '@/lib/bridge/data-source-client';
import { mt5Client } from '@/lib/bridge/mt5-client';
import { resolveTradeBarWindow } from '@/lib/history/live-trade-excursion-utils';
import { parseTradeDate } from '@/lib/history/performance-calendar-utils';
import { eventUtcMsToChartSec, getBrokerOffsetSec } from '@/lib/market/chart-time-utils';
import { setMarketDataset } from '@/lib/market/market-history-cache';
import { resampleBars, resolveFetchPlan } from '@/lib/market/timeframe-utils';
import { formatSignedMoney } from '@/lib/risk/risk-utils';
import { useDataSourceStore } from './data-source-state';
import { useReplayStore } from './replay-state';
import { toast } from './toast-state';
import { useUiPrefsStore } from './ui-prefs-state';
import { useWorkspaceStore } from './workspace-state';
import type { TradeHistoryRecord } from '@/lib/drawings/drawing.types';
import type { Bar, SymbolCode, Timeframe } from '@/lib/market/market.types';

export interface ChartTradeFocusTarget {
  symbol: SymbolCode;
  timeSec: number;
  tradeId: string;
  seq: number;
}

interface TradeReviewState {
  focusTarget: ChartTradeFocusTarget | null;
  focusedTradeId: string | null;
  setFocusTarget: (target: ChartTradeFocusTarget | null) => void;
  clearFocusedTrade: () => void;
}

let focusSeq = 0;
let clearHighlightTimer: number | null = null;

export const useTradeReviewStore = create<TradeReviewState>((set) => ({
  focusTarget: null,
  focusedTradeId: null,
  setFocusTarget: (focusTarget) =>
    set({ focusTarget, focusedTradeId: focusTarget?.tradeId ?? null }),
  clearFocusedTrade: () => set({ focusedTradeId: null }),
}));

/** Loads cached or remote bars for `(symbol, timeframe)` so Trade Replay & MAE/MFE work on any symbol. */
export async function ensureBarsForTradeReview(symbol: SymbolCode, timeframe: Timeframe): Promise<Bar[]> {
  const existing = getMarketDataset(symbol, timeframe).bars;
  if (existing.length >= 20) return existing;

  const plan = resolveFetchPlan(timeframe);
  const count = Math.min(2000, Math.max(600, 300 * plan.ratio));
  const activeSource = useDataSourceStore.getState().config.activeSource;

  try {
    let raw: Bar[] = [];
    if (activeSource === 'mt5' && mt5Client.isNative() && useWorkspaceStore.getState().bridge.connected) {
      raw = await mt5Client.fetchHistory(symbol, plan.nativeTf, count);
    } else if (activeSource !== 'mt5') {
      raw = await dataSourceClient.fetchHistory(symbol, plan.nativeTf, count);
    }
    if (raw.length > 0) {
      const bars = plan.isResampled ? resampleBars(raw, timeframe) : raw;
      if (bars.length > 0) {
        setMarketDataset(symbol, timeframe, bars, getSymbolSpec(symbol).precision);
        return bars;
      }
    }
  } catch {
    // Fallback to any already-cached bars below
  }
  return existing;
}

/** Switches chart to `record.symbol`, enables Closed Trade Plots, and glides viewport onto the deal. */
export function jumpToClosedTrade(record: TradeHistoryRecord): void {
  const dt = parseTradeDate(record.openedAtUtc ?? record.closedAtUtc) ?? parseTradeDate(record.closedAtUtc);
  if (!dt) return;

  const ws = useWorkspaceStore.getState();
  ws.setHistoryModalOpen(false);
  if (ws.symbol !== record.symbol) ws.setSymbol(record.symbol);

  const prefs = useUiPrefsStore.getState();
  if (!prefs.prefs.showClosedTradesOnChart) {
    prefs.updatePrefs({ showClosedTradesOnChart: true });
  }

  focusSeq += 1;
  useTradeReviewStore.getState().setFocusTarget({
    symbol: record.symbol,
    timeSec: eventUtcMsToChartSec(dt.getTime(), getBrokerOffsetSec()),
    tradeId: record.id,
    seq: focusSeq,
  });

  if (clearHighlightTimer !== null) window.clearTimeout(clearHighlightTimer);
  clearHighlightTimer = window.setTimeout(() => {
    clearHighlightTimer = null;
    useTradeReviewStore.getState().clearFocusedTrade();
  }, 6500);

  toast.info(
    `Viewing ${record.symbol} ${record.side}`,
    `${formatSignedMoney(record.realizedPnl)} · Closed trade plots enabled`,
    { dedupeKey: 'trade-jump' },
  );
}

/** Opens Bar Replay (SIM) cut 20 bars before `record`'s entry so the trader can re-trade the setup blind. */
export async function replayClosedTrade(record: TradeHistoryRecord): Promise<void> {
  const ws = useWorkspaceStore.getState();
  const tf = ws.timeframe;
  ws.setHistoryModalOpen(false);
  if (ws.symbol !== record.symbol) ws.setSymbol(record.symbol);

  const bars = await ensureBarsForTradeReview(record.symbol, tf);
  if (bars.length < 25) {
    toast.warning('Not enough chart history', `Load ${record.symbol} (${tf}) candles first to replay this trade.`, { dedupeKey: 'trade-replay' });
    return;
  }

  const win = resolveTradeBarWindow(record, bars, getBrokerOffsetSec());
  if (!win) {
    toast.warning('Trade outside loaded candle range', `Scroll back on ${record.symbol} or switch to a higher timeframe.`, { dedupeKey: 'trade-replay' });
    return;
  }

  const cutIdx = Math.max(1, win.openIdx - 20);
  const sourceLabel = useDataSourceStore.getState().config.activeSource === 'mt5' ? 'MT5' : 'API';
  useReplayStore.getState().startReplayAt(cutIdx, bars, record.symbol, tf, sourceLabel);

  toast.success(
    `Replaying ${record.symbol} setup`,
    `Cut 20 bars before ${record.side} entry (${tf})`,
    { dedupeKey: 'trade-replay' },
  );
}
