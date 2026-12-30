import { getSymbolSpec } from '@/constants/symbols';
import { modifyPaperPosition } from '@/lib/backtest/replay-broker-engine';
import { extractErrorMessage, mt5Client } from '@/lib/bridge/mt5-client';
import { modifyLivePaperPosition } from '@/lib/paper/live-paper-broker';
import { resolvePositionPnl } from '@/lib/risk/bulk-close-utils';
import { formatPrice } from '@/lib/risk/risk-utils';
import { isLivePaperModeActive, usePaperTradingStore } from './paper-trading-state';
import { useReplayStore } from './replay-state';
import { executeCloseTargetPositions } from './workspace-bulk-close';
import { useWorkspaceStore } from './workspace-state';
import type { Position, SymbolCode } from '@/lib/market/market.types';
import type { BulkCloseSummary } from './workspace-bulk-close';

export interface ClusterModifySummary {
  attempted: number;
  updated: number;
  failed: number;
  firstError: string | null;
}

export interface ClusterCloseOptions {
  fraction?: number;
  filter?: 'all' | 'profit' | 'loss';
}

export interface ClusterProtectionPatch {
  /** Undefined leaves each layer's existing SL intact; 0 clears SL; >0 sets unified SL. */
  sl?: number;
  /** Undefined leaves each layer's existing TP intact; 0 clears TP; >0 sets unified TP. */
  tp?: number;
}

function filterTargets(
  positions: readonly Position[],
  ids: readonly string[],
  filter: 'all' | 'profit' | 'loss',
  getMark: (sym: SymbolCode) => number | null | undefined,
): Position[] {
  const idSet = new Set(ids);
  const selected = positions.filter((p) => idSet.has(p.id));
  if (filter === 'all') return selected;
  return selected.filter((p) => {
    const pnl = resolvePositionPnl(p, getMark);
    return filter === 'profit' ? pnl > 0 : pnl < 0;
  });
}

/** Closes a specific subset of layered positions cleanly across Replay, Paper, and Live MT5. */
export async function executeClusterClose(
  ids: readonly string[],
  opts: ClusterCloseOptions = {},
): Promise<BulkCloseSummary> {
  const fraction = opts.fraction ?? 1;
  const filter = opts.filter ?? 'all';
  return executeCloseTargetPositions({
    selectTargets: (positions, getMark) => filterTargets(positions, ids, filter, getMark),
    fraction,
    noun: 'layer',
    prefixAllOnFullSuccess: false,
  });
}

/** Applies a unified SL and/or TP across all layers in a cluster (sequentially for MT5 EA safety). */
export async function executeClusterModifyProtection(
  ids: readonly string[],
  patch: ClusterProtectionPatch,
): Promise<ClusterModifySummary> {
  if (ids.length === 0 || (patch.sl === undefined && patch.tp === undefined)) {
    return { attempted: 0, updated: 0, failed: 0, firstError: null };
  }
  const idSet = new Set(ids);

  const replay = useReplayStore.getState();
  if (replay.status === 'active') {
    const targets = replay.paper.positions.filter((p) => idSet.has(p.id));
    if (targets.length === 0) return { attempted: 0, updated: 0, failed: 0, firstError: null };
    let nextPaper = replay.paper;
    for (const pos of targets) {
      nextPaper = modifyPaperPosition(nextPaper, pos.id, patch.sl ?? pos.sl, patch.tp ?? pos.tp, getSymbolSpec(pos.symbol));
    }
    useReplayStore.setState({
      paper: nextPaper,
      paperNotice: `SIM Updated SL/TP on ${targets.length} layer${targets.length === 1 ? '' : 's'}`,
      paperError: null,
    });
    return { attempted: targets.length, updated: targets.length, failed: 0, firstError: null };
  }

  if (isLivePaperModeActive()) {
    const store = usePaperTradingStore.getState();
    const targets = store.account.positions.filter((p) => idSet.has(p.id));
    if (targets.length === 0) return { attempted: 0, updated: 0, failed: 0, firstError: null };
    let nextAcc = store.account;
    for (const pos of targets) {
      nextAcc = modifyLivePaperPosition(nextAcc, pos.id, patch.sl ?? pos.sl, patch.tp ?? pos.tp, getSymbolSpec(pos.symbol));
    }
    const spec = getSymbolSpec(targets[0].symbol);
    const slTag = patch.sl !== undefined ? `SL ${patch.sl > 0 ? formatPrice(patch.sl, spec.precision) : 'OFF'}` : null;
    const tpTag = patch.tp !== undefined ? `TP ${patch.tp > 0 ? formatPrice(patch.tp, spec.precision) : 'OFF'}` : null;
    const detail = [slTag, tpTag].filter(Boolean).join(' · ');
    const notice = `PAPER Updated ${targets.length} ${targets[0].symbol} layer${targets.length === 1 ? '' : 's'} (${detail})`;
    store.applyAccountBatch(nextAcc, notice);
    useWorkspaceStore.getState().appendBridgeLog('INFO', notice);
    return { attempted: targets.length, updated: targets.length, failed: 0, firstError: null };
  }

  const ws = useWorkspaceStore.getState();
  const targets = ws.positions.filter((p) => idSet.has(p.id));
  if (targets.length === 0) return { attempted: 0, updated: 0, failed: 0, firstError: null };

  let updated = 0;
  let failed = 0;
  let firstError: string | null = null;
  const appliedMap = new Map<string, { sl: number; tp: number }>();

  for (const pos of targets) {
    const nextSl = patch.sl ?? pos.sl;
    const nextTp = patch.tp ?? pos.tp;
    try {
      if (mt5Client.isNative()) await mt5Client.modifyPosition(pos.id, nextSl, nextTp);
      appliedMap.set(pos.id, { sl: nextSl, tp: nextTp });
      updated++;
    } catch (err) {
      failed++;
      const msg = extractErrorMessage(err);
      if (!firstError) firstError = msg;
      useWorkspaceStore.getState().appendBridgeLog('WARN', `Modify #${pos.id} failed: ${msg}`);
    }
  }

  if (appliedMap.size > 0) {
    const spec = getSymbolSpec(targets[0].symbol);
    const slTag = patch.sl !== undefined ? `SL ${patch.sl > 0 ? formatPrice(patch.sl, spec.precision) : 'OFF'}` : null;
    const tpTag = patch.tp !== undefined ? `TP ${patch.tp > 0 ? formatPrice(patch.tp, spec.precision) : 'OFF'}` : null;
    const msg = `Modified ${updated}/${targets.length} ${targets[0].symbol} layers · ${[slTag, tpTag].filter(Boolean).join(' · ')}`;
    useWorkspaceStore.setState((s) => ({
      positions: s.positions.map((p) => { const hit = appliedMap.get(p.id); return hit ? { ...p, sl: hit.sl, tp: hit.tp } : p; }),
      orderNotice: msg,
      guardError: failed > 0 ? (firstError ?? `Failed on ${failed} layer(s)`) : null,
    }));
    useWorkspaceStore.getState().appendBridgeLog('INFO', msg);
  } else if (failed > 0) {
    useWorkspaceStore.setState({ guardError: firstError ?? `Failed to modify ${failed} layer(s)` });
  }
  return { attempted: targets.length, updated, failed, firstError };
}
