import { getSymbolSpec } from '@/constants/symbols';
import { extractErrorMessage, mt5Client } from '@/lib/bridge/mt5-client';
import { tickBus } from '@/lib/market/tick-bus';
import { closeLivePaperPosition, computePaperCloseLots } from '@/lib/paper/live-paper-broker';
import { workspaceStorage } from '@/lib/persistence/workspace-storage';
import { selectPositionsForCloseScope } from '@/lib/risk/bulk-close-utils';
import { isLivePaperModeActive, usePaperTradingStore } from './paper-trading-state';
import { getReplaySimulatedQuote, useReplayStore } from './replay-state';
import {
  applyClosePosition,
  applyConfirmedClosePositions,
  computeTodayRealizedPnl,
} from './workspace-actions-utils';
import { useWorkspaceStore } from './workspace-state';
import type { BulkCloseScope } from '@/lib/risk/bulk-close-utils';
import type { Position, SymbolCode } from '@/lib/market/market.types';

export interface BulkCloseSummary {
  attempted: number;
  closed: number;
  failed: number;
  firstError: string | null;
}

export interface ClosePositionsExecutionOptions {
  selectTargets: (
    positions: readonly Position[],
    getMark: (sym: SymbolCode) => number | null | undefined,
  ) => Position[];
  fraction?: number;
  noun: 'position' | 'layer';
  prefixAllOnFullSuccess?: boolean;
}

function liveMarkFor(symbol: SymbolCode): number | null {
  return tickBus.getLatest(symbol)?.mid ?? null;
}

/** Bid for closing LONG, Ask for closing SHORT; falls back to mid or entry. */
function liveExitFor(pos: Position): number {
  const q = tickBus.getLatest(pos.symbol);
  if (q && q.bid > 0 && q.ask > 0) return pos.side === 'LONG' ? q.bid : q.ask;
  return q?.mid ?? pos.entry;
}

function pluralize(noun: 'position' | 'layer', count: number): string {
  return `${noun}${count === 1 ? '' : 's'}`;
}

