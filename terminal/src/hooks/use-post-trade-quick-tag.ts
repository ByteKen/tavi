import { useEffect, useRef } from 'react';
import { captureTradeChartPng } from '@/lib/bridge/trade-snapshot-utils';
import { coalesceClosedDealsForPrompt } from '@/lib/history/journal-edge-utils';
import { parseTradeDate } from '@/lib/history/history-format-utils';
import { useDataSourceStore } from '@/stores/data-source-state';
import { useQuickTagStore } from '@/stores/quick-tag-state';
import { useReplayStore } from '@/stores/replay-state';
import { useUiPrefsStore } from '@/stores/ui-prefs-state';
import { useWorkspaceStore } from '@/stores/workspace-state';

const RECENT_CLOSE_WINDOW_MS = 180_000;
const MAX_BURST_DEALS_AUTO = 40;

/**
 * Watches live MT5 deal closes and queues a non-intrusive 1-click Post-Trade Quick-Tag prompt.
 * Strictly skipped on initial hydration/sync, in Paper mode, in Bar Replay (SIM), or when muted.
 */
export function usePostTradeQuickTag(): void {
  const seenIdsRef = useRef<Set<string>>(new Set());
  const seededRef = useRef(false);

  useEffect(() => {
    const seedCurrent = () => {
      for (const rec of useWorkspaceStore.getState().history) {
        seenIdsRef.current.add(rec.id);
      }
      if (useWorkspaceStore.getState().history.length > 0) seededRef.current = true;
    };
    seedCurrent();

    const unsub = useWorkspaceStore.subscribe((state, prev) => {
      if (state.history === prev.history) return;

      const unseen = state.history.filter((rec) => !seenIdsRef.current.has(rec.id));
      for (const rec of unseen) seenIdsRef.current.add(rec.id);

      // Treat initial hydration or historical backfill syncs strictly as seed data
      if (!seededRef.current) {
        seededRef.current = true;
        return;
      }
      if (unseen.length === 0 || unseen.length > MAX_BURST_DEALS_AUTO) return;

      // Respect Paper mode, Bar Replay SIM, disconnected state, and user preference
      if (!useUiPrefsStore.getState().prefs.postTradeQuickTag) return;
      if (useDataSourceStore.getState().config.activeSource !== 'mt5') return;
      if (useReplayStore.getState().status !== 'idle') return;
      if (!state.bridge.connected) return;

      const nowMs = Date.now();
      const taggedTradeIds = new Set(state.journal.map((j) => j.tradeId).filter(Boolean));
      const fresh = unseen.filter((rec) => {
        if (taggedTradeIds.has(rec.id)) return false;
        const closedAt = parseTradeDate(rec.closedAtUtc);
        if (!closedAt) return false;
        const ageMs = Math.abs(nowMs - closedAt.getTime());
        return ageMs <= RECENT_CLOSE_WINDOW_MS;
      });
      if (fresh.length === 0) return;

      const prompts = coalesceClosedDealsForPrompt(fresh);
      const enqueueAuto = useQuickTagStore.getState().enqueueAuto;
      for (const prompt of prompts) {
        const shot = captureTradeChartPng(prompt.plotDeal ?? prompt.primaryDeal)?.dataUrl;
        enqueueAuto(prompt, state.timeframe, shot);
      }
    });

    return unsub;
  }, []);
}
