import { describe, expect, it } from 'vitest';
import { evaluateScript } from '@/lib/script/script-runtime';
import type { Bar } from '@/lib/market/market.types';

const OPTS = { symbol: 'XAUUSD', timeframe: '15m' as const, mintick: 0.01 };

function makeBars(rows: Array<[number, number, number, number]>, stepSec = 900, startUnix = Date.UTC(2026, 0, 5, 8, 0) / 1000): Bar[] {
  return rows.map(([open, high, low, close], i) => ({
    time: startUnix + i * stepSec, open, high, low, close, volume: 100,
  }));
}

describe('Phase 1: TradingView Broker Emulator parity', () => {
  it('fills market orders on next bar open by default and on signal close with process_orders_on_close=true or immediately=true', () => {
    const bars = makeBars([
      [100, 102, 99, 101],
      [105, 108, 104, 106],
      [110, 112, 109, 111],
      [115, 116, 114, 115],
    ]);
    const defaultCode = `//@version=5
strategy("Next Open", overlay=true)
if bar_index == 0
    strategy.entry("L", strategy.long)
if bar_index == 1
    strategy.close("L")
`;
    const rDefault = evaluateScript(defaultCode, bars, OPTS);
    expect(rDefault.ok).toBe(true);
    expect(rDefault.strategySummary?.trades).toHaveLength(1);
    expect(rDefault.strategySummary?.trades[0].entryBarIndex).toBe(1);
    expect(rDefault.strategySummary?.trades[0].entryPrice).toBeCloseTo(105, 4);
    expect(rDefault.strategySummary?.trades[0].exitBarIndex).toBe(2);
    expect(rDefault.strategySummary?.trades[0].exitPrice).toBeCloseTo(110, 4);

    const onCloseCode = `//@version=5
strategy("On Close", overlay=true, process_orders_on_close=true)
if bar_index == 0
    strategy.entry("L", strategy.long)
if bar_index == 1
    strategy.close("L")
`;
    const rClose = evaluateScript(onCloseCode, bars, OPTS);
    expect(rClose.strategySummary?.trades[0].entryPrice).toBeCloseTo(101, 4);
    expect(rClose.strategySummary?.trades[0].exitPrice).toBeCloseTo(106, 4);

    const immCloseCode = `//@version=5
strategy("Imm Close", overlay=true)
if bar_index == 0
    strategy.entry("L", strategy.long)
if bar_index == 1
    strategy.close("L", immediately=true)
`;
    const rImm = evaluateScript(immCloseCode, bars, OPTS);
    expect(rImm.strategySummary?.trades[0].entryPrice).toBeCloseTo(105, 4);
    expect(rImm.strategySummary?.trades[0].exitBarIndex).toBe(1);
    expect(rImm.strategySummary?.trades[0].exitPrice).toBeCloseTo(106, 4);
  });

  it('distinguishes 4-tick OHLC intrabar path from SL-first tie-breaker and handles gap-at-open fills', () => {
    // Bar 1 opens at 104 (closer to high 106 than low 94) => 4-tick path is open -> high (106, TP 105 hits first!) -> low (94) -> close.
    const bars = makeBars([
      [100, 101, 99, 100],
      [104, 106, 94, 98],
    ]);
    const code = `//@version=5
strategy("Intrabar Path", overlay=true, process_orders_on_close=true)
if bar_index == 0
    strategy.entry("L", strategy.long)
    strategy.exit("X", "L", stop=95, limit=105)
`;
    const r4Tick = evaluateScript(code, bars, { ...OPTS, strategyCosts: { intrabarMode: 'ohlc_4tick' } });
    expect(r4Tick.strategySummary?.trades[0].exitReason).toBe('tp');
    expect(r4Tick.strategySummary?.trades[0].exitPrice).toBeCloseTo(105, 4);

    const rSlFirst = evaluateScript(code, bars, { ...OPTS, strategyCosts: { intrabarMode: 'sl_first' } });
    expect(rSlFirst.strategySummary?.trades[0].exitReason).toBe('sl');
    expect(rSlFirst.strategySummary?.trades[0].exitPrice).toBeCloseTo(95, 4);

    // Gap down at open below stop=95 fills at gap open=90 (not 95).
    const gapBars = makeBars([[100, 101, 99, 100], [90, 92, 88, 91]]);
    const rGap = evaluateScript(code, gapBars, OPTS);
    expect(rGap.strategySummary?.trades[0].exitPrice).toBeCloseTo(90, 4);
  });

  it('executes pending limit, stop, and stop-limit entries, honors backtest_fill_limits_assumption, and cancels via strategy.cancel', () => {
    const bars = makeBars([
      [100, 101, 99, 100],
      [100, 101, 98.0, 99],   // touches 98.0 exactly (misses limitFillTicks=10 -> needs 97.90)
      [99, 100, 97.8, 99.5],  // trades past 97.90 -> fills at exact limit 98.0
      [100, 106, 99.5, 105],
    ]);
    const limCode = `//@version=5
strategy("Limit Fill Assumption", overlay=true, backtest_fill_limits_assumption=10)
if bar_index == 0
    strategy.entry("L", strategy.long, limit=98.0)
if bar_index == 3
    strategy.close("L", immediately=true)
`;
    const rLim = evaluateScript(limCode, bars, OPTS);
    expect(rLim.strategySummary?.trades).toHaveLength(1);
    expect(rLim.strategySummary?.trades[0].entryBarIndex).toBe(2);
    expect(rLim.strategySummary?.trades[0].entryPrice).toBeCloseTo(98.0, 4);

    const cancelCode = `//@version=5
strategy("Cancel Pending", overlay=true)
if bar_index == 0
    strategy.entry("L", strategy.long, limit=97.5)
if bar_index == 1
    strategy.cancel("L")
`;
    const rCancel = evaluateScript(cancelCode, bars, OPTS);
    expect(rCancel.strategySummary?.trades).toHaveLength(0);
    expect(rCancel.strategySummary?.openPosition).toBeNull();
  });

  it('supports multi-level partial exits (qty_percent + reservation), FIFO vs ANY close_entries_rule, and OCA cancel groups', () => {
    const bars = makeBars([
      [100, 101, 99, 100],
      [100, 106, 99.5, 105],  // hits TP1 (105) for 50%
      [105, 111, 104, 110],   // hits TP2 (110) for remaining 50%
    ]);
    const partialCode = `//@version=5
strategy("Partial Scale Out", overlay=true, process_orders_on_close=true)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=2)
    strategy.exit("TP1", "L", qty_percent=50, limit=105, stop=95, comment_profit="Half")
    strategy.exit("TP2", "L", qty_percent=100, limit=110, stop=95, comment_profit="Runner")
`;
    const rPart = evaluateScript(partialCode, bars, OPTS);
    expect(rPart.strategySummary?.trades).toHaveLength(2);
    expect(rPart.strategySummary?.trades[0]).toMatchObject({ lots: 1, exitPrice: 105, exitComment: 'Half' });
    expect(rPart.strategySummary?.trades[1]).toMatchObject({ lots: 1, exitPrice: 110, exitComment: 'Runner' });
    expect(rPart.strategySummary?.netProfit).toBeCloseTo(15, 4);

    // OCA cancel: breakout up triggers Long stop at 103 and cancels sibling Short stop at 97.
    const ocaBars = makeBars([
      [100, 101, 99, 100],
      [100, 104, 99, 103],
      [103, 104, 95, 96],
    ]);
    const ocaCode = `//@version=5
strategy("OCA Bracket", overlay=true)
if bar_index == 0
    strategy.entry("BreakUp", strategy.long, stop=103, oca_name="Box", oca_type=strategy.oca.cancel)
    strategy.entry("BreakDn", strategy.short, stop=97, oca_name="Box", oca_type=strategy.oca.cancel)
`;
    const rOca = evaluateScript(ocaCode, ocaBars, OPTS);
    expect(rOca.strategySummary?.openPosition?.side).toBe('LONG');
    expect(rOca.strategySummary?.trades).toHaveLength(0);

    // FIFO vs ANY on pyramided entries E1 (entry 100) and E2 (entry 110).
    const pyrBars = makeBars([
      [100, 101, 99, 100],
      [110, 111, 109, 110],
      [120, 121, 119, 120],
    ]);
    const makeCloseTarget = (rule: 'FIFO' | 'ANY') => `//@version=5
strategy("Rule ${rule}", overlay=true, pyramiding=2, process_orders_on_close=true, close_entries_rule="${rule}")
if bar_index == 0
    strategy.entry("E1", strategy.long, qty=1)
if bar_index == 1
    strategy.entry("E2", strategy.long, qty=1)
if bar_index == 2
    strategy.close("E2")
`;
    const rFifo = evaluateScript(makeCloseTarget('FIFO'), pyrBars, OPTS);
    expect(rFifo.strategySummary?.trades[0].entryPrice).toBeCloseTo(100, 4); // FIFO closes E1 first!
    const rAny = evaluateScript(makeCloseTarget('ANY'), pyrBars, OPTS);
    expect(rAny.strategySummary?.trades[0].entryPrice).toBeCloseTo(110, 4); // ANY closes targeted E2!
  });

  it('enforces strategy.order non-reversing behavior and strategy.risk.* guards (allow_entry_in, max_drawdown, max_position_size)', () => {
    const bars = makeBars([
      [100, 101, 99, 100],
      [100, 101, 99, 100],
      [100, 101, 99, 100],
      [90, 91, 88, 89],
      [92, 95, 91, 94],
    ]);
    // strategy.order reduces 3 long by 1 short -> leaves +2 long instead of reversing to -1 short!
    const rawOrderCode = `//@version=5
strategy("Raw Order", overlay=true, process_orders_on_close=true)
if bar_index == 0
    strategy.order("Buy3", strategy.long, qty=3)
if bar_index == 1
    strategy.order("Sell1", strategy.short, qty=1)
`;
    const rOrd = evaluateScript(rawOrderCode, bars, OPTS);
    expect(rOrd.strategySummary?.trades).toHaveLength(1);
    expect(rOrd.strategySummary?.trades[0].lots).toBeCloseTo(1, 4);
    expect(rOrd.strategySummary?.openPosition?.lots).toBeCloseTo(2, 4);

    // strategy.risk.allow_entry_in(long) + max_position_size(2) + max_drawdown(15, cash)
    const riskCode = `//@version=5
strategy("Risk Guards", overlay=true, initial_capital=1000, pyramiding=3, process_orders_on_close=true)
strategy.risk.allow_entry_in(strategy.direction.long)
strategy.risk.max_position_size(2)
strategy.risk.max_drawdown(15, strategy.cash)
if bar_index == 0
    strategy.entry("SBlocked", strategy.short, qty=1)
    strategy.entry("L1", strategy.long, qty=5)
if bar_index == 4
    strategy.entry("AfterHalt", strategy.long, qty=1)
`;
    const rRisk = evaluateScript(riskCode, bars, OPTS);
    expect(rRisk.strategySummary?.trades).toHaveLength(1);
    // Clamped to max_position_size=2, halted on bar 3 when price fell 100 -> 89 (-$22 > $15 max_drawdown), bar 4 blocked!
    expect(rRisk.strategySummary?.trades[0].lots).toBeCloseTo(2, 4);
    expect(rRisk.strategySummary?.trades[0].exitComment).toBe('Risk Halt');
    expect(rRisk.strategySummary?.openPosition).toBeNull();
  });
});
