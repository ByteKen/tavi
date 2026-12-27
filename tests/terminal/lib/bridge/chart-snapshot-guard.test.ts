import { describe, expect, it } from 'vitest';
import {
  assessChartViewport,
  buildReframeLogicalRange,
  computeReframePriceRange,
  formatSnapshotBadgeLabel,
} from '@/lib/bridge/chart-snapshot-guard';
import type { Bar } from '@/lib/market/market.types';

function makeBars(count: number, base = 3600): Bar[] {
  return Array.from({ length: count }, (_, i) => {
    const p = base + Math.sin(i * 0.1) * 15;
    return { time: 1_700_000_000 + i * 900, open: p, high: p + 4, low: p - 4, close: p + 1, volume: 100 };
  });
}

describe('chart-snapshot-guard', () => {
  const bars = makeBars(200);

  it('rejects empty bars and squished canvas heights', () => {
    expect(assessChartViewport({
      bars: [], logicalRange: { from: 0, to: 100 }, priceRange: { from: 3580, to: 3620 }, paneWidth: 1200, paneHeight: 600,
    }).status).toBe('no_bars');

    expect(assessChartViewport({
      bars, logicalRange: { from: 100, to: 205 }, priceRange: { from: 3580, to: 3620 }, paneWidth: 1200, paneHeight: 110,
    }).status).toBe('squished');
  });

  it('detects charts panned into empty future whitespace or barely peeking at the edge', () => {
    expect(assessChartViewport({
      bars, logicalRange: { from: 210, to: 330 }, priceRange: { from: 3580, to: 3620 }, paneWidth: 1200, paneHeight: 600,
    }).status).toBe('out_of_bars');

    // Only 6 bars peeking at the far-left 5% of a 120-bar viewport
    expect(assessChartViewport({
      bars, logicalRange: { from: 194, to: 314 }, priceRange: { from: 3580, to: 3620 }, paneWidth: 1200, paneHeight: 600,
    }).status).toBe('out_of_bars');
  });

  it('detects manual Y-axis panning when candles are vertically off-screen', () => {
    expect(assessChartViewport({
      bars, logicalRange: { from: 100, to: 210 }, priceRange: { from: 3900, to: 4000 }, paneWidth: 1200, paneHeight: 600,
    }).status).toBe('out_of_price');
  });

  it('accepts valid live and historical views and distinguishes them accurately', () => {
    const live = assessChartViewport({
      bars, logicalRange: { from: 100, to: 210 }, priceRange: { from: 3575, to: 3625 }, paneWidth: 1200, paneHeight: 600,
    });
    expect(live.status).toBe('ok');
    expect(live.isHistoricalView).toBe(false);

    const hist = assessChartViewport({
      bars, logicalRange: { from: 10, to: 110 }, priceRange: { from: 3575, to: 3625 }, paneWidth: 1200, paneHeight: 600,
    });
    expect(hist.status).toBe('ok');
    expect(hist.isHistoricalView).toBe(true);
  });

  it('builds sane reframe bounds and dynamic snapshot badges', () => {
    const lr = buildReframeLogicalRange(200);
    expect(lr).toEqual({ from: 80, to: 213 });

    const pr = computeReframePriceRange(bars, lr);
    expect(pr).not.toBeNull();
    expect(pr!.from).toBeLessThan(3582);
    expect(pr!.to).toBeGreaterThan(3618);

    expect(formatSnapshotBadgeLabel('GOLD', '15m', 'live')).toBe('Tavi · GOLD · 15m · MT5');
    expect(formatSnapshotBadgeLabel('GOLD', '15m', 'historical')).toBe('Tavi · GOLD · 15m · Historical');
    expect(formatSnapshotBadgeLabel('GOLD', '15m', 'auto-framed')).toBe('Tavi · GOLD · 15m · Auto-framed');
  });
});
