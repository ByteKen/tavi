import { ohlcTickPath } from './script-strategy-risk';
import type { Bar } from '@/lib/market/market.types';
import type { CloseEntriesRule } from './script-strategy-risk';

export type StrategyOcaType = 'none' | 'cancel' | 'reduce';

export interface OpenTradeLot {
  entryId: string; side: 'long' | 'short'; qty: number; initialQty: number;
  entryPrice: number; entryBarIndex: number; entryTime: number; entryComment: string;
  entryCommission: number; entrySubBarTime: number; entryTickIndex: number;
  initialSl: number; activeSl: number; activeTp: number; riskSized: boolean;
  peakFavPrice: number; worstAdvPrice: number;
}

/** Updates an open lot's favorable/adverse price extremes strictly from ticks at or after entry fill. */
export function updateLotExcursions(lot: OpenTradeLot, bar: Bar): void {
  const isEntrySub = bar.time === lot.entrySubBarTime && lot.entryTickIndex > 0;
  let hi = bar.high;
  let lo = bar.low;
  if (isEntrySub) {
    const rem = ohlcTickPath(bar).slice(lot.entryTickIndex);
    hi = Math.max(lot.entryPrice, ...rem);
    lo = Math.min(lot.entryPrice, ...rem);
  }
  if (lot.side === 'long') {
    if (hi > lot.peakFavPrice) lot.peakFavPrice = hi;
    if (lo < lot.worstAdvPrice) lot.worstAdvPrice = lo;
  } else {
    if (lo < lot.peakFavPrice) lot.peakFavPrice = lo;
    if (hi > lot.worstAdvPrice) lot.worstAdvPrice = hi;
  }
}

export interface PendingOrder {
  kind: 'entry' | 'order' | 'close' | 'close_all'; id: string;
  direction: 'long' | 'short' | null; qty: number | null; qtyPercent: number | null;
  limit: number | null; stop: number | null; stopTriggered: boolean;
  ocaName: string; ocaType: StrategyOcaType; comment: string; placedBarIndex: number; isMarket: boolean;
}

export interface OrderFillResult { fillPrice: number; rawPrice: number; tickIndex: number; }

export function normalizeOcaType(raw: string | null): StrategyOcaType {
  const s = (raw ?? '').toLowerCase();
  return s.endsWith('cancel') ? 'cancel' : s.endsWith('reduce') ? 'reduce' : 'none';
}

/** Inserts or updates a pending order (matching `id` replaces existing pending entry/order). */
export function enqueueOrModifyOrder(queue: PendingOrder[], order: PendingOrder): void {
  if (order.kind === 'entry' || order.kind === 'order') {
    const idx = queue.findIndex((o) => o.kind === order.kind && o.id === order.id);
    if (idx >= 0) {
      queue[idx] = { ...order, stopTriggered: queue[idx].stopTriggered && order.stop === queue[idx].stop };
      return;
    }
  }
  queue.push(order);
}

/** Applies TradingView OCA group semantics keyed by `(ocaName, ocaType)`. */
export function applyOcaOnFill(
  queue: PendingOrder[],
  filled: PendingOrder,
  filledQty: number,
  defaultQty = 1,
): PendingOrder[] {
  if (!filled.ocaName || filled.ocaType === 'none') {
    return queue.filter((o) => o !== filled);
  }
  const out: PendingOrder[] = [];
  for (const o of queue) {
    if (o === filled) continue;
    if (o.ocaName === filled.ocaName && o.ocaType === filled.ocaType) {
      if (filled.ocaType === 'cancel') continue;
      if (filled.ocaType === 'reduce') {
        const base = o.qty !== null ? o.qty : defaultQty;
        const nextQty = base - filledQty;
        if (nextQty <= 1e-9) continue;
        out.push({ ...o, qty: nextQty });
        continue;
      }
    }
    out.push(o);
  }
  return out;
}

