import { describe, expect, it } from 'vitest';
import {
  collectDrawingAxisTags,
  pickContrastTextColor,
  toOpaqueAxisColor,
} from '@/lib/drawings/drawing-axis-tags-utils';
import type { DrawingItem } from '@/lib/drawings/drawing.types';

function makeDrawing(overrides: Partial<DrawingItem> = {}): DrawingItem {
  return {
    id: 'd1',
    symbol: 'GOLD',
    timeframe: '15m',
    kind: 'horizontal',
    p1: { time: 1_700_000_000, price: 3648.905 },
    color: '#ffffff',
    opacity: 0.1,
    lineWidth: 1.25,
    lineStyle: 'solid',
    extendRight: true,
    label: '',
    locked: false,
    pinnedToAgent: false,
    createdAtMs: 0,
    ...overrides,
  };
}

describe('drawing-axis-tags-utils', () => {
  it('picks high-contrast dark or white ink based on background luminance', () => {
    expect(pickContrastTextColor('#ffffff')).toBe('#111113');
    expect(pickContrastTextColor('#ffeb3b')).toBe('#111113');
    expect(pickContrastTextColor('#089981')).toBe('#ffffff');
    expect(pickContrastTextColor('#f23645')).toBe('#ffffff');
    expect(pickContrastTextColor('#787b86')).toBe('#ffffff');
    expect(toOpaqueAxisColor('rgba(8, 153, 129, 0.25)')).toBe('#089981');
  });

  it('always emits colored pills for horizontal lines and position tools (TP/Entry/SL)', () => {
    const hline = makeDrawing({ id: 'h1', kind: 'horizontal', p1: { time: 1, price: 3648.9 }, color: '#ffffff' });
    const pos = makeDrawing({
      id: 'pos1',
      kind: 'long-position',
      p1: { time: 1, price: 3645.33 },
      p2: { time: 2, price: 3645.33 },
      tpPrice: 3652.45,
      slPrice: 3638.21,
    });
    const passiveTrend = makeDrawing({
      id: 't1',
      kind: 'trendline',
      p1: { time: 1, price: 3620 },
      p2: { time: 2, price: 3630 },
      color: '#2962ff',
    });
    const flatSnappedTrend = makeDrawing({
      id: 't2',
      kind: 'trendline',
      p1: { time: 1, price: 3630.99 },
      p2: { time: 2, price: 3630.99 },
      color: '#ffffff',
    });

    const tags = collectDrawingAxisTags({
      drawings: [hline, pos, passiveTrend, flatSnappedTrend],
      draft: null,
      visible: true,
      selectedId: null,
      hoveredId: null,
    });

    expect(tags.map((t) => [t.price, t.bgColor, t.textColor])).toEqual([
      [3648.9, '#ffffff', '#111113'],
      [3652.45, '#089981', '#ffffff'],
      [3645.33, '#787b86', '#ffffff'],
      [3638.21, '#f23645', '#ffffff'],
      [3630.99, '#ffffff', '#111113'],
    ]);
  });

  it('respects custom position tp/sl/entry colors when configured', () => {
    const customPos = makeDrawing({
      id: 'pos-custom',
      kind: 'short-position',
      p1: { time: 1, price: 3650 },
      p2: { time: 2, price: 3650 },
      tpPrice: 3630,
      slPrice: 3660,
      positionConfig: {
        tpColor: '#2962ff',
        slColor: '#f97316',
        entryColor: '#e5b84b',
        zoneOpacity: 0.14,
        showTrail: true,
        defaultRr: 2,
      },
    });
    const tags = collectDrawingAxisTags({
      drawings: [customPos],
      draft: null,
      visible: true,
      selectedId: null,
      hoveredId: null,
    });
    expect(tags.map((t) => [t.price, t.bgColor, t.textColor])).toEqual([
      [3630, '#2962ff', '#ffffff'],
      [3650, '#e5b84b', '#111113'],
      [3660, '#f97316', '#ffffff'],
    ]);
  });

  it('shows endpoint pills for trendlines and zones when selected or drafting', () => {
    const flatTrend = makeDrawing({
      id: 't1',
      kind: 'trendline',
      p1: { time: 1, price: 3640 },
      p2: { time: 2, price: 3640 },
      color: '#ff9800',
    });
    const draftBox = makeDrawing({
      id: 'b1',
      kind: 'rectangle',
      p1: { time: 1, price: 3660 },
      p2: { time: 2, price: 3650 },
      color: '#2962ff',
    });

    const tags = collectDrawingAxisTags({
      drawings: [flatTrend],
      draft: draftBox,
      visible: true,
      selectedId: 't1',
      hoveredId: null,
    });

    // Flat trendline deduplicates identical p1/p2 price into 1 pill; drafting box emits both top and bottom
    expect(tags).toHaveLength(3);
    expect(tags[0]).toMatchObject({ price: 3640, bgColor: '#ff9800', priority: 4 });
    expect(tags[1]).toMatchObject({ price: 3660, bgColor: '#2962ff', priority: 5 });
    expect(tags[2]).toMatchObject({ price: 3650, bgColor: '#2962ff', priority: 5 });
  });
});
