import { netPositionSummary } from './script-strategy-orders';
import { asNum } from './script-ta';
import type { SimulatedTrade, TradeExitReason } from '@/lib/backtest/backtest.types';
import type { Bar } from '@/lib/market/market.types';
import type { ArgGetter } from './script-outputs';
import type { OpenTradeLot } from './script-strategy-orders';
import type { StrategySimState } from './script-strategy-sim';
import type { ScriptRuntimeVal, StrategyBacktestSummary } from './script.types';

export interface ClosedTradeInput {
  tradeNumber: number;
  lot: OpenTradeLot;
  closedQty: number;
  exitPrice: number;
  commission: number;
  pnlMult: number;
  equityBefore: number;
  barIdx: number;
  barTime: number;
  label: string;
  kind: TradeExitReason;
  exitId?: string;
}

/** Builds a normalized closed SimulatedTrade record with MFE/MAE and R-multiple metrics. */
export function buildClosedTradeRecord(p: ClosedTradeInput): { trade: SimulatedTrade; netPnl: number } {
  const wasLong = p.lot.side === 'long';
  const grossPnl = (p.exitPrice - p.lot.entryPrice) * (wasLong ? p.closedQty : -p.closedQty) * p.pnlMult;
  const netPnl = grossPnl - p.commission;
  const refSl = p.lot.initialSl > 0 ? p.lot.initialSl : p.lot.activeSl;
  const riskUsd = refSl > 0 ? Math.abs(p.lot.entryPrice - refSl) * p.closedQty * p.pnlMult : 0;
  const favPx = wasLong ? Math.max(p.lot.peakFavPrice, p.exitPrice) : Math.min(p.lot.peakFavPrice, p.exitPrice);
  const advPx = wasLong ? Math.min(p.lot.worstAdvPrice, p.exitPrice) : Math.max(p.lot.worstAdvPrice, p.exitPrice);
  const mfeUsd = Math.max(0, wasLong ? favPx - p.lot.entryPrice : p.lot.entryPrice - favPx) * p.closedQty * p.pnlMult;
  const maeUsd = Math.max(0, wasLong ? p.lot.entryPrice - advPx : advPx - p.lot.entryPrice) * p.closedQty * p.pnlMult;
  const eqBase = Math.max(1e-9, p.equityBefore);
  const trade: SimulatedTrade = {
    id: `bt-${p.tradeNumber}`, entryId: p.lot.entryId, exitId: p.exitId || p.label || p.kind,
    side: wasLong ? 'LONG' : 'SHORT', lots: Number(p.closedQty.toFixed(6)),
    entryBarIndex: p.lot.entryBarIndex, entryTime: p.lot.entryTime, entryPrice: p.lot.entryPrice,
    exitBarIndex: p.barIdx, exitTime: p.barTime, exitPrice: p.exitPrice, sl: p.lot.activeSl, tp: p.lot.activeTp,
    grossPnl: Number(grossPnl.toFixed(2)), commission: Number(p.commission.toFixed(2)),
    netPnl: Number(netPnl.toFixed(2)), returnPct: Number(((netPnl / eqBase) * 100).toFixed(2)),
    durationBars: Math.max(0, p.barIdx - p.lot.entryBarIndex),
    maxRunupUsd: Number(mfeUsd.toFixed(2)), maxRunupPct: Number(((mfeUsd / eqBase) * 100).toFixed(2)),
    maxDrawdownUsd: Number(maeUsd.toFixed(2)), maxDrawdownPct: Number(((maeUsd / eqBase) * 100).toFixed(2)),
    rMultiple: Number((riskUsd > 0 ? netPnl / riskUsd : 0).toFixed(2)),
    cumEquity: Number((p.equityBefore + netPnl).toFixed(2)), exitReason: p.kind,
    entryComment: p.lot.entryComment, exitComment: p.label || (p.kind === 'reverse' ? 'Reversed' : 'Close'),
  };
  return { trade, netPnl };
}

