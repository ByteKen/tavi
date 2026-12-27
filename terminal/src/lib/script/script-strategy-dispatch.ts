import { asStr } from './script-outputs';
import { buildPendingExit } from './script-strategy-exits';
import { resolveStrategyAggregateProp, resolveStrategyNestedTradeProp } from './script-strategy-inspect';
import { computeLiquidationPrice } from './script-strategy-margin';
import { enqueueOrModifyOrder, netPositionSummary, normalizeOcaType } from './script-strategy-orders';
import { isRiskHalted, registerStrategyRiskCall } from './script-strategy-risk';
import { closeLotsWithReason, executeEntryOrOrderFill, inDateWindow, openPositionPnl } from './script-strategy-sim';
import { asNum } from './script-ta';
import type { Bar } from '@/lib/market/market.types';
import type { ArgGetter, OutputCollector } from './script-outputs';
import type { PendingOrder } from './script-strategy-orders';
import type { StrategySimState } from './script-strategy-sim';
import type { ScriptRuntimeVal } from './script.types';

const NESTED_STRATEGY_ENUMS = new Set(['commission', 'oca', 'direction']);
const FLAT_STRATEGY_ENUMS: Record<string, string> = {
  long: 'long', short: 'short', fixed: 'fixed', cash: 'cash', percent_of_equity: 'percent_of_equity',
};

export function resolveStrategyMember(
  sim: StrategySimState, bar: Bar | undefined, prop: string, nestedParent?: string,
): ScriptRuntimeVal | undefined {
  if (nestedParent) {
    if (NESTED_STRATEGY_ENUMS.has(nestedParent)) return `${nestedParent}.${prop}`;
    const nested = resolveStrategyNestedTradeProp(sim, nestedParent, prop);
    if (nested !== undefined) return nested;
  }
  if (Object.prototype.hasOwnProperty.call(FLAT_STRATEGY_ENUMS, prop)) return FLAT_STRATEGY_ENUMS[prop];
  const net = netPositionSummary(sim.lots);
  const openProfit = openPositionPnl(sim, bar?.close ?? net.avgPrice);
  switch (prop) {
    case 'position_size': return net.size;
    case 'position_avg_price': return net.size !== 0 ? net.avgPrice : 0;
    case 'position_entry_name': return net.activeEntryId ?? '';
    case 'initial_capital': return sim.initialCapital;
    case 'netprofit': return sim.netProfit;
    case 'openprofit': return openProfit;
    case 'equity': return sim.initialCapital + sim.netProfit + openProfit;
    case 'closedtrades': return sim.closedTrades;
    case 'opentrades': return sim.lots.length;
    case 'margin_liquidation_price': return computeLiquidationPrice(sim);
    default: return resolveStrategyAggregateProp(sim, bar, prop);
  }
}

export function handleStrategyDecl(
  sim: StrategySimState, out: OutputCollector, barIdx: number, getArg: ArgGetter, mintick: number,
): null {
  out.isStrategy = true;
  if (barIdx !== 0) return null;
  out.title = asStr(getArg(0, 'title')) ?? out.title;
  out.shortTitle = asStr(getArg(1, 'shorttitle')) ?? out.title;
  out.overlay = Boolean(getArg(2, 'overlay'));
  const pyr = asNum(getArg(5, 'pyramiding'));
  if (pyr !== null && pyr >= 0) sim.pyramiding = Math.max(1, Math.floor(pyr));
  const fillLim = asNum(getArg(9, 'backtest_fill_limits_assumption'));
  if (fillLim !== null && fillLim >= 0) sim.limitFillTicks = Math.floor(fillLim);
  const qType = asStr(getArg(10, 'default_qty_type'));
  if (qType === 'cash' || qType === 'percent_of_equity' || qType === 'fixed') sim.defaultQtyType = qType;
  const qty = asNum(getArg(11, 'default_qty_value'));
  if (!sim.qtyOverride && qty !== null && qty > 0) sim.defaultQty = qty;
  const cap = asNum(getArg(12, 'initial_capital'));
  if (!sim.capitalOverride && cap !== null && cap > 0) {
    sim.initialCapital = cap; sim.peakEquity = cap; sim.troughEquity = cap; sim.risk.dayStartEquity = cap;
  }
  const rfr = asNum(getArg(27, 'risk_free_rate'));
  if (rfr !== null && Number.isFinite(rfr)) sim.riskFreeRate = rfr;
  const slip = asNum(getArg(14, 'slippage'));
  if (!sim.slippageOverride && slip !== null && slip >= 0) sim.slippage = Math.floor(slip) * mintick;
  const cType = (asStr(getArg(15, 'commission_type')) ?? '').toLowerCase();
  if (cType.endsWith('cash_per_order')) sim.commissionType = 'cash_per_order';
  else if (cType.endsWith('cash_per_contract')) sim.commissionType = 'cash_per_contract';
  else if (cType.endsWith('percent')) sim.commissionType = 'percent';
  const cVal = asNum(getArg(16, 'commission_value'));
  if (cVal !== null && cVal >= 0) sim.commissionValue = cVal;
  if (getArg(17, 'process_orders_on_close') === true) sim.processOrdersOnClose = true;
  if (getArg(28, 'use_bar_magnifier') === true) sim.useBarMagnifier = true;
  const mLong = asNum(getArg(25, 'margin_long'));
  if (mLong !== null && mLong > 0) sim.marginLong = mLong;
  const mShort = asNum(getArg(26, 'margin_short'));
  if (mShort !== null && mShort > 0) sim.marginShort = mShort;
  const rule = (asStr(getArg(18, 'close_entries_rule')) ?? '').toUpperCase();
  if (rule === 'ANY' || rule === 'FIFO') sim.closeEntriesRule = rule;
  return null;
}

