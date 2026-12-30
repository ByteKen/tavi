import { describe, expect, it, vi } from 'vitest';
import {
  findExactBarIndex,
  restorePostReplaceViewport,
} from '@/components/features/chart/chart-dataset-sync-utils';
import {
  computeAnchoredLogicalRange,
  restoreChartViewport,
} from '@/components/features/chart/chart-viewport-utils';
import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import type { Bar } from '@/lib/market/market.types';
import type { PreReplaceViewport } from '@/components/features/chart/chart-dataset-sync-utils';
import type { TimeframeViewportHandoff } from '@/components/features/chart/chart-viewport-utils';

function makeBars(count: number, startSec: number, stepSec: number): Bar[] {
  return Array.from({ length: count }, (_, i) => ({
    time: startSec + i * stepSec,
    open: 3600 + i * 0.1,
    high: 3602 + i * 0.1,
    low: 3598 + i * 0.1,
    close: 3601 + i * 0.1,
    volume: 100,
  }));
}

describe('computeAnchoredLogicalRange & restoreChartViewport timeframe handoff', () => {
  const bars = makeBars(200, 1_700_000_000, 3600);

  it('anchors historical timeframe switches cleanly on the nearest bar timestamp', () => {
    const targetTime = bars[80].time + 900; // 15m past bar 80 -> closest is bar 80
    const lr = computeAnchoredLogicalRange(bars, targetTime, 60)!;
    expect(lr.from).toBe(50);
    expect(lr.to).toBe(110);
  });

  it('preserves zoom, live right-edge gap, and free-pan price range on same-symbol timeframe switch', () => {
    const applyOptions = vi.fn();
    const scrollToPosition = vi.fn();
    const setVisibleLogicalRange = vi.fn();
    const setAutoScale = vi.fn();
    const setVisibleRange = vi.fn();
    const chart = {
      timeScale: () => ({ applyOptions, scrollToPosition, setVisibleLogicalRange }),
      priceScale: () => ({ setAutoScale, setVisibleRange }),
    } as unknown as IChartApi;
    const series = {} as ISeriesApi<'Candlestick'>;

    const handoff: TimeframeViewportHandoff = {
      symbol: 'XAUUSD',
      barSpacing: 14.5,
      rightOffset: 24,
      centerTimeSec: bars[180].time,
      visibleBarCount: 70,
      pinnedHistorical: false,
      priceRange: { from: 3590, to: 3630 },
    };

    restoreChartViewport(chart, series, 500, bars, 'free', null, 64, handoff);
    expect(applyOptions).toHaveBeenCalledWith({ barSpacing: 14.5 });
    expect(scrollToPosition).toHaveBeenCalledWith(24 - 64, false);
    expect(setAutoScale).toHaveBeenCalledWith(false);
    expect(setVisibleRange).toHaveBeenCalledWith({ from: 3590, to: 3630 });
  });

  it('anchors to the same historical center timestamp when scrolled back in history across timeframes', () => {
    const applyOptions = vi.fn();
    const scrollToPosition = vi.fn();
    const setVisibleLogicalRange = vi.fn();
    const setAutoScale = vi.fn();
    const chart = {
      timeScale: () => ({ applyOptions, scrollToPosition, setVisibleLogicalRange }),
      priceScale: () => ({ setAutoScale }),
    } as unknown as IChartApi;
    const series = {} as ISeriesApi<'Candlestick'>;

    const handoff: TimeframeViewportHandoff = {
      symbol: 'XAUUSD',
      barSpacing: 9,
      rightOffset: -80,
      centerTimeSec: bars[50].time,
      visibleBarCount: 40,
      pinnedHistorical: true,
      priceRange: null,
    };

    restoreChartViewport(chart, series, 500, bars, 'fixed', null, 120, handoff);
    expect(applyOptions).toHaveBeenCalledWith({ barSpacing: 9 });
    expect(setVisibleLogicalRange).toHaveBeenCalledWith({ from: 30, to: 70 });
    expect(scrollToPosition).not.toHaveBeenCalled();
  });

  it('preserves live right-edge gap and free-pan Y scale when background fetch replaces sparkline bars', () => {
    const applyOptions = vi.fn();
    const scrollToPosition = vi.fn();
    const setVisibleLogicalRange = vi.fn();
    const setAutoScale = vi.fn();
    const setVisibleRange = vi.fn();
    const chart = {
      timeScale: () => ({ applyOptions, scrollToPosition, setVisibleLogicalRange }),
      priceScale: () => ({ setAutoScale, setVisibleRange }),
    } as unknown as IChartApi;

    const prev: PreReplaceViewport = {
      firstBarTime: bars[152].time,
      logical: { from: 10, to: 62 },
      barSpacing: 13.2,
      rightOffset: 18,
      centerTimeSec: bars[180].time,
      visibleBarCount: 52,
      priceRange: { from: 3592, to: 3628 },
    };

    restorePostReplaceViewport(chart, bars, prev, 128, { reason: 'replace', addedCount: 0 });
    expect(applyOptions).toHaveBeenCalledWith({ barSpacing: 13.2 });
    expect(scrollToPosition).toHaveBeenCalledWith(18 - 128, false);
    expect(setAutoScale).toHaveBeenCalledWith(false);
    expect(setVisibleRange).toHaveBeenCalledWith({ from: 3592, to: 3628 });
  });

  it('shifts historical logical range cleanly when a background replace adds older bars on the left', () => {
    const setVisibleLogicalRange = vi.fn();
    const chart = {
      timeScale: () => ({ setVisibleLogicalRange }),
      priceScale: () => ({ setAutoScale: vi.fn(), setVisibleRange: vi.fn() }),
    } as unknown as IChartApi;

    expect(findExactBarIndex(bars, bars[100].time)).toBe(100);
    const prev: PreReplaceViewport = {
      firstBarTime: bars[100].time,
      logical: { from: 10, to: 60 },
      barSpacing: 10,
      rightOffset: -45,
      centerTimeSec: bars[135].time,
      visibleBarCount: 50,
      priceRange: null,
    };

    restorePostReplaceViewport(chart, bars, prev, 120, { reason: 'replace', addedCount: 0 });
    expect(setVisibleLogicalRange).toHaveBeenCalledWith({ from: 110, to: 160 });
  });
});
