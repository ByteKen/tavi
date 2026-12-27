import { asStr } from './script-outputs';
import { asNum } from './script-ta';
import type { Bar } from '@/lib/market/market.types';
import type { ArgGetter } from './script-outputs';

export type StrategyFillTiming = 'next_open' | 'on_close';
export type StrategyIntrabarMode = 'ohlc_4tick' | 'sl_first';
export type CloseEntriesRule = 'FIFO' | 'ANY';
export type StrategyQtyType = 'fixed' | 'cash' | 'percent_of_equity';
export type StrategyCommissionType = 'percent' | 'cash_per_order' | 'cash_per_contract';
export type RiskThresholdMode = 'cash' | 'percent_of_equity';

export interface StrategyRiskConfig {
  allowEntryIn: 'all' | 'long' | 'short';
  maxDrawdown: { value: number; mode: RiskThresholdMode } | null;
  maxIntradayLoss: { value: number; mode: RiskThresholdMode } | null;
  maxIntradayFilledOrders: number | null;
  maxConsLossDays: number | null;
  maxPositionSize: number | null;
}

export interface StrategyRiskTracker {
  config: StrategyRiskConfig;
  haltedAll: boolean;
  haltedDayKey: number | null;
  currentDayKey: number | null;
  dayStartEquity: number;
  intradayFilledOrders: number;
  consLossDays: number;
}

export function createStrategyRiskTracker(initialCapital: number): StrategyRiskTracker {
  return {
    config: {
      allowEntryIn: 'all',
      maxDrawdown: null,
      maxIntradayLoss: null,
      maxIntradayFilledOrders: null,
      maxConsLossDays: null,
      maxPositionSize: null,
    },
    haltedAll: false,
    haltedDayKey: null,
    currentDayKey: null,
    dayStartEquity: initialCapital,
    intradayFilledOrders: 0,
    consLossDays: 0,
  };
}

export function utcDayKey(unixSec: number): number {
  return Math.floor(unixSec / 86_400);
}

/** TradingView's 4-tick historical OHLC intrabar path assumption. */
export function ohlcTickPath(bar: Bar): readonly [number, number, number, number] {
  const openToHigh = Math.abs(bar.open - bar.high);
  const openToLow = Math.abs(bar.open - bar.low);
  return openToHigh < openToLow
    ? [bar.open, bar.high, bar.low, bar.close]
    : [bar.open, bar.low, bar.high, bar.close];
}

/** Registers `strategy.risk.*` guard rules (always active once declared in script). */
export function registerStrategyRiskCall(tracker: StrategyRiskTracker, fn: string, getArg: ArgGetter): void {
  const cfg = tracker.config;
  if (fn === 'allow_entry_in') {
    const raw = (asStr(getArg(0, 'value')) ?? '').toLowerCase();
    if (raw.endsWith('long')) cfg.allowEntryIn = 'long';
    else if (raw.endsWith('short')) cfg.allowEntryIn = 'short';
    else cfg.allowEntryIn = 'all';
    return;
  }
  if (fn === 'max_drawdown' || fn === 'max_intraday_loss') {
    const val = asNum(getArg(0, 'value'));
    if (val === null || val <= 0) return;
    const rawType = (asStr(getArg(1, 'type')) ?? '').toLowerCase();
    const mode: RiskThresholdMode = rawType.includes('percent') ? 'percent_of_equity' : 'cash';
    if (fn === 'max_drawdown') cfg.maxDrawdown = { value: val, mode };
    else cfg.maxIntradayLoss = { value: val, mode };
    return;
  }
  if (fn === 'max_intraday_filled_orders') {
    const count = asNum(getArg(0, 'count'));
    if (count !== null && count >= 0) cfg.maxIntradayFilledOrders = Math.floor(count);
    return;
  }
  if (fn === 'max_cons_loss_days') {
    const count = asNum(getArg(0, 'count'));
    if (count !== null && count >= 1) cfg.maxConsLossDays = Math.floor(count);
    return;
  }
  if (fn === 'max_position_size') {
    const contracts = asNum(getArg(0, 'contracts'));
    if (contracts !== null && contracts >= 0) cfg.maxPositionSize = contracts;
  }
}

