import { describe, expect, it } from 'vitest';
import {
  buildSessionLevelRows,
  clampPct,
  formatCompactZoneLabel,
  formatRelativeBars,
  formatStatusTag,
  sortActivePois,
} from '@/components/features/agent/structure-view-utils';
import type { PoisSnapshotDto, SessionsSnapshotDto } from '@/lib/bridge/agent-context-v2.types';

describe('structure-view-utils', () => {
  it('builds clean session level rows and skips undefined or zero prices', () => {
    const sessions: SessionsSnapshotDto = {
      dailyOpen: 49200.5,
      pwh: 50800,
      pwl: 0,
      asia: { high: 49610.25, low: 49010.0, highStatus: 'INTACT', lowStatus: 'SWEPT' },
      london: { high: 49880.0, low: 49120.5, highStatus: 'INTACT', lowStatus: 'INTACT' },
      vwapSession: 49253.55,
      ema21: 49283.07,
    };
    const rows = buildSessionLevelRows(sessions, 2);
    expect(rows.map((r) => [r.tag, r.priceText])).toEqual([
      ['DO', '49,200.50'],
      ['PWH', '50,800.00'],
      ['LON H', '49,880.00'],
      ['LON L', '49,120.50'],
      ['ASIA H', '49,610.25'],
      ['ASIA L', '49,010.00'],
    ]);
  });

  it('sorts POIs by actionable status first, then recency or touch count', () => {
    const pois: PoisSnapshotDto = {
      fvgs: [
        { id: 'inv', side: 'BEARISH', low: 100, high: 105, ce: 102.5, sizeAtr: 0.7, status: 'INVERTED', filledPct: 100, remainingLow: 100, remainingHigh: 100, time: 300 },
        { id: 'unmit', side: 'BULLISH', low: 90, high: 95, ce: 92.5, sizeAtr: 1.1, status: 'UNMITIGATED', filledPct: 0, remainingLow: 90, remainingHigh: 95, time: 200 },
        { id: 'part', side: 'BEARISH', low: 110, high: 115, ce: 112.5, sizeAtr: 0.9, status: 'PARTIAL', filledPct: 40, remainingLow: 112, remainingHigh: 115, time: 250 },
      ],
      orderBlocks: [
        { id: 'brk', side: 'BULLISH', low: 95, high: 98, status: 'BREAKER', linkedBreakId: 'b1', time: 500 },
        { id: 'ob1', side: 'BEARISH', low: 120, high: 124, status: 'UNMITIGATED', linkedBreakId: 'b2', time: 400 },
      ],
      liquidityPools: [
        { id: 'sw', kind: 'EQH', side: 'BSL', level: 130, clusterRange: [129.8, 130.2], touches: 4, status: 'SWEPT', lastTouchTime: 500 },
        { id: 'in2', kind: 'EQL', side: 'SSL', level: 88, clusterRange: [87.9, 88.1], touches: 2, status: 'INTACT', lastTouchTime: 400 },
        { id: 'in3', kind: 'EQH', side: 'BSL', level: 125, clusterRange: [124.9, 125.1], touches: 3, status: 'INTACT', lastTouchTime: 300 },
      ],
      recentSweeps: [
        { id: 's2', kind: 'PDH_SWEEP', level: 130, wickExtreme: 131, penetrationAtr: 0.3, rejectionCloseStrength: 0.8, barsAgo: 6, time: 100 },
        { id: 's1', kind: 'ASIA_LOW_SWEEP', level: 88, wickExtreme: 87, penetrationAtr: 0.4, rejectionCloseStrength: 0.9, barsAgo: 1, time: 200 },
      ],
    };

    const sorted = sortActivePois(pois);
    expect(sorted.fvgs.map((f) => f.id)).toEqual(['unmit', 'part', 'inv']);
    expect(sorted.orderBlocks.map((o) => o.id)).toEqual(['ob1', 'brk']);
    expect(sorted.liquidityPools.map((p) => p.id)).toEqual(['in3', 'in2', 'sw']);
    expect(sorted.recentSweeps.map((s) => s.id)).toEqual(['s1', 's2']);
  });

  it('formats dealing range percentages, zone labels, relative bars, and status tags safely', () => {
    expect(clampPct(-12)).toBe(0);
    expect(clampPct(135)).toBe(100);
    expect(clampPct(Number.NaN)).toBe(50);
    expect(formatCompactZoneLabel('EXTREME_PREMIUM')).toBe('Extreme Prem');
    expect(formatCompactZoneLabel('EXTREME_DISCOUNT')).toBe('Extreme Disc');
    expect(formatRelativeBars(0)).toBe('now');
    expect(formatRelativeBars(4)).toBe('4b ago');
    expect(formatStatusTag('UNMITIGATED')).toEqual({ label: 'UNMIT', active: true });
    expect(formatStatusTag('SWEPT_AND_BROKEN')).toEqual({ label: 'BROKEN', active: false });
  });
});
