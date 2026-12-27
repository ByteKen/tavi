import { describe, expect, it } from 'vitest';
import { getSymbolSpec } from '@/constants/symbols';
import { tradesToCsv } from '@/lib/backtest/backtest-metrics';
import { buildReturnHistogram, computeTradesAnalysis } from '@/lib/backtest/backtest-trades-analysis';
import { DEFAULT_BACKTEST_CONFIG } from '@/lib/backtest/backtest.types';
import { runStrategyBacktest } from '@/lib/backtest/strategy-backtest-runner';
import { evaluateScript } from '@/lib/script/script-runtime';
import type { Bar } from '@/lib/market/market.types';

function makeBars(rows: Array<[number, number, number, number]>, stepSec = 86_400, startUnix = Date.UTC(2026, 0, 1) / 1000): Bar[] {
  return rows.map(([open, high, low, close], i) => ({
    time: startUnix + i * stepSec, open, high, low, close, volume: 100,
  }));
}

describe('Phase 2: Trades Analysis, MFE/MAE, and Pine trade inspection APIs', () => {
  it('tracks exact per-trade MFE, MAE, durationBars, and exposes strategy.closedtrades.* / opentrades.* inside Pine', () => {
    // Bar 0: enter LONG @ 100 (on close).
    // Bar 1: drops to 95 (MAE = 5), rallies to 112 (MFE = 12), closes 108.
    // Bar 2: closes @ 106 (duration = 2 bars, profit = +6, MFE = +12, MAE = 5).
    // Bar 3: checks closedtrades.profit(0) == 6 and enters SHORT @ 106, closes bar 4 @ 110 (-4 loss).
    // Bar 5: skips re-entry because last closed trade was a loss (adaptive cooldown!).
    const bars = makeBars([
      [100, 101, 99, 100],
      [100, 112, 95, 108],
      [108, 109, 105, 106],
      [106, 107, 105, 106],
      [106, 111, 104, 110],
      [110, 112, 109, 111],
    ]);
    const code = `//@version=5
strategy("Trade Inspect", overlay=true, initial_capital=1000, process_orders_on_close=true)
if bar_index == 0
    strategy.entry("L1", strategy.long, qty=1)
if bar_index == 2
    strategy.close("L1", comment="DoneL1")
if bar_index == 3 and strategy.closedtrades > 0 and strategy.closedtrades.profit(0) > 0
    strategy.entry("S1", strategy.short, qty=1)
if bar_index == 4
    strategy.close("S1", comment="DoneS1")
lastP = strategy.closedtrades > 0 ? strategy.closedtrades.profit(strategy.closedtrades - 1) : 0.0
if bar_index == 5 and lastP > 0
    strategy.entry("Blocked", strategy.long, qty=1)
plot(strategy.opentrades > 0 ? strategy.opentrades.max_runup(0) : na, "OpenMFE")
plot(strategy.closedtrades > 0 ? strategy.closedtrades.max_drawdown(0) : na, "ClosedMAE")
plot(strategy.wintrades, "Wins")
plot(strategy.losstrades, "Losses")
plot(strategy.grossprofit, "GP")
plot(strategy.grossloss, "GL")
plot(strategy.closedtrades.first_index, "FirstIdx")
`;
    const ev = evaluateScript(code, bars, { symbol: 'XAUUSD', timeframe: '1d', mintick: 0.01 });
    expect(ev.ok, ev.error?.message).toBe(true);
    const trades = ev.strategySummary!.trades;
    expect(trades).toHaveLength(2);
    expect(trades[0]).toMatchObject({
      entryId: 'L1', side: 'LONG', netPnl: 6, durationBars: 2, maxRunupUsd: 12, maxDrawdownUsd: 5,
    });
    expect(trades[1]).toMatchObject({ entryId: 'S1', side: 'SHORT', netPnl: -4, durationBars: 1 });
    expect(ev.strategySummary!.openPosition).toBeNull();

    // Verify in-script plots read exact live open/closed trade metrics
    expect(ev.plots[0].points[1].value).toBeCloseTo(12, 4); // OpenMFE on bar 1
    expect(ev.plots[1].points[3].value).toBeCloseTo(5, 4);  // ClosedMAE of trade 0
    expect(ev.plots[2].points[5].value).toBe(1);            // strategy.wintrades
    expect(ev.plots[3].points[5].value).toBe(1);            // strategy.losstrades
    expect(ev.plots[4].points[5].value).toBeCloseTo(6, 4);  // strategy.grossprofit
    expect(ev.plots[5].points[5].value).toBeCloseTo(4, 4);  // strategy.grossloss
    expect(ev.plots[6].points[5].value).toBe(0);            // strategy.closedtrades.first_index
  });

  it('computes All/Long/Short buckets, Sortino, Recovery, Buy & Hold, CAGR, histogram, and extended CSV columns', () => {
    // 20 daily bars (span = 19 days >= 7d -> CAGR active; price rises 100 -> 120 = +20% Buy & Hold)
    const rows: Array<[number, number, number, number]> = Array.from({ length: 20 }, (_, i) => {
      const p = 100 + i * 1.05;
      return [p, p + 2, p - 1.5, p + 0.8];
    });
    rows[19] = [119, 121, 118, 120];
    const bars = makeBars(rows, 86_400);

    const code = `//@version=5
strategy("Analysis Test", overlay=true, process_orders_on_close=true)
if bar_index == 1
    strategy.entry("L1", strategy.long, qty=10)
if bar_index == 5
    strategy.close("L1")
if bar_index == 7
    strategy.entry("S1", strategy.short, qty=10)
if bar_index == 10
    strategy.close("S1")
if bar_index == 12
    strategy.entry("L2", strategy.long, qty=10)
if bar_index == 17
    strategy.close("L2")
`;
    const report = runStrategyBacktest({
      scriptId: 'an-1', scriptName: 'Analysis', code, inputOverrides: {},
      bars, symbol: 'GOLD', timeframe: '1d', spec: getSymbolSpec('GOLD'),
      dataSourceLabel: 'TEST',
      config: { ...DEFAULT_BACKTEST_CONFIG, initialCapital: 10_000, sizingMode: 'units', spreadPips: 0, slippagePips: 0, commissionPerLot: 0 },
    });
    expect(report.error).toBeNull();
    expect(report.analysis).toBeDefined();
    const an = report.analysis!;
    expect(an.all.totalTrades).toBe(3);
    expect(an.long.totalTrades).toBe(2);
    expect(an.short.totalTrades).toBe(1);
    expect(an.long.winningTrades).toBe(2);
    expect(an.short.losingTrades).toBe(1);
    expect(an.long.avgBarsAll).toBeCloseTo(4.5, 2);
    expect(an.short.avgBarsAll).toBeCloseTo(3.0, 2);
    expect(an.buyAndHoldPct).not.toBeNull();
    expect(an.buyAndHoldCurve.length).toBeGreaterThan(2);
    expect(an.cagrPct).not.toBeNull();
    expect(an.maxRunupUsd).toBeGreaterThan(0);

    const hist = buildReturnHistogram(report.trades);
    expect(hist.reduce((s, b) => s + b.count, 0)).toBe(3);

    const csv = tradesToCsv(report.trades, 'GOLD', 2);
    expect(csv.split('\n')[0]).toContain('ReturnPct,DurationBars,MFE_USD,MAE_USD');
  });

  it('handles empty trade sets safely in computeTradesAnalysis', () => {
    const empty = computeTradesAnalysis({
      trades: [], equityCurve: [], bars: [], initialCapital: 10_000, finalEquity: 10_000,
    });
    expect(empty.all.totalTrades).toBe(0);
    expect(empty.histogram).toEqual([]);
    expect(empty.cagrPct).toBeNull();
    expect(empty.buyAndHoldPct).toBeNull();
  });
});
