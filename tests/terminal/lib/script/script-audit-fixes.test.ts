import { describe, expect, it } from 'vitest';
import { computeBacktestMetrics, tradesToCsv } from '@/lib/backtest/backtest-metrics';
import { extractSecondarySecuritySymbols } from '@/lib/backtest/backtest-secondary-loader';
import { computeTradesAnalysis } from '@/lib/backtest/backtest-trades-analysis';
import { evaluateScript } from '@/lib/script/script-runtime';
import type { SimulatedTrade } from '@/lib/backtest/backtest.types';
import type { Bar } from '@/lib/market/market.types';

const OPTS = { symbol: 'GOLD', timeframe: '1H' as const, mintick: 0.01 };

function makeBars(rows: Array<[number, number, number, number]>, startSec = 1_704_067_200, stepSec = 3600): Bar[] {
  return rows.map(([open, high, low, close], i) => ({
    time: startSec + i * stepSec, open, high, low, close, volume: 100,
  }));
}

describe('Audit Regression Suite (H1-H7, M1-M8, L1-L5)', () => {
  it('enforces sandbox step budget inside request.security (H1), blocks UDT prototype pollution (H4), and caps strings (M1)', () => {
    const bars = makeBars([[100, 102, 98, 101], [101, 103, 99, 102], [102, 104, 100, 103]]);
    const dosCode = `//@version=5
indicator("Sec DoS")
burn() =>
    acc = 0
    for i = 0 to 400
        for j = 0 to 400
            acc += 1
    acc
x = request.security(syminfo.tickerid, "1H", burn())
plot(x)
`;
    const rDos = evaluateScript(dosCode, bars, OPTS);
    expect(rDos.ok).toBe(false);
    expect(rDos.error?.message).toContain('Execution limit exceeded');

    const protoDecl = evaluateScript('type Bad\n    int __proto__ = 1\n', bars, OPTS);
    expect(protoDecl.ok).toBe(false);
    expect(protoDecl.error?.message).toContain('Forbidden type field');

    const undeclaredWrite = evaluateScript('type Box2\n    float v = 1\nb = Box2.new()\nb.bogus := 2\n', bars, OPTS);
    expect(undeclaredWrite.ok).toBe(false);
    expect(undeclaredWrite.error?.message).toContain('Unknown field');

    const strBomb = evaluateScript('s = "A"\nfor i = 1 to 20\n    s := s + s\nplot(str.length(s))\n', bars, OPTS);
    expect(strBomb.ok).toBe(false);
    expect(strBomb.error?.message).toContain('String exceeded max length');
  });

  it('parses contextual type/method keywords without breaking variables or fields named type/method (H3)', () => {
    const bars = makeBars([[100, 101, 99, 100], [101, 102, 100, 101]]);
    const code = `//@version=5
indicator("Contextual Keywords")
type = input.string("EMA", "MA Type")
method = "fast"
type Signal
    string type
    string method = "std"
method tag(Signal this) =>
    this.type + ":" + this.method
s = Signal.new(type, method)
ok = s.tag() == "EMA:fast" and s.type == "EMA"
plot(ok ? 1 : 0, "OK")
`;
    const res = evaluateScript(code, bars, OPTS);
    expect(res.ok, res.error?.message).toBe(true);
    expect(res.plots[0].points[1].value).toBe(1);
  });

  it('prevents mid-bar limit entry phantom exits (H2), respects max_position_size after risk sizing (H6), charges gap spread + 2-sided Pine commission (H7), and fixes staged qty_percent (M6) & notional % parity (M4)', () => {
    // H2: Bar 1 has open=115, high=115, low=95, close=105 (4-tick: open->high->low->close).
    // Resting limit=100 long fills at tick 2 (low=95) and must NOT hit TP=110 at tick 0 (open=115)!
    const h2Bars = makeBars([[115, 116, 114, 115], [115, 115, 95, 105], [105, 112, 104, 111]]);
    const h2Code = `//@version=5
strategy("No Phantom TP", overlay=true)
if bar_index == 0
    strategy.entry("L", strategy.long, limit=100)
    strategy.exit("X", "L", limit=110, stop=90)
`;
    const rH2 = evaluateScript(h2Code, h2Bars, OPTS);
    expect(rH2.ok).toBe(true);
    expect(rH2.strategySummary?.trades).toHaveLength(1);
    expect(rH2.strategySummary?.trades[0].entryBarIndex).toBe(1);
    expect(rH2.strategySummary?.trades[0].exitBarIndex).toBe(2);
    expect(rH2.strategySummary?.trades[0].exitPrice).toBeCloseTo(110, 4);

    // H6: riskPct sizing clamped by strategy.risk.max_position_size(0.25)
    const h6Bars = makeBars([[100, 101, 99, 100], [100, 102, 99, 101], [101, 103, 100, 102]]);
    const h6Code = `//@version=5
strategy("Risk Cap", overlay=true, process_orders_on_close=true)
strategy.risk.max_position_size(0.25)
if bar_index == 0
    strategy.entry("L", strategy.long)
    strategy.exit("X", "L", stop=99, limit=105)
if bar_index == 2
    strategy.close("L")
`;
    const rH6 = evaluateScript(h6Code, h6Bars, {
      ...OPTS, strategyCosts: { initialCapital: 10_000, riskPct: 5, pnlPerPriceUnit: 100 },
    });
    expect(rH6.strategySummary?.trades[0].lots).toBeLessThanOrEqual(0.25);

    // H7 + M4 + M6: gap-open SL includes halfSpread, 2-sided Pine cash_per_contract commission, staged 50% + 50% closes 100%, notional % parity
    const stagedBars = makeBars([[100, 101, 99, 100], [100, 106, 99.5, 105], [105, 111, 104, 110]]);
    const stagedCode = `//@version=5
strategy("Staged & Comm", overlay=true, process_orders_on_close=true, commission_type=strategy.commission.cash_per_contract, commission_value=2.0)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=2)
    strategy.exit("TP1", "L", qty_percent=50, limit=105)
    strategy.exit("TP2", "L", qty_percent=50, limit=110)
openC = strategy.opentrades > 0 ? strategy.opentrades.commission(0) : na
openPct = strategy.opentrades > 0 ? strategy.opentrades.profit_percent(0) : na
closedPct = strategy.closedtrades > 0 ? strategy.closedtrades.profit_percent(0) : na
plot(openC, "OpenComm")
plot(openPct, "OpenPct")
plot(closedPct, "ClosedPct")
`;
    const rSt = evaluateScript(stagedCode, stagedBars, OPTS);
    expect(rSt.ok).toBe(true);
    expect(rSt.strategySummary?.trades).toHaveLength(2);
    expect(rSt.strategySummary?.openPosition).toBeNull();
    // Each half (qty=1) pays $2 entry + $2 exit = $4 commission (total $8 across 2 exits).
    expect(rSt.strategySummary?.trades[0].commission).toBeCloseTo(4, 2);
    expect(rSt.strategySummary?.trades[1].commission).toBeCloseTo(4, 2);
    expect(rSt.plots[0].points[0].value).toBeCloseTo(4, 2); // Open entry commission for qty=2 is $4
    // Trade 0 notional = 100 * 1 = 100; netPnl = 5 - 4 = +1 => +1% (matches notional basis)
    expect(rSt.plots[2].points[2].value).toBeCloseTo(1, 2);

    // Gap-open SL with halfSpread=0.5 fills at open - halfSpread = 89.5 (not mid 90.0)
    const gapBars = makeBars([[100, 101, 99, 100], [90, 91, 89, 90]]);
    const rGap = evaluateScript('strategy("Gap", process_orders_on_close=true)\nif bar_index==0\n    strategy.entry("L", strategy.long)\n    strategy.exit("X", "L", stop=95)\n', gapBars, {
      ...OPTS, strategyCosts: { halfSpread: 0.5, slippage: 0 },
    });
    expect(rGap.strategySummary?.trades[0].exitPrice).toBeCloseTo(89.5, 4);
  });

  it('fixes annualized Sharpe/Sortino (H5), 0R breakeven inclusion & wipeout CAGR (M8), and CSV formula injection (M2)', () => {
    const mkTrade = (i: number, pnl: number, sl: number, rMult: number, note = 'ok'): SimulatedTrade => ({
      id: `t-${i}`, side: 'LONG', lots: 1, entryBarIndex: i * 2, entryTime: 1_704_067_200 + i * 86_400 * 10,
      entryPrice: 100, exitBarIndex: i * 2 + 1, exitTime: 1_704_067_200 + (i * 10 + 1) * 86_400, exitPrice: 100 + pnl,
      sl, tp: 110, grossPnl: pnl, commission: 0, netPnl: pnl, rMultiple: rMult, cumEquity: 10_000 + pnl,
      exitReason: 'sl', entryComment: note, exitComment: '=cmd|calc',
    });
    // Compare 1 year (12 trades) vs 4 years (48 identical repeated trades): annualized Sharpe must stay invariant!
    const pattern = [100, -50, 120, -40, 80, -30, 110, -45, 90, -35, 105, -40];
    const oneYr = pattern.map((p, i) => mkTrade(i, p, 95, p / 50));
    const fourYr = Array.from({ length: 48 }, (_, i) => mkTrade(i, pattern[i % 12], 95, pattern[i % 12] / 50));
    const eq1 = [{ barIndex: 0, time: 0, equity: 10_000, drawdownUsd: 0, drawdownPct: 0 }, { barIndex: 1, time: 365 * 86_400, equity: 10_500, drawdownUsd: 0, drawdownPct: 0 }];
    const eq4 = [{ barIndex: 0, time: 0, equity: 10_000, drawdownUsd: 0, drawdownPct: 0 }, { barIndex: 1, time: 4 * 365 * 86_400, equity: 12_000, drawdownUsd: 0, drawdownPct: 0 }];
    const m1 = computeBacktestMetrics(oneYr, eq1, 10_000, 10_500);
    const m4 = computeBacktestMetrics(fourYr, eq4, 10_000, 12_000);
    expect(Math.abs(m4.sharpeRatio - m1.sharpeRatio)).toBeLessThan(0.25);

    // 0R breakeven trade with active SL (sl=95) is included in avgRMultiple: (2 + 0) / 2 = 1.0 (not 2.0)
    const beTrades = [mkTrade(0, 100, 95, 2.0, '=HYPERLINK("http://evil")'), mkTrade(1, 0, 95, 0.0, '+SUM(A1)')];
    const mBe = computeBacktestMetrics(beTrades, eq1, 10_000, 10_100);
    expect(mBe.avgRMultiple).toBeCloseTo(1.0, 2);

    // All-winners Sortino & zero-DD recoveryFactor report 99.99 (not 0); total wipeout CAGR reports -100
    const anWin = computeTradesAnalysis({ trades: [mkTrade(0, 200, 95, 2), mkTrade(1, 300, 95, 3)], equityCurve: eq1, bars: [], initialCapital: 10_000, finalEquity: 10_500 });
    expect(anWin.sortinoRatio).toBe(99.99);
    expect(anWin.recoveryFactor).toBe(99.99);
    const anWipe = computeTradesAnalysis({ trades: [mkTrade(0, -10_000, 95, -1)], equityCurve: eq1, bars: [], initialCapital: 10_000, finalEquity: 0 });
    expect(anWipe.cagrPct).toBe(-100);

    // CSV neutralizes formula triggers in untrusted comment fields
    const csv = tradesToCsv(beTrades, 'GOLD', 2);
    expect(csv).toContain("'=HYPERLINK(");
    expect(csv).toContain("'=cmd|calc");
    expect(csv).toContain("'+SUM(A1)");
  });

  it('maintains Welford VWAP precision on high prices (M5), weekend-gap cross-symbol inference & UDF reassign history (M7), O(1) valuewhen (M3), and input.symbol extraction (L5)', () => {
    // M5: BTCUSD around $100,000 with exact +-10 spread -> population stdev = 10.0000
    const btcBars = makeBars([
      [100_000, 100_000, 100_000, 100_000],
      [100_020, 100_020, 100_020, 100_020],
    ]);
    const vwapCode = `//@version=5
indicator("Welford & Valuewhen")
[v, up, dn] = ta.vwap(close, na, 1.0)
vw0 = ta.valuewhen(close > 0, close, 0)
vw1 = ta.valuewhen(close > 0, close, 1)
plot(up - v, "SD")
plot(vw0, "VW0")
plot(vw1, "VW1")
`;
    const rV = evaluateScript(vwapCode, btcBars, OPTS);
    expect(rV.ok).toBe(true);
    expect(rV.plots[0].points[1].value).toBeCloseTo(10, 6);
    expect(rV.plots[1].points[1].value).toBe(100_020);
    expect(rV.plots[2].points[1].value).toBe(100_000);

    // M7 + L5: weekend gap between bar 0 and bar 1 on secondary symbol + stateful UDF `e := ...` history `e[1]`
    const tFri = Date.UTC(2024, 0, 5, 21, 0) / 1000;
    const tSun = Date.UTC(2024, 0, 7, 22, 0) / 1000; // +49h weekend gap!
    const secBars: Bar[] = [
      { time: tFri, open: 100, high: 101, low: 99, close: 100, volume: 50 },
      ...Array.from({ length: 8 }, (_, i) => ({
        time: tSun + i * 3600, open: 101 + i, high: 102 + i, low: 100 + i, close: 101 + i, volume: 50,
      })),
    ];
    const secCode = `//@version=5
indicator("Sec Reassign & Input Sym")
sym = input.symbol("DXY", "Index")
runSum(x) =>
    var float s = 0.0
    s := nz(s[1]) + x
    s
val = request.security(sym, "1H", runSum(1.0))
plot(val, "Run")
`;
    expect(extractSecondarySecuritySymbols(secCode, 'GOLD')).toEqual(['DXY']);
    const rSec = evaluateScript(secCode, secBars, { ...OPTS, secondaryBars: { DXY: secBars } });
    expect(rSec.ok, rSec.error?.message).toBe(true);
    expect(rSec.plots[0].points[secBars.length - 1].value).toBe(secBars.length);
  });
});
