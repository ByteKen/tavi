import { describe, expect, it } from 'vitest';
import { evaluateScript } from '@/lib/script/script-runtime';
import { makeLowerTfKey } from '@/lib/script/script-ltf';
import type { Bar } from '@/lib/market/market.types';

function makeBars(closes: number[], startSec = 1_700_000_000, stepSec = 900, vol = 100): Bar[] {
  return closes.map((c, i) => {
    const o = i === 0 ? c : closes[i - 1];
    return { time: startSec + i * stepSec, open: o, high: Math.max(o, c) + 1, low: Math.min(o, c) - 1, close: c, volume: vol + i * 10 };
  });
}

describe('Pine Script Phase 5: map, matrix, enum, LTF, synthetic tickers, margin & local imports', () => {
  it('supports enum declarations, equality, switch, str.tostring, methods, and input.enum overrides', () => {
    const bars = makeBars([100, 102, 105]);
    const code = `//@version=5
indicator("Enum Test")
enum Regime
    bull = "Bullish"
    bear = "Bearish"
    chop

method score(Regime this) =>
    switch this
        Regime.bull => 10
        Regime.bear => -10
        => 0

mode = input.enum(Regime.bull, "Mode")
eq = mode == Regime.bear ? 1 : 0
lenTitle = str.length(str.tostring(mode))
plot(mode.score(), "Score")
plot(eq, "IsBear")
plot(lenTitle, "TitleLen")
`;
    const defRes = evaluateScript(code, bars, { symbol: 'GOLD', timeframe: '15m', mintick: 0.01 });
    expect(defRes.ok).toBe(true);
    expect(defRes.inputs[0]?.options).toEqual(['Bullish', 'Bearish', 'chop']);
    expect(defRes.plots[0].points[2].value).toBe(10);
    expect(defRes.plots[1].points[2].value).toBe(0);
    expect(defRes.plots[2].points[2].value).toBe(7);

    const ovRes = evaluateScript(code, bars, {
      symbol: 'GOLD', timeframe: '15m', mintick: 0.01, inputOverrides: { Mode: 'Bearish' },
    });
    expect(ovRes.ok).toBe(true);
    expect(ovRes.plots[0].points[2].value).toBe(-10);
    expect(ovRes.plots[1].points[2].value).toBe(1);
  });

  it('supports map<K, V> CRUD, enum keys, copy/put_all, method syntax, and for [k, v] in map', () => {
    const bars = makeBars([10, 20, 30]);
    const code = `//@version=5
indicator("Map Test")
enum Tag
    a
    b

var map<Tag, float> m = map.new<Tag, float>()
m.put(Tag.a, close)
m.put(Tag.b, close * 2)
m2 = m.copy()
m2.remove(Tag.a)
sumVals = 0.0
for [k, v] in m
    if k == Tag.a or k == Tag.b
        sumVals += v
plot(m.size(), "Sz")
plot(m2.contains(Tag.a) ? 1 : 0, "HasA")
plot(sumVals, "Sum")
plot(m.values().avg(), "Avg")
`;
    const res = evaluateScript(code, bars, { symbol: 'GOLD', timeframe: '15m', mintick: 0.01 });
    expect(res.ok).toBe(true);
    expect(res.plots[0].points[2].value).toBe(2);
    expect(res.plots[1].points[2].value).toBe(0);
    expect(res.plots[2].points[2].value).toBe(90);
    expect(res.plots[3].points[2].value).toBe(45);
  });

  it('supports matrix<T> mutations, predicates, mult, det, inv, trace, rank, and eigenvalues', () => {
    const bars = makeBars([100, 101]);
    const code = `//@version=5
indicator("Matrix Test")
matrix<float> m = matrix.new<float>(2, 2, 0.0)
m.set(0, 0, 4.0)
m.set(0, 1, 2.0)
m.set(1, 0, 2.0)
m.set(1, 1, 3.0)
invM = m.inv()
ident = m.mult(invM)
eigs = m.eigenvalues()
plot(m.det(), "Det")
plot(m.trace(), "Trace")
plot(m.rank(), "Rank")
plot(ident.is_identity() ? 1 : 0, "IsIdent")
plot(m.is_symmetric() ? 1 : 0, "IsSym")
plot(eigs.sum(), "EigSum")
`;
    const res = evaluateScript(code, bars, { symbol: 'GOLD', timeframe: '15m', mintick: 0.01 });
    expect(res.ok).toBe(true);
    expect(res.plots[0].points[1].value).toBeCloseTo(8, 6);
    expect(res.plots[1].points[1].value).toBeCloseTo(7, 6);
    expect(res.plots[2].points[1].value).toBe(2);
    expect(res.plots[3].points[1].value).toBe(1);
    expect(res.plots[4].points[1].value).toBe(1);
    expect(res.plots[5].points[1].value).toBeCloseTo(7, 5);
  });

  it('evaluates request.security_lower_tf over real 1m sub-bars inside 15m candles', () => {
    const t0 = 1_700_000_000;
    const primary: Bar[] = [
      { time: t0, open: 100, high: 104, low: 99, close: 103, volume: 300 },
      { time: t0 + 900, open: 103, high: 105, low: 100, close: 101, volume: 250 },
    ];
    const ltf1m: Bar[] = [
      { time: t0, open: 100, high: 102, low: 99, close: 101, volume: 100 },       // +100
      { time: t0 + 60, open: 101, high: 104, low: 100, close: 103, volume: 120 },  // +120
      { time: t0 + 120, open: 103, high: 103, low: 101, close: 102, volume: 80 },  // -80 -> delta = +140
      { time: t0 + 900, open: 103, high: 105, low: 102, close: 102, volume: 150 }, // -150
      { time: t0 + 960, open: 102, high: 102, low: 100, close: 101, volume: 100 }, // -100 -> delta = -250
    ];
    const code = `//@version=5
indicator("Intrabar Delta")
deltas = request.security_lower_tf(syminfo.tickerid, "1", close >= open ? volume : -volume)
plot(deltas.sum(), "Delta")
plot(deltas.size(), "Count")
`;
    const res = evaluateScript(code, primary, {
      symbol: 'GOLD', timeframe: '15m', mintick: 0.01,
      lowerTfBars: { [makeLowerTfKey('GOLD', 60)]: ltf1m },
    });
    expect(res.ok).toBe(true);
    expect(res.plots[0].points[0].value).toBe(140);
    expect(res.plots[1].points[0].value).toBe(3);
    expect(res.plots[0].points[1].value).toBe(-250);
    expect(res.plots[1].points[1].value).toBe(2);
  });

  it('supports synthetic ticker.heikinashi and ticker.renko inside request.security', () => {
    const bars: Bar[] = [
      { time: 1_700_000_000, open: 100, high: 104, low: 98, close: 102, volume: 50 },
      { time: 1_700_000_900, open: 102, high: 112, low: 101, close: 110, volume: 50 },
      { time: 1_700_001_800, open: 110, high: 120, low: 109, close: 118, volume: 50 },
    ];
    const code = `//@version=5
indicator("Synthetic Tickers")
haC = request.security(ticker.heikinashi(syminfo.tickerid), "", close)
rkC = request.security(ticker.renko(syminfo.tickerid, "Traditional", 5), "", close)
plot(haC, "HA")
plot(rkC, "Renko")
`;
    const res = evaluateScript(code, bars, { symbol: 'GOLD', timeframe: '15m', mintick: 0.01 });
    expect(res.ok).toBe(true);
    // Bar 0 HA close = (100 + 104 + 98 + 102) / 4 = 101
    expect(res.plots[0].points[0].value).toBeCloseTo(101, 6);
    // Bar 1 HA close = (102 + 112 + 101 + 110) / 4 = 106.25
    expect(res.plots[0].points[1].value).toBeCloseTo(106.25, 6);
    // Renko Traditional brick=5: starts ref=100, reaches 110 (+2 bricks -> 110), reaches 118 (+1 brick -> 115)
    expect(res.plots[1].points[1].value).toBe(110);
    expect(res.plots[1].points[2].value).toBe(115);
  });

  it('computes strategy.margin_liquidation_price and forces margin call liquidation on breach', () => {
    const bars: Bar[] = [
      { time: 1_700_000_000, open: 100, high: 101, low: 99, close: 100, volume: 10 },
      { time: 1_700_000_900, open: 100, high: 101, low: 95, close: 96, volume: 10 },  // entry at 100, liq=88.888...
      { time: 1_700_001_800, open: 95, high: 96, low: 85, close: 86, volume: 10 },   // breaches 88.89 -> margin call
      { time: 1_700_002_700, open: 86, high: 88, low: 85, close: 87, volume: 10 },
    ];
    const code = `//@version=5
strategy("Margin Test", initial_capital=10000, default_qty_value=500, margin_long=10)
if bar_index == 0
    strategy.entry("L", strategy.long)
plot(strategy.margin_liquidation_price, "Liq")
`;
    const res = evaluateScript(code, bars, { symbol: 'GOLD', timeframe: '15m', mintick: 0.01 });
    expect(res.ok).toBe(true);
    // On bar 1 (after entry at 100): (100*500 - 10000) / (500 * 0.9) = 40000 / 450 = 88.8889
    expect(res.plots[0].points[1].value).toBeCloseTo(40_000 / 450, 4);
    const trades = res.strategySummary?.trades ?? [];
    expect(trades.some((t) => t.exitComment === 'Margin Call')).toBe(true);
  });

  it('supports local workspace library(), export, import as alias, methods, enums, and circular import detection', () => {
    const bars = makeBars([100, 105, 110]);
    const libCode = `//@version=5
library("RiskUtils")

privateScale(float v) => v * 2.0

export clamp2x(float x, float lo, float hi) =>
    privateScale(math.max(lo, math.min(hi, x)))

export type Zone
    float hi
    float lo

export method span(Zone this) =>
    this.hi - this.lo

export enum Bias
    bull = "Bull"
    bear = "Bear"
`;
    const consumer = `//@version=5
indicator("Consumer")
import local/RiskUtils/1 as ru
z = ru.Zone.new(high, low)
b = ru.Bias.bull
plot(ru.clamp2x(close, 101, 108), "Clamped")
plot(z.span(), "Span")
plot(b == ru.Bias.bull ? 1 : 0, "IsBull")
`;
    const res = evaluateScript(consumer, bars, {
      symbol: 'GOLD', timeframe: '15m', mintick: 0.01, libraries: { RiskUtils: libCode },
    });
    expect(res.ok).toBe(true);
    expect(res.plots[0].points[0].value).toBe(202); // clamp(100, 101, 108) * 2
    expect(res.plots[0].points[2].value).toBe(216); // clamp(110, 101, 108) * 2
    expect(res.plots[1].points[1].value).toBeCloseTo(bars[1].high - bars[1].low, 6);
    expect(res.plots[2].points[0].value).toBe(1);

    const cyclic = evaluateScript(`import LibA as a\nplot(close)`, bars, {
      symbol: 'GOLD', timeframe: '15m', mintick: 0.01,
      libraries: { LibA: 'import LibB as b\nexport f() => 1', LibB: 'import LibA as a\nexport g() => 2' },
    });
    expect(cyclic.ok).toBe(false);
    expect(cyclic.error?.message).toMatch(/Circular library import/i);
  });
});
