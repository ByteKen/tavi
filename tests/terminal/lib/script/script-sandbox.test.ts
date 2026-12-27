import { describe, expect, it } from 'vitest';
import { MAX_SCRIPT_SOURCE_BYTES } from '@/lib/script/script-lexer';
import { evaluateScript } from '@/lib/script/script-runtime';
import type { Bar } from '@/lib/market/market.types';

const BARS: Bar[] = [
  { time: 1_700_000_000, open: 100, high: 102, low: 99, close: 101, volume: 50 },
  { time: 1_700_000_300, open: 101, high: 103, low: 100, close: 102, volume: 60 },
];
const OPTS = { symbol: 'XAUUSD', timeframe: '5m' as const, mintick: 0.01 };

describe('Script sandbox hardening', () => {
  it('blocks Object.prototype property leaks on constant namespaces', () => {
    for (const expr of ['color.toString', 'color.constructor', 'math.valueOf', 'toString.constructor']) {
      const res = evaluateScript(`indicator("Leak")\nx = ${expr}\nplot(close)`, BARS, OPTS);
      expect(res.ok, `${expr} should be rejected`).toBe(false);
      expect(res.error?.message).toMatch(/Unknown property/i);
    }
  });

  it('rejects oversized script source payloads before lexing', () => {
    const huge = 'x = close\n'.repeat(Math.ceil((MAX_SCRIPT_SOURCE_BYTES + 128) / 10));
    const res = evaluateScript(huge, BARS, OPTS);
    expect(res.ok).toBe(false);
    expect(res.error?.message).toMatch(/maximum size/i);
  });

  it('scales step budget cleanly to 25,000 bars while still catching per-bar runaway loops', () => {
    const deepBars: Bar[] = Array.from({ length: 25_000 }, (_, i) => {
      const base = 2500 + Math.sin(i * 0.04) * 18;
      return { time: 1_700_000_000 + i * 900, open: base, high: base + 3, low: base - 3, close: base + (i % 2 === 0 ? 1.5 : -1.5), volume: 100 };
    });
    const strat = [
      '//@version=5',
      'strategy("Deep Sweep", overlay=true)',
      'lb = input.int(12, "Lookback")',
      'atr = ta.atr(14)',
      'pHi = ta.highest(high, lb)[1]',
      'pLo = ta.lowest(low, lb)[1]',
      'longSig = low < pLo and close > pLo and close > open',
      'if strategy.position_size == 0 and longSig',
      '    strategy.entry("L", strategy.long, qty=0.1)',
      '    strategy.exit("LX", "L", stop=low - atr, limit=close + atr * 2)',
    ].join('\n');
    const okRes = evaluateScript(strat, deepBars, { symbol: 'GOLD', timeframe: '15m', mintick: 0.01 });
    expect(okRes.ok).toBe(true);
    expect(okRes.isStrategy).toBe(true);

    const runaway = [
      'indicator("Runaway")',
      'acc = 0.0',
      'for i = 0 to 1000',
      '    for j = 0 to 50',
      '        acc := acc + 1',
      'plot(acc)',
    ].join('\n');
    const blocked = evaluateScript(runaway, BARS, OPTS);
    expect(blocked.ok).toBe(false);
    expect(blocked.error?.message).toMatch(/Execution limit exceeded/i);
  }, 15_000);

  it('resets per-bar step budget inside request.security across 40,000 primary bars without false infinite-loop errors', () => {
    const deepBars: Bar[] = Array.from({ length: 40_000 }, (_, i) => {
      const base = 3600 + Math.sin(i * 0.03) * 24;
      return { time: 1_700_000_000 + i * 900, open: base, high: base + 3, low: base - 3, close: base + (i % 2 === 0 ? 1 : -1), volume: 100 };
    });
    const htfStrat = [
      '//@version=5',
      'strategy("Gold 1H Donchian", overlay=true)',
      '[hHi, hLo, hEma] = request.security(syminfo.tickerid, "60", [ta.highest(high, 20)[1], ta.lowest(low, 20)[1], ta.ema(close, 50)])',
      'plot(hEma)',
      'if not na(hHi) and close > hHi and strategy.position_size == 0',
      '    strategy.entry("L", strategy.long, qty=0.1)',
      'if not na(hLo) and close < hLo and strategy.position_size > 0',
      '    strategy.close("L")',
    ].join('\n');
    const res = evaluateScript(htfStrat, deepBars, { symbol: 'GOLD', timeframe: '15m', mintick: 0.01 });
    expect(res.ok, res.error?.message).toBe(true);
    expect(res.isStrategy).toBe(true);
  }, 15_000);
});
