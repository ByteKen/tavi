import { eventUtcMsToChartSec } from '@/lib/market/chart-time-utils';
import { parseTradeDate } from './performance-calendar-utils';
import type { TradeHistoryRecord } from '@/lib/drawings/drawing.types';
import type { Bar, SymbolSpec } from '@/lib/market/market.types';

export type TradingSessionId = 'asia' | 'london' | 'overlap' | 'new-york' | 'off-hours';

export interface SessionEdgeRow {
  session: TradingSessionId;
  label: string;
  hoursUtc: string;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnl: number;
  avgPnl: number;
  avgR: number;
  profitFactor: number | null;
}

export interface TradeBarWindow {
  openIdx: number;
  closeIdx: number;
  openTime: number;
  closeTime: number;
  estimatedOpen: boolean;
}

export interface LiveTradeExcursionItem {
  record: TradeHistoryRecord;
  maePips: number;
  mfePips: number;
  maeUsd: number;
  mfeUsd: number;
  realizedPips: number;
  givebackPct: number;
  holdMinutes: number;
  estimatedOpen: boolean;
}

export interface LiveExcursionSummary {
  matchedCount: number;
  totalCount: number;
  avgMaePips: number;
  avgMfePips: number;
  avgMaeUsd: number;
  avgMfeUsd: number;
  winnersAvgMaePips: number;
  losersAvgMfePips: number;
  avgGivebackPct: number;
  items: LiveTradeExcursionItem[];
}

const SESSION_META: readonly { id: TradingSessionId; label: string; hoursUtc: string }[] = [
  { id: 'asia', label: 'Asia', hoursUtc: '00–07 UTC' },
  { id: 'london', label: 'London', hoursUtc: '07–12 UTC' },
  { id: 'overlap', label: 'LDN / NY', hoursUtc: '12–16 UTC' },
  { id: 'new-york', label: 'New York', hoursUtc: '16–21 UTC' },
  { id: 'off-hours', label: 'Off-Hours', hoursUtc: '21–00 UTC' },
];

const MAX_ESTIMATE_LOOKBACK_BARS = 96;

export function classifyUtcSession(dt: Date): TradingSessionId {
  const h = dt.getUTCHours();
  if (h < 7) return 'asia';
  if (h < 12) return 'london';
  if (h < 16) return 'overlap';
  if (h < 21) return 'new-york';
  return 'off-hours';
}

/** Groups closed trades into UTC trading sessions to surface time-of-day win rate, R, and P&L edge. */
export function computeSessionEdgeSummary(trades: readonly TradeHistoryRecord[]): SessionEdgeRow[] {
  const buckets = new Map<TradingSessionId, {
    trades: number; wins: number; losses: number; netPnl: number; grossWin: number; grossLoss: number; rSum: number; rCount: number;
  }>();
  for (const m of SESSION_META) {
    buckets.set(m.id, { trades: 0, wins: 0, losses: 0, netPnl: 0, grossWin: 0, grossLoss: 0, rSum: 0, rCount: 0 });
  }

  for (const t of trades) {
    const dt = parseTradeDate(t.openedAtUtc ?? t.closedAtUtc) ?? parseTradeDate(t.closedAtUtc);
    if (!dt) continue;
    const b = buckets.get(classifyUtcSession(dt))!;
    b.trades += 1;
    b.netPnl += t.realizedPnl;
    if (t.realizedPnl > 0.004) { b.wins += 1; b.grossWin += t.realizedPnl; }
    else if (t.realizedPnl < -0.004) { b.losses += 1; b.grossLoss += Math.abs(t.realizedPnl); }
    if (Number.isFinite(t.rMultiple) && t.rMultiple !== 0) { b.rSum += t.rMultiple; b.rCount += 1; }
  }

  return SESSION_META.map((m) => {
    const b = buckets.get(m.id)!;
    const winRatePct = b.trades > 0 ? (b.wins / b.trades) * 100 : 0;
    const avgPnl = b.trades > 0 ? b.netPnl / b.trades : 0;
    const avgR = b.rCount > 0 ? b.rSum / b.rCount : 0;
    const profitFactor = b.grossLoss > 0 ? b.grossWin / b.grossLoss : b.grossWin > 0 ? Infinity : null;
    return {
      session: m.id,
      label: m.label,
      hoursUtc: m.hoursUtc,
      trades: b.trades,
      wins: b.wins,
      losses: b.losses,
      winRatePct,
      netPnl: b.netPnl,
      avgPnl,
      avgR,
      profitFactor,
    };
  });
}

function findBarIndexAtOrBefore(bars: readonly Bar[], targetSec: number): number {
  let lo = 0;
  let hi = bars.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time <= targetSec) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

function inferBarStepSec(bars: readonly Bar[]): number {
  let minStep = Infinity;
  const start = Math.max(1, bars.length - 24);
  for (let i = start; i < bars.length; i += 1) {
    const diff = bars[i].time - bars[i - 1].time;
    if (diff >= 60 && diff < minStep) minStep = diff;
  }
  return Number.isFinite(minStep) ? minStep : 900;
}

