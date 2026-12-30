import { describe, expect, it } from 'vitest';
import { getSymbolSpec } from '@/constants/symbols';
import { buildClosedTradeOverlays } from '@/lib/drawings/closed-trade-overlay-utils';
import {
  classifyUtcSession,
  computeLiveTradeExcursions,
  computeSessionEdgeSummary,
  resolveTradeBarWindow,
} from '@/lib/history/live-trade-excursion-utils';
import type { TradeHistoryRecord } from '@/lib/drawings/drawing.types';
import type { Bar } from '@/lib/market/market.types';

function makeBars(startSec: number, stepSec: number, prices: Array<[number, number, number, number]>): Bar[] {
  return prices.map(([o, h, l, c], i) => ({
    time: startSec + i * stepSec,
    open: o,
    high: h,
    low: l,
    close: c,
    volume: 100,
  }));
}

describe('classifyUtcSession & computeSessionEdgeSummary', () => {
  it('classifies UTC hours into the five trading session windows', () => {
    expect(classifyUtcSession(new Date('2026-12-29T03:00:00Z'))).toBe('asia');
    expect(classifyUtcSession(new Date('2026-12-29T08:30:00Z'))).toBe('london');
    expect(classifyUtcSession(new Date('2026-12-29T13:30:00Z'))).toBe('overlap');
    expect(classifyUtcSession(new Date('2026-12-29T18:00:00Z'))).toBe('new-york');
    expect(classifyUtcSession(new Date('2026-12-29T22:15:00Z'))).toBe('off-hours');
  });

  it('aggregates win rate, net P&L, avg R, and profit factor per session', () => {
    const deals: TradeHistoryRecord[] = [
      { id: '1', symbol: 'XAUUSD', side: 'LONG', lots: 1, entry: 3600, exit: 3610, realizedPnl: 1000, rMultiple: 2, openedAtUtc: '2026-12-29T08:00:00Z', closedAtUtc: '2026-12-29T09:00:00Z' },
      { id: '2', symbol: 'XAUUSD', side: 'SHORT', lots: 1, entry: 3610, exit: 3615, realizedPnl: -500, rMultiple: -1, openedAtUtc: '2026-12-29T09:30:00Z', closedAtUtc: '2026-12-29T10:00:00Z' },
      { id: '3', symbol: 'XAUUSD', side: 'LONG', lots: 1, entry: 3605, exit: 3600, realizedPnl: -500, rMultiple: -1, closedAtUtc: '2026-12-29T02:30:00Z' },
    ];
    const rows = computeSessionEdgeSummary(deals);
    const london = rows.find((r) => r.session === 'london')!;
    const asia = rows.find((r) => r.session === 'asia')!;

    expect(london.trades).toBe(2);
    expect(london.wins).toBe(1);
    expect(london.losses).toBe(1);
    expect(london.winRatePct).toBe(50);
    expect(london.netPnl).toBe(500);
    expect(london.avgR).toBeCloseTo(0.5, 4);
    expect(london.profitFactor).toBeCloseTo(2, 4);

    expect(asia.trades).toBe(1);
    expect(asia.netPnl).toBe(-500);
  });
});

