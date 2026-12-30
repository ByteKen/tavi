import { formatCompactSignedMoney } from '@/lib/history/performance-calendar-utils';
import { formatRMultiple } from '@/lib/risk/risk-utils';
import type { ClosedTradeOverlayItem } from '@/lib/drawings/closed-trade-overlay-utils';

const WIN_COLOR = '#0fb397';
const LOSS_COLOR = '#f5505e';
const FLAT_COLOR = '#9498a3';
const LONG_FILL = '#2962ff';
const SHORT_FILL = '#f23645';

interface LabelBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function overlapsAny(box: LabelBox, placed: readonly LabelBox[]): boolean {
  for (const b of placed) {
    if (box.x1 < b.x2 + 4 && box.x2 + 4 > b.x1 && box.y1 < b.y2 + 2 && box.y2 + 2 > b.y1) {
      return true;
    }
  }
  return false;
}

/**
 * Renders closed trade Entry -> Exit markers, dashed connectors, and non-overlapping R/P&L micro-tags.
 * Zero shadowBlur and single-pass culling to stay locked at 120 FPS.
 */
export function renderClosedTradeOverlays(
  ctx: CanvasRenderingContext2D,
  items: readonly ClosedTradeOverlayItem[],
  focusedId: string | null,
  canvasWidth: number,
  canvasHeight: number,
  timeToX: (timeSec: number) => number | null,
  priceToY: (price: number) => number | null,
): void {
  if (items.length === 0) return;

  const placedLabels: LabelBox[] = [];
  ctx.save();
  ctx.font = '600 9.5px "JetBrains Mono", ui-monospace, monospace';
  ctx.textBaseline = 'middle';

  for (const item of items) {
    const x1 = timeToX(item.openTime);
    const x2 = timeToX(item.closeTime);
    const y1 = priceToY(item.entry);
    const y2 = priceToY(item.exit);
    if (x1 === null || x2 === null || y1 === null || y2 === null) continue;
    if (Math.max(x1, x2) < -24 || Math.min(x1, x2) > canvasWidth + 24) continue;
    if (Math.max(y1, y2) < -24 || Math.min(y1, y2) > canvasHeight + 24) continue;

    const focused = focusedId !== null && item.id === focusedId;
    const tone = item.isWin ? WIN_COLOR : item.isLoss ? LOSS_COLOR : FLAT_COLOR;

    // 1. Dashed entry -> exit connector
    ctx.save();
    ctx.strokeStyle = tone;
    ctx.globalAlpha = focused ? 0.96 : 0.68;
    ctx.lineWidth = focused ? 1.8 : 1.15;
    ctx.setLineDash(focused ? [5, 3] : [3, 3]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();

    // 2. Entry directional triangle (pointing up for LONG, down for SHORT)
    const dir = item.side === 'LONG' ? -1 : 1;
    const r = focused ? 5.5 : 4.2;
    ctx.save();
    ctx.fillStyle = item.side === 'LONG' ? LONG_FILL : SHORT_FILL;
    ctx.strokeStyle = '#0e0e11';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x1, y1 + dir * r);
    ctx.lineTo(x1 - r, y1 - dir * r * 0.75);
    ctx.lineTo(x1 + r, y1 - dir * r * 0.75);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // 3. Exit diamond marker
    const er = focused ? 4.8 : 3.6;
    ctx.save();
    ctx.fillStyle = tone;
    ctx.strokeStyle = '#0e0e11';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x2, y2 - er);
    ctx.lineTo(x2 + er, y2);
    ctx.lineTo(x2, y2 + er);
    ctx.lineTo(x2 - er, y2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // 4. Compact outcome tag beside exit (overlap-culled unless focused)
    const tag = item.rMultiple !== 0
      ? `${formatRMultiple(item.rMultiple)} · ${formatCompactSignedMoney(item.realizedPnl)}`
      : formatCompactSignedMoney(item.realizedPnl);
    const padX = 5;
    const tagW = Math.ceil(ctx.measureText(tag).width) + padX * 2;
    const tagH = 15;
    const lx = Math.min(canvasWidth - tagW - 6, x2 + 7);
    const ly = Math.max(8, Math.min(canvasHeight - tagH - 6, y2 - tagH / 2));
    const box: LabelBox = { x1: lx, y1: ly, x2: lx + tagW, y2: ly + tagH };

    if (!focused && overlapsAny(box, placedLabels)) continue;
    placedLabels.push(box);

    ctx.save();
    ctx.fillStyle = focused ? 'rgba(20, 21, 26, 0.96)' : 'rgba(18, 19, 23, 0.86)';
    ctx.strokeStyle = focused ? tone : 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = focused ? 1.2 : 1;
    ctx.beginPath();
    ctx.roundRect(lx, ly, tagW, tagH, 3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = tone;
    ctx.fillText(tag, lx + padX, ly + tagH / 2 + 0.5);
    ctx.restore();
  }

  ctx.restore();
}
