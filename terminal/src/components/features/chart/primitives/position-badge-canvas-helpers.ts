import type { PositionCluster } from '@/lib/drawings/position-cluster-utils';

export interface PillSegment {
  text: string;
  color: string;
  bold?: boolean;
  gapAfter?: number;
  dividerAfter?: boolean;
}

export interface DrawnCapsuleSpec {
  key: string;
  positionId: string;
  positionIds?: string[];
  clusterId?: string;
  kind: 'entry' | 'sl' | 'tp' | 'overflow';
  rawY: number;
  priority: number;
  height: number;
  bg: string;
  leadTint: string;
  border: string;
  alpha: number;
  stacked?: boolean;
  segments: PillSegment[];
}

export interface CapsuleRect { x: number; y: number; w: number; h: number; }

const FONT_REGULAR = '500 10.5px "JetBrains Mono", monospace';
const FONT_BOLD = '600 10.5px "JetBrains Mono", monospace';
const RIGHT_MARGIN = 10;
const RADIUS = 6;
const PAD_X = 9;
const DIVIDER_PAD = 7;
const MAX_WIDTH_CACHE = 600;
const widthCache = new Map<string, number>();

export function measureCachedText(ctx: CanvasRenderingContext2D, text: string, bold = false): number {
  const key = `${bold ? 'b' : 'r'}:${text}`;
  const hit = widthCache.get(key);
  if (hit !== undefined) return hit;
  ctx.font = bold ? FONT_BOLD : FONT_REGULAR;
  const w = ctx.measureText(text).width;
  if (widthCache.size >= MAX_WIDTH_CACHE) widthCache.clear();
  widthCache.set(key, w);
  return w;
}

function measureCapsuleLayout(ctx: CanvasRenderingContext2D, segments: readonly PillSegment[]) {
  let w = PAD_X * 2;
  let leadW = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    w += measureCachedText(ctx, seg.text, seg.bold);
    if (leadW === 0 && seg.dividerAfter) leadW = w - PAD_X + DIVIDER_PAD;
    if (i < segments.length - 1) w += seg.dividerAfter ? DIVIDER_PAD * 2 + 1 : (seg.gapAfter ?? 5);
  }
  return { w: Math.ceil(w), leadW: Math.round(leadW) };
}

/** Draws a crisp shadow-blur-free obsidian capsule (with optional stacked-card rim for multi-layer clusters). */
export function drawPositionCapsule(
  ctx: CanvasRenderingContext2D,
  spec: DrawnCapsuleSpec,
  centerY: number,
  shifted: boolean,
  canvasWidth: number,
): CapsuleRect {
  const { w, leadW } = measureCapsuleLayout(ctx, spec.segments);
  const x = Math.max(6, Math.round(canvasWidth - w - RIGHT_MARGIN));
  const top = Math.round(centerY - spec.height / 2);

  ctx.save();
  ctx.globalAlpha = spec.alpha;
  if (shifted) {
    ctx.strokeStyle = spec.border; ctx.lineWidth = 1; ctx.setLineDash([2, 2]);
    ctx.beginPath(); ctx.moveTo(x - 10, Math.round(spec.rawY) + 0.5); ctx.lineTo(x, Math.round(centerY) + 0.5); ctx.stroke();
    ctx.setLineDash([]);
  }

  // Flat drop offset replaces expensive per-pill ctx.shadowBlur Gaussian passes.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
  ctx.beginPath(); ctx.roundRect(x, top + (spec.stacked ? 4 : 2), w, spec.height, RADIUS); ctx.fill();

  if (spec.stacked) {
    const peekX = x + 4;
    const peekW = Math.max(12, w - 8);
    ctx.fillStyle = 'rgba(18, 18, 22, 0.96)';
    ctx.beginPath(); ctx.roundRect(peekX, top + 3, peekW, spec.height, RADIUS); ctx.fill();
    ctx.strokeStyle = spec.border; ctx.lineWidth = 0.85;
    ctx.beginPath(); ctx.roundRect(peekX + 0.5, top + 3.5, peekW - 1, spec.height - 1, RADIUS); ctx.stroke();
  }

  ctx.fillStyle = spec.bg;
  ctx.beginPath(); ctx.roundRect(x, top, w, spec.height, RADIUS); ctx.fill();

  if (leadW > 0 && spec.leadTint) {
    ctx.fillStyle = spec.leadTint;
    ctx.beginPath();
    ctx.roundRect(x + 1, top + 1, Math.min(w - 2, leadW), spec.height - 2, [RADIUS - 1, 0, 0, RADIUS - 1]);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x + RADIUS, top + 1.5); ctx.lineTo(x + w - RADIUS, top + 1.5); ctx.stroke();

  ctx.strokeStyle = spec.border; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.roundRect(x + 0.5, top + 0.5, w - 1, spec.height - 1, RADIUS); ctx.stroke();

  let cursorX = x + PAD_X;
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const textY = top + spec.height / 2 + 0.5;
  for (let i = 0; i < spec.segments.length; i++) {
    const seg = spec.segments[i];
    ctx.font = seg.bold ? FONT_BOLD : FONT_REGULAR; ctx.fillStyle = seg.color;
    ctx.fillText(seg.text, cursorX, textY);
    cursorX += measureCachedText(ctx, seg.text, seg.bold);
    if (i < spec.segments.length - 1) {
      if (seg.dividerAfter) {
        const divX = Math.round(cursorX + DIVIDER_PAD) + 0.5;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.13)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(divX, top + 5); ctx.lineTo(divX, top + spec.height - 5); ctx.stroke();
        cursorX += DIVIDER_PAD * 2 + 1;
      } else {
        cursorX += seg.gapAfter ?? 5;
      }
    }
  }
  ctx.restore();
  return { x, y: top, w, h: spec.height };
}

