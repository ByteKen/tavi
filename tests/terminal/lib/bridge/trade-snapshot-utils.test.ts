import { describe, expect, it } from 'vitest';
import { buildTradeFrameWindow } from '@/lib/bridge/trade-snapshot-utils';
import type { TradeHistoryRecord } from '@/lib/drawings/drawing.types';
import type { Bar } from '@/lib/market/market.types';

function makeBars(count: number, startSec: number, stepSec: number): Bar[] {
  return Array.from({ length: count }, (_, i) => ({
    time: startSec + i * stepSec,
    open: 3600 + i * 0.2,
    high: 3602 + i * 0.2,
    low: 3598 + i * 0.2,
    close: 3601 + i * 0.2,
    volume: 120,
  }));
}

describe('buildTradeFrameWindow', () => {
  const startSec = Math.floor(Date.parse('2026-12-29T00:00:00Z') / 1000);
  const stepSec = 900; // 15m
  const bars = makeBars(120, startSec, stepSec);

  it('rejects trades on a different symbol so a mismatched PNG is never attached', () => {
    const trade: TradeHistoryRecord = {
      id: 't-other',
      symbol: 'EURUSD',
      side: 'LONG',
      lots: 0.5,
      entry: 1.09,
      exit: 1.095,
      realizedPnl: 250,
      rMultiple: 1.5,
      closedAtUtc: new Date((startSec + 60 * stepSec) * 1000).toISOString(),
    };
    expect(buildTradeFrameWindow(trade, 'GOLD', bars, stepSec)).toBeNull();
  });

  it('rejects historical trades outside loaded candle coverage instead of photographing the live edge', () => {
    const oldTrade: TradeHistoryRecord = {
      id: 't-old',
      symbol: 'GOLD',
      side: 'SHORT',
      lots: 0.3,
      entry: 3550,
      exit: 3540,
      realizedPnl: 300,
      rMultiple: 2.0,
      closedAtUtc: '2026-12-15T14:00:00Z',
    };
    expect(buildTradeFrameWindow(oldTrade, 'GOLD', bars, stepSec)).toBeNull();
  });

  it('frames a covered trade tightly around entry->exit and guarantees entry/exit prices sit inside the vertical range', () => {
    const openSec = startSec + 50 * stepSec;
    const closeSec = startSec + 58 * stepSec;
    const trade: TradeHistoryRecord = {
      id: 't-ok',
      symbol: 'GOLD',
      side: 'LONG',
      lots: 0.3,
      entry: 3606.57,
      exit: 3600.01,
      realizedPnl: -196.8,
      rMultiple: -1.01,
      openedAtUtc: new Date(openSec * 1000).toISOString(),
      closedAtUtc: new Date(closeSec * 1000).toISOString(),
    };
    const frame = buildTradeFrameWindow(trade, 'GOLD', bars, stepSec);
    expect(frame).not.toBeNull();
    expect(frame!.openIdx).toBe(50);
    expect(frame!.closeIdx).toBe(58);
    expect(frame!.logicalRange.from).toBeLessThan(50);
    expect(frame!.logicalRange.to).toBeGreaterThan(58);
    expect(frame!.priceRange.from).toBeLessThan(3600.01);
    expect(frame!.priceRange.to).toBeGreaterThan(3606.57);
    expect(frame!.overlay.isLoss).toBe(true);
    expect(frame!.overlay.side).toBe('LONG');
  });

  it('projects UTC trade timestamps into MT5 broker server bar.time space using brokerOffsetSec', () => {
    const brokerOffsetSec = 7_200; // UTC+2 broker server clock
    const fiveMin = 300;
    const brokerStart = Math.floor(Date.parse('2026-12-29T12:00:00Z') / 1000) + brokerOffsetSec;
    const mt5Bars = makeBars(80, brokerStart, fiveMin);
    const utcOpen = Math.floor(Date.parse('2026-12-29T14:25:00Z') / 1000);
    const utcClose = Math.floor(Date.parse('2026-12-29T14:35:00Z') / 1000);
    const trade: TradeHistoryRecord = {
      id: 'mt5-deal-99',
      symbol: 'GOLD',
      side: 'SHORT',
      lots: 0.67,
      entry: 3582.97,
      exit: 3580.32,
      realizedPnl: 177.55,
      rMultiple: 1.2,
      openedAtUtc: new Date(utcOpen * 1000).toISOString(),
      closedAtUtc: new Date(utcClose * 1000).toISOString(),
    };
    const frame = buildTradeFrameWindow(trade, 'GOLD', mt5Bars, fiveMin, brokerOffsetSec);
    expect(frame).not.toBeNull();
    // 14:25 UTC -> 16:25 broker = idx 29; 14:35 UTC -> 16:35 broker = idx 31 (NOT 24 bars earlier!)
    expect(frame!.openIdx).toBe(29);
    expect(frame!.closeIdx).toBe(31);
    expect(frame!.overlay.openTime).toBe(utcOpen + brokerOffsetSec);
    expect(frame!.overlay.closeTime).toBe(utcClose + brokerOffsetSec);
  });
});
