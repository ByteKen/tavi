import { useCallback, useState } from 'react';
import { openChartPopoutWindow } from '@/lib/bridge/popout-window-client';
import { isSecondaryClick } from '@/lib/platform';
import { useChartLayoutStore } from '@/stores/chart-layout-state';
import { toast } from '@/stores/toast-state';
import type { ChartPaneId } from '@/stores/chart-layout-state';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';

export interface ActivePaneDrag {
  paneId: ChartPaneId;
  symbol: SymbolCode;
  timeframe: Timeframe;
  clientX: number;
  clientY: number;
  willDetach: boolean;
  dropTargetPaneId: ChartPaneId | null;
}

const DRAG_THRESHOLD_PX = 8;
const EDGE_MARGIN_PX = 14;

function isOutsideContainerOrViewport(
  clientX: number,
  clientY: number,
  containerRect: DOMRect | null,
): boolean {
  if (
    clientX < EDGE_MARGIN_PX ||
    clientY < EDGE_MARGIN_PX ||
    clientX > window.innerWidth - EDGE_MARGIN_PX ||
    clientY > window.innerHeight - EDGE_MARGIN_PX
  ) {
    return true;
  }
  if (!containerRect) return false;
  return (
    clientX < containerRect.left - 8 ||
    clientX > containerRect.right + 8 ||
    clientY < containerRect.top - 8 ||
    clientY > containerRect.bottom + 8
  );
}

function findPaneAtPoint(clientX: number, clientY: number): ChartPaneId | null {
  if (typeof document === 'undefined' || !document.elementsFromPoint) return null;
  for (const el of document.elementsFromPoint(clientX, clientY)) {
    const id = (el as HTMLElement).dataset?.chartPaneId;
    if (id === 'pane-0' || id === 'pane-1' || id === 'pane-2') return id;
  }
  return null;
}

/**
 * Enables dragging any split pane's header to either swap with another split pane
 * or tear it off outside the split chart area (or onto another monitor) into a native chart window.
 */
export function usePaneDragDetach(containerRef: React.RefObject<HTMLDivElement | null>) {
  const [drag, setDrag] = useState<ActivePaneDrag | null>(null);

  const startPaneDrag = useCallback((paneId: ChartPaneId, e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || isSecondaryClick(e)) return;
    if ((e.target as HTMLElement | null)?.closest('button, input, select')) return;

    const st = useChartLayoutStore.getState();
    const cfg = st.panes[paneId];
    const startX = e.clientX;
    const startY = e.clientY;
    const handleEl = e.currentTarget;
    let active = false;

    const onMove = (ev: PointerEvent) => {
      if (!active) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD_PX) return;
        active = true;
        try { handleEl.setPointerCapture(e.pointerId); } catch { /* fallback to window */ }
      }
      const rect = containerRef.current?.getBoundingClientRect() ?? null;
      const outside = isOutsideContainerOrViewport(ev.clientX, ev.clientY, rect);
      const hitPane = outside ? null : findPaneAtPoint(ev.clientX, ev.clientY);
      const dropTargetPaneId = hitPane && hitPane !== paneId ? hitPane : null;
      setDrag({
        paneId,
        symbol: cfg.symbol,
        timeframe: cfg.timeframe,
        clientX: ev.clientX,
        clientY: ev.clientY,
        willDetach: outside,
        dropTargetPaneId,
      });
    };

    const cleanup = () => {
      try { handleEl.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      setDrag(null);
    };

    const onCancel = () => cleanup();

    const onUp = (ev: PointerEvent) => {
      const wasActive = active;
      cleanup();
      if (!wasActive) return;

      const latest = useChartLayoutStore.getState();
      const rect = containerRef.current?.getBoundingClientRect() ?? null;
      if (isOutsideContainerOrViewport(ev.clientX, ev.clientY, rect)) {
        void openChartPopoutWindow({
          symbol: cfg.symbol,
          timeframe: cfg.timeframe,
          syncSymbol: latest.syncSymbol,
          syncCrosshair: latest.syncCrosshair,
          x: ev.screenX,
          y: ev.screenY,
        }).then(() => {
          useChartLayoutStore.getState().detachPane(paneId);
          toast.info('Popped out chart window', `${cfg.symbol} · ${cfg.timeframe}`, { dedupeKey: 'chart-popout' });
        }).catch(() => {
          toast.error('Could not open pop-out window');
        });
        return;
      }

      const target = findPaneAtPoint(ev.clientX, ev.clientY);
      if (target && target !== paneId) {
        latest.swapPanes(paneId, target);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  }, [containerRef]);

  return { drag, startPaneDrag };
}
