import { getMagnifierSliceBounds } from './script-bar-magnifier';
import { emitSimMarker } from './script-outputs';
import { applyLotRiskSizing, evaluatePendingExitsOnBar, resolveExitFillPrice } from './script-strategy-exits';
import { buildClosedTradeRecord, finalizeStrategySummary } from './script-strategy-inspect';
import { evaluateMarginCallOnBar } from './script-strategy-margin';
import { applyOcaOnFill, consumeOpenLots, evaluatePendingOrderFill, netPositionSummary, updateLotExcursions } from './script-strategy-orders';
import {
  advanceRiskTradingDay, checkRiskBreakers, computeOrderCommission, createStrategyRiskTracker, isRiskHalted, resolveDeclaredDefaultQty,
} from './script-strategy-risk';
import type { EquityPoint, SimulatedTrade, TradeExitReason } from '@/lib/backtest/backtest.types';
import type { Bar } from '@/lib/market/market.types';
import type { BarMagnifierIndex } from './script-bar-magnifier';
import type { OutputCollector } from './script-outputs';
import type { PendingExit } from './script-strategy-exits';
import type { OpenTradeLot, PendingOrder } from './script-strategy-orders';
import type { CloseEntriesRule, StrategyCommissionType, StrategyFillTiming, StrategyIntrabarMode, StrategyQtyType, StrategyRiskTracker } from './script-strategy-risk';
import type { ShapeLocationKind, ShapeStyleKind, StrategyCostOptions } from './script.types';

export { finalizeStrategySummary };

/** Pure, strictly read-only TradingView-parity Broker Emulator (never touches live MT5 orders). */
export interface StrategySimState {
  initialCapital: number; defaultQty: number; defaultQtyType: StrategyQtyType; pyramiding: number; riskFreeRate: number;
  lots: OpenTradeLot[]; pendingOrders: PendingOrder[]; pendingExits: PendingExit[];
  netProfit: number; grossProfit: number; grossLoss: number; totalCommission: number;
  winTrades: number; lossTrades: number; evenTrades: number; closedTrades: number;
  peakEquity: number; troughEquity: number; maxDrawdownUsd: number; maxDrawdownPct: number; maxRunupUsd: number; maxRunupPct: number;
  trades: SimulatedTrade[]; equityCurve: EquityPoint[];
  pnlMult: number; halfSpread: number; slippage: number; slippageOverride: boolean;
  commissionPerLot: number; commissionOverride: boolean; commissionType: StrategyCommissionType; commissionValue: number;
  riskPct: number; fromTime: number | null; toTime: number | null;
  capitalOverride: boolean; qtyOverride: boolean;
  processOrdersOnClose: boolean; fillTimingOverride: StrategyFillTiming | null;
  intrabarMode: StrategyIntrabarMode; closeEntriesRule: CloseEntriesRule; limitFillTicks: number;
  useBarMagnifier: boolean; magnifierBarsUsed: number;
  marginLong: number | null; marginShort: number | null;
  risk: StrategyRiskTracker;
}