describe('resolveTradeBarWindow & computeLiveTradeExcursions', () => {
  const startSec = Math.floor(Date.parse('2026-12-29T10:00:00Z') / 1000);
  const bars = makeBars(startSec, 900, [
    [3600, 3602, 3598, 3601], // 10:00
    [3601, 3603, 3596, 3600], // 10:15 (low 3596 -> -40p adverse for LONG @ 3600)
    [3600, 3612, 3599, 3610], // 10:30 (high 3612 -> +120p favorable for LONG @ 3600)
    [3610, 3611, 3605, 3606], // 10:45 (exit @ 3606 -> +60p realized, 50% giveback)
  ]);

  it('computes exact MAE, MFE, giveback, and hold duration when openedAtUtc is present', () => {
    const deal: TradeHistoryRecord = {
      id: 't1',
      symbol: 'XAUUSD',
      side: 'LONG',
      lots: 1,
      entry: 3600,
      exit: 3606,
      realizedPnl: 600,
      rMultiple: 1.5,
      openedAtUtc: '2026-12-29T10:00:00Z',
      closedAtUtc: '2026-12-29T10:45:00Z',
    };
    const win = resolveTradeBarWindow(deal, bars)!;
    expect(win.openIdx).toBe(0);
    expect(win.closeIdx).toBe(3);
    expect(win.estimatedOpen).toBe(false);

    const summary = computeLiveTradeExcursions([deal], { XAUUSD: bars }, getSymbolSpec);
    expect(summary.matchedCount).toBe(1);
    expect(summary.items[0].maePips).toBeCloseTo(40, 1);
    expect(summary.items[0].mfePips).toBeCloseTo(120, 1);
    expect(summary.items[0].givebackPct).toBeCloseTo(50, 1);
    expect(summary.items[0].holdMinutes).toBe(45);
  });

  it('estimates open bar cleanly when openedAtUtc is missing on legacy MT5 deals', () => {
    const deal: TradeHistoryRecord = {
      id: 'legacy-1',
      symbol: 'XAUUSD',
      side: 'SHORT',
      lots: 0.5,
      entry: 3611,
      exit: 3606,
      realizedPnl: 250,
      rMultiple: 1,
      closedAtUtc: '2026-12-29T10:45:00Z',
    };
    const win = resolveTradeBarWindow(deal, bars)!;
    expect(win.estimatedOpen).toBe(true);
    expect(win.closeIdx).toBe(3);
    expect(win.openIdx).toBe(3); // bar 3 high=3611 touches entry
  });

  it('builds symbol-filtered closed-trade chart overlays and enforces maxItems cap', () => {
    const deals: TradeHistoryRecord[] = [
      { id: 'a', symbol: 'XAUUSD.m', side: 'LONG', lots: 1, entry: 3600, exit: 3606, realizedPnl: 600, rMultiple: 1.5, openedAtUtc: '2026-12-29T10:00:00Z', closedAtUtc: '2026-12-29T10:45:00Z' },
      { id: 'b', symbol: 'EURUSD', side: 'LONG', lots: 1, entry: 1.1, exit: 1.11, realizedPnl: 100, rMultiple: 1, closedAtUtc: '2026-12-29T10:45:00Z' },
      { id: 'c', symbol: 'XAUUSD', side: 'SHORT', lots: 1, entry: 3610, exit: 3606, realizedPnl: 400, rMultiple: 1, openedAtUtc: '2026-12-29T10:30:00Z', closedAtUtc: '2026-12-29T10:45:00Z' },
    ];
    const overlays = buildClosedTradeOverlays(deals, 'XAUUSD', bars, 1);
    expect(overlays).toHaveLength(1);
    expect(overlays[0].id).toBe('a');
    expect(overlays[0].isWin).toBe(true);
  });

  it('aligns UTC deals onto UTC+2 broker bars without a 2-hour horizontal shift', () => {
    const brokerOffsetSec = 7_200;
    const brokerStart = Math.floor(Date.parse('2026-12-29T10:00:00Z') / 1000) + brokerOffsetSec;
    const mt5Bars = makeBars(brokerStart, 900, [
      [3600, 3602, 3598, 3601], // 10:00 UTC (12:00 broker)
      [3601, 3605, 3599, 3604], // 10:15 UTC (12:15 broker)
      [3604, 3606, 3590, 3592], // 10:30 UTC (12:30 broker)
    ]);
    const deal: TradeHistoryRecord = {
      id: 'mt5-offset',
      symbol: 'XAUUSD',
      side: 'SHORT',
      lots: 0.5,
      entry: 3604,
      exit: 3592,
      realizedPnl: 600,
      rMultiple: 2,
      openedAtUtc: '2026-12-29T10:15:00Z',
      closedAtUtc: '2026-12-29T10:30:00Z',
    };
    const win = resolveTradeBarWindow(deal, mt5Bars, brokerOffsetSec)!;
    expect(win.openIdx).toBe(1);
    expect(win.closeIdx).toBe(2);
    expect(win.openTime).toBe(brokerStart + 900);
    expect(win.closeTime).toBe(brokerStart + 1800);
  });
});