/** Evaluates whether a pending market, limit, stop, or stop-limit order fills on `bar`. */
export function evaluatePendingOrderFill(params: {
  order: PendingOrder;
  bar: Bar;
  halfSpread: number;
  slippage: number;
  limitFillTicks: number;
  mintick: number;
}): OrderFillResult | null {
  const { order, bar, halfSpread, slippage, limitFillTicks, mintick } = params;
  const isLong = order.direction === 'long';
  const dirSign = isLong ? 1 : -1;

  if (order.isMarket) {
    return { fillPrice: bar.open + dirSign * (halfSpread + slippage), rawPrice: bar.open, tickIndex: 0 };
  }

  const limBuf = Math.max(0, limitFillTicks) * mintick;
  const ticks = ohlcTickPath(bar);

  // Stop-only order: triggers when adverse price reaches stop, fills at open on gap else stop + slippage.
  if (order.stop !== null && order.limit === null) {
    const openAsk = bar.open + dirSign * halfSpread;
    if ((isLong && openAsk >= order.stop) || (!isLong && openAsk <= order.stop)) {
      return { fillPrice: openAsk + dirSign * slippage, rawPrice: bar.open, tickIndex: 0 };
    }
    for (let ti = 1; ti < ticks.length; ti += 1) {
      const px = ticks[ti] + dirSign * halfSpread;
      if ((isLong && px >= order.stop) || (!isLong && px <= order.stop)) {
        return { fillPrice: order.stop + dirSign * slippage, rawPrice: order.stop, tickIndex: ti };
      }
    }
    return null;
  }

  // Limit-only order: fills at open if gapped better, else exact limit once price trades through by limitFillTicks.
  if (order.limit !== null && order.stop === null) {
    const openPx = bar.open + dirSign * halfSpread;
    if ((isLong && openPx <= order.limit - limBuf) || (!isLong && openPx >= order.limit + limBuf)) {
      return { fillPrice: openPx, rawPrice: bar.open, tickIndex: 0 };
    }
    for (let ti = 1; ti < ticks.length; ti += 1) {
      const px = ticks[ti] + dirSign * halfSpread;
      if ((isLong && px <= order.limit - limBuf) || (!isLong && px >= order.limit + limBuf)) {
        return { fillPrice: order.limit, rawPrice: order.limit, tickIndex: ti };
      }
    }
    return null;
  }

  // Stop-limit order: triggers on stop, then rests as a limit order (can fill on same or later tick).
  if (order.stop !== null && order.limit !== null) {
    for (let ti = 0; ti < ticks.length; ti += 1) {
      const px = ticks[ti] + dirSign * halfSpread;
      if (!order.stopTriggered) {
        if ((isLong && px >= order.stop) || (!isLong && px <= order.stop)) {
          order.stopTriggered = true;
        } else {
          continue;
        }
      }
      if ((isLong && px <= order.limit - limBuf) || (!isLong && px >= order.limit + limBuf)) {
        return { fillPrice: ti === 0 ? px : order.limit, rawPrice: ti === 0 ? bar.open : order.limit, tickIndex: ti };
      }
    }
  }
  return null;
}

export interface LotCloseSlice {
  lot: OpenTradeLot;
  closedQty: number;
  entryCommSlice: number;
  lotFullyClosed: boolean;
}

/** Selects open lots to close according to `FIFO` or `ANY` rules, supporting partial scaling. */
export function consumeOpenLots(
  lots: OpenTradeLot[],
  targetEntryId: string | null,
  closeRule: CloseEntriesRule,
  requestedQty: number | null,
  requestedPct: number | null,
): LotCloseSlice[] {
  if (lots.length === 0) return [];
  const eligibleIndices: number[] = [];
  for (let i = 0; i < lots.length; i += 1) {
    if (closeRule === 'ANY' && targetEntryId && lots[i].entryId !== targetEntryId) continue;
    eligibleIndices.push(i);
  }
  if (eligibleIndices.length === 0) return [];

  const matchedTotal = eligibleIndices.reduce((s, idx) => s + lots[idx].qty, 0);
  // In TradingView, explicit `qty` takes precedence over `qty_percent`.
  const targetQty = requestedQty !== null && requestedQty > 0
    ? Math.min(matchedTotal, requestedQty)
    : requestedPct !== null && requestedPct > 0
      ? Math.min(matchedTotal, matchedTotal * Math.min(100, requestedPct) / 100)
      : matchedTotal;

  let remaining = targetQty;
  const slices: LotCloseSlice[] = [];
  const toDelete = new Set<number>();

  for (const idx of eligibleIndices) {
    if (remaining <= 1e-9) break;
    const lot = lots[idx];
    const origQty = lot.qty;
    const take = Math.min(origQty, remaining);
    const full = origQty - take <= 1e-9;
    const entryCommSlice = full ? lot.entryCommission : (origQty > 0 ? lot.entryCommission * (take / origQty) : 0);
    slices.push({ lot: { ...lot }, closedQty: take, entryCommSlice, lotFullyClosed: full });
    if (full) {
      toDelete.add(idx);
    } else {
      lot.qty = Number((origQty - take).toFixed(8));
      lot.entryCommission = Math.max(0, lot.entryCommission - entryCommSlice);
    }
    remaining -= take;
  }

  if (toDelete.size > 0) {
    for (let i = lots.length - 1; i >= 0; i -= 1) {
      if (toDelete.has(i)) lots.splice(i, 1);
    }
  }
  return slices;
}

export function netPositionSummary(lots: readonly OpenTradeLot[]): { size: number; avgPrice: number; entriesInDir: number; activeEntryId: string | null } {
  if (lots.length === 0) return { size: 0, avgPrice: 0, entriesInDir: 0, activeEntryId: null };
  let totalQty = 0;
  let weightedPx = 0;
  for (const l of lots) {
    totalQty += l.qty;
    weightedPx += l.entryPrice * l.qty;
  }
  const sign = lots[0].side === 'long' ? 1 : -1;
  return {
    size: sign * totalQty,
    avgPrice: totalQty > 0 ? weightedPx / totalQty : 0,
    entriesInDir: lots.length,
    activeEntryId: lots[lots.length - 1].entryId,
  };
}