/** Advances UTC trading day rollover, updating consecutive losing days and resetting intraday counters. */
export function advanceRiskTradingDay(tracker: StrategyRiskTracker, barTime: number, currentEquity: number): boolean {
  const day = utcDayKey(barTime);
  if (tracker.currentDayKey === null) {
    tracker.currentDayKey = day;
    tracker.dayStartEquity = currentEquity;
    return false;
  }
  if (day === tracker.currentDayKey) return false;

  if (currentEquity < tracker.dayStartEquity - 1e-6) {
    tracker.consLossDays += 1;
  } else if (currentEquity > tracker.dayStartEquity + 1e-6) {
    tracker.consLossDays = 0;
  }
  tracker.currentDayKey = day;
  tracker.dayStartEquity = currentEquity;
  tracker.intradayFilledOrders = 0;
  if (tracker.haltedDayKey !== null && tracker.haltedDayKey !== day) {
    tracker.haltedDayKey = null;
  }
  if (tracker.config.maxConsLossDays !== null && tracker.consLossDays >= tracker.config.maxConsLossDays) {
    tracker.haltedAll = true;
    return true;
  }
  return false;
}

export function isRiskHalted(tracker: StrategyRiskTracker, barTime: number): boolean {
  if (tracker.haltedAll) return true;
  return tracker.haltedDayKey !== null && tracker.haltedDayKey === utcDayKey(barTime);
}

/** Evaluates live drawdown, intraday loss, and intraday order-count breakers. */
export function checkRiskBreakers(
  tracker: StrategyRiskTracker,
  barTime: number,
  equity: number,
  peakEquity: number,
): 'halt_all' | 'halt_day' | null {
  const cfg = tracker.config;
  if (cfg.maxDrawdown) {
    const ddCash = Math.max(0, peakEquity - equity);
    const ddPct = peakEquity > 0 ? (ddCash / peakEquity) * 100 : 0;
    const hit = cfg.maxDrawdown.mode === 'percent_of_equity'
      ? ddPct >= cfg.maxDrawdown.value
      : ddCash >= cfg.maxDrawdown.value;
    if (hit) {
      tracker.haltedAll = true;
      return 'halt_all';
    }
  }
  if (cfg.maxIntradayLoss) {
    const lossCash = Math.max(0, tracker.dayStartEquity - equity);
    const lossPct = tracker.dayStartEquity > 0 ? (lossCash / tracker.dayStartEquity) * 100 : 0;
    const hit = cfg.maxIntradayLoss.mode === 'percent_of_equity'
      ? lossPct >= cfg.maxIntradayLoss.value
      : lossCash >= cfg.maxIntradayLoss.value;
    if (hit) {
      tracker.haltedDayKey = utcDayKey(barTime);
      return 'halt_day';
    }
  }
  if (cfg.maxIntradayFilledOrders !== null && tracker.intradayFilledOrders >= cfg.maxIntradayFilledOrders) {
    tracker.haltedDayKey = utcDayKey(barTime);
    return 'halt_day';
  }
  return null;
}

/** Resolves default order qty honoring Pine `default_qty_type` when Backtest Settings does not override. */
export function resolveDeclaredDefaultQty(
  qtyType: StrategyQtyType,
  qtyValue: number,
  equity: number,
  price: number,
  pnlMult: number,
): number {
  const denom = Math.max(1e-9, price * Math.max(1e-9, pnlMult));
  if (qtyType === 'cash') return Math.max(0.0001, qtyValue / denom);
  if (qtyType === 'percent_of_equity') return Math.max(0.0001, (Math.max(0, equity) * (qtyValue / 100)) / denom);
  return Math.max(0.0001, qtyValue);
}

/** Resolves trade commission honoring Backtest Settings override or Pine `commission_type`. */
export function computeOrderCommission(params: {
  overridePerLot: number;
  hasOverride: boolean;
  commissionType: StrategyCommissionType;
  commissionValue: number;
  qty: number;
  fillPrice: number;
  pnlMult: number;
}): number {
  const { overridePerLot, hasOverride, commissionType, commissionValue, qty, fillPrice, pnlMult } = params;
  if (hasOverride) return overridePerLot * qty;
  if (commissionValue <= 0 || qty <= 0) return 0;
  if (commissionType === 'cash_per_order') return commissionValue;
  if (commissionType === 'cash_per_contract') return commissionValue * qty;
  return Math.abs(fillPrice * qty * pnlMult) * (commissionValue / 100);
}
