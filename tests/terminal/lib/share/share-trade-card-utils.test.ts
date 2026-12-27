import { describe, expect, it } from 'vitest';
import { buildMonthCalendar } from '@/lib/history/performance-calendar-utils';
import { CALENDAR_DAY_HEADERS } from '@/lib/share/share-calendar-grid-renderer';
import {
  buildShareTradeItems,
  classifyCalendarDayTone,
  computeTradeCardMetrics,
  formatCalendarDayPct,
  formatShareCardTimestamp,
  formatShareTradeOptionLabel,
  selectRelevantChartSliceBars,
} from '@/lib/share/share-trade-card-utils';
import type { TradeHistoryRecord } from '@/lib/drawings/drawing.types';
import type { Bar, Position } from '@/lib/market/market.types';

describe('calendar performance bug regressions', () => {
  it('aligns Monday-first day headers with buildMonthCalendar column indices', () => {
    expect(CALENDAR_DAY_HEADERS).toEqual(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']);
    const cal = buildMonthCalendar(2026, 11, []);
    const dec1Index = cal.weeks[0].days.findIndex((d) => d.inMonth && d.dayOfMonth === 1);
    expect(dec1Index).toBe(1);
    expect(CALENDAR_DAY_HEADERS[dec1Index]).toBe('TUE');
  });

  it('never produces contradictory red -0.0% labels on tiny or breakeven days', () => {
    expect(classifyCalendarDayTone(-0.002)).toBe('neutral');
    expect(formatCalendarDayPct(-0.002, 32675)).toBe('0.0%');
    expect(formatCalendarDayPct(0, 32675)).toBe('0.0%');
    expect(classifyCalendarDayTone(-5)).toBe('bear');
    expect(formatCalendarDayPct(-5, 32675)).toBe('-0.02%');
    expect(formatCalendarDayPct(-0.5, 32675)).toBe('-0.01%');
    expect(formatCalendarDayPct(1045.6, 32675)).toBe('+3.2%');
  });
});

describe('share trade card metrics, privacy & chart slice filtering', () => {
  const samplePos: Position = {
    id: 'mt5-pos-1001',
    symbol: 'XAUUSD',
    side: 'LONG',
    lots: 0.5,
    entry: 2640.0,
    sl: 2625.0,
    tp: 2685.0,
    openedAtUtc: '2026-12-27T12:15:00Z',
    riskUsd: 250,
    profit: 620,
  };

  const sampleClosed: TradeHistoryRecord = {
    id: 'mt5-deal-2002',
    symbol: 'EURUSD',
    side: 'SHORT',
    lots: 1.0,
    entry: 1.09,
    exit: 1.084,
    realizedPnl: 600,
    rMultiple: 2.4,
    closedAtUtc: '2026-12-26T16:40:00Z',
  };

  it('lists open positions first and applies live mark price when available', () => {
    const items = buildShareTradeItems([samplePos], [sampleClosed], (sym) => (sym === 'XAUUSD' ? 2652.0 : undefined));
    expect(items).toHaveLength(2);
    expect(items[0].kind).toBe('OPEN');
    expect(items[0].markOrExit).toBe(2652.0);
    expect(items[1].kind).toBe('CLOSED');
    expect(items[1].markOrExit).toBe(1.084);
  });

  it('masks dollar P&L and lot size in both card rows and option labels when privacyMode is r-pct', () => {
    const [openItem] = buildShareTradeItems([samplePos], [], () => undefined);
    const display = computeTradeCardMetrics(openItem, 'pnl', 'r-pct', 31000);

    expect(display.effectiveMetric).toBe('account-pct');
    expect(display.heroValue).toBe('+2.00%');
    expect(display.heroValue).not.toContain('$');
    expect(display.specRows.some((r) => r.value.includes('Lots'))).toBe(false);
    expect(formatShareTradeOptionLabel(openItem, 'r-pct', 31000)).toBe('OPEN · LONG XAUUSD');
  });

  it('shows full dollar P&L and lot size when privacyMode is full', () => {
    const [, closedItem] = buildShareTradeItems([samplePos], [sampleClosed], () => undefined);
    const display = computeTradeCardMetrics(closedItem, 'pnl', 'full', 30000);

    expect(display.effectiveMetric).toBe('pnl');
    expect(display.heroValue).toBe('+$600.00');
    expect(display.lastOrExitLabel).toBe('Exit Price');
    expect(display.specRows.some((r) => r.label === 'Position Size' && r.value === '1.00 Lots')).toBe(true);
    expect(display.tone).toBe('bull');
  });

  it('falls back to price move percentage when account balance is zero', () => {
    const [, closedItem] = buildShareTradeItems([samplePos], [sampleClosed], () => undefined);
    const display = computeTradeCardMetrics(closedItem, 'account-pct', 'r-pct', 0);

    expect(display.effectiveMetric).toBe('price-pct');
    expect(display.heroValue).toBe('+0.55%');
  });

  it('keeps cached bars only when trade prices are visually near the cached candle range', () => {
    const mkBars = (base: number): Bar[] =>
      Array.from({ length: 12 }, (_, i) => ({
        time: 1_700_000_000 + i * 900,
        open: base + i,
        high: base + i + 4,
        low: base + i - 3,
        close: base + i + 2,
        volume: 100,
      }));

    expect(selectRelevantChartSliceBars(mkBars(2635), { entry: 2640, markOrExit: 2652 })).toHaveLength(12);
    expect(selectRelevantChartSliceBars(mkBars(1900), { entry: 2640, markOrExit: 2652 })).toHaveLength(0);
  });

  it('formats live and closed trade timestamps using Tavi display timezone instead of raw UTC HH:MM:SS', () => {
    const epoch = Date.parse('2026-12-27T10:49:28Z');
    // UTC+8 (asia_manila) converts 10:49 UTC -> 6:49 PM UTC+8
    expect(formatShareCardTimestamp('10:49:28', 'OPEN', 'asia_manila', null, epoch))
      .toBe('Dec 27, 2026 · 6:49 PM UTC+8');
    expect(formatShareCardTimestamp('2026-12-26T16:40:00Z', 'CLOSED', 'asia_manila', null, epoch))
      .toBe('Dec 27, 2026 · 12:40 AM UTC+8');
    // Broker timezone applies brokerOffsetSec
    expect(formatShareCardTimestamp('10:49:28', 'OPEN', 'broker', 7200, epoch))
      .toBe('Dec 27, 2026 · 12:49 PM MT5 UTC+2');
  });
});