/**
 * Draws weighted-average entry anchor lines, a subtle hover/selected range band for multi-layer
 * stacks, hover-only SL/TP guides, and a batched entry density rail along the right edge.
 */
export function renderClusterLinesAndRail(
  ctx: CanvasRenderingContext2D,
  clusters: readonly PositionCluster[],
  canvasWidth: number,
  canvasHeight: number,
  priceToY: (price: number) => number | null,
  singleHoveredEntry?: { price: number; side: 'LONG' | 'SHORT' } | null,
): void {
  const anySelected = clusters.some((c) => c.selected);
  const longRailYs: number[] = [];
  const shortRailYs: number[] = [];

  ctx.save();
  for (const c of clusters) {
    const isLong = c.side === 'LONG';
    const focus = c.selected || c.hovered;
    const dimmed = anySelected && !focus;

    if (c.count > 1 && focus) {
      const yMin = priceToY(c.maxEntry);
      const yMax = priceToY(c.minEntry);
      if (yMin !== null && yMax !== null && Number.isFinite(yMin) && Number.isFinite(yMax) && Math.abs(yMax - yMin) >= 2) {
        const bandTop = Math.max(0, Math.min(yMin, yMax));
        const bandBot = Math.min(canvasHeight, Math.max(yMin, yMax));
        if (bandBot > bandTop) {
          ctx.fillStyle = isLong ? 'rgba(8, 153, 129, 0.055)' : 'rgba(242, 54, 69, 0.055)';
          ctx.fillRect(0, bandTop, canvasWidth, bandBot - bandTop);
          ctx.strokeStyle = isLong ? 'rgba(8, 153, 129, 0.24)' : 'rgba(242, 54, 69, 0.24)';
          ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(0, Math.round(bandTop) + 0.5); ctx.lineTo(canvasWidth, Math.round(bandTop) + 0.5);
          ctx.moveTo(0, Math.round(bandBot) + 0.5); ctx.lineTo(canvasWidth, Math.round(bandBot) + 0.5);
          ctx.stroke(); ctx.setLineDash([]);
        }
      }
    }

    if (c.rawY >= -2 && c.rawY <= canvasHeight + 2) {
      const y = Math.round(c.rawY) + 0.5;
      ctx.strokeStyle = c.selected
        ? (isLong ? '#089981' : '#f23645')
        : c.hovered
          ? (isLong ? 'rgba(8, 153, 129, 0.88)' : 'rgba(242, 54, 69, 0.88)')
          : dimmed
            ? (isLong ? 'rgba(8, 153, 129, 0.25)' : 'rgba(242, 54, 69, 0.25)')
            : (isLong ? (c.count > 1 ? 'rgba(8, 153, 129, 0.72)' : 'rgba(8, 153, 129, 0.58)') : (c.count > 1 ? 'rgba(242, 54, 69, 0.72)' : 'rgba(242, 54, 69, 0.58)'));
      ctx.lineWidth = c.selected ? 1.75 : c.count > 1 ? 1.25 : 1;
      ctx.setLineDash(c.count > 1 && !c.selected ? [6, 4] : []);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvasWidth, y); ctx.stroke();
      ctx.setLineDash([]);
    }

    if (c.hovered && !c.selected) {
      for (const [price, color] of [[c.effectiveTp, 'rgba(8, 153, 129, 0.65)'], [c.effectiveSl, 'rgba(242, 54, 69, 0.65)']] as const) {
        if (price <= 0) continue;
        const py = priceToY(price);
        if (py === null || !Number.isFinite(py) || py < -2 || py > canvasHeight + 2) continue;
        ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(0, Math.round(py) + 0.5); ctx.lineTo(canvasWidth, Math.round(py) + 0.5); ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    if (c.count > 1) {
      const bucket = isLong ? longRailYs : shortRailYs;
      for (const entry of c.entries) {
        const ey = priceToY(entry);
        if (ey !== null && Number.isFinite(ey) && ey >= 2 && ey <= canvasHeight - 2) bucket.push(Math.round(ey) + 0.5);
      }
    }
  }

  for (const [ys, color] of [[longRailYs, 'rgba(74, 217, 191, 0.55)'], [shortRailYs, 'rgba(255, 123, 134, 0.55)']] as const) {
    if (ys.length === 0) continue;
    ctx.strokeStyle = color; ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const y of ys) { ctx.moveTo(canvasWidth - 10, y); ctx.lineTo(canvasWidth - 1, y); }
    ctx.stroke();
  }

  if (singleHoveredEntry) {
    const sy = priceToY(singleHoveredEntry.price);
    if (sy !== null && Number.isFinite(sy) && sy >= -2 && sy <= canvasHeight + 2) {
      ctx.strokeStyle = singleHoveredEntry.side === 'LONG' ? '#4ad9bf' : '#ff7b86';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(0, Math.round(sy) + 0.5); ctx.lineTo(canvasWidth, Math.round(sy) + 0.5); ctx.stroke();
    }
  }
  ctx.restore();
}
