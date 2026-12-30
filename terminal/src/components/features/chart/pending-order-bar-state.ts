import { create } from 'zustand';
import { defaultProtectionLevels } from '@/lib/risk/risk-utils';
import type { OrderSide, PendingOrder, SymbolSpec } from '@/lib/market/market.types';
import type { LiveBidAsk, PriceBounds } from './position-bar-state';

export type PendingDragField = 'price' | 'sl' | 'tp';

export interface ActivePendingDrag {
  orderId: string;
  orderType: 'LIMIT' | 'STOP';
  side: OrderSide;
  lots: number;
  field: PendingDragField;
  price: number;
  entryPrice: number;
  y: number;
}

/** Picks a visible, valid initial SL or TP anchored to the pending order's trigger price. */
export function computePendingSpawnPrice(
  order: Pick<PendingOrder, 'side'>,
  effectiveEntry: number,
  field: 'sl' | 'tp',
  visibleRange: PriceBounds | null,
  spec: SymbolSpec,
): number {
  const isLong = order.side === 'LONG';
  const minDist = spec.pipSize * 8;
  const dir = (isLong && field === 'tp') || (!isLong && field === 'sl') ? 1 : -1;

  if (
    visibleRange &&
    Number.isFinite(visibleRange.from) &&
    Number.isFinite(visibleRange.to) &&
    visibleRange.to > visibleRange.from
  ) {
    const span = visibleRange.to - visibleRange.from;
    const rawOffset = Math.max(minDist, span * (field === 'sl' ? 0.16 : 0.22));
    const candidate = effectiveEntry + dir * rawOffset;
    const minY = visibleRange.from + span * 0.06;
    const maxY = visibleRange.to - span * 0.06;
    const clamped = dir > 0 ? Math.min(maxY, candidate) : Math.max(minY, candidate);
    const finalPrice = dir > 0
      ? Math.max(effectiveEntry + minDist, clamped)
      : Math.min(effectiveEntry - minDist, clamped);
    if (finalPrice > 0) return Number(finalPrice.toFixed(spec.precision));
  }

  const fallback = defaultProtectionLevels(effectiveEntry, order.side, spec)[field];
  return Number(Math.max(spec.pipSize, fallback).toFixed(spec.precision));
}

/** Validates staged pending order trigger price against live Bid/Ask and SL/TP against trigger price. */
export function validatePendingOrderDraft(
  order: Pick<PendingOrder, 'side' | 'orderType'>,
  price: number,
  sl: number,
  tp: number,
  quote: LiveBidAsk | null,
): string | null {
  if (!Number.isFinite(price) || price <= 0) return 'Trigger price must be positive';
  const isLong = order.side === 'LONG';

  if (quote && quote.bid > 0 && quote.ask > 0) {
    if (isLong && order.orderType === 'LIMIT' && price >= quote.ask) return 'BUY LIMIT must stay below Ask';
    if (!isLong && order.orderType === 'LIMIT' && price <= quote.bid) return 'SELL LIMIT must stay above Bid';
    if (isLong && order.orderType === 'STOP' && price <= quote.ask) return 'BUY STOP must stay above Ask';
    if (!isLong && order.orderType === 'STOP' && price >= quote.bid) return 'SELL STOP must stay below Bid';
  }

  if (isLong) {
    if (sl > 0 && sl >= price) return 'BUY SL must stay below trigger price';
    if (tp > 0 && tp <= price) return 'BUY TP must stay above trigger price';
  } else {
    if (sl > 0 && sl <= price) return 'SELL SL must stay above trigger price';
    if (tp > 0 && tp >= price) return 'SELL TP must stay below trigger price';
  }
  return null;
}

/** Computes reward-to-risk ratio for a pending order when both SL and TP sit on valid sides of entry. */
export function computePendingOrderRr(side: OrderSide, entry: number, sl: number, tp: number): number | null {
  if (entry <= 0 || sl <= 0 || tp <= 0) return null;
  const risk = side === 'LONG' ? entry - sl : sl - entry;
  const reward = side === 'LONG' ? tp - entry : entry - tp;
  if (risk <= 0 || reward <= 0) return null;
  return reward / risk;
}

interface PendingOrderBarStore {
  selectedId: string | null;
  draftPrice: number | null;
  draftSl: number | null;
  draftTp: number | null;
  activeDrag: ActivePendingDrag | null;
  saving: boolean;
  error: string | null;
  select: (id: string) => void;
  clear: () => void;
  setDraftField: (field: PendingDragField, value: number | null) => void;
  setActiveDrag: (drag: ActivePendingDrag | null) => void;
  resetDraft: () => void;
  setSaving: (saving: boolean) => void;
  setError: (error: string | null) => void;
}

const RESET_DRAFT = {
  draftPrice: null,
  draftSl: null,
  draftTp: null,
  activeDrag: null,
  saving: false,
  error: null,
} as const;

export const usePendingOrderBarStore = create<PendingOrderBarStore>((set, get) => ({
  selectedId: null,
  ...RESET_DRAFT,

  select: (id) => {
    if (get().selectedId === id) return;
    set({ selectedId: id, ...RESET_DRAFT });
  },

  clear: () => {
    if (get().selectedId === null && get().activeDrag === null) return;
    set({ selectedId: null, ...RESET_DRAFT });
  },

  setDraftField: (field, value) => {
    if (field === 'price') set({ draftPrice: value, error: null });
    else if (field === 'sl') set({ draftSl: value, error: null });
    else set({ draftTp: value, error: null });
  },

  setActiveDrag: (activeDrag) => set({ activeDrag }),

  resetDraft: () => set({ draftPrice: null, draftSl: null, draftTp: null, activeDrag: null, error: null }),

  setSaving: (saving) => set({ saving }),

  setError: (error) => set({ error }),
}));