export function createStrategySimState(costs?: StrategyCostOptions): StrategySimState {
  const cap = costs?.initialCapital && costs.initialCapital > 0 ? costs.initialCapital : 100_000;
  const qty = costs?.defaultQty && costs.defaultQty > 0 ? costs.defaultQty : 1;
  return {
    initialCapital: cap, defaultQty: qty, defaultQtyType: 'fixed', pyramiding: 1, riskFreeRate: 2.0,
    lots: [], pendingOrders: [], pendingExits: [],
    netProfit: 0, grossProfit: 0, grossLoss: 0, totalCommission: 0,
    winTrades: 0, lossTrades: 0, evenTrades: 0, closedTrades: 0,
    peakEquity: cap, troughEquity: cap, maxDrawdownUsd: 0, maxDrawdownPct: 0, maxRunupUsd: 0, maxRunupPct: 0,
    trades: [], equityCurve: [],
    pnlMult: costs?.pnlPerPriceUnit && costs.pnlPerPriceUnit > 0 ? costs.pnlPerPriceUnit : 1,
    halfSpread: Math.max(0, costs?.halfSpread ?? 0),
    slippage: Math.max(0, costs?.slippage ?? 0), slippageOverride: costs?.slippage !== undefined,
    commissionPerLot: Math.max(0, costs?.commissionPerLot ?? 0), commissionOverride: costs?.commissionPerLot !== undefined,
    commissionType: 'percent', commissionValue: 0,
    riskPct: costs?.riskPct && costs.riskPct > 0 ? costs.riskPct : 0,
    fromTime: costs?.fromTime ?? null, toTime: costs?.toTime ?? null,
    capitalOverride: Boolean(costs?.initialCapital && costs.initialCapital > 0),
    qtyOverride: Boolean(costs?.defaultQty && costs.defaultQty > 0),
    processOrdersOnClose: false, fillTimingOverride: costs?.fillTiming ?? null,
    intrabarMode: costs?.intrabarMode ?? 'ohlc_4tick', closeEntriesRule: 'FIFO', limitFillTicks: 0,
    useBarMagnifier: Boolean(costs?.useBarMagnifier), magnifierBarsUsed: 0,
    marginLong: null, marginShort: null,
    risk: createStrategyRiskTracker(cap),
  };
}

export const inDateWindow = (sim: StrategySimState, t: number): boolean =>
  (sim.fromTime === null || t >= sim.fromTime) && (sim.toTime === null || t <= sim.toTime);

export const openPositionPnl = (sim: StrategySimState, px: number): number =>
  sim.lots.reduce((sum, l) => sum + (px - l.entryPrice) * (l.side === 'long' ? l.qty : -l.qty) * sim.pnlMult, 0);

const openEntryComm = (sim: StrategySimState): number => sim.lots.reduce((s, l) => s + l.entryCommission, 0);

const currentEquity = (sim: StrategySimState, px: number): number =>
  sim.initialCapital + sim.netProfit + openPositionPnl(sim, px) - openEntryComm(sim);

function cleanupStaleExits(sim: StrategySimState): void {
  const hasPendingEntry = sim.pendingOrders.some((o) => o.kind === 'entry' || o.kind === 'order');
  if (sim.lots.length === 0 && !hasPendingEntry) { sim.pendingExits = []; return; }
  sim.pendingExits = sim.pendingExits.filter((ex) => !ex.fromEntry || sim.lots.some((l) => l.entryId === ex.fromEntry) || sim.pendingOrders.some((o) => (o.kind === 'entry' || o.kind === 'order') && o.id === ex.fromEntry));
}

