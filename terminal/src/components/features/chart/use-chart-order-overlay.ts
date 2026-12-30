import { useEffect, useMemo } from 'react';
import { useChartOrderStageStore } from '@/stores/chart-order-stage-state';
import { useDrawingStore } from '@/stores/drawing-state';
import { useIsPaperMode, usePaperTradingStore } from '@/stores/paper-trading-state';
import { useReplayStore } from '@/stores/replay-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { usePendingOrderBarStore } from './pending-order-bar-state';
import { usePositionBarStore } from './position-bar-state';
import { useChartOrderInteractions } from './use-chart-order-interactions';
import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import type { PendingOrder, SymbolSpec } from '@/lib/market/market.types';
import type { ActivePendingDrag } from './pending-order-bar-state';
import type { TaviDrawingsPrimitive } from './primitives/drawings-primitive';

interface UseChartOrderOverlayParams {
  containerRef: React.RefObject<HTMLDivElement | null>;
  chart: IChartApi | null;
  series: ISeriesApi<'Candlestick'> | null;
  primitive: TaviDrawingsPrimitive | null;
  spec: SymbolSpec;
}

/** Syncs active pending orders, selected Limit/Stop edit drafts, and chart drag interactions onto the canvas. */
export function useChartOrderOverlay({
  containerRef, chart, series, primitive, spec,
}: UseChartOrderOverlayParams): {
  activePendingOrders: PendingOrder[];
  selectedPendingOrder: PendingOrder | null;
  pendingDrag: ActivePendingDrag | null;
  pickModeLabel: string | null;
} {
  const replayActive = useReplayStore((s) => s.status === 'active');
  const replayPending = useReplayStore((s) => s.paper.pendingOrders);
  const paperMode = useIsPaperMode();
  const paperPending = usePaperTradingStore((s) => s.account.pendingOrders);
  const livePending = useWorkspaceStore((s) => s.pendingOrders);

  const pickTarget = useChartOrderStageStore((s) => s.pickTarget);
  const hoveredPendingId = useChartOrderStageStore((s) => s.hoveredPendingId);
  const hoveredPendingCancel = useChartOrderStageStore((s) => s.hoveredPendingCancel);

  const selectedOrderId = usePendingOrderBarStore((s) => s.selectedId);
  const draftPrice = usePendingOrderBarStore((s) => s.draftPrice);
  const draftSl = usePendingOrderBarStore((s) => s.draftSl);
  const draftTp = usePendingOrderBarStore((s) => s.draftTp);
  const pendingDrag = usePendingOrderBarStore((s) => s.activeDrag);

  const activePendingOrders = replayActive ? replayPending : paperMode ? paperPending : livePending;
  const symbolPending = useMemo(
    () => activePendingOrders.filter((o) => o.symbol === spec.code),
    [activePendingOrders, spec.code],
  );
  const selectedPendingOrder = useMemo(
    () => (selectedOrderId ? symbolPending.find((o) => o.id === selectedOrderId) ?? null : null),
    [selectedOrderId, symbolPending],
  );

  // Auto-clear stale pending selection if filled/cancelled or when user selects a position or drawing
  useEffect(() => {
    if (selectedOrderId && !activePendingOrders.some((o) => o.id === selectedOrderId)) {
      usePendingOrderBarStore.getState().clear();
    }
  }, [selectedOrderId, activePendingOrders]);

  useEffect(() => {
    const unsubPos = usePositionBarStore.subscribe((s) => {
      if (s.selectedIds.length > 0 && usePendingOrderBarStore.getState().selectedId) {
        usePendingOrderBarStore.getState().clear();
      }
    });
    const unsubDrw = useDrawingStore.subscribe((s) => {
      if (s.selectedId && usePendingOrderBarStore.getState().selectedId) {
        usePendingOrderBarStore.getState().clear();
      }
    });
    return () => { unsubPos(); unsubDrw(); };
  }, []);

  useEffect(() => {
    primitive?.updateState({
      orderOverlay: {
        pendingOrders: symbolPending,
        pickTarget,
        hoveredPendingId,
        hoveredPendingCancel,
        selectedOrderId: selectedPendingOrder?.id ?? null,
        draftPrice: selectedPendingOrder ? draftPrice : null,
        draftSl: selectedPendingOrder ? draftSl : null,
        draftTp: selectedPendingOrder ? draftTp : null,
      },
    });
  }, [primitive, symbolPending, pickTarget, hoveredPendingId, hoveredPendingCancel, selectedPendingOrder, draftPrice, draftSl, draftTp]);

  useChartOrderInteractions({ containerRef, chart, series, primitive, spec });

  const pickModeLabel = pickTarget && pickTarget.symbol === spec.code
    ? `Click chart to set ${pickTarget.orderType} entry · Esc or Right-click to cancel`
    : null;

  return { activePendingOrders, selectedPendingOrder, pendingDrag, pickModeLabel };
}
