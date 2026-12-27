import { asStr } from './script-outputs';
import { ohlcTickPath } from './script-strategy-risk';
import { asNum } from './script-ta';
import type { TradeExitReason } from '@/lib/backtest/backtest.types';
import type { Bar } from '@/lib/market/market.types';
import type { ArgGetter } from './script-outputs';
import type { OpenTradeLot } from './script-strategy-orders';
import type { StrategyIntrabarMode } from './script-strategy-risk';

export interface PendingExit {
  id: string; fromEntry: string | null; qty: number | null; qtyPercent: number | null;
  limit: number | null; stop: number | null; profitTicks: number | null; lossTicks: number | null;
  trailPrice: number | null; trailPoints: number | null; trailOffset: number | null;
  trailActivated: boolean; trailStop: number | null;
  comment: string | null; commentProfit: string | null; commentLoss: string | null; commentTrailing: string | null;
  placedBarIndex: number;
}

export interface ExitHit {
  exitId: string; fromEntry: string | null; qty: number; fillPrice: number;
  label: string; reason: TradeExitReason; isTrailing: boolean;
}

/** Parses `strategy.exit(...)` arguments while preserving active trailing-stop ratchet state. */
export function buildPendingExit(getArg: ArgGetter, barIdx: number, prev?: PendingExit): PendingExit {
  const trailOffset = asNum(getArg(10, 'trail_offset'));
  const keepTrail = Boolean(prev && prev.trailActivated && trailOffset !== null && trailOffset > 0);
  return {
    id: asStr(getArg(0, 'id')) ?? 'Exit',
    fromEntry: asStr(getArg(1, 'from_entry')),
    qty: asNum(getArg(2, 'qty')),
    qtyPercent: asNum(getArg(3, 'qty_percent')),
    profitTicks: asNum(getArg(4, 'profit')),
    limit: asNum(getArg(5, 'limit')),
    lossTicks: asNum(getArg(6, 'loss')),
    stop: asNum(getArg(7, 'stop')),
    trailPrice: asNum(getArg(8, 'trail_price')),
    trailPoints: asNum(getArg(9, 'trail_points')),
    trailOffset,
    trailActivated: keepTrail ? Boolean(prev?.trailActivated) : false,
    trailStop: keepTrail ? (prev?.trailStop ?? null) : null,
    comment: asStr(getArg(12, 'comment')),
    commentProfit: asStr(getArg(13, 'comment_profit')),
    commentLoss: asStr(getArg(14, 'comment_loss')),
    commentTrailing: asStr(getArg(15, 'comment_trailing')),
    placedBarIndex: prev ? prev.placedBarIndex : barIdx,
  };
}

function resolveBracketLevels(ex: PendingExit, isLong: boolean, refPrice: number, mintick: number) {
  const tickStop = ex.lossTicks !== null ? refPrice + (isLong ? -ex.lossTicks : ex.lossTicks) * mintick : null;
  const baseStop = ex.stop !== null && tickStop !== null
    ? (isLong ? Math.max(ex.stop, tickStop) : Math.min(ex.stop, tickStop))
    : (ex.stop ?? tickStop);
  const tickLimit = ex.profitTicks !== null ? refPrice + (isLong ? ex.profitTicks : -ex.profitTicks) * mintick : null;
  const limitPx = ex.limit !== null && tickLimit !== null
    ? (isLong ? Math.min(ex.limit, tickLimit) : Math.max(ex.limit, tickLimit))
    : (ex.limit ?? tickLimit);
  let stopPx = baseStop;
  if (ex.trailActivated && ex.trailStop !== null) {
    stopPx = stopPx === null ? ex.trailStop : (isLong ? Math.max(stopPx, ex.trailStop) : Math.min(stopPx, ex.trailStop));
  }
  return { baseStop, stopPx, limitPx };
}

