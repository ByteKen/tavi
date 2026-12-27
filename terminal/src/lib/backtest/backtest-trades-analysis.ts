import { downsampleEquityCurve } from './backtest-metrics';
import type { Bar } from '@/lib/market/market.types';
import type {
  EquityPoint,
  ReturnHistogramBin,
  SimulatedTrade,
  TradeBucketStats,
  TradesAnalysisSummary,
} from './backtest.types';

const round2 = (n: number): number => (Number.isFinite(n) ? Number(n.toFixed(2)) : 0);

/** Computes TradingView-style Trades Analysis statistics for an arbitrary trade subset (All / Long / Short). */
export function computeTradeBucketStats(
  trades: readonly SimulatedTrade[],
  initialCapital: number,
): TradeBucketStats {
  let netProfit = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let totalCommission = 0;
  let winningTrades = 0;
  let losingTrades = 0;
  let breakevenTrades = 0;
  let largestWin = 0;
  let largestLoss = 0;
  let barsAll = 0;
  let barsWin = 0;
  let barsLoss = 0;
  let curW = 0;
  let curL = 0;
  let maxConsecutiveWins = 0;
  let maxConsecutiveLosses = 0;
  let sumMfe = 0;
  let sumMae = 0;
  let sumR = 0;
  let rCount = 0;

  for (const t of trades) {
    netProfit += t.netPnl;
    totalCommission += t.commission;
    const dur = t.durationBars ?? Math.max(0, t.exitBarIndex - t.entryBarIndex);
    barsAll += dur;
    sumMfe += t.maxRunupUsd ?? 0;
    sumMae += t.maxDrawdownUsd ?? 0;

    if (t.netPnl > 0.004) {
      grossProfit += t.netPnl;
      winningTrades += 1;
      barsWin += dur;
      if (t.netPnl > largestWin) largestWin = t.netPnl;
      curW += 1;
      curL = 0;
      if (curW > maxConsecutiveWins) maxConsecutiveWins = curW;
    } else if (t.netPnl < -0.004) {
      const absLoss = Math.abs(t.netPnl);
      grossLoss += absLoss;
      losingTrades += 1;
      barsLoss += dur;
      if (absLoss > largestLoss) largestLoss = absLoss;
      curL += 1;
      curW = 0;
      if (curL > maxConsecutiveLosses) maxConsecutiveLosses = curL;
    } else {
      breakevenTrades += 1;
      curW = 0;
      curL = 0;
    }

    if (t.sl > 0 && Number.isFinite(t.rMultiple)) {
      sumR += t.rMultiple;
      rCount += 1;
    }
  }

  const totalTrades = trades.length;
  const avgWin = winningTrades > 0 ? grossProfit / winningTrades : 0;
  const avgLoss = losingTrades > 0 ? grossLoss / losingTrades : 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99.99 : 0;
  const payoffRatio = avgLoss > 0 ? avgWin / avgLoss : avgWin > 0 ? 99.99 : 0;

  return {
    totalTrades,
    winningTrades,
    losingTrades,
    breakevenTrades,
    winRatePct: round2(totalTrades > 0 ? (winningTrades / totalTrades) * 100 : 0),
    netProfit: round2(netProfit),
    netProfitPct: round2(initialCapital > 0 ? (netProfit / initialCapital) * 100 : 0),
    grossProfit: round2(grossProfit),
    grossLoss: round2(grossLoss),
    profitFactor: round2(Math.min(99.99, profitFactor)),
    totalCommission: round2(totalCommission),
    avgTrade: round2(totalTrades > 0 ? netProfit / totalTrades : 0),
    avgWin: round2(avgWin),
    avgLoss: round2(avgLoss),
    payoffRatio: round2(Math.min(99.99, payoffRatio)),
    largestWin: round2(largestWin),
    largestLoss: round2(largestLoss),
    avgBarsAll: round2(totalTrades > 0 ? barsAll / totalTrades : 0),
    avgBarsWin: round2(winningTrades > 0 ? barsWin / winningTrades : 0),
    avgBarsLoss: round2(losingTrades > 0 ? barsLoss / losingTrades : 0),
    maxConsecutiveWins,
    maxConsecutiveLosses,
    avgMfeUsd: round2(totalTrades > 0 ? sumMfe / totalTrades : 0),
    avgMaeUsd: round2(totalTrades > 0 ? sumMae / totalTrades : 0),
    avgRMultiple: round2(rCount > 0 ? sumR / rCount : 0),
  };
}

/** Builds a zero-anchored returns distribution histogram (negative bins left, positive bins right). */
export function buildReturnHistogram(
  trades: readonly SimulatedTrade[],
  halfBins = 6,
): ReturnHistogramBin[] {
  if (trades.length === 0) return [];
  let maxAbs = 0;
  for (const t of trades) maxAbs = Math.max(maxAbs, Math.abs(t.netPnl));
  if (maxAbs < 1e-6) {
    return [{ binMin: -1, binMax: 1, count: trades.length, isPositive: true }];
  }
  const step = maxAbs / halfBins;
  const totalBins = halfBins * 2;
  const bins: ReturnHistogramBin[] = Array.from({ length: totalBins }, (_, idx) => {
    const binMin = (idx - halfBins) * step;
    const binMax = (idx - halfBins + 1) * step;
    return { binMin: round2(binMin), binMax: round2(binMax), count: 0, isPositive: idx >= halfBins };
  });

  for (const t of trades) {
    let idx = Math.floor(t.netPnl / step) + halfBins;
    if (idx < 0) idx = 0;
    if (idx >= totalBins) idx = totalBins - 1;
    bins[idx].count += 1;
  }

  let start = 0;
  while (start < bins.length - 1 && bins[start].count === 0) start += 1;
  let end = bins.length - 1;
  while (end > start && bins[end].count === 0) end -= 1;
  return bins.slice(start, end + 1);
}