export function closeLotsWithReason(
  sim: StrategySimState, out: OutputCollector, barIdx: number, barTime: number, rawExitPrice: number,
  targetEntryId: string | null, reqQty: number | null, reqPct: number | null,
  emitExitMarker: boolean, label: string, kind: TradeExitReason, exitId?: string,
): number {
  const slices = consumeOpenLots(sim.lots, targetEntryId, sim.closeEntriesRule, reqQty, reqPct);
  if (slices.length === 0) return 0;
  let closedTotal = 0;
  for (const { lot, closedQty, entryCommSlice } of slices) {
    const exitPrice = resolveExitFillPrice(rawExitPrice, lot.side === 'long', kind, sim.halfSpread, sim.slippage);
    const exitComm = computeOrderCommission({
      overridePerLot: sim.commissionPerLot, hasOverride: sim.commissionOverride,
      commissionType: sim.commissionType, commissionValue: sim.commissionValue,
      qty: closedQty, fillPrice: exitPrice, pnlMult: sim.pnlMult,
    });
    const commission = entryCommSlice + exitComm;
    const equityBefore = sim.initialCapital + sim.netProfit;
    sim.closedTrades += 1;
    const { trade, netPnl } = buildClosedTradeRecord({
      tradeNumber: sim.closedTrades, lot, closedQty, exitPrice, commission,
      pnlMult: sim.pnlMult, equityBefore, barIdx, barTime, label, kind, exitId,
    });
    sim.netProfit += netPnl; sim.totalCommission += commission; closedTotal += closedQty;
    if (netPnl > 0.004) { sim.grossProfit += netPnl; sim.winTrades += 1; }
    else if (netPnl < -0.004) { sim.grossLoss += Math.abs(netPnl); sim.lossTrades += 1; }
    else sim.evenTrades += 1;
    sim.trades.push(trade);
  }
  sim.risk.intradayFilledOrders += 1;
  cleanupStaleExits(sim);
  if (emitExitMarker) {
    const wasLong = slices[0].lot.side === 'long', color = kind === 'tp' ? '#34d399' : kind === 'sl' ? '#f23645' : '#a1a1aa';
    const style: ShapeStyleKind = kind === 'tp' ? 'diamond' : 'xcross', loc: ShapeLocationKind = wasLong ? 'abovebar' : 'belowbar';
    emitSimMarker(out, `sim_exit_${kind}_${loc}`, 'Sim Exit', style, loc, color, color, barIdx, barTime, label);
  }
  return closedTotal;
}

export function executeEntryOrOrderFill(
  sim: StrategySimState, out: OutputCollector, order: PendingOrder, bar: Bar, barIdx: number, fillPx: number, rawPx: number, mintick: number, tickIndex = 0,
): number {
  const dir = order.direction ?? 'long';
  const curNet = netPositionSummary(sim.lots);
  const sameDir = curNet.size !== 0 && ((dir === 'long' && curNet.size > 0) || (dir === 'short' && curNet.size < 0));
  const oppDir = curNet.size !== 0 && !sameDir;
  if (order.kind === 'entry' && sim.risk.config.allowEntryIn !== 'all' && sim.risk.config.allowEntryIn !== dir) {
    return oppDir ? closeLotsWithReason(sim, out, barIdx, bar.time, rawPx, null, null, null, true, order.comment || 'Close', 'close') : 0;
  }
  if (order.kind === 'entry' && sameDir && sim.lots.length >= Math.max(1, sim.pyramiding)) return 0;
  const eq = Math.max(sim.initialCapital * 0.1, currentEquity(sim, fillPx));
  const baseQty = sim.qtyOverride ? sim.defaultQty : resolveDeclaredDefaultQty(sim.defaultQtyType, sim.defaultQty, eq, fillPx, sim.pnlMult);
  if (sim.riskPct <= 0 && order.qty !== null && order.qty <= 0) return 0;
  let qty = sim.riskPct > 0 ? baseQty : Math.max(0.0001, order.qty ?? baseQty);
  if (order.kind === 'order' && oppDir) {
    const closed = closeLotsWithReason(sim, out, barIdx, bar.time, rawPx, null, qty, null, false, order.comment || 'Order', 'close', order.id);
    qty -= closed;
    if (qty <= 1e-9) return closed;
  } else if (order.kind === 'entry' && oppDir) {
    closeLotsWithReason(sim, out, barIdx, bar.time, rawPx, null, null, null, false, 'Reverse', 'reverse', order.id);
  }
  const existingAbs = Math.abs(netPositionSummary(sim.lots).size);
  const maxRemQty = sim.risk.config.maxPositionSize !== null ? Math.max(0, sim.risk.config.maxPositionSize - existingAbs) : null;
  if (maxRemQty !== null) { qty = Math.min(qty, maxRemQty); if (qty <= 1e-9) return 0; }
  const lot: OpenTradeLot = {
    entryId: order.id, side: dir, qty, initialQty: qty, entryPrice: fillPx, entryBarIndex: barIdx, entryTime: bar.time,
    entryComment: order.comment || order.id, entryCommission: 0, entrySubBarTime: bar.time, entryTickIndex: tickIndex,
    initialSl: 0, activeSl: 0, activeTp: 0, riskSized: false, peakFavPrice: fillPx, worstAdvPrice: fillPx,
  };
  applyLotRiskSizing(lot, sim.pendingExits, sim.riskPct, eq, sim.pnlMult, mintick, maxRemQty);
  if (!sim.commissionOverride && sim.commissionValue > 0) {
    lot.entryCommission = computeOrderCommission({ overridePerLot: 0, hasOverride: false, commissionType: sim.commissionType, commissionValue: sim.commissionValue, qty: lot.qty, fillPrice: fillPx, pnlMult: sim.pnlMult });
  }
  sim.lots.push(lot);
  sim.risk.intradayFilledOrders += 1;
  const isLong = dir === 'long';
  emitSimMarker(out, isLong ? 'sim_entry_long' : 'sim_entry_short', isLong ? 'Sim Long' : 'Sim Short', isLong ? 'triangleup' : 'triangledown', isLong ? 'belowbar' : 'abovebar', isLong ? '#089981' : '#f23645', isLong ? '#34d399' : '#fb7185', barIdx, bar.time, lot.entryComment.slice(0, 18));
  return lot.qty;
}

