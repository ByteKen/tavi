import { describe, expect, it } from 'vitest';
import { getSymbolSpec } from '@/constants/symbols';
import { extractSecondarySecuritySymbols } from '@/lib/backtest/backtest-secondary-loader';
import { DEFAULT_BACKTEST_CONFIG } from '@/lib/backtest/backtest.types';
import { runStrategyBacktest } from '@/lib/backtest/strategy-backtest-runner';
import { evaluateScript } from '@/lib/script/script-runtime';
import { validatePineScriptLocally } from '@/lib/script/script-validate-utils';
import type { Bar } from '@/lib/market/market.types';

function makeHourlyBars(count: number, startSec = 1_704_067_200, base = 2000, step = 5): Bar[] {
  return Array.from({ length: count }, (_, i) => {
    const open = base + i * step, close = open + step * 0.8;
    return { time: startSec + i * 3600, open, high: close + 2, low: open - 2, close, volume: 100 + i * 10 };
  });
}

describe('Phase 4: UDT/methods, cross-symbol request.security, Bar Magnifier, and chart primitives', () => {
  it('supports Pine UDT type declarations, reference aliasing, .copy(), methods, and fluent chaining', () => {
    const bars = makeHourlyBars(6);
    const code = `//@version=5
indicator("UDT & Methods", overlay=true)

type OrderBlock
    float top
    float bottom = 0.0
    int touches = 0
    bool mitigated = false

method touch(OrderBlock this, float px) =>
    if px >= this.bottom and px <= this.top
        this.touches += 1
    this

method markMitigated(OrderBlock this) =>
    this.mitigated := true
    this

method totalSum(array<float> this) =>
    s = 0.0
    for v in this
        s += v
    s

var OrderBlock ob = OrderBlock.new(2020.0, bottom=1995.0)
alias = ob
alias.touch(2005.0).touch(2010.0)

clone = ob.copy()
clone.markMitigated()

var array<OrderBlock> list = array.new<OrderBlock>()
if bar_index == 0
    array.push(list, OrderBlock.new(10.0, 5.0))
array.get(list, 0).touches += 1

nums = array.from(1.5, 2.5, 6.0)

plot(ob.touches, "ObTouches")
plot(ob.mitigated ? 1 : 0, "ObMit")
plot(clone.mitigated ? 1 : 0, "CloneMit")
plot(array.get(list, 0).touches, "ListTouches")
plot(nums.totalSum(), "ArrMethodSum")
`;
    const res = evaluateScript(code, bars, { symbol: 'GOLD', timeframe: '1H', mintick: 0.01 });
    expect(res.ok).toBe(true);
    const last = (title: string) => res.plots.find((p) => p.title === title)?.points[bars.length - 1]?.value;
    // 2 chained touches per bar across 6 bars via alias on persistent var UDT = 12
    expect(last('ObTouches')).toBe(12);
    // Shallow copy mutation does not affect original ob
    expect(last('ObMit')).toBe(0);
    expect(last('CloneMit')).toBe(1);
    // Direct member mutation on array.get(list, 0).touches across 6 bars = 6
    expect(last('ListTouches')).toBe(6);
    // Custom method on array<float>
    expect(last('ArrMethodSum')).toBe(10);
  });

  it('evaluates cross-symbol request.security, UDFs inside security, gaps_on vs gaps_off, and canonical non-repainting', () => {
    const startSec = 1_704_067_200; // 2024-01-01 00:00 UTC (aligned to 4H)
    const goldBars = makeHourlyBars(16, startSec, 2000, 5);
    const dxyBars = makeHourlyBars(16, startSec, 102, 0.25);

    const code = `//@version=5
indicator("Cross-Symbol & UDF Security", overlay=false)

hlMid(len) =>
    hi = ta.highest(high, len)
    lo = ta.lowest(low, len)
    (hi + lo) / 2

dxyClose = request.security("DXY", "1H", close)
dxyPrefixClose = request.security("TVC:DXY", "1H", close)
htfUdf = request.security(syminfo.tickerid, "4H", hlMid(2))
htfGapsOn = request.security(syminfo.tickerid, "4H", close, gaps=barmerge.gaps_on)
htfNonRepaintOff = request.security(syminfo.tickerid, "4H", close, lookahead=barmerge.lookahead_off)
htfCanonicalOn = request.security(syminfo.tickerid, "4H", close[1], lookahead=barmerge.lookahead_on)

plot(dxyClose, "Dxy")
plot(dxyPrefixClose, "DxyPrefix")
plot(htfUdf, "HtfUdf")
plot(htfGapsOn, "GapsOn")
plot(htfNonRepaintOff, "LaOff")
plot(htfCanonicalOn, "LaOnPrev")
`;
    expect(extractSecondarySecuritySymbols(code, 'GOLD')).toEqual(['DXY']);
    const res = evaluateScript(code, goldBars, {
      symbol: 'GOLD', timeframe: '1H', mintick: 0.01, secondaryBars: { DXY: dxyBars },
    });
    expect(res.ok).toBe(true);
    const series = (title: string) => res.plots.find((p) => p.title === title)?.points.map((pt) => pt.value);

    // Cross-symbol DXY bars align 1:1 with GOLD timestamps (including exchange prefix stripping)
    expect(series('Dxy')?.[10]).toBeCloseTo(dxyBars[10].close, 5);
    expect(series('DxyPrefix')?.[10]).toBeCloseTo(dxyBars[10].close, 5);

    // UDF executed inside request.security produces finite HTF midpoint after 2nd 4H bar closes
    const udfVals = series('HtfUdf')!;
    expect(udfVals[udfVals.length - 1]).not.toBeNull();

    // barmerge.gaps_on emits values ONLY on bars where the closed 4H bar advances (na on intermediate bars)
    const gapsVals = series('GapsOn')!;
    const nonNullGaps = gapsVals.filter((v) => v !== null).length;
    expect(nonNullGaps).toBeGreaterThanOrEqual(2);
    expect(nonNullGaps).toBeLessThan(goldBars.length / 2);

    // Canonical non-repainting `close[1], lookahead_on` matches previous closed HTF bar on non-boundary bars
    const laOff = series('LaOff')!;
    const laOnPrev = series('LaOnPrev')!;
    expect(laOnPrev[4]).toBeCloseTo(laOff[4]!, 5);
    expect(laOnPrev[8]).toBeCloseTo(laOff[8]!, 5);
  });

  it('steps real intrabar LTF candles when local Bar Magnifier is enabled to resolve SL vs TP ambiguity', () => {
    const t0 = 1_704_067_200;
    // Primary 1H bars:
    // Bar 0 (00:00): triggers strategy.entry("L", strategy.long) queued for Bar 1 open
    // Bar 1 (01:00): fills LONG at open=100, attaches SL=90 / TP=110; stays quiet [99..101]
    // Bar 2 (02:00): wide range open=100, high=112, low=88, close=95 (|open-high| == |open-low| => synthetic 4-tick hits SL=90 FIRST!)
    const h1Bars: Bar[] = [
      { time: t0, open: 98, high: 100, low: 97, close: 100, volume: 100 },
      { time: t0 + 3600, open: 100, high: 101, low: 99, close: 100, volume: 100 },
      { time: t0 + 7200, open: 100, high: 112, low: 88, close: 95, volume: 400 },
      { time: t0 + 10800, open: 95, high: 96, low: 94, close: 95, volume: 100 },
    ];
    // Real 15m intrabar candles inside Bar 2 (02:00..02:45): rallies to TP=112 FIRST, THEN dumps to 88!
    const m15Bars: Bar[] = [
      { time: t0 + 7200, open: 100, high: 112, low: 99, close: 111, volume: 150 },
      { time: t0 + 7200 + 900, open: 111, high: 111, low: 88, close: 90, volume: 150 },
      { time: t0 + 7200 + 1800, open: 90, high: 95, low: 89, close: 94, volume: 50 },
      { time: t0 + 7200 + 2700, open: 94, high: 96, low: 93, close: 95, volume: 50 },
    ];
    const stratCode = `//@version=5
strategy("Magnifier Parity", overlay=true, initial_capital=10000, use_bar_magnifier=true)
if bar_index == 0
    strategy.entry("L", strategy.long)
    strategy.exit("X", "L", stop=90, limit=110)
`;
    const baseCfg = {
      ...DEFAULT_BACKTEST_CONFIG,
      sizingMode: 'units' as const, defaultLots: 1, spreadPips: 0, slippagePips: 0, commissionPerLot: 0,
    };

    const withoutMag = runStrategyBacktest({
      scriptId: 'mag-off', scriptName: 'No Mag', code: stratCode, inputOverrides: {},
      bars: h1Bars, symbol: 'GOLD', timeframe: '1H', spec: getSymbolSpec('GOLD'),
      dataSourceLabel: 'test', config: baseCfg,
    });
    const withMag = runStrategyBacktest({
      scriptId: 'mag-on', scriptName: 'With Mag', code: stratCode, inputOverrides: {},
      bars: h1Bars, symbol: 'GOLD', timeframe: '1H', spec: getSymbolSpec('GOLD'),
      dataSourceLabel: 'test', config: { ...baseCfg, useBarMagnifier: true },
      magnifierBars: m15Bars, magnifierTimeframe: '15m',
    });

    // Without LTF bars: synthetic 4-tick hits SL (90) first -> loss (-10)
    expect(withoutMag.trades).toHaveLength(1);
    expect(withoutMag.trades[0].exitReason).toBe('sl');
    expect(withoutMag.trades[0].netPnl).toBeLessThan(0);

    // With Bar Magnifier: real 15m sub-bar 0 hits TP (110) before sub-bar 1 drops to 88 -> profit (+10)!
    expect(withMag.trades).toHaveLength(1);
    expect(withMag.trades[0].exitReason).toBe('tp');
    expect(withMag.trades[0].netPnl).toBeGreaterThan(0);
    expect(withMag.magnifierBarsUsed).toBe(4);
    expect(withMag.magnifierTimeframe).toBe('15m');
  });

  it('supports linefill.*, polyline.* + chart.point.*, plotcandle, plotbar, and *.all collections', () => {
    const bars = makeHourlyBars(10);
    const code = `//@version=5
indicator("Phase 4 Primitives", overlay=true)
if barstate.islast
    l1 = line.new(0, high[5], 9, high, color=color.teal)
    l2 = line.new(0, low[5], 9, low, color=color.red)
    lf = linefill.new(l1, l2, color.new(color.teal, 85))
    linefill.set_color(lf, color.new(color.blue, 80))

    pts = array.new<chart.point>()
    array.push(pts, chart.point.from_index(1, low[8]))
    array.push(pts, chart.point.from_index(4, high[5]))
    array.push(pts, chart.point.now(close))
    poly = polyline.new(pts, curved=true, closed=true, line_color=color.orange, fill_color=color.new(color.orange, 85), line_width=2)

    b1 = box.new(1, high, 3, low)
    lb1 = label.new(5, high, "P")

plotcandle(open, high, low, close, title="SynthCandle", color=close >= open ? color.lime : color.red, wickcolor=color.gray, bordercolor=color.white)
plotbar(open, high, low, close, title="SynthBar", color=color.aqua)
plot(array.size(line.all), "LineAll")
plot(array.size(linefill.all), "LfAll")
plot(array.size(polyline.all), "PolyAll")
plot(array.size(box.all), "BoxAll")
plot(array.size(label.all), "LblAll")
`;
    const res = evaluateScript(code, bars, { symbol: 'GOLD', timeframe: '1H', mintick: 0.01 });
    expect(res.ok).toBe(true);
    expect(res.linefills?.length).toBe(1);
    expect(res.linefills?.[0].color).toContain('rgba(');
    expect(res.polylines?.[0]).toMatchObject({ curved: true, closed: true });
    expect(res.polylines?.[0].points).toHaveLength(3);
    expect(res.plotCandles?.map((c) => c.isBar)).toEqual([false, true]);

    const last = (title: string) => res.plots.find((p) => p.title === title)?.points[bars.length - 1]?.value;
    expect(last('LineAll')).toBe(2);
    expect(last('LfAll')).toBe(1);
    expect(last('PolyAll')).toBe(1);
    expect(last('BoxAll')).toBe(1);
    expect(last('LblAll')).toBe(1);

    const validation = validatePineScriptLocally({
      code, bars, symbol: 'GOLD', timeframe: '1H', spec: getSymbolSpec('GOLD'), runBacktest: false,
    });
    expect(validation.ok).toBe(true);
    expect(validation.warnings.some((w) => w.includes('polyline.'))).toBe(false);
    expect(validation.outputs?.linefills).toBe(1);
    expect(validation.outputs?.polylines).toBe(1);
    expect(validation.outputs?.plotCandles).toBe(2);
  });
});
