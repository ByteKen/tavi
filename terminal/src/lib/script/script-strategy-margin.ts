import { netPositionSummary } from './script-strategy-orders';
import { ohlcTickPath } from './script-strategy-risk';
import type { Bar } from '@/lib/market/market.types';
import type { StrategySimState } from './script-strategy-sim';

export interface MarginCallHit {
  qtyToLiquidate: number;
  fillPrice: number;
}

/**
 * Computes TradingView-parity `strategy.margin_liquidation_price` for the open position,
 * or `null` when flat or when margin simulation (`margin_long` / `margin_short`) is not configured.
 */
export function computeLiquidationPrice(sim: StrategySimState): number | null {
  if (sim.lots.length === 0) return null;
  const isLong = sim.lots[0].side === 'long';
  const marginPct = isLong ? sim.marginLong : sim.marginShort;
  if (marginPct === null || !Number.isFinite(marginPct) || marginPct <= 0) return null;

  const net = netPositionSummary(sim.lots);
  const absQty = Math.abs(net.size);
  if (absQty <= 1e-9 || sim.pnlMult <= 0) return null;

  const openComm = sim.lots.reduce((s, l) => s + l.entryCommission, 0);
  const baseEq = sim.initialCapital + sim.netProfit - openComm;
  const entryNotional = absQty * net.avgPrice * sim.pnlMult;
  const m = marginPct / 100;

  if (isLong) {
    if (m >= 1) return baseEq < entryNotional ? net.avgPrice : 0;
    const liq = (entryNotional - baseEq) / (absQty * sim.pnlMult * (1 - m));
    return Number.isFinite(liq) ? Math.max(0, liq) : null;
  }
  const liq = (baseEq + entryNotional) / (absQty * sim.pnlMult * (1 + m));
  return Number.isFinite(liq) ? Math.max(0, liq) : null;
}

/**
 * Checks whether adverse price on `bar` breaches maintenance margin and returns the forced liquidation
 * slice using TradingView's 4x shortfall rule (or 100% liquidation when equity drops to/below zero).
 */
export function evaluateMarginCallOnBar(sim: StrategySimState, bar: Bar): MarginCallHit | null {
  const liqPrice = computeLiquidationPrice(sim);
  if (liqPrice === null) return null;

  const isLong = sim.lots[0].side === 'long';
  const marginPct = (isLong ? sim.marginLong : sim.marginShort) ?? 0;
  const m = marginPct / 100;
  const minTick = sim.lots.every((l) => l.entrySubBarTime === bar.time)
    ? Math.min(...sim.lots.map((l) => l.entryTickIndex))
    : 0;

  const remTicks = minTick > 0 ? ohlcTickPath(bar).slice(minTick) : null;
  const effLow = remTicks ? Math.min(...remTicks) : bar.low;
  const effHigh = remTicks ? Math.max(...remTicks) : bar.high;
  const adversePx = isLong ? effLow : effHigh;

  const breached = isLong ? adversePx <= liqPrice : adversePx >= liqPrice;
  if (!breached) return null;

  const openBreached = minTick === 0 && (isLong ? bar.open <= liqPrice : bar.open >= liqPrice);
  const fillPrice = openBreached ? bar.open : Math.max(effLow, Math.min(effHigh, liqPrice));

  const net = netPositionSummary(sim.lots);
  const absQty = Math.abs(net.size);
  const openComm = sim.lots.reduce((s, l) => s + l.entryCommission, 0);
  const eqAtAdverse = sim.initialCapital + sim.netProfit - openComm
    + (adversePx - net.avgPrice) * (isLong ? absQty : -absQty) * sim.pnlMult;
  const reqMargin = absQty * adversePx * sim.pnlMult * m;

  if (eqAtAdverse <= 0 || m <= 0) {
    return { qtyToLiquidate: absQty, fillPrice };
  }

  const shortfall = Math.max(0, reqMargin - eqAtAdverse);
  const liqNotional = (shortfall * 4) / m;
  const rawQty = liqNotional / Math.max(1e-9, fillPrice * sim.pnlMult);
  const qtyToLiquidate = Math.min(absQty, Math.max(absQty * 0.01, rawQty));
  return { qtyToLiquidate, fillPrice };
}
