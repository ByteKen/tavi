import { formatPrice } from './risk-utils';
import type { OrderSide, SymbolCode, SymbolSpec } from '@/lib/market/market.types';
import type { TicketPreset } from '@/stores/workspace-actions-utils';

export type PendingOrderType = 'LIMIT' | 'STOP';

export interface QuickChartOrderOption {
  side: OrderSide;
  orderType: PendingOrderType;
  label: string;
  shortLabel: string;
  tone: 'bull' | 'bear';
}

export interface ChartOrderLevelResolution {
  price: number;
  priceText: string;
  relation: 'below' | 'above' | 'spread' | 'unknown';
  /** True when the level is cleanly outside Bid/Ask and valid for direct pending placement. */
  canPlaceDirect: boolean;
  natural: QuickChartOrderOption;
  options: [QuickChartOrderOption, QuickChartOrderOption];
}

/** Formats TradingView-style direct menu text, e.g. `Sell 0.27 GOLD @ 3,624.65 limit`. */
export function formatDirectChartOrderLabel(
  opt: Pick<QuickChartOrderOption, 'side' | 'orderType'>,
  lots: number,
  symbol: SymbolCode,
  priceText: string,
): string {
  const verb = opt.side === 'LONG' ? 'Buy' : 'Sell';
  const lotsText = Number.isInteger(lots) ? String(lots) : lots.toFixed(2).replace(/0$/, '');
  return `${verb} ${lotsText} ${symbol} @ ${priceText} ${opt.orderType.toLowerCase()}`;
}

/**
 * Resolves TradingView-style price-aware Limit/Stop order choices for a target chart price:
 * - Below Bid: Buy Limit (pullback) or Sell Stop (breakdown)
 * - Above Ask: Sell Limit (rally fade) or Buy Stop (breakout)
 */
export function resolveChartOrderOptions(
  targetPrice: number,
  bid: number,
  ask: number,
  spec: Pick<SymbolSpec, 'precision' | 'pipSize'>,
): ChartOrderLevelResolution {
  const rounded = Number(targetPrice.toFixed(spec.precision));
  const priceText = formatPrice(rounded, spec.precision);
  const eps = spec.pipSize * 0.05;

  const buyLimit: QuickChartOrderOption = {
    side: 'LONG', orderType: 'LIMIT', label: `Buy Limit @ ${priceText}`, shortLabel: 'Buy Limit', tone: 'bull',
  };
  const sellStop: QuickChartOrderOption = {
    side: 'SHORT', orderType: 'STOP', label: `Sell Stop @ ${priceText}`, shortLabel: 'Sell Stop', tone: 'bear',
  };
  const sellLimit: QuickChartOrderOption = {
    side: 'SHORT', orderType: 'LIMIT', label: `Sell Limit @ ${priceText}`, shortLabel: 'Sell Limit', tone: 'bear',
  };
  const buyStop: QuickChartOrderOption = {
    side: 'LONG', orderType: 'STOP', label: `Buy Stop @ ${priceText}`, shortLabel: 'Buy Stop', tone: 'bull',
  };

  if (bid > 0 && ask > 0) {
    if (rounded < bid - eps) {
      return { price: rounded, priceText, relation: 'below', canPlaceDirect: true, natural: buyLimit, options: [buyLimit, sellStop] };
    }
    if (rounded > ask + eps) {
      return { price: rounded, priceText, relation: 'above', canPlaceDirect: true, natural: sellLimit, options: [sellLimit, buyStop] };
    }
    return { price: rounded, priceText, relation: 'spread', canPlaceDirect: false, natural: buyLimit, options: [buyLimit, sellLimit] };
  }

  return { price: rounded, priceText, relation: 'unknown', canPlaceDirect: false, natural: buyLimit, options: [buyLimit, sellLimit] };
}

/** Builds a clean TicketPreset from a chart price level without overwriting user SL/TP defaults. */
export function buildChartPriceOrderPreset(params: {
  symbol: SymbolCode;
  price: number;
  side: OrderSide;
  orderType: PendingOrderType;
  lots: number;
  precision: number;
}): TicketPreset {
  return {
    symbol: params.symbol,
    side: params.side,
    orderType: params.orderType,
    entry: Number(params.price.toFixed(params.precision)),
    sl: 0,
    tp: 0,
    lots: params.lots,
    riskPct: null,
  };
}
