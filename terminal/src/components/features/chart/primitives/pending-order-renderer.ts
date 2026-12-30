import { capVisiblePillsForViewport } from '@/lib/drawings/position-cluster-utils';
import { layoutStackedPills } from '@/lib/drawings/position-line-badge-utils';
import { tickBus } from '@/lib/market/tick-bus';
import { inferPendingDirectionHint } from '@/lib/risk/order-ticket-utils';
import { calculatePositionPnl, formatPrice, formatSignedMoney } from '@/lib/risk/risk-utils';
import { drawPositionCapsule } from './position-badge-canvas-helpers';
import type { PendingOrder, SymbolSpec } from '@/lib/market/market.types';
import type { ChartPricePickTarget } from '@/stores/chart-order-stage-state';
import type { DrawnCapsuleSpec } from './position-badge-canvas-helpers';

export interface ChartOrderOverlayState {
  pendingOrders: readonly PendingOrder[];
  pickTarget: ChartPricePickTarget | null;
  hoveredPendingId: string | null;
  hoveredPendingCancel: boolean;
  selectedOrderId?: string | null;
  draftPrice?: number | null;
  draftSl?: number | null;
  draftTp?: number | null;
}

export interface PendingOrderHitBox {
  kind: 'pending-cancel' | 'pending-body' | 'pending-sl' | 'pending-tp';
  orderId: string;
  price: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

const PILL_H = 22;
const CANCEL_W = 24;

function drawDashedHorizontal(
  ctx: CanvasRenderingContext2D, y: number, width: number, color: string, lineWidth: number, dash: number[],
): void {
  const py = Math.round(y) + 0.5;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(0, py);
  ctx.lineTo(width, py);
  ctx.stroke();
  ctx.restore();
}

/**
 * Renders active pending Limit/Stop orders (selectable + draggable Entry, SL, TP capsules with 1-click × cancel)
 * and the temporary crosshair ghost guide while the Execution ticket's chart price-picker is armed.
 */
export function renderPendingAndStagedOrders(
  ctx: CanvasRenderingContext2D,
  state: ChartOrderOverlayState | undefined,
  canvasWidth: number,
  canvasHeight: number,
  spec: SymbolSpec,
  priceToY: (price: number) => number | null,
  crosshairY: number | null,
  yToPrice: (y: number) => number | null,
): PendingOrderHitBox[] {
  if (!state || canvasWidth < 140 || canvasHeight < 40) return [];
  const hits: PendingOrderHitBox[] = [];
  const capsules: (DrawnCapsuleSpec & { orderPrice: number; hitKind: PendingOrderHitBox['kind'] })[] = [];
  const eps = Math.pow(10, -(spec.precision + 1));

  // 1. Active pending orders (plus SL & TP lines/pills for the currently selected order)
  for (const ord of state.pendingOrders) {
    if (ord.symbol !== spec.code || ord.price <= 0) continue;
    const isSel = state.selectedOrderId === ord.id;
    const effPrice = isSel && state.draftPrice !== null && state.draftPrice !== undefined ? state.draftPrice : ord.price;
    const priceStaged = isSel && Math.abs(effPrice - ord.price) > eps;
    const rawY = priceToY(effPrice);
    const isLong = ord.side === 'LONG';
    const hovered = state.hoveredPendingId === ord.id;

    if (rawY !== null && Number.isFinite(rawY) && rawY >= -PILL_H && rawY <= canvasHeight + PILL_H) {
      const lineColor = priceStaged
        ? 'rgba(240, 197, 109, 0.95)'
        : isLong
          ? (isSel || hovered ? 'rgba(8, 153, 129, 0.95)' : 'rgba(8, 153, 129, 0.56)')
          : (isSel || hovered ? 'rgba(242, 54, 69, 0.95)' : 'rgba(242, 54, 69, 0.56)');
      drawDashedHorizontal(ctx, rawY, canvasWidth, lineColor, isSel ? 1.6 : hovered ? 1.4 : 1, priceStaged ? [6, 3] : [4, 4]);

      const cancelHot = hovered && state.hoveredPendingCancel;
      capsules.push({
        key: `pend:${ord.id}`, positionId: ord.id, kind: 'entry', rawY,
        priority: isSel ? 4 : hovered ? 2 : 1, height: PILL_H, orderPrice: effPrice, hitKind: 'pending-body',
        bg: isSel ? 'rgba(30, 30, 38, 0.98)' : hovered ? 'rgba(28, 28, 34, 0.97)' : 'rgba(19, 19, 24, 0.94)',
        leadTint: priceStaged ? 'rgba(240, 197, 109, 0.22)' : isLong ? 'rgba(8, 153, 129, 0.16)' : 'rgba(242, 54, 69, 0.16)',
        border: priceStaged
          ? 'rgba(240, 197, 109, 0.9)'
          : isLong
            ? (isSel || hovered ? 'rgba(8, 153, 129, 0.9)' : 'rgba(8, 153, 129, 0.45)')
            : (isSel || hovered ? 'rgba(242, 54, 69, 0.9)' : 'rgba(242, 54, 69, 0.45)'),
        alpha: 0.98,
        segments: [
          { text: `${isLong ? 'BUY' : 'SELL'} ${ord.orderType}`, color: priceStaged ? '#f0c56d' : isLong ? '#4ad9bf' : '#ff7b86', bold: true, gapAfter: 5 },
          { text: ord.lots.toFixed(2), color: '#e6e6eb', dividerAfter: true },
          { text: '×', color: cancelHot ? '#ff7b86' : '#9898a2', bold: true },
        ],
      });
    }

    if (!isSel) continue;
    const effSl = state.draftSl !== null && state.draftSl !== undefined ? state.draftSl : ord.sl;
    const effTp = state.draftTp !== null && state.draftTp !== undefined ? state.draftTp : ord.tp;
    const slStaged = state.draftSl !== null && state.draftSl !== undefined && Math.abs(effSl - ord.sl) > eps;
    const tpStaged = state.draftTp !== null && state.draftTp !== undefined && Math.abs(effTp - ord.tp) > eps;

    for (const prot of [
      { kind: 'pending-sl' as const, label: 'SL', price: effSl, staged: slStaged, color: '#f23645', text: '#ff7b86', tint: 'rgba(242, 54, 69, 0.18)' },
      { kind: 'pending-tp' as const, label: 'TP', price: effTp, staged: tpStaged, color: '#089981', text: '#4ad9bf', tint: 'rgba(8, 153, 129, 0.18)' },
    ]) {
      if (prot.price <= 0) continue;
      const py = priceToY(prot.price);
      if (py === null || !Number.isFinite(py) || py < -PILL_H || py > canvasHeight + PILL_H) continue;
      drawDashedHorizontal(ctx, py, canvasWidth, prot.staged ? prot.color : `${prot.color}b8`, prot.staged ? 1.8 : 1.2, [5, 4]);
      const estPnl = calculatePositionPnl({ side: ord.side, lots: ord.lots, entry: effPrice }, prot.price, spec);
      const pips = Math.round(Math.abs(prot.price - effPrice) / spec.pipSize);
      capsules.push({
        key: `pend:${ord.id}:${prot.label}`, positionId: ord.id, kind: prot.label === 'SL' ? 'sl' : 'tp',
        rawY: py, priority: 3, height: PILL_H, orderPrice: prot.price, hitKind: prot.kind,
        bg: 'rgba(22, 22, 28, 0.96)', leadTint: prot.tint,
        border: prot.staged ? prot.color : `${prot.color}99`, alpha: 0.98,
        segments: [
          { text: prot.label, color: prot.text, bold: true, dividerAfter: true },
          { text: formatSignedMoney(estPnl), color: prot.text, bold: true, gapAfter: 5 },
          { text: `${pips}p`, color: '#b0b3bd' },
        ],
      });
    }
  }

  if (capsules.length > 0) {
    const minY = 16;
    const maxY = Math.max(16, canvasHeight - 28);
    const capped = capVisiblePillsForViewport(
      capsules.map((c) => ({ id: c.key, rawY: c.rawY, priority: c.priority, spec: c })),
      PILL_H, minY, maxY, 3,
    );
    const visible = capped.visible.map((v) => v.spec);
    const layout = layoutStackedPills(
      visible.map((c) => ({ id: c.key, rawY: c.rawY, priority: c.priority })),
      PILL_H, minY, maxY, 3,
    );
    for (const cap of [...visible].sort((a, b) => a.priority - b.priority)) {
      const slot = layout.get(cap.key);
      if (!slot) continue;
      const rect = drawPositionCapsule(ctx, cap, slot.y, slot.shifted, canvasWidth);
      if (cap.hitKind === 'pending-body') {
        const cancelX = rect.x + Math.max(0, rect.w - CANCEL_W);
        hits.push({ kind: 'pending-body', orderId: cap.positionId, price: cap.orderPrice, x: rect.x, y: rect.y, w: Math.max(0, rect.w - CANCEL_W), h: rect.h });
        hits.push({ kind: 'pending-cancel', orderId: cap.positionId, price: cap.orderPrice, x: cancelX, y: rect.y, w: CANCEL_W, h: rect.h });
      } else {
        hits.push({ kind: cap.hitKind, orderId: cap.positionId, price: cap.orderPrice, x: rect.x, y: rect.y, w: rect.w, h: rect.h });
      }
    }
  }

  // 2. Temporary crosshair ghost guide only while chart price-picking is armed
  const pick = state.pickTarget;
  if (pick && pick.symbol === spec.code && crosshairY !== null && Number.isFinite(crosshairY) && crosshairY >= 0 && crosshairY <= canvasHeight) {
    const hoverPrice = yToPrice(crosshairY);
    if (hoverPrice !== null && hoverPrice > 0) {
      const q = tickBus.getLatest(spec.code);
      const hint = q ? inferPendingDirectionHint(pick.orderType, hoverPrice, q.bid, q.ask, spec) : null;
      const accent = hint?.tone === 'bull' ? '#26d0b1' : hint?.tone === 'bear' ? '#ff6b78' : '#e5b84b';
      const labelSide = hint?.side === 'LONG' ? 'BUY ' : hint?.side === 'SHORT' ? 'SELL ' : '';
      drawDashedHorizontal(ctx, crosshairY, canvasWidth, accent, 1.5, [5, 4]);
      drawPositionCapsule(ctx, {
        key: 'pick:ghost', positionId: 'pick', kind: 'entry', rawY: crosshairY, priority: 5, height: PILL_H,
        bg: 'rgba(26, 26, 33, 0.97)',
        leadTint: hint?.tone === 'bull' ? 'rgba(8, 153, 129, 0.2)' : hint?.tone === 'bear' ? 'rgba(242, 54, 69, 0.2)' : 'rgba(229, 184, 75, 0.18)',
        border: accent, alpha: 1,
        segments: [
          { text: `SET ${labelSide}${pick.orderType}`, color: accent, bold: true, dividerAfter: true },
          { text: formatPrice(hoverPrice, spec.precision), color: '#ffffff', bold: true },
        ],
      }, Math.max(16, Math.min(canvasHeight - 16, crosshairY)), false, canvasWidth);
    }
  }

  return hits;
}

export function hitTestPendingOrders(boxes: readonly PendingOrderHitBox[], x: number, y: number): PendingOrderHitBox | null {
  for (let i = boxes.length - 1; i >= 0; i--) {
    const b = boxes[i];
    if (x >= b.x - 2 && x <= b.x + b.w + 2 && y >= b.y - 2 && y <= b.y + b.h + 2) return b;
  }
  return null;
}