function checkStopOrLimitOnBar(
  isLong: boolean, stopPx: number | null, limitPx: number | null, bar: Bar,
  halfSpread: number, limitFillTicks: number, mintick: number, intrabarMode: StrategyIntrabarMode, minTick = 0,
): { reason: 'sl' | 'tp'; fillPrice: number } | null {
  const limBuf = Math.max(0, limitFillTicks) * mintick;
  const exitBid = (px: number) => (isLong ? px - halfSpread : px + halfSpread);
  if (minTick === 0) {
    const openEff = exitBid(bar.open);
    if (stopPx !== null && (isLong ? openEff <= stopPx : openEff >= stopPx)) return { reason: 'sl', fillPrice: openEff };
    if (limitPx !== null && (isLong ? openEff >= limitPx + limBuf : openEff <= limitPx - limBuf)) return { reason: 'tp', fillPrice: openEff };
  }

  const ticks = ohlcTickPath(bar);
  if (intrabarMode === 'sl_first') {
    const rem = minTick === 0 ? [bar.low, bar.high] : ticks.slice(minTick);
    const lo = Math.min(...rem), hi = Math.max(...rem);
    if (stopPx !== null && (isLong ? lo - halfSpread <= stopPx : hi + halfSpread >= stopPx)) return { reason: 'sl', fillPrice: stopPx };
    if (limitPx !== null && (isLong ? hi - halfSpread >= limitPx + limBuf : lo + halfSpread <= limitPx - limBuf)) return { reason: 'tp', fillPrice: limitPx };
    return null;
  }

  for (let i = Math.max(1, minTick); i < ticks.length; i += 1) {
    const eff = exitBid(ticks[i]);
    if (stopPx !== null && (isLong ? eff <= stopPx : eff >= stopPx)) return { reason: 'sl', fillPrice: stopPx };
    if (limitPx !== null && (isLong ? eff >= limitPx + limBuf : eff <= limitPx - limBuf)) return { reason: 'tp', fillPrice: limitPx };
  }
  return null;
}

/** Evaluates multi-level SL/TP and trailing exits with TradingView reservation semantics. */
export function evaluatePendingExitsOnBar(params: {
  pendingExits: PendingExit[]; lots: readonly OpenTradeLot[]; halfSpread: number; bar: Bar;
  mintick: number; limitFillTicks: number; intrabarMode: StrategyIntrabarMode;
  onUpdateLevels: (sl: number | null, tp: number | null, fromEntry: string | null) => void;
}): ExitHit[] {
  const { pendingExits, lots, halfSpread, bar, mintick, limitFillTicks, intrabarMode, onUpdateLevels } = params;
  if (lots.length === 0 || pendingExits.length === 0) return [];
  const isLong = lots[0].side === 'long';
  let unreserved = lots.reduce((s, l) => s + l.qty, 0);
  const hits: ExitHit[] = [];

  for (const ex of pendingExits) {
    if (unreserved <= 1e-9) break;
    const matchedLots = ex.fromEntry ? lots.filter((l) => l.entryId === ex.fromEntry) : lots;
    if (matchedLots.length === 0) continue;
    const matchedQty = matchedLots.reduce((s, l) => s + l.qty, 0);
    const matchedInitQty = matchedLots.reduce((s, l) => s + l.initialQty, 0);
    const refPrice = matchedLots.reduce((s, l) => s + l.entryPrice * l.qty, 0) / matchedQty;
    const desiredQty = ex.qty !== null && ex.qty > 0
      ? ex.qty
      : ex.qtyPercent !== null && ex.qtyPercent > 0
        ? (matchedInitQty * Math.min(100, ex.qtyPercent)) / 100
        : matchedQty;
    const allocQty = Math.min(unreserved, matchedQty, desiredQty);
    if (allocQty <= 1e-9) continue;
    unreserved -= allocQty;

    const { baseStop, stopPx, limitPx } = resolveBracketLevels(ex, isLong, refPrice, mintick);
    onUpdateLevels(stopPx, limitPx, ex.fromEntry);

    const minTick = matchedLots.every((l) => l.entrySubBarTime === bar.time)
      ? Math.min(...matchedLots.map((l) => l.entryTickIndex))
      : 0;
    const triggered = checkStopOrLimitOnBar(isLong, stopPx, limitPx, bar, halfSpread, limitFillTicks, mintick, intrabarMode, minTick);
    if (triggered) {
      const isTrail = triggered.reason === 'sl' && ex.trailActivated && ex.trailStop !== null
        && (baseStop === null || Math.abs((stopPx ?? 0) - ex.trailStop) < 1e-9);
      const label = triggered.reason === 'tp'
        ? (ex.commentProfit || ex.comment || ex.id || 'TP')
        : isTrail
          ? (ex.commentTrailing || ex.comment || ex.id || 'Trail')
          : (ex.commentLoss || ex.comment || ex.id || 'SL');
      hits.push({ exitId: ex.id, fromEntry: ex.fromEntry, qty: allocQty, fillPrice: triggered.fillPrice, label, reason: triggered.reason, isTrailing: isTrail });
      continue;
    }

    // Advance trailing stop AFTER checking current bar exits (zero intrabar lookahead).
    if (ex.trailOffset !== null && ex.trailOffset > 0) {
      const remTicks = minTick > 0 ? ohlcTickPath(bar).slice(minTick) : null;
      const effHigh = remTicks ? Math.max(...remTicks) : bar.high;
      const effLow = remTicks ? Math.min(...remTicks) : bar.low;
      const tpPx = ex.trailPoints !== null ? refPrice + (isLong ? ex.trailPoints : -ex.trailPoints) * mintick : null;
      const trigger = ex.trailPrice !== null && tpPx !== null
        ? (isLong ? Math.min(ex.trailPrice, tpPx) : Math.max(ex.trailPrice, tpPx))
        : (ex.trailPrice ?? tpPx);
      if (!ex.trailActivated && (trigger === null || (isLong ? effHigh >= trigger : effLow <= trigger))) ex.trailActivated = true;
      if (ex.trailActivated) {
        const offsetPx = ex.trailOffset * mintick;
        const cand = isLong ? effHigh - offsetPx : effLow + offsetPx;
        ex.trailStop = ex.trailStop === null ? cand : (isLong ? Math.max(ex.trailStop, cand) : Math.min(ex.trailStop, cand));
        const nextSl = baseStop === null ? ex.trailStop : (isLong ? Math.max(baseStop, ex.trailStop) : Math.min(baseStop, ex.trailStop));
        onUpdateLevels(nextSl, limitPx, ex.fromEntry);
      }
    }
  }
  return hits;
}