function stepSubBarOrdersAndExits(sim: StrategySimState, out: OutputCollector, bar: Bar, barIdx: number, mintick: number): void {
  if (advanceRiskTradingDay(sim.risk, bar.time, currentEquity(sim, bar.open))) {
    sim.pendingOrders = [];
    if (sim.lots.length > 0) closeLotsWithReason(sim, out, barIdx, bar.time, bar.open, null, null, null, true, 'Risk Halt', 'close');
    sim.pendingExits = [];
  }
  let idx = 0;
  while (idx < sim.pendingOrders.length) {
    const ord = sim.pendingOrders[idx];
    if (ord.placedBarIndex >= barIdx) { idx += 1; continue; }
    if (ord.kind === 'close' || ord.kind === 'close_all') {
      sim.pendingOrders.splice(idx, 1);
      closeLotsWithReason(sim, out, barIdx, bar.time, bar.open, ord.kind === 'close' ? ord.id : null, ord.qty, ord.qtyPercent, true, ord.comment, 'close', ord.id);
      continue;
    }
    if (isRiskHalted(sim.risk, bar.time) || !inDateWindow(sim, bar.time)) {
      if (ord.isMarket) sim.pendingOrders.splice(idx, 1); else idx += 1;
      continue;
    }
    const fill = evaluatePendingOrderFill({ order: ord, bar, halfSpread: sim.halfSpread, slippage: sim.slippage, limitFillTicks: sim.limitFillTicks, mintick });
    if (!fill) { idx += 1; continue; }
    const filledQty = executeEntryOrOrderFill(sim, out, ord, bar, barIdx, fill.fillPrice, fill.rawPrice, mintick, fill.tickIndex);
    sim.pendingOrders = filledQty > 0 ? applyOcaOnFill(sim.pendingOrders, ord, filledQty, sim.defaultQty) : sim.pendingOrders.filter((o) => o !== ord);
  }
  const hits = evaluatePendingExitsOnBar({
    pendingExits: sim.pendingExits, lots: sim.lots, halfSpread: sim.halfSpread, bar, mintick,
    limitFillTicks: sim.limitFillTicks, intrabarMode: sim.intrabarMode,
    onUpdateLevels: (sl, tp, fromEntry) => {
      for (const l of sim.lots) {
        if (fromEntry && l.entryId !== fromEntry) continue;
        if (sl !== null && sl > 0) { if (l.initialSl === 0 && (l.side === 'long' ? sl < l.entryPrice : sl > l.entryPrice)) l.initialSl = sl; l.activeSl = sl; }
        if (tp !== null && tp > 0) l.activeTp = tp;
      }
    },
  });
  for (const h of hits) {
    closeLotsWithReason(sim, out, barIdx, bar.time, h.fillPrice, h.fromEntry, h.qty, null, true, h.label, h.reason, h.exitId);
    sim.pendingExits = sim.pendingExits.filter((e) => e.id !== h.exitId);
  }
  const marginHit = evaluateMarginCallOnBar(sim, bar);
  if (marginHit) {
    closeLotsWithReason(sim, out, barIdx, bar.time, marginHit.fillPrice, null, marginHit.qtyToLiquidate, null, true, 'Margin Call', 'sl', 'Margin Call');
  }
  for (const lot of sim.lots) updateLotExcursions(lot, bar);
  const eq = currentEquity(sim, bar.close);
  if (eq > sim.peakEquity) sim.peakEquity = eq;
  if (checkRiskBreakers(sim.risk, bar.time, eq, sim.peakEquity)) {
    sim.pendingOrders = [];
    if (sim.lots.length > 0) closeLotsWithReason(sim, out, barIdx, bar.time, bar.close, null, null, null, true, 'Risk Halt', 'close');
    sim.pendingExits = [];
  }
}

