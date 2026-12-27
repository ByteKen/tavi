import { snapPriceToOhlc } from '@/lib/drawings/drawing-geometry-utils';
import { captureBarsPattern } from '@/lib/drawings/forecast-volume-utils';
import { applyLineAxisSnap, supportsAxisSnap } from '@/lib/drawings/line-axis-snap-utils';
import { fixedClickPointCount, isMultiPointTool, isPolyClickTool } from '@/lib/drawings/shape-geometry-utils';
import { isFreehandTool } from './drawing-drag-utils';
import { nearestBarAtX, pointToScreen, screenToPoint } from './primitives/chart-coord-utils';
import type { ChartPoint, DrawingItem, DrawingKind, ScreenPoint } from '@/lib/drawings/drawing.types';
import type { Bar } from '@/lib/market/market.types';
import type { CoordContext } from './primitives/chart-coord-utils';

const CLOSE_SNAP_PX = 12;

export function armedToolHint(tool: DrawingKind, stayInDrawingMode: boolean): string {
  if (tool === 'polyline') return 'Click vertices · Click start to close · Shift straight H/V · Esc / Double-click save';
  if (tool === 'path') return 'Click vertices · Shift straight H/V · Esc / Double-click save';
  if (tool === 'bars-pattern') return 'Drag or click range to clone bars · Shift magnet · Esc exit';
  if (tool === 'anchored-vwap' || tool === 'anchored-vp') return 'Click a candle to anchor · Drag anchor to move · Esc exit';
  if (tool === 'frvp') return 'Drag or click range for volume profile · Esc exit';
  if (tool === 'text') return 'Click chart to type directly · Enter newline · Esc done';
  if (tool === 'emoji') {
    return `${stayInDrawingMode ? 'Click chart to stamp repeatedly' : 'Click chart to place'} · Right-click / Esc exit`;
  }
  const fixed = fixedClickPointCount(tool);
  const mode = fixed !== null
    ? `Click ${fixed} points`
    : isFreehandTool(tool)
      ? 'Pen mode · stays active'
      : stayInDrawingMode && tool !== 'measure'
        ? 'Stay in drawing mode'
        : 'Single-shot';
  const shiftHint = supportsAxisSnap(tool) ? 'Shift straight H/V' : 'Shift magnet';
  return `${mode} · ${shiftHint} · Right-click / Esc exit`;
}

function sameChartPoint(a: ChartPoint, b: ChartPoint): boolean {
  return a.time === b.time && a.price === b.price;
}

export function updateDraftWithPoint(draft: DrawingItem, pt: ChartPoint): DrawingItem {
  if (isFreehandTool(draft.kind)) {
    return { ...draft, path: [...(draft.path ?? []), pt] };
  }
  if (isMultiPointTool(draft.kind)) {
    const base = draft.path && draft.path.length > 0 ? draft.path.slice(0, -1) : [draft.p1];
    const nextPath = [...base, pt];
    return { ...draft, path: nextPath, p2: nextPath[1] ?? pt };
  }
  return { ...draft, p2: pt };
}

export function advanceMultiPointDraft(
  draft: DrawingItem,
  pt: ChartPoint,
  screenPt: ScreenPoint,
  firstScreenPt: ScreenPoint | null,
): { done: true; item: DrawingItem } | { done: false; draft: DrawingItem } {
  const locked = draft.path && draft.path.length > 1 ? draft.path.slice(0, -1) : [draft.p1];
  const fixedCount = fixedClickPointCount(draft.kind);

  if (fixedCount !== null) {
    const nextLocked = [...locked, pt];
    if (nextLocked.length >= fixedCount) {
      return {
        done: true,
        item: { ...draft, p1: nextLocked[0], p2: nextLocked[1] ?? nextLocked[0], path: nextLocked },
      };
    }
    return {
      done: false,
      draft: { ...draft, p1: nextLocked[0], p2: nextLocked[1] ?? pt, path: [...nextLocked, pt] },
    };
  }

  // Open polyline / path
  if (
    draft.kind === 'polyline' &&
    locked.length >= 3 &&
    firstScreenPt &&
    Math.hypot(screenPt.x - firstScreenPt.x, screenPt.y - firstScreenPt.y) <= CLOSE_SNAP_PX
  ) {
    return {
      done: true,
      item: { ...draft, p1: locked[0], p2: locked[1] ?? locked[0], path: locked, closed: true },
    };
  }

  const prev = locked[locked.length - 1];
  const nextLocked = prev && sameChartPoint(prev, pt) ? locked : [...locked, pt];
  return {
    done: false,
    draft: { ...draft, p1: nextLocked[0], p2: nextLocked[1] ?? pt, path: [...nextLocked, pt] },
  };
}

export function finalizePolyDraft(draft: DrawingItem): DrawingItem | null {
  if (!isPolyClickTool(draft.kind)) return null;
  const raw = draft.path && draft.path.length > 1 ? draft.path.slice(0, -1) : (draft.path ?? []);
  const deduped: ChartPoint[] = [];
  for (const pt of raw) {
    const last = deduped[deduped.length - 1];
    if (!last || !sameChartPoint(last, pt)) deduped.push(pt);
  }
  if (deduped.length < 2) return null;
  return { ...draft, p1: deduped[0], p2: deduped[1], path: deduped };
}

export function finalizeCreatedDrawing(draft: DrawingItem, bars: readonly Bar[], stepSec: number): DrawingItem | null {
  if (draft.kind === 'bars-pattern' && draft.p2) {
    const captured = captureBarsPattern(bars, draft.p1.time, draft.p2.time, stepSec);
    if (!captured) return null;
    return { ...draft, p1: captured.p1, p2: captured.p2, patternBars: captured.patternBars };
  }
  return draft;
}

/** Resolves pointer `(x, y)` to a chart point with Shift straight-axis snap or OHLC magnet snap. */
export function resolveSnappedChartPoint(params: {
  ctx: CoordContext; x: number; y: number; precision: number;
  shiftKey: boolean; magnetSnap: boolean; disableSnap: boolean; axisAnchor: ChartPoint | null;
}): { point: ChartPoint; snapHint: { point: ScreenPoint; label: string } | null } | null {
  const { ctx, x, y, precision, shiftKey, magnetSnap, disableSnap, axisAnchor } = params;
  const raw = screenToPoint(ctx, x, y);
  if (!raw) return null;
  const rounded: ChartPoint = { time: raw.time, price: Number(raw.price.toFixed(precision)) };
  if (shiftKey && axisAnchor) {
    const anchorScreen = pointToScreen(ctx, axisAnchor);
    if (anchorScreen) {
      const snapped = applyLineAxisSnap({ anchor: axisAnchor, anchorScreen, cursorPoint: rounded, cursorScreen: { x, y } });
      return { point: snapped.point, snapHint: { point: pointToScreen(ctx, snapped.point) ?? { x, y }, label: snapped.label } };
    }
  }
  if (!disableSnap && magnetSnap !== shiftKey) {
    const priceToY = (p: number) => { const c = ctx.series.priceToCoordinate(p); return c !== null ? Number(c) : null; };
    const snap = snapPriceToOhlc(raw.price, y, nearestBarAtX(ctx, x), priceToY);
    if (snap.snapped && snap.anchorType) {
      const sp = pointToScreen(ctx, { time: raw.time, price: snap.price });
      return {
        point: { time: raw.time, price: Number(snap.price.toFixed(precision)) },
        snapHint: sp ? { point: sp, label: snap.anchorType } : null,
      };
    }
  }
  return { point: rounded, snapHint: null };
}