/** Computes complete Phase 2 Trades Analysis (All/Long/Short, Sortino, CAGR, Run-up, Buy & Hold, Histogram). */
export function computeTradesAnalysis(params: {
  trades: readonly SimulatedTrade[];
  equityCurve: readonly EquityPoint[];
  bars: readonly Bar[];
  initialCapital: number;
  finalEquity: number;
  riskFreeRate?: number;
}): TradesAnalysisSummary {
  const { trades, equityCurve, bars, initialCapital, finalEquity, riskFreeRate = 2.0 } = params;
  const all = computeTradeBucketStats(trades, initialCapital);
  const long = computeTradeBucketStats(trades.filter((t) => t.side === 'LONG'), initialCapital);
  const short = computeTradeBucketStats(trades.filter((t) => t.side === 'SHORT'), initialCapital);

  let peak = initialCapital;
  let trough = initialCapital;
  let maxDdUsd = 0;
  let maxRunupUsd = 0;
  let maxRunupPct = 0;
  for (const pt of equityCurve) {
    if (pt.equity > peak) peak = pt.equity;
    if (pt.equity < trough) trough = pt.equity;
    const dd = Math.max(0, peak - pt.equity);
    if (dd > maxDdUsd) maxDdUsd = dd;
    const ru = Math.max(0, pt.equity - trough);
    const ruPct = trough > 0 ? (ru / trough) * 100 : 0;
    if (ru > maxRunupUsd) maxRunupUsd = ru;
    if (ruPct > maxRunupPct) maxRunupPct = ruPct;
  }

  const netProfit = finalEquity - initialCapital;
  const netProfitPct = initialCapital > 0 ? (netProfit / initialCapital) * 100 : 0;
  const recoveryFactor = maxDdUsd > 0
    ? round2(Math.max(-99.99, Math.min(99.99, netProfit / maxDdUsd)))
    : netProfit > 0 ? 99.99 : 0;

  // Span in years for CAGR and annualized Sortino ratio
  const firstTime = equityCurve[0]?.time ?? bars[0]?.time ?? 0;
  const lastTime = equityCurve[equityCurve.length - 1]?.time ?? bars[bars.length - 1]?.time ?? 0;
  const spanDays = Math.max(0, (lastTime - firstTime) / 86_400);
  const years = spanDays / 365.25;
  let cagrPct: number | null = null;
  if (spanDays >= 7 && initialCapital > 0) {
    if (finalEquity <= 0) cagrPct = -100;
    else {
      const rawCagr = (Math.pow(finalEquity / initialCapital, 1 / years) - 1) * 100;
      cagrPct = Number.isFinite(rawCagr) ? round2(Math.max(-100, Math.min(9999.99, rawCagr))) : null;
    }
  }

  // Annualized per-trade Sortino ratio using downside deviation below risk-free hurdle
  let sortinoRatio = 0;
  if (trades.length >= 2 && initialCapital > 0) {
    const rfrPerTrade = years > 0.02 ? (riskFreeRate / 100) * (years / trades.length) : 0;
    const annScale = Math.sqrt(spanDays >= 7 ? trades.length / years : trades.length);
    const rets = trades.map((t) => t.netPnl / initialCapital);
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const downSq = rets.reduce((sum, r) => {
      const diff = Math.min(0, r - rfrPerTrade);
      return sum + diff * diff;
    }, 0);
    const downDev = Math.sqrt(downSq / rets.length);
    if (downDev > 1e-9) {
      sortinoRatio = round2(Math.max(-99.99, Math.min(99.99, ((mean - rfrPerTrade) / downDev) * annScale)));
    } else if (mean > rfrPerTrade) {
      sortinoRatio = 99.99;
    }
  }

  // Buy & Hold benchmark aligned to evaluated equity window
  let buyAndHoldPct: number | null = null;
  let buyAndHoldUsd: number | null = null;
  let outperformancePct: number | null = null;
  const buyAndHoldCurve: Array<{ time: number; equity: number }> = [];
  if (equityCurve.length >= 2 && bars.length >= 2) {
    const sampled = downsampleEquityCurve(equityCurve, 300);
    const startBar = bars[sampled[0].barIndex] ?? bars[0];
    const endBar = bars[sampled[sampled.length - 1].barIndex] ?? bars[bars.length - 1];
    if (startBar && endBar && startBar.close > 0) {
      for (const pt of sampled) {
        const b = bars[pt.barIndex];
        const px = b?.close ?? startBar.close;
        buyAndHoldCurve.push({ time: pt.time, equity: round2(initialCapital * (px / startBar.close)) });
      }
      const bhPct = ((endBar.close - startBar.close) / startBar.close) * 100;
      buyAndHoldPct = round2(bhPct);
      buyAndHoldUsd = round2(initialCapital * (bhPct / 100));
      outperformancePct = round2(netProfitPct - bhPct);
    }
  }

  return {
    all,
    long,
    short,
    sortinoRatio,
    cagrPct,
    recoveryFactor,
    maxRunupUsd: round2(maxRunupUsd),
    maxRunupPct: round2(maxRunupPct),
    buyAndHoldPct,
    buyAndHoldUsd,
    outperformancePct,
    buyAndHoldCurve,
    histogram: buildReturnHistogram(trades),
  };
}