/** Locates [openIdx, closeIdx] in sorted OHLCV bars, converting UTC deal timestamps into chart `bar.time` space. */
export function resolveTradeBarWindow(
  trade: TradeHistoryRecord,
  bars: readonly Bar[],
  brokerOffsetSec: number | null = 0,
): TradeBarWindow | null {
  if (bars.length === 0) return null;
  const closeDt = parseTradeDate(trade.closedAtUtc);
  if (!closeDt) return null;
  const closeSec = eventUtcMsToChartSec(closeDt.getTime(), brokerOffsetSec);
  const step = inferBarStepSec(bars);
  if (closeSec < bars[0].time - step || closeSec > bars[bars.length - 1].time + step * 2) return null;

  const closeIdx = Math.max(0, findBarIndexAtOrBefore(bars, closeSec));

  const openDt = trade.openedAtUtc ? parseTradeDate(trade.openedAtUtc) : null;
  if (openDt) {
    const openSec = eventUtcMsToChartSec(openDt.getTime(), brokerOffsetSec);
    const found = findBarIndexAtOrBefore(bars, openSec);
    const openIdx = found >= 0 ? Math.min(found, closeIdx) : closeIdx;
    return { openIdx, closeIdx, openTime: bars[openIdx].time, closeTime: bars[closeIdx].time, estimatedOpen: false };
  }

  const scanMin = Math.max(0, closeIdx - MAX_ESTIMATE_LOOKBACK_BARS);
  let openIdx = closeIdx;
  const tol = Math.max(1e-6, Math.abs(trade.entry) * 0.00015);
  for (let i = closeIdx; i >= scanMin; i--) {
    if (bars[i].low - tol <= trade.entry && bars[i].high + tol >= trade.entry) {
      openIdx = i;
      break;
    }
  }
  return { openIdx, closeIdx, openTime: bars[openIdx].time, closeTime: bars[closeIdx].time, estimatedOpen: true };
}

/** Computes Maximum Adverse/Favorable Excursion (MAE/MFE) and profit giveback across closed trades with bar history. */
export function computeLiveTradeExcursions(
  trades: readonly TradeHistoryRecord[],
  barsBySymbol: Readonly<Record<string, readonly Bar[]>>,
  getSpec: (symbol: string) => SymbolSpec,
  brokerOffsetSec: number | null = 0,
): LiveExcursionSummary {
  const items: LiveTradeExcursionItem[] = [];
  let sumMaePips = 0; let sumMfePips = 0; let sumMaeUsd = 0; let sumMfeUsd = 0;
  let winMaeSum = 0; let winCount = 0;
  let lossMfeSum = 0; let lossCount = 0;
  let givebackSum = 0; let givebackCount = 0;

  for (const rec of trades) {
    const bars = barsBySymbol[rec.symbol] ?? barsBySymbol[rec.symbol.toUpperCase()];
    if (!bars || bars.length < 2) continue;
    const win = resolveTradeBarWindow(rec, bars, brokerOffsetSec);
    if (!win) continue;

    const spec = getSpec(rec.symbol);
    const pip = spec.pipSize > 0 ? spec.pipSize : 0.0001;
    let maxHigh = Math.max(rec.entry, rec.exit);
    let minLow = Math.min(rec.entry, rec.exit);
    for (let i = win.openIdx; i <= win.closeIdx; i++) {
      if (bars[i].high > maxHigh) maxHigh = bars[i].high;
      if (bars[i].low < minLow) minLow = bars[i].low;
    }

    const isLong = rec.side === 'LONG';
    const maePips = Math.max(0, (isLong ? rec.entry - minLow : maxHigh - rec.entry) / pip);
    const mfePips = Math.max(0, (isLong ? maxHigh - rec.entry : rec.entry - minLow) / pip);
    const realizedPips = (isLong ? rec.exit - rec.entry : rec.entry - rec.exit) / pip;
    const usdPerPip = spec.pipValuePerLot * rec.lots;
    const maeUsd = maePips * usdPerPip;
    const mfeUsd = mfePips * usdPerPip;
    const givebackPct = mfePips > 0.1
      ? Math.max(0, Math.min(100, ((mfePips - Math.max(0, realizedPips)) / mfePips) * 100))
      : 0;
    const holdMinutes = Math.max(0, Math.round((win.closeTime - win.openTime) / 60));

    items.push({ record: rec, maePips, mfePips, maeUsd, mfeUsd, realizedPips, givebackPct, holdMinutes, estimatedOpen: win.estimatedOpen });
    sumMaePips += maePips; sumMfePips += mfePips; sumMaeUsd += maeUsd; sumMfeUsd += mfeUsd;
    if (rec.realizedPnl > 0.004) { winMaeSum += maePips; winCount += 1; }
    else if (rec.realizedPnl < -0.004) { lossMfeSum += mfePips; lossCount += 1; }
    if (mfePips > 0.1) { givebackSum += givebackPct; givebackCount += 1; }
  }

  const n = items.length;
  return {
    matchedCount: n,
    totalCount: trades.length,
    avgMaePips: n > 0 ? sumMaePips / n : 0,
    avgMfePips: n > 0 ? sumMfePips / n : 0,
    avgMaeUsd: n > 0 ? sumMaeUsd / n : 0,
    avgMfeUsd: n > 0 ? sumMfeUsd / n : 0,
    winnersAvgMaePips: winCount > 0 ? winMaeSum / winCount : 0,
    losersAvgMfePips: lossCount > 0 ? lossMfeSum / lossCount : 0,
    avgGivebackPct: givebackCount > 0 ? givebackSum / givebackCount : 0,
    items,
  };
}
