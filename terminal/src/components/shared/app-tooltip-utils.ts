export interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface SizeLike {
  width: number;
  height: number;
}

export interface TooltipCoords {
  x: number;
  y: number;
  placement: 'top' | 'bottom';
}

const GAP_PX = 8;
const EDGE_PAD_PX = 8;

/**
 * Computes viewport-clamped fixed coordinates for a floating tooltip anchored to `anchor`.
 * Prefers placing above the anchor, flipping cleanly below near the top edge (headers/tabs).
 */
export function computeTooltipPosition(
  anchor: RectLike,
  tip: SizeLike,
  viewport: SizeLike,
): TooltipCoords {
  const spaceAbove = anchor.top - EDGE_PAD_PX;
  const spaceBelow = viewport.height - anchor.bottom - EDGE_PAD_PX;
  const fitsAbove = spaceAbove >= tip.height + GAP_PX;
  const fitsBelow = spaceBelow >= tip.height + GAP_PX;

  const placement: 'top' | 'bottom' = fitsAbove
    ? 'top'
    : fitsBelow || spaceBelow >= spaceAbove
      ? 'bottom'
      : 'top';

  const rawY = placement === 'top'
    ? anchor.top - tip.height - GAP_PX
    : anchor.bottom + GAP_PX;

  const centerX = anchor.left + anchor.width / 2 - tip.width / 2;
  const maxX = Math.max(EDGE_PAD_PX, viewport.width - tip.width - EDGE_PAD_PX);
  const maxY = Math.max(EDGE_PAD_PX, viewport.height - tip.height - EDGE_PAD_PX);

  return {
    x: Math.round(Math.max(EDGE_PAD_PX, Math.min(maxX, centerX))),
    y: Math.round(Math.max(EDGE_PAD_PX, Math.min(maxY, rawY))),
    placement,
  };
}

/**
 * Walks up from an event target to find the closest HTMLElement carrying a tooltip (`title` or `data-tavi-tip`),
 * skipping elements that already render Tavi's inline `<HeaderTooltip>` / `<RailTooltip>`.
 */
export function findTooltipAnchor(target: EventTarget | null, activeEl?: HTMLElement | null): HTMLElement | null {
  let node: Element | null = target instanceof Element
    ? target
    : target instanceof Node
      ? target.parentElement
      : null;

  while (node) {
    if (node instanceof HTMLElement) {
      if (node.dataset.noCustomTooltip !== undefined) return null;
      if (node.classList.contains('group/tip') || node.querySelector(':scope > [role="tooltip"]')) {
        return null;
      }
      if (activeEl && node === activeEl) return node;
      const rawTitle = node.getAttribute('title');
      const rawData = node.dataset.taviTip;
      if ((rawTitle && rawTitle.trim().length > 0) || (rawData && rawData.trim().length > 0)) {
        return node;
      }
    }
    node = node.parentElement;
  }
  return null;
}
