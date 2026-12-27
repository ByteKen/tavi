import { describe, expect, it } from 'vitest';
import {
  computeColorPopoverPos,
  hexToHsv,
  hsvToHex,
  isSwatchLight,
  isValidHexDraft,
  normalizeHexColor,
  SWATCH_PALETTE,
} from '@/lib/color-picker-utils';

describe('color-picker-utils', () => {
  it('normalizes 3-hex, 6-hex, 8-hex, bare hex, and rgb/rgba strings accurately', () => {
    expect(normalizeHexColor('#fff')).toBe('#ffffff');
    expect(normalizeHexColor('089981')).toBe('#089981');
    expect(normalizeHexColor('#f23645cc')).toBe('#f23645');
    expect(normalizeHexColor('rgba(41, 98, 255, 0.5)')).toBe('#2962ff');
    expect(normalizeHexColor('invalid', '#123456')).toBe('#123456');
    expect(isValidHexDraft('#abc')).toBe(true);
    expect(isValidHexDraft('2962ff')).toBe(true);
    expect(isValidHexDraft('#12345')).toBe(false);
  });

  it('round-trips HSV <-> Hex cleanly across primaries and neutrals', () => {
    for (const hex of ['#ff0000', '#00ff00', '#0000ff', '#089981', '#f23645', '#2962ff', '#ffffff', '#000000']) {
      const { h, s, v } = hexToHsv(hex);
      const back = hsvToHex(h, s, v);
      // Allow +/- 1 channel rounding from integer hue degree
      const rDiff = Math.abs(parseInt(hex.slice(1, 3), 16) - parseInt(back.slice(1, 3), 16));
      const gDiff = Math.abs(parseInt(hex.slice(3, 5), 16) - parseInt(back.slice(3, 5), 16));
      const bDiff = Math.abs(parseInt(hex.slice(5, 7), 16) - parseInt(back.slice(5, 7), 16));
      expect(Math.max(rDiff, gDiff, bDiff)).toBeLessThanOrEqual(2);
    }
    expect(SWATCH_PALETTE).toHaveLength(50);
    expect(isSwatchLight('#ffffff')).toBe(true);
    expect(isSwatchLight('#089981')).toBe(false);
  });

  it('flips and clamps popover coordinates inside viewport edges', () => {
    const below = computeColorPopoverPos({ top: 100, bottom: 128, left: 200, right: 228 }, 246, 266, 1280, 800);
    expect(below).toEqual({ top: 134, left: 200 });

    const flippedAbove = computeColorPopoverPos({ top: 720, bottom: 748, left: 1200, right: 1228 }, 246, 266, 1280, 800);
    expect(flippedAbove.top).toBe(720 - 266 - 6);
    expect(flippedAbove.left).toBe(1280 - 246 - 10);
  });
});