/** Runs start-of-bar broker emulation (with real LTF Bar Magnifier stepping when enabled and available). */
export function stepStrategyBar(
  sim: StrategySimState, out: OutputCollector, bar: Bar, barIdx: number, mintick: number, magIndex: BarMagnifierIndex | null = null,
): void {
  const slice = sim.useBarMagnifier ? getMagnifierSliceBounds(magIndex, barIdx) : null;
  if (slice && magIndex) {
    for (let k = slice.start; k < slice.end; k += 1) stepSubBarOrdersAndExits(sim, out, magIndex.ltfBars[k], barIdx, mintick);
    sim.magnifierBarsUsed += slice.end - slice.start;
  } else {
    stepSubBarOrdersAndExits(sim, out, bar, barIdx, mintick);
  }
}

export function recordStrategyEquityBar(sim: StrategySimState, bar: Bar, barIdx: number, mintick = 0.01): void {
  const eqBase = Math.max(sim.initialCapital * 0.1, sim.initialCapital + sim.netProfit);
  const maxPos = sim.risk.config.maxPositionSize;
  for (const lot of sim.lots) {
    if (barIdx <= lot.entryBarIndex + 1) {
      const others = sim.lots.reduce((s, l) => s + (l === lot ? 0 : l.qty), 0);
      applyLotRiskSizing(lot, sim.pendingExits, sim.riskPct, eqBase, sim.pnlMult, mintick, maxPos !== null ? Math.max(0, maxPos - others) : null);
    }
  }
  if (!inDateWindow(sim, bar.time)) return;
  const equity = Number(currentEquity(sim, bar.close).toFixed(2));
  if (equity > sim.peakEquity) sim.peakEquity = equity;
  if (equity < sim.troughEquity) sim.troughEquity = equity;
  const ddUsd = Number(Math.max(0, sim.peakEquity - equity).toFixed(2));
  const ddPct = sim.peakEquity > 0 ? Number(((ddUsd / sim.peakEquity) * 100).toFixed(2)) : 0;
  const ruUsd = Number(Math.max(0, equity - sim.troughEquity).toFixed(2));
  const ruPct = sim.troughEquity > 0 ? Number(((ruUsd / sim.troughEquity) * 100).toFixed(2)) : 0;
  if (ddUsd > sim.maxDrawdownUsd) sim.maxDrawdownUsd = ddUsd; if (ddPct > sim.maxDrawdownPct) sim.maxDrawdownPct = ddPct;
  if (ruUsd > sim.maxRunupUsd) sim.maxRunupUsd = ruUsd; if (ruPct > sim.maxRunupPct) sim.maxRunupPct = ruPct;
  sim.equityCurve.push({ barIndex: barIdx, time: bar.time, equity, drawdownUsd: ddUsd, drawdownPct: ddPct });
}
