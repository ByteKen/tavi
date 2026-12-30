import { useCallback, useRef, useState } from 'react';
import { openChartPopoutWindow } from '@/lib/bridge/popout-window-client';
import { isSecondaryClick } from '@/lib/platform';
import { useChartLayoutStore } from '@/stores/chart-layout-state';
import { useChartTabsStore } from '@/stores/chart-tabs-state';
import { toast } from '@/stores/toast-state';
import type { ChartTab } from '@/stores/chart-tabs-state';

export interface ActiveTabDrag {
  tabId: string;
  symbol: ChartTab['symbol'];
  timeframe: ChartTab['timeframe'];
  clientX: number;
  clientY: number;
  willDetach: boolean;
}

const DRAG_THRESHOLD_PX = 6;
const TEAR_BELOW_PX = 34;
const TEAR_ABOVE_PX = 26;
const EDGE_MARGIN_PX = 10;

export function isTabDragTornOff(
  clientX: number,
  clientY: number,
  stripRect: Pick<DOMRect, 'top' | 'bottom'>,
  viewportWidth: number,
  viewportHeight: number,
): boolean {
  if (clientY > stripRect.bottom + TEAR_BELOW_PX) return true;
  if (clientY < stripRect.top - TEAR_ABOVE_PX) return true;
  if (clientX < EDGE_MARGIN_PX || clientX > viewportWidth - EDGE_MARGIN_PX) return true;
  if (clientY < EDGE_MARGIN_PX || clientY > viewportHeight - EDGE_MARGIN_PX) return true;
  return false;
}

function findTabIdAtPoint(clientX: number, clientY: number): string | null {
  if (typeof document === 'undefined' || !document.elementsFromPoint) return null;
  for (const el of document.elementsFromPoint(clientX, clientY)) {
    const id = (el as HTMLElement).dataset?.chartTabId;
    if (id) return id;
  }
  return null;
}

/**
 * Chrome-style chart tab drag gesture:
 * - Drag horizontally within the tab strip to reorder tabs live.
 * - Pull a tab downward/away from the tab strip (or onto another monitor) to tear it off
 *   into a standalone native multi-monitor chart window.
 */
export function useTabDragDetach(stripRef: React.RefObject<HTMLDivElement | null>) {
  const [drag, setDrag] = useState<ActiveTabDrag | null>(null);
  const suppressClickUntilRef = useRef(0);

  const shouldSuppressClick = useCallback(() => Date.now() < suppressClickUntilRef.current, []);

  const startTabDrag = useCallback((tab: ChartTab, e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || isSecondaryClick(e)) return;
    if ((e.target as HTMLElement | null)?.closest('button')) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const handleEl = e.currentTarget;
    const stripRect = stripRef.current?.getBoundingClientRect() ?? handleEl.getBoundingClientRect();
    let active = false;

    const onMove = (ev: PointerEvent) => {
      if (!active) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD_PX) return;
        active = true;
        try { handleEl.setPointerCapture(e.pointerId); } catch { /* fallback to window */ }
      }

      const tornOff = isTabDragTornOff(ev.clientX, ev.clientY, stripRect, window.innerWidth, window.innerHeight);
      if (!tornOff) {
        const hoverId = findTabIdAtPoint(ev.clientX, Math.min(stripRect.bottom - 2, Math.max(stripRect.top + 2, ev.clientY)));
        if (hoverId && hoverId !== tab.id) {
          useChartTabsStore.getState().reorderTab(tab.id, hoverId);
        }
      }

      setDrag({
        tabId: tab.id,
        symbol: tab.symbol,
        timeframe: tab.timeframe,
        clientX: ev.clientX,
        clientY: ev.clientY,
        willDetach: tornOff,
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
      suppressClickUntilRef.current = Date.now() + 140;

      const tornOff = isTabDragTornOff(ev.clientX, ev.clientY, stripRect, window.innerWidth, window.innerHeight);
      if (!tornOff) return;

      const syncCrosshair = useChartLayoutStore.getState().syncCrosshair;
      const tabsBefore = useChartTabsStore.getState().tabs;
      void openChartPopoutWindow({
        symbol: tab.symbol,
        timeframe: tab.timeframe,
        syncSymbol: false,
        syncCrosshair,
        x: ev.screenX,
        y: ev.screenY,
      }).then(() => {
        // Mirror Chrome tab tear-off: remove moved tab from main strip when other tabs remain
        if (tabsBefore.length > 1) {
          useChartTabsStore.getState().closeTab(tab.id);
        }
        toast.info('Opened chart window', `${tab.symbol} · ${tab.timeframe}`, { dedupeKey: 'chart-popout' });
      }).catch(() => {
        toast.error('Could not open pop-out window');
      });
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  }, [stripRef]);

  return { drag, startTabDrag, shouldSuppressClick };
}