/** Resolves initial protective stop price for an open lot from matching `strategy.exit` brackets. */
export function resolveInitialStopPrice(
  pendingExits: readonly PendingExit[], entryId: string | null, isLong: boolean, entryPrice: number, mintick: number,
): number | null {
  for (const ex of pendingExits) {
    if (ex.fromEntry && entryId && ex.fromEntry !== entryId) continue;
    const stopPx = ex.stop
      ?? (ex.lossTicks !== null && ex.lossTicks > 0 ? entryPrice + (isLong ? -ex.lossTicks : ex.lossTicks) * mintick : null)
      ?? (ex.trailOffset !== null && ex.trailOffset > 0 ? entryPrice + (isLong ? -ex.trailOffset : ex.trailOffset) * mintick : null);
    if (stopPx !== null && Number.isFinite(stopPx) && (isLong ? stopPx < entryPrice : stopPx > entryPrice)) return stopPx;
  }
  return null;
}

/** Computes broker-stepped lot size risking `riskPct`% of equity across `stopDist` price units. */
export function computeRiskSizedLots(equity: number, riskPct: number, stopDist: number, pnlMult: number): number | null {
  if (!Number.isFinite(equity) || equity <= 0 || riskPct <= 0 || stopDist <= 0 || pnlMult <= 0) return null;
  const rawLots = (equity * (riskPct / 100)) / (stopDist * pnlMult);
  if (!Number.isFinite(rawLots) || rawLots <= 0) return null;
  return Math.max(0.01, Math.min(100, Math.round(rawLots * 100) / 100));
}

/** Computes realistic exit fill price without double-charging half-spread on SL triggers. */
export function resolveExitFillPrice(
  rawExitPrice: number, wasLong: boolean, kind: TradeExitReason, halfSpread: number, slippage: number,
): number {
  if (kind === 'tp') return rawExitPrice;
  if (kind === 'sl') return wasLong ? rawExitPrice - slippage : rawExitPrice + slippage;
  return wasLong ? rawExitPrice - halfSpread - slippage : rawExitPrice + halfSpread + slippage;
}

/** Resolves initial protective SL and optional Risk-% lot sizing (respecting max_position_size cap). */
export function applyLotRiskSizing(
  lot: OpenTradeLot, pendingExits: readonly PendingExit[], riskPct: number, equity: number,
  pnlMult: number, mintick: number, maxQtyCap?: number | null,
): void {
  const needsSl = lot.initialSl === 0;
  const needsSize = riskPct > 0 && !lot.riskSized;
  if (!needsSl && !needsSize) return;
  const slPx = resolveInitialStopPrice(pendingExits, lot.entryId, lot.side === 'long', lot.entryPrice, mintick);
  if (slPx === null) return;
  if (needsSl) lot.initialSl = slPx;
  lot.activeSl = slPx;
  if (needsSize) {
    const sized = computeRiskSizedLots(equity, riskPct, Math.abs(lot.entryPrice - slPx), pnlMult);
    if (sized !== null) {
      const capped = maxQtyCap !== null && maxQtyCap !== undefined ? Math.max(0.01, Math.min(sized, maxQtyCap)) : sized;
      lot.qty = capped;
      lot.initialQty = capped;
      lot.riskSized = true;
    }
  }
}
