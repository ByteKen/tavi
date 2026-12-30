import { useEffect, useRef } from 'react';
import { isSecondaryClick } from '@/lib/platform';
import { useChartOrderStageStore } from '@/stores/chart-order-stage-state';
import { useDrawingStore } from '@/stores/drawing-state';
import { isLivePaperModeActive, usePaperTradingStore } from '@/stores/paper-trading-state';
import { executeCancelPendingOrder } from '@/stores/pending-order-actions';
import { useReplayStore } from '@/stores/replay-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { usePendingOrderBarStore } from './pending-order-bar-state';
import { usePositionBarStore } from './position-bar-state';
import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import type { PendingOrder, SymbolSpec } from '@/lib/market/market.types';
import type { PendingDragField } from './pending-order-bar-state';
import type { TaviDrawingsPrimitive } from './primitives/drawings-primitive';

interface UseChartOrderInteractionsParams {
  containerRef: React.RefObject<HTMLDivElement | null>;
  chart: IChartApi | null;
  series: ISeriesApi<'Candlestick'> | null;
  primitive: TaviDrawingsPrimitive | null;
  spec: SymbolSpec;
}

interface PendingDragSession {
  order: PendingOrder;
  field: PendingDragField;
  downY: number;
  moved: boolean;
}

function activeSymbolOrders(symbol: SymbolSpec['code']): PendingOrder[] {
  const replay = useReplayStore.getState();
  const list = replay.status === 'active'
    ? replay.paper.pendingOrders
    : isLivePaperModeActive()
      ? usePaperTradingStore.getState().account.pendingOrders
      : useWorkspaceStore.getState().pendingOrders;
  return list.filter((o) => o.symbol === symbol && o.price > 0);
}

/**
 * Handles chart pointer interactions for pending Limit/Stop orders:
 * 1) Armed ticket price-picking; 2) 1-click × cancel; 3) Click-to-select floating bar;
 * 4) Smooth vertical chart dragging of Entry, SL, and TP lines/pills.
 */
