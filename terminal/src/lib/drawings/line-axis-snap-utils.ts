import { parsePathHandleIndex } from './shape-geometry-utils';
import type { ChartPoint, DrawingItem, DrawingKind, HandleId, ScreenPoint } from './drawing.types';

const AXIS_SNAP_KINDS = new Set<DrawingKind>([
  'trendline',
  'ray',
  'extended-line',
  'arrow',
  'arrow-marker',
  'parallel-channel',
  'polyline',
  'path',
]);

export interface AxisSnapResult {
  point: ChartPoint;
  axis: 'horizontal' | 'vertical';
  label: '0°' | '90°';
}

export function supportsAxisSnap(kind: DrawingKind): boolean {
  return AXIS_SNAP_KINDS.has(kind);
}

/**
 * Resolves the fixed anchor point for Shift straight-line snapping when creating a line
 * or dragging one of its endpoints (`p1`, `p2`, or a `polyline`/`path` vertex).
 */
export function resolveAxisSnapAnchor(item: DrawingItem, mode: 'create' | HandleId): ChartPoint | null {
  if (!supportsAxisSnap(item.kind)) return null;
  if (mode === 'create') {
    if ((item.kind === 'polyline' || item.kind === 'path') && item.path && item.path.length >= 2) {
      return item.path[item.path.length - 2] ?? item.p1;
    }
    return item.p1;
  }
  if (mode === 'p2') return item.p1;
  if (mode === 'p1') return item.p2 ?? null;
  const idx = parsePathHandleIndex(mode);
  if (idx !== null && item.path && item.path.length >= 2) {
    return item.path[idx - 1] ?? item.path[idx + 1] ?? null;
  }
  return null;
}

/**
 * Constrains `cursorPoint` strictly to the horizontal (`0°`, same price) or vertical (`90°`, same time)
 * chart axis through `anchor`, whichever is closer in screen space.
 */
export function applyLineAxisSnap(params: {
  anchor: ChartPoint;
  anchorScreen: ScreenPoint;
  cursorPoint: ChartPoint;
  cursorScreen: ScreenPoint;
}): AxisSnapResult {
  const { anchor, anchorScreen, cursorPoint, cursorScreen } = params;
  const dx = Math.abs(cursorScreen.x - anchorScreen.x);
  const dy = Math.abs(cursorScreen.y - anchorScreen.y);
  if (dx >= dy) {
    return {
      point: { time: cursorPoint.time, price: anchor.price },
      axis: 'horizontal',
      label: '0°',
    };
  }
  return {
    point: { time: anchor.time, price: cursorPoint.price },
    axis: 'vertical',
    label: '90°',
  };
}
