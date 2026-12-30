import { stripBrokerSuffix } from '@/constants/symbols';
import { resolveTradeBarWindow } from '@/lib/history/live-trade-excursion-utils';
import type { TradeHistoryRecord } from '@/lib/drawings/drawing.types';
import type { Bar, OrderSide } from '@/lib/market/market.types';

export interface ClosedTradeOverlayItem {
  id: string;
  side: OrderSide;
  entry: number;
  exit: number;
  openTime: number;
  closeTime: number;
  lots: number;
  realizedPnl: number;
  rMultiple: number;
  isWin: boolean;
  isLoss: boolean;
  estimatedOpen: boolean;
}

const DEFAULT_MAX_OVERLAYS = 60;

function sameSymbol(a: string, b: string): boolean {
  const norm = (s: string) => stripBrokerSuffix(s.replace(/\.[a-z0-9]+$/i, '')).toUpperCase();
  return norm(a) === norm(b);
}

/** Projects recent closed deals for `symbol` onto chart bar timestamps, capped for 120 FPS rendering. */
export function buildClosedTradeOverlays(
  trades: readonly TradeHistoryRecord[],
  symbol: string,
  bars: readonly Bar[],
  maxItems = DEFAULT_MAX_OVERLAYS,
  brokerOffsetSec: number | null = 0,
): ClosedTradeOverlayItem[] {
  if (!symbol || trades.length === 0 || bars.length === 0) return [];
  const out: ClosedTradeOverlayItem[] = [];
  for (const rec of trades) {
    if (!sameSymbol(rec.symbol, symbol)) continue;
    const win = resolveTradeBarWindow(rec, bars, brokerOffsetSec);
    if (!win) continue;
    out.push({
      id: rec.id,
      side: rec.side,
      entry: rec.entry,
      exit: rec.exit,
      openTime: win.openTime,
      closeTime: win.closeTime,
      lots: rec.lots,
      realizedPnl: rec.realizedPnl,
      rMultiple: rec.rMultiple,
      isWin: rec.realizedPnl > 0.004,
      isLoss: rec.realizedPnl < -0.004,
      estimatedOpen: win.estimatedOpen,
    });
    if (out.length >= maxItems) break;
  }
  return out;
}
