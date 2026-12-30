import { useOrderConfirmStore } from './order-confirm-state';
import { isLivePaperModeActive, usePaperTradingStore } from './paper-trading-state';
import { useReplayStore } from './replay-state';
import { useWorkspaceStore } from './workspace-state';
import { buildChartPriceOrderPreset } from '@/lib/risk/chart-order-level-utils';
import { formatPrice } from '@/lib/risk/risk-utils';
import { toast } from './toast-state';
import type { OrderSide, SymbolCode } from '@/lib/market/market.types';
import type { PendingOrderType } from '@/lib/risk/chart-order-level-utils';

export interface ChartPendingOrderRequest {
  symbol: SymbolCode;
  side: OrderSide;
  orderType: PendingOrderType;
  price: number;
  lots: number;
  precision: number;
}

/**
 * Places a pending Limit/Stop order directly from a chart price menu (TradingView flow),
 * honoring Replay/Paper/Live mode, DD lockout, and optional order confirmation.
 */
export function executeChartPendingOrder(req: ChartPendingOrderRequest): void {
  const entry = Number(req.price.toFixed(req.precision));
  if (!Number.isFinite(entry) || entry <= 0) return;

  const ws = useWorkspaceStore.getState();
  const replay = useReplayStore.getState();
  const replayActive = replay.status === 'active';
  const paperMode = !replayActive && isLivePaperModeActive();
  const order = {
    symbol: req.symbol,
    side: req.side,
    orderType: req.orderType,
    lots: req.lots,
    entry,
    sl: 0,
    tp: 0,
  };

  const dispatch = () => {
    if (replayActive) { useReplayStore.getState().placePaperOrder(order); return; }
    if (paperMode) { usePaperTradingStore.getState().placeOrder(order); return; }
    ws.submitOptimisticOrder(order);
  };

  if (ws.riskGuards.requireConfirmation) {
    useOrderConfirmStore.getState().requestConfirm({
      ...order,
      isReplay: replayActive,
      isPaper: paperMode,
      source: 'ticket',
      onConfirm: dispatch,
    });
    return;
  }
  dispatch();
}

/** Auto-populates the Execution tab with the chosen chart price (without placing yet). */
export function stageChartPriceToTicket(req: ChartPendingOrderRequest): void {
  useWorkspaceStore.getState().loadTicketPreset(buildChartPriceOrderPreset(req));
  toast.info(
    `${req.orderType} price loaded`,
    `${req.symbol} @ ${formatPrice(req.price, req.precision)}`,
    { dedupeKey: 'stage-order-price', icon: 'order' },
  );
}