function lotMetrics(sim: StrategySimState, lot: OpenTradeLot, markPrice: number) {
  const isLong = lot.side === 'long';
  const sign = isLong ? 1 : -1;
  const profit = (markPrice - lot.entryPrice) * sign * lot.qty * sim.pnlMult;
  const notional = Math.max(1e-9, lot.entryPrice * lot.qty * sim.pnlMult);
  const favDiff = Math.max(0, isLong ? lot.peakFavPrice - lot.entryPrice : lot.entryPrice - lot.peakFavPrice);
  const advDiff = Math.max(0, isLong ? lot.entryPrice - lot.worstAdvPrice : lot.worstAdvPrice - lot.entryPrice);
  const mfeUsd = favDiff * lot.qty * sim.pnlMult;
  const maeUsd = advDiff * lot.qty * sim.pnlMult;
  return {
    profit,
    profitPct: (profit / notional) * 100,
    mfeUsd,
    mfePct: (mfeUsd / notional) * 100,
    maeUsd,
    maePct: (maeUsd / notional) * 100,
  };
}

/** Resolves aggregate `strategy.*` performance metrics for Pine scripts. */
export function resolveStrategyAggregateProp(
  sim: StrategySimState,
  bar: Bar | undefined,
  prop: string,
): ScriptRuntimeVal | undefined {
  const cap = Math.max(1e-9, sim.initialCapital);
  const closePx = bar?.close ?? 0;
  const openP = sim.lots.reduce(
    (sum, l) => sum + (closePx - l.entryPrice) * (l.side === 'long' ? l.qty : -l.qty) * sim.pnlMult,
    0,
  );
  switch (prop) {
    case 'grossprofit': return sim.grossProfit;
    case 'grossprofit_percent': return (sim.grossProfit / cap) * 100;
    case 'grossloss': return sim.grossLoss;
    case 'grossloss_percent': return (sim.grossLoss / cap) * 100;
    case 'netprofit_percent': return (sim.netProfit / cap) * 100;
    case 'openprofit_percent': return (openP / cap) * 100;
    case 'max_drawdown': return sim.maxDrawdownUsd;
    case 'max_drawdown_percent': return sim.maxDrawdownPct;
    case 'max_runup': return sim.maxRunupUsd;
    case 'max_runup_percent': return sim.maxRunupPct;
    case 'wintrades': return sim.winTrades;
    case 'losstrades': return sim.lossTrades;
    case 'eventrades': return sim.evenTrades;
    case 'avg_trade': return sim.closedTrades > 0 ? sim.netProfit / sim.closedTrades : null;
    case 'avg_winning_trade': return sim.winTrades > 0 ? sim.grossProfit / sim.winTrades : null;
    case 'avg_losing_trade': return sim.lossTrades > 0 ? sim.grossLoss / sim.lossTrades : null;
    default: return undefined;
  }
}

/** Resolves `strategy.closedtrades.<prop>` and `strategy.opentrades.<prop>` scalar properties. */
export function resolveStrategyNestedTradeProp(
  sim: StrategySimState,
  parent: string,
  prop: string,
): ScriptRuntimeVal | undefined {
  if (parent === 'closedtrades' && prop === 'first_index') return 0;
  if (parent === 'opentrades' && prop === 'capital_held') {
    return sim.lots.reduce((sum, l) => sum + l.entryPrice * l.qty * sim.pnlMult, 0);
  }
  return undefined;
}

