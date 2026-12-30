import { create } from 'zustand';
import { captureTradeChartPng } from '@/lib/bridge/trade-snapshot-utils';
import { parseTradeDate } from '@/lib/history/history-format-utils';
import { CLEAN_EXECUTION_TAG, mergePlotDeals } from '@/lib/history/journal-edge-utils';
import { eventUtcMsToChartSec, getBrokerOffsetSec } from '@/lib/market/chart-time-utils';
import { getMarketDataset, loadMoreMarketHistory } from '@/lib/market/market-history-cache';
import { workspaceStorage } from '@/lib/persistence/workspace-storage';
import { formatSignedMoney } from '@/lib/risk/risk-utils';
import { useDrawingStore } from '@/stores/drawing-state';
import { toast } from '@/stores/toast-state';
import { ensureBarsForTradeReview } from '@/stores/trade-review-actions';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { JournalEntry, JournalOutcome, TradeHistoryRecord } from '@/lib/drawings/drawing.types';
import type { Timeframe } from '@/lib/market/market.types';
import type { CoalescedDealPrompt } from '@/lib/history/journal-edge-utils';

export interface QuickTagItem {
  id: string;
  trade: TradeHistoryRecord;
  plotTrade: TradeHistoryRecord;
  layerCount: number;
  totalLots: number;
  totalPnl: number;
  avgR: number;
  timeframe: Timeframe;
  screenshotDataUrl?: string;
  queuedAtMs: number;
  manual: boolean;
}

export interface SaveQuickTagInput {
  setupTag: string;
  mistakeTags: string[];
  note: string;
  screenshotDataUrl?: string | null;
}

interface QuickTagStore {
  queue: QuickTagItem[];
  enqueueAuto: (prompt: CoalescedDealPrompt, timeframe: Timeframe, screenshotDataUrl?: string) => void;
  openForTrade: (trade: TradeHistoryRecord) => void;
  setCurrentScreenshot: (dataUrl: string | undefined) => void;
  captureTradePlotForCurrent: () => Promise<boolean>;
  dismissCurrent: () => void;
  saveCurrent: (input: SaveQuickTagInput) => JournalEntry | null;
  clearAll: () => void;
}

const MAX_QUEUE = 3;
const COALESCE_WINDOW_MS = 2_500;

function deriveOutcome(pnl: number): JournalOutcome {
  if (pnl > 0.004) return 'WIN';
  if (pnl < -0.004) return 'LOSS';
  return 'BE';
}

function deriveGrade(mistakeTags: readonly string[], pnl: number): JournalEntry['grade'] {
  const mistakes = mistakeTags.filter((t) => t !== CLEAN_EXECUTION_TAG);
  if (mistakes.length === 0) return pnl > 0.004 ? 'A+' : 'A';
  if (mistakes.length === 1) return 'B';
  return 'C';
}

function nextPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

