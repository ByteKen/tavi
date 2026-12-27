import type { TradeHistoryRecord } from '@/lib/drawings/drawing.types';
import type { OrderSide, OrderType, PendingOrder, Position, SymbolCode } from '@/lib/market/market.types';

export const DEFAULT_PAPER_CAPITAL = 10_000;
export const PAPER_CAPITAL_PRESETS = [1_000, 10_000, 25_000, 50_000, 100_000] as const;

export interface LivePaperAccount {
  initialCapital: number;
  balance: number;
  nextSeq: number;
  positions: Position[];
  pendingOrders: PendingOrder[];
  history: TradeHistoryRecord[];
}

export interface PaperQuote {
  bid: number;
  ask: number;
  mid: number;
}

export interface LivePaperOrderInput {
  symbol: SymbolCode;
  side: OrderSide;
  orderType: OrderType;
  lots: number;
  entry: number;
  sl: number;
  tp: number;
}

export interface PaperTickEvent {
  kind: 'pending-fill' | 'sl-hit' | 'tp-hit';
  symbol: SymbolCode;
  side: OrderSide;
  lots: number;
  price: number;
  pnl?: number;
  id: string;
}
