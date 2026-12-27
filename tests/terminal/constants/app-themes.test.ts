import { describe, expect, it } from 'vitest';
import {
  adaptDrawingColorForBg,
  APP_THEMES,
  getAppTheme,
  isLightColorHex,
  isValidAppThemeId,
} from '@/constants/app-themes';

describe('app-themes', () => {
  it('exposes all 4 app themes with valid chart chrome and canvas patches', () => {
    expect(APP_THEMES.map((t) => t.id)).toEqual(['soft-dark', 'classic-slate', 'oled-noir', 'light']);
    expect(getAppTheme('light').isLight).toBe(true);
    expect(getAppTheme('soft-dark').isLight).toBe(false);
    expect(isValidAppThemeId('oled-noir')).toBe(true);
    expect(isValidAppThemeId('neon-purple')).toBe(false);
  });

  it('auto-adapts monochrome white/black drawings for light and dark canvases while preserving colored strokes', () => {
    expect(isLightColorHex('#ffffff')).toBe(true);
    expect(isLightColorHex('#151517')).toBe(false);

    // Pure white drawing flips to crisp dark charcoal on white canvas
    expect(adaptDrawingColorForBg('#ffffff', '#ffffff')).toBe('#1e2430');
    // Near-black drawing flips to bright silver on dark canvas
    expect(adaptDrawingColorForBg('#131722', '#151517')).toBe('#e4e4e7');
    // Colored strokes stay untouched on both light and dark canvases
    expect(adaptDrawingColorForBg('#089981', '#ffffff')).toBe('#089981');
    expect(adaptDrawingColorForBg('#2962ff', '#151517')).toBe('#2962ff');
    expect(adaptDrawingColorForBg('#f23645', '#ffffff')).toBe('#f23645');
  });
});
