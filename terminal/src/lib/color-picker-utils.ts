export interface HsvColor {
  /** Hue in [0, 360]. */
  h: number;
  /** Saturation in [0, 1]. */
  s: number;
  /** Value / brightness in [0, 1]. */
  v: number;
}

const RECENT_KEY = 'tavi.recent-colors.v1';
const MAX_RECENT = 8;

/** 5 x 10 curated palette: grayscale, trading primaries, soft tints, vibrant mids, deep tones. */
export const SWATCH_PALETTE: readonly string[] = [
  '#ffffff', '#d1d4dc', '#b2b5be', '#9598a1', '#787b86', '#5d606b', '#434651', '#2a2e39', '#131722', '#000000',
  '#f23645', '#ff9800', '#ffeb3b', '#4caf50', '#089981', '#00bcd4', '#2962ff', '#673ab7', '#9c27b0', '#e91e63',
  '#faa1a4', '#ffcc80', '#fff59d', '#a5d6a7', '#80cbc4', '#80deea', '#90bff9', '#b39ddb', '#ce93d8', '#f48fb1',
  '#f7525f', '#ffa726', '#ffee58', '#66bb6a', '#26a69a', '#26c6da', '#3179f5', '#7e57c2', '#ab47bc', '#ec407a',
  '#b22833', '#e65100', '#f57f17', '#2e7d32', '#056656', '#006064', '#1848cc', '#4527a0', '#6a1b9a', '#ad1457',
];

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function toHexByte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
}

/** Normalizes #rgb, #rrggbb, #rrggbbaa, bare hex, or rgb()/rgba() into lowercase #rrggbb. */
export function normalizeHexColor(raw: string, fallback = '#2962ff'): string {
  const s = raw.trim().toLowerCase();
  const bare = s.startsWith('#') ? s.slice(1) : s;
  if (/^[0-9a-f]{3}$/.test(bare)) {
    return `#${bare[0]}${bare[0]}${bare[1]}${bare[1]}${bare[2]}${bare[2]}`;
  }
  if (/^[0-9a-f]{6}$/.test(bare) || /^[0-9a-f]{8}$/.test(bare)) {
    return `#${bare.slice(0, 6)}`;
  }
  const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(s);
  if (m) return `#${toHexByte(Number(m[1]))}${toHexByte(Number(m[2]))}${toHexByte(Number(m[3]))}`;
  return fallback;
}

export function isValidHexDraft(raw: string): boolean {
  const s = raw.trim().replace(/^#/, '');
  return /^[0-9a-fA-F]{3}$/.test(s) || /^[0-9a-fA-F]{6}$/.test(s);
}

export function hexToHsv(hex: string): HsvColor {
  const norm = normalizeHexColor(hex);
  const r = parseInt(norm.slice(1, 3), 16) / 255;
  const g = parseInt(norm.slice(3, 5), 16) / 255;
  const b = parseInt(norm.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  const s = max > 1e-6 ? d / max : 0;
  return { h: Math.round(h) % 360, s, v: max };
}

export function hsvToHex(h: number, s: number, v: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp01(s);
  const val = clamp01(v);
  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;
  let r = 0, g = 0, b = 0;
  if (hue < 60) { r = c; g = x; }
  else if (hue < 120) { r = x; g = c; }
  else if (hue < 180) { g = c; b = x; }
  else if (hue < 240) { g = x; b = c; }
  else if (hue < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return `#${toHexByte((r + m) * 255)}${toHexByte((g + m) * 255)}${toHexByte((b + m) * 255)}`;
}

export function isSwatchLight(hex: string): boolean {
  const norm = normalizeHexColor(hex, '#000000');
  const r = parseInt(norm.slice(1, 3), 16);
  const g = parseInt(norm.slice(3, 5), 16);
  const b = parseInt(norm.slice(5, 7), 16);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 >= 0.65;
}

export function loadRecentColors(): string[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((v): v is string => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v))
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

export function pushRecentColor(hex: string): string[] {
  const norm = normalizeHexColor(hex);
  const prev = loadRecentColors();
  const next = [norm, ...prev.filter((c) => c !== norm)].slice(0, MAX_RECENT);
  if (typeof window !== 'undefined' && window.localStorage) {
    try { window.localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  }
  return next;
}

/** Positions a portaled popover near the anchor rect while staying inside viewport bounds. */
export function computeColorPopoverPos(
  anchor: { top: number; bottom: number; left: number; right: number },
  popW: number,
  popH: number,
  viewW: number,
  viewH: number,
): { top: number; left: number } {
  const margin = 10;
  const gap = 6;
  const spaceBelow = viewH - anchor.bottom;
  const top = spaceBelow >= popH + margin
    ? anchor.bottom + gap
    : Math.max(margin, Math.min(viewH - popH - margin, anchor.top - popH - gap));
  const preferredLeft = anchor.left;
  const left = Math.max(margin, Math.min(viewW - popW - margin, preferredLeft));
  return { top: Math.round(top), left: Math.round(left) };
}