export const useQuickTagStore = create<QuickTagStore>((set, get) => ({
  queue: [],

  enqueueAuto: (prompt, timeframe, screenshotDataUrl) => {
    const now = Date.now();
    set((s) => {
      if (s.queue.some((q) => q.trade.id === prompt.primaryDeal.id)) return s;
      const recentIdx = s.queue.findIndex(
        (q) =>
          !q.manual &&
          q.trade.symbol === prompt.primaryDeal.symbol &&
          q.trade.side === prompt.primaryDeal.side &&
          now - q.queuedAtMs <= COALESCE_WINDOW_MS,
      );
      if (recentIdx >= 0) {
        const cur = s.queue[recentIdx];
        const mergedPlot = mergePlotDeals(cur.plotTrade, prompt.plotDeal ?? prompt.primaryDeal);
        const refreshedShot = captureTradeChartPng(mergedPlot)?.dataUrl;
        const next = [...s.queue];
        next[recentIdx] = {
          ...cur,
          plotTrade: mergedPlot,
          layerCount: cur.layerCount + prompt.layerCount,
          totalLots: cur.totalLots + prompt.totalLots,
          totalPnl: cur.totalPnl + prompt.totalPnl,
          screenshotDataUrl: refreshedShot ?? cur.screenshotDataUrl ?? screenshotDataUrl,
        };
        return { queue: next };
      }
      const nextItem: QuickTagItem = {
        id: `qt-${prompt.primaryDeal.id}`,
        trade: prompt.primaryDeal,
        plotTrade: prompt.plotDeal ?? prompt.primaryDeal,
        layerCount: prompt.layerCount,
        totalLots: prompt.totalLots,
        totalPnl: prompt.totalPnl,
        avgR: prompt.avgR,
        timeframe,
        screenshotDataUrl,
        queuedAtMs: now,
        manual: false,
      };
      return { queue: [...s.queue, nextItem].slice(-MAX_QUEUE) };
    });
  },

  openForTrade: (trade) => {
    const ws = useWorkspaceStore.getState();
    const existing = ws.journal.find((j) => j.tradeId === trade.id);
    const verifiedShot = existing?.screenshotDataUrl ?? captureTradeChartPng(trade)?.dataUrl;
    const item: QuickTagItem = {
      id: `qt-${trade.id}`,
      trade,
      plotTrade: trade,
      layerCount: 1,
      totalLots: trade.lots,
      totalPnl: trade.realizedPnl,
      avgR: trade.rMultiple,
      timeframe: ws.timeframe,
      screenshotDataUrl: verifiedShot,
      queuedAtMs: Date.now(),
      manual: true,
    };
    set((s) => ({
      queue: [item, ...s.queue.filter((q) => q.trade.id !== trade.id)].slice(0, MAX_QUEUE),
    }));
  },

  setCurrentScreenshot: (dataUrl) =>
    set((s) => {
      if (s.queue.length === 0) return s;
      const next = [...s.queue];
      next[0] = { ...next[0], screenshotDataUrl: dataUrl };
      return { queue: next };
    }),

  captureTradePlotForCurrent: async () => {
    const item = get().queue[0];
    if (!item) return false;
    const plotTarget = item.plotTrade ?? item.trade;
    const immediate = captureTradeChartPng(plotTarget);
    if (immediate?.dataUrl) {
      get().setCurrentScreenshot(immediate.dataUrl);
      return true;
    }

    const ws = useWorkspaceStore.getState();
    const tf = ws.timeframe;
    if (ws.symbol !== plotTarget.symbol) ws.setSymbol(plotTarget.symbol);
    let bars = await ensureBarsForTradeReview(plotTarget.symbol, tf);
    const closedMs = parseTradeDate(plotTarget.closedAtUtc)?.getTime() ?? 0;
    const closedChartSec = closedMs > 0 ? eventUtcMsToChartSec(closedMs, getBrokerOffsetSec()) : 0;
    for (let page = 0; page < 2 && closedChartSec > 0 && bars.length > 0 && closedChartSec < bars[0].time; page += 1) {
      const added = await loadMoreMarketHistory(plotTarget.symbol, tf);
      if (added <= 0) break;
      bars = getMarketDataset(plotTarget.symbol, tf).bars;
    }
    await nextPaint();
    const captured = captureTradeChartPng(plotTarget);
    if (captured?.dataUrl) {
      if (get().queue[0]?.id === item.id) get().setCurrentScreenshot(captured.dataUrl);
      return true;
    }
    toast.info('Trade outside loaded candles', 'Switch to a higher timeframe (1H / 4H) and retry Plot Trade');
    return false;
  },

  dismissCurrent: () => set((s) => ({ queue: s.queue.slice(1) })),

  clearAll: () => set({ queue: [] }),

  saveCurrent: ({ setupTag, mistakeTags, note, screenshotDataUrl }) => {
    const item = get().queue[0];
    if (!item) return null;

    const cleanSetup = setupTag.trim() || 'Setup';
    const cleanExec = Array.from(new Set(mistakeTags.map((t) => t.trim()).filter(Boolean)));
    const nowIso = new Date().toISOString();
    const ws = useWorkspaceStore.getState();
    const pinnedDrawings = useDrawingStore.getState().drawings.filter((d) => d.pinnedToAgent && d.symbol === item.trade.symbol).length;
    const existing = ws.journal.find((j) => j.tradeId === item.trade.id);

    const layersLabel = item.layerCount > 1 ? ` ×${item.layerCount}` : '';
    const autoNote =
      note.trim() ||
      `${item.trade.symbol} ${item.trade.side}${layersLabel} (${item.totalLots.toFixed(2)} lots) · ${formatSignedMoney(item.totalPnl)}${cleanExec.length > 0 ? ` · ${cleanExec.join(', ')}` : ''}`;

    const resolvedShot = screenshotDataUrl === undefined
      ? item.screenshotDataUrl
      : (screenshotDataUrl || undefined);

    const entry: JournalEntry = {
      id: existing ? existing.id : `jrn-${Date.now()}`,
      symbol: item.trade.symbol,
      timeframe: item.timeframe,
      title: existing?.title ?? `${item.trade.symbol} ${item.trade.side}${layersLabel} · ${cleanSetup}`,
      tag: cleanSetup,
      setupTag: cleanSetup,
      grade: deriveGrade(cleanExec, item.totalPnl),
      bias: item.trade.side === 'LONG' ? 'BULLISH' : 'BEARISH',
      outcome: deriveOutcome(item.totalPnl),
      note: autoNote,
      pinnedDrawings: existing?.pinnedDrawings ?? pinnedDrawings,
      screenshotDataUrl: resolvedShot,
      createdAtUtc: existing ? existing.createdAtUtc : (item.trade.closedAtUtc || nowIso),
      updatedAtUtc: existing ? nowIso : undefined,
      tradeId: item.trade.id,
      mistakeTags: cleanExec.length > 0 ? cleanExec : undefined,
      realizedPnl: item.totalPnl,
      rMultiple: item.avgR !== 0 ? item.avgR : undefined,
      autoCaptured: existing?.autoCaptured ?? !item.manual,
    };

    const next = existing
      ? ws.journal.map((j) => (j.id === existing.id ? entry : j))
      : [entry, ...ws.journal];
    useWorkspaceStore.setState({ journal: next });
    void workspaceStorage.saveJournalEntry(entry, next);
    set((s) => ({ queue: s.queue.slice(1) }));
    toast.success('Trade tagged', `${item.trade.symbol} · ${cleanSetup}${cleanExec.length > 0 ? ` · ${cleanExec[0]}` : ''}`);
    return entry;
  },
}));