/** Shared sequential close executor across Replay, Live Paper, Simulated Fallback, and Native MT5. */
export async function executeCloseTargetPositions(
  opts: ClosePositionsExecutionOptions,
): Promise<BulkCloseSummary> {
  const fraction = opts.fraction ?? 1;
  const pctTag = fraction < 1 ? ` (${Math.round(fraction * 100)}%)` : '';

  const replay = useReplayStore.getState();
  if (replay.status === 'active') {
    const simMid = getReplaySimulatedQuote()?.mid ?? null;
    const targets = opts.selectTargets(replay.paper.positions, () => simMid);
    for (const pos of targets) {
      useReplayStore.getState().closePaperPosition(pos.id, fraction);
    }
    if (targets.length > 1) {
      useReplayStore.setState({
        paperNotice: `SIM Closed ${targets.length} ${opts.noun}s${pctTag}`,
        paperError: null,
      });
    }
    return { attempted: targets.length, closed: targets.length, failed: 0, firstError: null };
  }

  if (isLivePaperModeActive()) {
    const store = usePaperTradingStore.getState();
    const targets = opts.selectTargets(store.account.positions, liveMarkFor);
    if (targets.length === 0) return { attempted: 0, closed: 0, failed: 0, firstError: null };
    let nextAcc = store.account;
    let closed = 0;
    const nowIso = new Date().toISOString();
    for (const pos of targets) {
      const res = closeLivePaperPosition(nextAcc, pos.id, liveExitFor(pos), fraction, getSymbolSpec(pos.symbol), nowIso);
      if (res.closedRecord) { nextAcc = res.account; closed++; }
    }
    const notice = closed > 0 ? `PAPER Closed ${closed} ${pluralize(opts.noun, closed)}${pctTag}` : null;
    store.applyAccountBatch(nextAcc, notice);
    if (notice) useWorkspaceStore.getState().appendBridgeLog('FILL', notice);
    return { attempted: targets.length, closed, failed: 0, firstError: null };
  }

  const ws = useWorkspaceStore.getState();
  if (!ws.bridge.connected) return { attempted: 0, closed: 0, failed: 0, firstError: null };
  const eligible = opts.selectTargets(ws.positions, liveMarkFor).filter(
    (p) => !ws.closingPositionIds.includes(p.id),
  );
  if (eligible.length === 0) return { attempted: 0, closed: 0, failed: 0, firstError: null };

  if (!mt5Client.isNative()) {
    return closeAllSimulatedFallback(eligible, fraction);
  }

  const ids = eligible.map((p) => p.id);
  useWorkspaceStore.setState((cur) => ({
    guardError: null,
    closingPositionIds: Array.from(new Set([...cur.closingPositionIds, ...ids])),
  }));

  let closed = 0;
  let failed = 0;
  let firstError: string | null = null;

  // Close sequentially so MT5's single-threaded EA queue never times out behind earlier layers.
  for (const target of eligible) {
    const closeLots = fraction >= 1 ? 0 : computePaperCloseLots(target, fraction);
    const closedVol = fraction >= 1 ? target.lots : closeLots;
    const exitPx = liveExitFor(target);
    const spec = getSymbolSpec(target.symbol);
    try {
      await mt5Client.closePosition(target.id, closeLots);
      closed++;
      useWorkspaceStore.setState((cur) => ({
        closingPositionIds: cur.closingPositionIds.filter((x) => x !== target.id),
        positions: applyConfirmedClosePositions(cur.positions, target.id, closedVol),
      }));
      useWorkspaceStore.getState().appendBridgeLog(
        'FILL',
        `MT5 closed ${closedVol.toFixed(2)} ${target.symbol} #${target.id} @ ~${exitPx.toFixed(spec.precision)}`,
        useWorkspaceStore.getState().bridge.rttMs,
      );
    } catch (err) {
      failed++;
      const msg = extractErrorMessage(err);
      if (!firstError) firstError = msg;
      useWorkspaceStore.setState((cur) => ({
        closingPositionIds: cur.closingPositionIds.filter((x) => x !== target.id),
      }));
      useWorkspaceStore.getState().appendBridgeLog('WARN', `Close #${target.id} failed: ${msg}`);
    }
  }

  const allPrefix = opts.prefixAllOnFullSuccess ? 'all ' : '';
  const notice =
    closed > 0
      ? failed > 0
        ? `Closed ${closed}/${eligible.length} ${opts.noun}s (${failed} failed)`
        : `Closed ${allPrefix}${closed} ${pluralize(opts.noun, closed)}`
      : null;

  useWorkspaceStore.setState({
    orderNotice: notice,
    guardError: failed > 0 ? (firstError ?? `Failed to close ${failed} ${opts.noun}(s).`) : null,
  });
  return { attempted: eligible.length, closed, failed, firstError };
}

export async function executeBulkClosePositions(
  scope: BulkCloseScope,
  activeSymbol: SymbolCode,
): Promise<BulkCloseSummary> {
  return executeCloseTargetPositions({
    selectTargets: (positions, getMark) => selectPositionsForCloseScope(positions, scope, activeSymbol, getMark),
    fraction: 1,
    noun: 'position',
    prefixAllOnFullSuccess: true,
  });
}

function closeAllSimulatedFallback(targets: readonly Position[], fraction: number): BulkCloseSummary {
  let closed = 0;
  for (const target of targets) {
    const cur = useWorkspaceStore.getState();
    const res = applyClosePosition(cur.positions, target.id, liveExitFor(target), fraction, cur.bridge.rttMs);
    if (!res) continue;
    closed++;
    const nextHistory = [res.historyRecord, ...cur.history];
    useWorkspaceStore.setState((s) => ({
      realizedDayPnl: computeTodayRealizedPnl(nextHistory),
      positions: res.nextPositions,
      history: nextHistory,
      logs: [res.log, ...s.logs],
    }));
    void workspaceStorage.appendTradeHistory(res.historyRecord, nextHistory);
  }
  return { attempted: targets.length, closed, failed: 0, firstError: null };
}