/** Dispatches `strategy.closedtrades.*(trade_num)` calls. */
export function dispatchClosedTradesCall(
  sim: StrategySimState,
  fn: string,
  getArg: ArgGetter,
): ScriptRuntimeVal {
  const rawIdx = asNum(getArg(0, 'trade_num'));
  if (rawIdx === null) return null;
  const idx = Math.trunc(rawIdx);
  if (idx < 0 || idx >= sim.trades.length) return null;
  const t = sim.trades[idx];
  const sign = t.side === 'LONG' ? 1 : -1;
  const notional = Math.max(1e-9, t.entryPrice * t.lots * sim.pnlMult);
  switch (fn) {
    case 'entry_id': return t.entryId ?? t.entryComment;
    case 'exit_id': return t.exitId ?? t.exitComment;
    case 'entry_price': return t.entryPrice;
    case 'exit_price': return t.exitPrice;
    case 'entry_bar_index': return t.entryBarIndex;
    case 'exit_bar_index': return t.exitBarIndex;
    case 'entry_time': return t.entryTime * 1000;
    case 'exit_time': return t.exitTime * 1000;
    case 'entry_comment': return t.entryComment;
    case 'exit_comment': return t.exitComment;
    case 'size': return sign * t.lots;
    case 'profit': return t.netPnl;
    case 'profit_percent': return (t.netPnl / notional) * 100;
    case 'commission': return t.commission;
    case 'max_runup': return t.maxRunupUsd ?? 0;
    case 'max_runup_percent': return ((t.maxRunupUsd ?? 0) / notional) * 100;
    case 'max_drawdown': return t.maxDrawdownUsd ?? 0;
    case 'max_drawdown_percent': return ((t.maxDrawdownUsd ?? 0) / notional) * 100;
    default: return null;
  }
}

/** Dispatches `strategy.opentrades.*(trade_num)` calls. */
export function dispatchOpenTradesCall(
  sim: StrategySimState,
  bar: Bar,
  fn: string,
  getArg: ArgGetter,
): ScriptRuntimeVal {
  const rawIdx = asNum(getArg(0, 'trade_num'));
  if (rawIdx === null) return null;
  const idx = Math.trunc(rawIdx);
  if (idx < 0 || idx >= sim.lots.length) return null;
  const lot = sim.lots[idx];
  const sign = lot.side === 'long' ? 1 : -1;
  const m = lotMetrics(sim, lot, bar.close);
  switch (fn) {
    case 'entry_id': return lot.entryId;
    case 'entry_price': return lot.entryPrice;
    case 'entry_bar_index': return lot.entryBarIndex;
    case 'entry_time': return lot.entryTime * 1000;
    case 'entry_comment': return lot.entryComment;
    case 'size': return sign * lot.qty;
    case 'profit': return m.profit;
    case 'profit_percent': return m.profitPct;
    case 'commission': return Number(lot.entryCommission.toFixed(2));
    case 'max_runup': return m.mfeUsd;
    case 'max_runup_percent': return m.mfePct;
    case 'max_drawdown': return m.maeUsd;
    case 'max_drawdown_percent': return m.maePct;
    default: return null;
  }
}

/** Finalizes the StrategyBacktestSummary including open-position MTM and open entry commissions. */
export function finalizeStrategySummary(sim: StrategySimState, bars: readonly Bar[]): StrategyBacktestSummary {
  const lastBar = bars[bars.length - 1];
  const openPnl = lastBar
    ? sim.lots.reduce((sum, l) => sum + (lastBar.close - l.entryPrice) * (l.side === 'long' ? l.qty : -l.qty) * sim.pnlMult, 0)
    : 0;
  const openComm = sim.lots.reduce((s, l) => s + l.entryCommission, 0);
  const finalEquity = Number((sim.initialCapital + sim.netProfit + openPnl - openComm).toFixed(2));
  const net = netPositionSummary(sim.lots);
  return {
    initialCapital: sim.initialCapital, finalEquity, netProfit: Number((finalEquity - sim.initialCapital).toFixed(2)),
    totalCommission: Number((sim.totalCommission + openComm).toFixed(2)), riskFreeRate: sim.riskFreeRate,
    magnifierBarsUsed: sim.magnifierBarsUsed > 0 ? sim.magnifierBarsUsed : undefined,
    trades: sim.trades, equityCurve: sim.equityCurve,
    openPosition: net.size !== 0 ? {
      side: net.size > 0 ? 'LONG' : 'SHORT', lots: Number(Math.abs(net.size).toFixed(6)),
      entryBarIndex: sim.lots[0].entryBarIndex, entryTime: sim.lots[0].entryTime, entryPrice: net.avgPrice, unrealizedPnl: Number(openPnl.toFixed(2)),
    } : null,
  };
}