export function useChartOrderInteractions({
  containerRef, chart, series, primitive, spec,
}: UseChartOrderInteractionsParams): void {
  const dragRef = useRef<PendingDragSession | null>(null);
  const bgClickRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !chart || !series || !primitive) return;

    const lockChart = (locked: boolean) => {
      try { chart.applyOptions({ handleScroll: !locked, handleScale: !locked }); } catch { /* disposed */ }
    };

    const localXY = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      return {
        x: e.clientX - r.left,
        y: e.clientY - r.top,
        width: Math.max(0, r.width - Math.max(52, chart.priceScale('right').width())),
        height: chart.panes()[0]?.getHeight() ?? Math.max(0, r.height - 26),
      };
    };

    const priceAtY = (y: number): number | null => {
      try {
        const raw = series.coordinateToPrice(y);
        if (raw === null || !Number.isFinite(Number(raw)) || Number(raw) <= 0) return null;
        return Number(Number(raw).toFixed(spec.precision));
      } catch {
        return null;
      }
    };

    const resolveHit = (x: number, y: number): { order: PendingOrder; kind: 'cancel' | PendingDragField } | null => {
      const orders = activeSymbolOrders(spec.code);
      if (orders.length === 0) return null;
      const byId = new Map(orders.map((o) => [o.id, o]));

      const box = primitive.hitTestPendingOrder(x, y);
      if (box) {
        const ord = byId.get(box.orderId);
        if (ord) {
          const kind = box.kind === 'pending-cancel' ? 'cancel'
            : box.kind === 'pending-sl' ? 'sl'
            : box.kind === 'pending-tp' ? 'tp' : 'price';
          return { order: ord, kind };
        }
      }

      // Direct horizontal line hit-test for the currently selected pending order (SL / TP / Entry)
      const bar = usePendingOrderBarStore.getState();
      if (bar.selectedId) {
        const sel = byId.get(bar.selectedId);
        if (sel) {
          const effEntry = bar.draftPrice ?? sel.price;
          const effSl = bar.draftSl ?? sel.sl;
          const effTp = bar.draftTp ?? sel.tp;
          for (const check of [
            { field: 'sl' as const, val: effSl },
            { field: 'tp' as const, val: effTp },
            { field: 'price' as const, val: effEntry },
          ]) {
            if (check.val <= 0) continue;
            const ly = series.priceToCoordinate(check.val);
            if (ly !== null && Math.abs(Number(ly) - y) <= 8) return { order: sel, kind: check.field };
          }
        }
      }
      return null;
    };

    const onDownCapture = (e: PointerEvent) => {
      const st = useChartOrderStageStore.getState();
      if (isSecondaryClick(e) && st.pickTarget) {
        e.preventDefault(); e.stopImmediatePropagation(); st.cancelPickPrice(); return;
      }
      if (e.button !== 0) return;
      const { x, y, width, height } = localXY(e);
      if (x < 0 || y < 0 || x > width || y > height) return;

      if (st.pickTarget && st.pickTarget.symbol === spec.code) {
        const price = priceAtY(y);
        if (price !== null) { e.preventDefault(); e.stopImmediatePropagation(); st.commitPickedPrice(spec.code, price); }
        return;
      }
      if (useWorkspaceStore.getState().activeTool !== 'crosshair') return;

      const hit = resolveHit(x, y);
      if (!hit) {
        if (usePendingOrderBarStore.getState().selectedId) bgClickRef.current = { x, y };
        return;
      }

      e.preventDefault();
      e.stopImmediatePropagation();
      st.setPendingHover(null, false);

      if (hit.kind === 'cancel') {
        if (usePendingOrderBarStore.getState().selectedId === hit.order.id) usePendingOrderBarStore.getState().clear();
        executeCancelPendingOrder(hit.order.id);
        return;
      }

      usePositionBarStore.getState().clear();
      useDrawingStore.getState().selectDrawing(null);
      const bar = usePendingOrderBarStore.getState();
      const wasSelected = bar.selectedId === hit.order.id;
      if (!wasSelected) bar.select(hit.order.id);

      // Selected order lines/pills drag immediately; newly selected pills drag after a 3px vertical pull
      dragRef.current = { order: hit.order, field: hit.kind, downY: y, moved: wasSelected && hit.kind !== 'price' };
      el.style.cursor = 'ns-resize';
      lockChart(true);
    };

    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      const { x, y, width, height } = localXY(e);
      if (drag) {
        if (!drag.moved && Math.abs(y - drag.downY) < 3) return;
        drag.moved = true;
        const clampedY = Math.max(4, Math.min(height - 4, y));
        const px = priceAtY(clampedY);
        if (px !== null) {
          const bar = usePendingOrderBarStore.getState();
          bar.setDraftField(drag.field, px);
          const entryPrice = drag.field === 'price' ? px : (bar.draftPrice ?? drag.order.price);
          bar.setActiveDrag({
            orderId: drag.order.id, orderType: drag.order.orderType, side: drag.order.side,
            lots: drag.order.lots, field: drag.field, price: px, entryPrice, y: clampedY,
          });
          el.style.cursor = 'ns-resize';
        }
        return;
      }

      if ((e.buttons & 1) !== 0) return;
      const st = useChartOrderStageStore.getState();
      const inPane = x >= 0 && y >= 0 && x <= width && y <= height;
      if (!inPane || useWorkspaceStore.getState().activeTool !== 'crosshair') {
        st.setPendingHover(null, false); return;
      }
      if (st.pickTarget && st.pickTarget.symbol === spec.code) { el.style.cursor = 'crosshair'; return; }

      const hit = resolveHit(x, y);
      if (!hit) { st.setPendingHover(null, false); return; }
      if (hit.kind === 'cancel') {
        st.setPendingHover(hit.order.id, true);
        el.style.cursor = 'pointer';
      } else {
        st.setPendingHover(hit.order.id, false);
        const isSel = usePendingOrderBarStore.getState().selectedId === hit.order.id;
        el.style.cursor = isSel || hit.kind !== 'price' ? 'ns-resize' : 'pointer';
      }
    };

    const onUp = (e: PointerEvent) => {
      if (dragRef.current) {
        dragRef.current = null;
        usePendingOrderBarStore.getState().setActiveDrag(null);
        lockChart(false);
        el.style.cursor = 'crosshair';
      }
      const bg = bgClickRef.current;
      bgClickRef.current = null;
      if (bg) {
        const { x, y } = localXY(e);
        if (Math.hypot(x - bg.x, y - bg.y) < 5) usePendingOrderBarStore.getState().clear();
      }
    };

    el.addEventListener('pointerdown', onDownCapture, { capture: true });
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      if (dragRef.current) {
        dragRef.current = null;
        usePendingOrderBarStore.getState().setActiveDrag(null);
        lockChart(false);
      }
      el.removeEventListener('pointerdown', onDownCapture, { capture: true });
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [containerRef, chart, series, primitive, spec]);
}