function isWhenEnabled(getArg: ArgGetter): boolean {
  const w = getArg(99, 'when');
  if (w === undefined) return true;
  if (w === null || w === false) return false;
  return typeof w === 'number' ? Number.isFinite(w) && w !== 0 : Boolean(w);
}

/** Dispatches read-only `strategy.*()` and `strategy.risk.*()` calls. */
export function dispatchStrategyCall(
  sim: StrategySimState, out: OutputCollector, fn: string, bar: Bar, barIdx: number,
  getArg: ArgGetter, mintick: number, isRiskNs = false,
): null {
  out.isStrategy = true;
  if (isRiskNs) { registerStrategyRiskCall(sim.risk, fn, getArg); return null; }
  const immediateCloseMode = sim.processOrdersOnClose || sim.fillTimingOverride === 'on_close';

  if (fn === 'entry' || fn === 'order') {
    if (!isWhenEnabled(getArg) || !inDateWindow(sim, bar.time) || isRiskHalted(sim.risk, bar.time)) return null;
    const id = asStr(getArg(0, 'id')) ?? (fn === 'entry' ? 'Entry' : 'Order');
    const dir = asStr(getArg(1, 'direction')) === 'short' ? 'short' : 'long';
    const limit = asNum(getArg(3, 'limit'));
    const stop = asNum(getArg(4, 'stop'));
    const ord: PendingOrder = {
      kind: fn, id, direction: dir, qty: asNum(getArg(2, 'qty')), qtyPercent: null,
      limit, stop, stopTriggered: false,
      ocaName: asStr(getArg(5, 'oca_name')) ?? '',
      ocaType: normalizeOcaType(asStr(getArg(6, 'oca_type'))),
      comment: asStr(getArg(7, 'comment')) || id,
      placedBarIndex: barIdx, isMarket: limit === null && stop === null,
    };
    if (ord.isMarket && immediateCloseMode) {
      const fillPx = dir === 'long' ? bar.close + sim.halfSpread + sim.slippage : bar.close - sim.halfSpread - sim.slippage;
      executeEntryOrOrderFill(sim, out, ord, bar, barIdx, fillPx, bar.close, mintick, 3);
    } else {
      enqueueOrModifyOrder(sim.pendingOrders, ord);
    }
    return null;
  }

  if (fn === 'close' || fn === 'close_all') {
    if (!isWhenEnabled(getArg)) return null;
    const targetId = fn === 'close' ? asStr(getArg(0, 'id')) : null;
    const comment = (asStr(getArg(fn === 'close' ? 1 : 0, 'comment')) || 'Close').slice(0, 18);
    const qty = asNum(getArg(99, 'qty'));
    const qtyPct = asNum(getArg(99, 'qty_percent'));
    const imm = getArg(99, 'immediately') === true || immediateCloseMode;
    if (imm) {
      closeLotsWithReason(sim, out, barIdx, bar.time, bar.close, targetId, qty, qtyPct, true, comment, 'close');
    } else {
      sim.pendingOrders.push({
        kind: fn, id: targetId ?? '', direction: null, qty, qtyPercent: qtyPct,
        limit: null, stop: null, stopTriggered: false, ocaName: '', ocaType: 'none',
        comment, placedBarIndex: barIdx, isMarket: true,
      });
    }
    return null;
  }

  if (fn === 'exit') {
    if (!isWhenEnabled(getArg) || (!inDateWindow(sim, bar.time) && sim.lots.length === 0)) return null;
    const id = asStr(getArg(0, 'id')) ?? 'Exit';
    const idx = sim.pendingExits.findIndex((p) => p.id === id);
    const next = buildPendingExit(getArg, barIdx, idx >= 0 ? sim.pendingExits[idx] : undefined);
    if (idx >= 0) sim.pendingExits[idx] = next; else sim.pendingExits.push(next);
    return null;
  }

  if (fn === 'cancel') {
    const id = asStr(getArg(0, 'id'));
    if (id) {
      sim.pendingOrders = sim.pendingOrders.filter((o) => o.id !== id);
      sim.pendingExits = sim.pendingExits.filter((e) => e.id !== id);
    }
  } else if (fn === 'cancel_all') {
    sim.pendingOrders = [];
    sim.pendingExits = [];
  }
  return null;
}
