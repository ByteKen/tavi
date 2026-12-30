import { getSymbolSpec } from '@/constants/symbols';
import { modifyPaperOrder } from '@/lib/backtest/replay-broker-engine';
import { extractErrorMessage, mt5Client } from '@/lib/bridge/mt5-client';
import { formatPrice } from '@/lib/risk/risk-utils';
import { isLivePaperModeActive, usePaperTradingStore } from './paper-trading-state';
import { useReplayStore } from './replay-state';
import { useWorkspaceStore } from './workspace-state';

export interface ModifyPendingOrderResult {
  ok: boolean;
  error: string | null;
}

export interface PendingOrderPatch {
  price: number;
  sl: number;
  tp: number;
}

function roundToSpec(value: number, precision: number): number {
  return value > 0 ? Number(value.toFixed(precision)) : 0;
}

function formatSummary(symbol: string, orderType: string, price: number, sl: number, tp: number, prec: number): string {
  const parts = [`@ ${formatPrice(price, prec)}`];
  if (sl > 0) parts.push(`SL ${formatPrice(sl, prec)}`);
  if (tp > 0) parts.push(`TP ${formatPrice(tp, prec)}`);
  return `${symbol} ${orderType} ${parts.join(' · ')}`;
}

/** Modifies a pending Limit/Stop order's trigger price, SL, and TP cleanly across Replay, Paper, and Live MT5. */
export async function executeModifyPendingOrder(
  id: string,
  patch: PendingOrderPatch,
): Promise<ModifyPendingOrderResult> {
  const replay = useReplayStore.getState();
  if (replay.status === 'active') {
    const target = replay.paper.pendingOrders.find((o) => o.id === id);
    if (!target) return { ok: false, error: 'Pending order not found.' };
    const spec = getSymbolSpec(target.symbol);
    const nextPaper = modifyPaperOrder(replay.paper, id, patch.price, patch.sl, patch.tp, spec);
    useReplayStore.setState({
      paper: nextPaper,
      paperNotice: `SIM Updated ${formatSummary(target.symbol, target.orderType, patch.price, patch.sl, patch.tp, spec.precision)}`,
      paperError: null,
    });
    return { ok: true, error: null };
  }

  if (isLivePaperModeActive()) {
    const store = usePaperTradingStore.getState();
    const target = store.account.pendingOrders.find((o) => o.id === id);
    if (!target) return { ok: false, error: 'Pending order not found.' };
    const spec = getSymbolSpec(target.symbol);
    const nextPrice = roundToSpec(patch.price, spec.precision);
    const nextSl = roundToSpec(patch.sl, spec.precision);
    const nextTp = roundToSpec(patch.tp, spec.precision);
    const nextAccount = {
      ...store.account,
      pendingOrders: store.account.pendingOrders.map((o) => (
        o.id === id ? { ...o, price: nextPrice, sl: nextSl, tp: nextTp } : o
      )),
    };
    const notice = `PAPER Updated ${formatSummary(target.symbol, target.orderType, nextPrice, nextSl, nextTp, spec.precision)}`;
    store.applyAccountBatch(nextAccount, notice);
    useWorkspaceStore.getState().appendBridgeLog('INFO', notice);
    return { ok: true, error: null };
  }

  const ws = useWorkspaceStore.getState();
  const target = ws.pendingOrders.find((o) => o.id === id);
  if (!target) return { ok: false, error: 'Pending order not found.' };
  const spec = getSymbolSpec(target.symbol);
  const nextPrice = roundToSpec(patch.price, spec.precision);
  const nextSl = roundToSpec(patch.sl, spec.precision);
  const nextTp = roundToSpec(patch.tp, spec.precision);

  try {
    if (mt5Client.isNative()) {
      await mt5Client.modifyOrder(id, nextPrice, nextSl, nextTp);
    }
    const msg = `Modified ${formatSummary(target.symbol, target.orderType, nextPrice, nextSl, nextTp, spec.precision)}`;
    useWorkspaceStore.setState((s) => ({
      pendingOrders: s.pendingOrders.map((o) => (
        o.id === id ? { ...o, price: nextPrice, sl: nextSl, tp: nextTp } : o
      )),
      orderNotice: msg,
      guardError: null,
    }));
    useWorkspaceStore.getState().appendBridgeLog('INFO', msg, ws.bridge.rttMs);
    return { ok: true, error: null };
  } catch (err) {
    const msg = extractErrorMessage(err);
    useWorkspaceStore.setState({ guardError: msg });
    useWorkspaceStore.getState().appendBridgeLog('WARN', `Modify order #${id} failed: ${msg}`);
    return { ok: false, error: msg };
  }
}

/** Cancels a pending Limit/Stop order across Replay, Paper, and Live MT5. */
export function executeCancelPendingOrder(id: string): void {
  const replay = useReplayStore.getState();
  if (replay.status === 'active') {
    replay.cancelPaperOrder(id);
    return;
  }
  if (isLivePaperModeActive()) {
    usePaperTradingStore.getState().cancelPendingOrder(id);
    return;
  }
  useWorkspaceStore.getState().cancelPendingOrder(id);
}
