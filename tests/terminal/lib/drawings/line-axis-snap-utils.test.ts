import { describe, expect, it } from 'vitest';
import { applyLineAxisSnap, resolveAxisSnapAnchor, supportsAxisSnap } from '@/lib/drawings/line-axis-snap-utils';
import type { DrawingItem } from '@/lib/drawings/drawing.types';

function makeLine(overrides: Partial<DrawingItem> = {}): DrawingItem {
  return {
    id: 'ln-1',
    symbol: 'GOLD',
    timeframe: '15m',
    kind: 'trendline',
    p1: { time: 1_700_000_000, price: 3655.0 },
    p2: { time: 1_700_009_000, price: 3660.0 },
    color: '#ffffff',
    opacity: 0.1,
    lineWidth: 1.25,
    lineStyle: 'solid',
    extendRight: false,
    label: '',
    locked: false,
    pinnedToAgent: false,
    createdAtMs: 0,
    ...overrides,
  };
}

describe('line-axis-snap-utils', () => {
  it('snaps to horizontal (0°) when horizontal screen delta dominates', () => {
    const res = applyLineAxisSnap({
      anchor: { time: 1_700_000_000, price: 3655.5 },
      anchorScreen: { x: 200, y: 150 },
      cursorPoint: { time: 1_700_012_000, price: 3660.82 },
      cursorScreen: { x: 460, y: 120 },
    });
    expect(res.axis).toBe('horizontal');
    expect(res.label).toBe('0°');
    expect(res.point).toEqual({ time: 1_700_012_000, price: 3655.5 });
  });

  it('snaps to vertical (90°) when vertical screen delta dominates', () => {
    const res = applyLineAxisSnap({
      anchor: { time: 1_700_000_000, price: 3655.5 },
      anchorScreen: { x: 200, y: 150 },
      cursorPoint: { time: 1_700_001_800, price: 3620.0 },
      cursorScreen: { x: 215, y: 310 },
    });
    expect(res.axis).toBe('vertical');
    expect(res.label).toBe('90°');
    expect(res.point).toEqual({ time: 1_700_000_000, price: 3620.0 });
  });

  it('resolves anchor endpoints for line creation, handle dragging, and polyline segments', () => {
    const tl = makeLine();
    expect(supportsAxisSnap('trendline')).toBe(true);
    expect(supportsAxisSnap('ray')).toBe(true);
    expect(supportsAxisSnap('arrow')).toBe(true);
    expect(supportsAxisSnap('rectangle')).toBe(false);

    expect(resolveAxisSnapAnchor(tl, 'create')).toEqual(tl.p1);
    expect(resolveAxisSnapAnchor(tl, 'p2')).toEqual(tl.p1);
    expect(resolveAxisSnapAnchor(tl, 'p1')).toEqual(tl.p2);
    expect(resolveAxisSnapAnchor(tl, 'body')).toBeNull();

    const poly = makeLine({
      kind: 'polyline',
      path: [
        { time: 100, price: 10 },
        { time: 200, price: 20 },
        { time: 250, price: 25 },
      ],
    });
    expect(resolveAxisSnapAnchor(poly, 'create')).toEqual({ time: 200, price: 20 });
    expect(resolveAxisSnapAnchor(poly, 'pt:2')).toEqual({ time: 200, price: 20 });
    expect(resolveAxisSnapAnchor(poly, 'pt:0')).toEqual({ time: 200, price: 20 });
  });
});
