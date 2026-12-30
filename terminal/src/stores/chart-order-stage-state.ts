import { create } from 'zustand';
import type { SymbolCode } from '@/lib/market/market.types';
import type { PendingOrderType } from '@/lib/risk/chart-order-level-utils';

export interface ChartCrosshairPriceSnapshot {
  symbol: SymbolCode;
  price: number;
  y: number;
  paneHeight: number;
  axisWidth: number;
}

export interface ChartPricePickTarget {
  symbol: SymbolCode;
  orderType: PendingOrderType;
}

export interface ChartPickedPriceEvent {
  symbol: SymbolCode;
  price: number;
  seq: number;
}

// High-frequency transient crosshair price bus (zero React re-renders on mouse move).
type CrosshairListener = (snap: ChartCrosshairPriceSnapshot | null) => void;
let latestCrosshair: ChartCrosshairPriceSnapshot | null = null;
const crosshairListeners = new Set<CrosshairListener>();

export function publishChartCrosshairPrice(snap: ChartCrosshairPriceSnapshot | null): void {
  latestCrosshair = snap;
  for (const fn of crosshairListeners) fn(snap);
}

export function getLatestChartCrosshairPrice(): ChartCrosshairPriceSnapshot | null {
  return latestCrosshair;
}

export function subscribeChartCrosshairPrice(fn: CrosshairListener): () => void {
  crosshairListeners.add(fn);
  return () => { crosshairListeners.delete(fn); };
}

interface ChartOrderStageStore {
  pickTarget: ChartPricePickTarget | null;
  pickedPrice: ChartPickedPriceEvent | null;
  hoveredPendingId: string | null;
  hoveredPendingCancel: boolean;
  startPickPrice: (symbol: SymbolCode, orderType: PendingOrderType) => void;
  cancelPickPrice: () => void;
  commitPickedPrice: (symbol: SymbolCode, price: number) => void;
  clearPickedPrice: () => void;
  setPendingHover: (id: string | null, onCancel?: boolean) => void;
}

let pickSeq = 0;

export const useChartOrderStageStore = create<ChartOrderStageStore>((set, get) => ({
  pickTarget: null,
  pickedPrice: null,
  hoveredPendingId: null,
  hoveredPendingCancel: false,

  startPickPrice: (symbol, orderType) => set({ pickTarget: { symbol, orderType } }),

  cancelPickPrice: () => {
    if (get().pickTarget) set({ pickTarget: null });
  },

  commitPickedPrice: (symbol, price) => {
    pickSeq += 1;
    set({ pickedPrice: { symbol, price, seq: pickSeq }, pickTarget: null });
  },

  clearPickedPrice: () => {
    if (get().pickedPrice) set({ pickedPrice: null });
  },

  setPendingHover: (id, onCancel = false) => {
    const s = get();
    if (s.hoveredPendingId === id && s.hoveredPendingCancel === onCancel) return;
    set({ hoveredPendingId: id, hoveredPendingCancel: onCancel });
  },
}));
