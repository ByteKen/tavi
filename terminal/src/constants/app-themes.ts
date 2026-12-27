import type { ChartAppearanceConfig } from '@/stores/chart-appearance-state';

export type AppThemeId = 'soft-dark' | 'classic-slate' | 'oled-noir' | 'light';

export interface ChartChromeTokens {
  isLight: boolean;
  axisBorder: string;
  separatorColor: string;
  separatorHoverColor: string;
  crosshairLabelBg: string;
  crosshairLabelText: string;
  liveBadgeBorder: string;
  defaultDrawingColor: string;
}

export interface AppThemeDefinition {
  id: AppThemeId;
  label: string;
  subtitle: string;
  isLight: boolean;
  preview: {
    shell: string;
    surface: string;
    border: string;
    ink: string;
    bull: string;
    bear: string;
  };
  chartChrome: ChartChromeTokens;
  chartPatch: Partial<ChartAppearanceConfig>;
}

export const APP_THEMES: readonly AppThemeDefinition[] = [
  {
    id: 'soft-dark',
    label: 'Soft Dark',
    subtitle: 'Calibrated dark charcoal workstation',
    isLight: false,
    preview: { shell: '#131315', surface: '#181818', border: '#2b2b30', ink: '#e2e2e6', bull: '#089981', bear: '#f23645' },
    chartChrome: {
      isLight: false,
      axisBorder: '#2b2b30',
      separatorColor: '#2b2b30',
      separatorHoverColor: 'rgba(255, 255, 255, 0.16)',
      crosshairLabelBg: '#313136',
      crosshairLabelText: '#f4f4f6',
      liveBadgeBorder: 'rgba(0, 0, 0, 0.82)',
      defaultDrawingColor: '#ffffff',
    },
    chartPatch: {
      bgType: 'gradient',
      bgTop: '#151517',
      bgBottom: '#111113',
      gridColor: '#222226',
      crosshairColor: '#7a7a84',
      scaleTextColor: '#9898a2',
      watermarkColor: '#252529',
    },
  },
  {
    id: 'classic-slate',
    label: 'Classic Slate',
    subtitle: 'TradingView navy slate chrome & canvas',
    isLight: false,
    preview: { shell: '#0f131d', surface: '#131722', border: '#2a2e39', ink: '#d1d4dc', bull: '#089981', bear: '#f23645' },
    chartChrome: {
      isLight: false,
      axisBorder: '#2a2e39',
      separatorColor: '#2a2e39',
      separatorHoverColor: 'rgba(209, 212, 220, 0.18)',
      crosshairLabelBg: '#363a45',
      crosshairLabelText: '#f0f3fa',
      liveBadgeBorder: 'rgba(0, 0, 0, 0.82)',
      defaultDrawingColor: '#ffffff',
    },
    chartPatch: {
      bgType: 'solid',
      bgTop: '#131722',
      bgBottom: '#131722',
      gridColor: '#1e222d',
      crosshairColor: '#758696',
      scaleTextColor: '#b2b5be',
      watermarkColor: '#242938',
    },
  },
  {
    id: 'oled-noir',
    label: 'OLED Noir',
    subtitle: 'Pitch-black contrast for dark rooms',
    isLight: false,
    preview: { shell: '#060607', surface: '#0b0b0c', border: '#222226', ink: '#ededf0', bull: '#089981', bear: '#f23645' },
    chartChrome: {
      isLight: false,
      axisBorder: '#222226',
      separatorColor: '#222226',
      separatorHoverColor: 'rgba(255, 255, 255, 0.18)',
      crosshairLabelBg: '#27272a',
      crosshairLabelText: '#fafafa',
      liveBadgeBorder: 'rgba(0, 0, 0, 0.9)',
      defaultDrawingColor: '#ffffff',
    },
    chartPatch: {
      bgType: 'solid',
      bgTop: '#09090b',
      bgBottom: '#09090b',
      gridColor: '#18181b',
      crosshairColor: '#6b7280',
      scaleTextColor: '#9ca3af',
      watermarkColor: '#1c1c20',
    },
  },
  {
    id: 'light',
    label: 'Light',
    subtitle: 'Crisp daytime studio & white canvas',
    isLight: true,
    preview: { shell: '#f4f5f8', surface: '#ffffff', border: '#d8dde6', ink: '#131722', bull: '#089981', bear: '#f23645' },
    chartChrome: {
      isLight: true,
      axisBorder: '#d8dde6',
      separatorColor: '#d8dde6',
      separatorHoverColor: 'rgba(19, 23, 34, 0.16)',
      crosshairLabelBg: '#1e2430',
      crosshairLabelText: '#ffffff',
      liveBadgeBorder: 'rgba(255, 255, 255, 0.92)',
      defaultDrawingColor: '#131722',
    },
    chartPatch: {
      bgType: 'solid',
      bgTop: '#ffffff',
      bgBottom: '#ffffff',
      gridColor: '#eef1f6',
      crosshairColor: '#787b86',
      scaleTextColor: '#4c525e',
      watermarkColor: '#e8ecf2',
    },
  },
];

const THEME_BY_ID = new Map<AppThemeId, AppThemeDefinition>(APP_THEMES.map((t) => [t.id, t]));

export function getAppTheme(id: AppThemeId): AppThemeDefinition {
  return THEME_BY_ID.get(id) ?? APP_THEMES[0];
}

export function isValidAppThemeId(raw: unknown): raw is AppThemeId {
  return typeof raw === 'string' && THEME_BY_ID.has(raw as AppThemeId);
}

export function applyAppThemeDom(themeId: AppThemeId): void {
  if (typeof document === 'undefined') return;
  const def = getAppTheme(themeId);
  document.documentElement.dataset.theme = def.id;
  document.documentElement.style.colorScheme = def.isLight ? 'light' : 'dark';
}

function parseHexLuma(hex: string): number | null {
  const s = hex.trim().toLowerCase();
  if (!s.startsWith('#')) return null;
  const h = s.slice(1);
  let r: number;
  let g: number;
  let b: number;
  if (h.length === 3) {
    r = parseInt(h[0] + h[0], 16);
    g = parseInt(h[1] + h[1], 16);
    b = parseInt(h[2] + h[2], 16);
  } else if (h.length === 6 || h.length === 8) {
    r = parseInt(h.slice(0, 2), 16);
    g = parseInt(h.slice(2, 4), 16);
    b = parseInt(h.slice(4, 6), 16);
  } else {
    return null;
  }
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

export function isLightColorHex(hex: string): boolean {
  const luma = parseHexLuma(hex);
  return luma !== null && luma >= 0.65;
}

/** Auto-adapts pure white/black monochrome drawing strokes so drawings stay legible across Dark & Light canvases. */
export function adaptDrawingColorForBg(color: string, chartBgHex: string): string {
  const bgLight = isLightColorHex(chartBgHex);
  const cLuma = parseHexLuma(color);
  if (cLuma === null) return color;
  if (bgLight && cLuma >= 0.88) return '#1e2430';
  if (!bgLight && cLuma <= 0.12) return '#e4e4e7';
  return color;
}
