import { adaptDrawingColorForBg } from '@/constants/app-themes';
import { resolvePositionStyle } from './drawing-style-utils';
import type { DrawingItem, DrawingKind } from './drawing.types';

export interface DrawingAxisTag {
  price: number;
  bgColor: string;
  textColor: '#111113' | '#ffffff';
  priority: number;
}

const ALWAYS_AXIS_LINE_KINDS = new Set<DrawingKind>(['horizontal', 'horizontal-ray', 'cross-line']);
const FLAT_LINE_KINDS = new Set<DrawingKind>(['trendline', 'ray', 'extended-line']);
const POSITION_TOOL_KINDS = new Set<DrawingKind>(['long-position', 'short-position', 'position-rr']);
const NON_PRICE_AXIS_KINDS = new Set<DrawingKind>([
  'vertical', 'date-range', 'text', 'callout', 'emoji', 'brush', 'highlighter', 'measure',
  'arrow-mark-up', 'arrow-mark-down', 'bars-pattern', 'ghost-feed',
]);

function parseRgb(raw: string): [number, number, number] | null {
  const s = raw.trim().toLowerCase();
  if (s.startsWith('#')) {
    const h = s.slice(1);
    if (h.length === 3) {
      return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
    }
    if (h.length === 6 || h.length === 8) {
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    return null;
  }
  const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(s);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Strips alpha from hex/rgba so price-axis pill fills stay crisp and opaque like TradingView. */
export function toOpaqueAxisColor(raw: string, fallback = '#787b86'): string {
  const rgb = parseRgb(raw);
  if (!rgb || rgb.some((c) => !Number.isFinite(c))) return fallback;
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(rgb[0])}${toHex(rgb[1])}${toHex(rgb[2])}`;
}

/** Picks dark ink on light colors (white/yellow/lime/cyan) and white ink on darker colors. */
export function pickContrastTextColor(cssColor: string): '#111113' | '#ffffff' {
  const rgb = parseRgb(cssColor);
  if (!rgb) return '#ffffff';
  const luma = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  return luma >= 0.62 ? '#111113' : '#ffffff';
}

function pushTag(out: DrawingAxisTag[], price: number | undefined, color: string, priority: number): void {
  if (price === undefined || !Number.isFinite(price) || price <= 0) return;
  const bg = toOpaqueAxisColor(color);
  out.push({ price, bgColor: bg, textColor: pickContrastTextColor(bg), priority });
}

/**
 * Collects TradingView-style colored price-axis pills for visible drawings:
 * - Always shown for horizontal lines/rays, cross lines, and Long/Short Position tools (TP/Entry/SL).
 * - Shown on hover, selection, or active drafting for trendlines, zones, channels, and Fibs.
 */
export function collectDrawingAxisTags(params: {
  drawings: readonly DrawingItem[];
  draft: DrawingItem | null;
  visible: boolean;
  selectedId: string | null;
  hoveredId: string | null;
  chartBgHex?: string;
}): DrawingAxisTag[] {
  const { drawings, draft, visible, selectedId, hoveredId, chartBgHex } = params;
  const out: DrawingAxisTag[] = [];
  const adapt = (color: string) => (chartBgHex ? adaptDrawingColorForBg(color, chartBgHex) : color);

  const emitForItem = (d: DrawingItem, isDraft: boolean) => {
    if (d.hidden || NON_PRICE_AXIS_KINDS.has(d.kind)) return;
    const isSelected = !isDraft && d.id === selectedId;
    const isHovered = !isDraft && d.id === hoveredId;
    const basePrio = isDraft ? 5 : isSelected ? 4 : isHovered ? 3 : 0;

    if (POSITION_TOOL_KINDS.has(d.kind)) {
      const p = Math.max(2, basePrio);
      const st = resolvePositionStyle(d);
      const customEntry = d.positionConfig?.entryColor?.trim();
      const entryBg = customEntry && customEntry.toLowerCase() !== '#ffffff' ? st.entryColor : '#787b86';
      pushTag(out, d.tpPrice, st.tpColor, p);
      pushTag(out, d.p1.price, entryBg, p);
      pushTag(out, d.slPrice, st.slColor, p);
      return;
    }

    if (ALWAYS_AXIS_LINE_KINDS.has(d.kind)) {
      pushTag(out, d.p1.price, adapt(d.color), Math.max(1, basePrio));
      return;
    }

    const isFlatLine = FLAT_LINE_KINDS.has(d.kind) && Boolean(d.p2) && Math.abs((d.p2?.price ?? 0) - d.p1.price) <= 1e-9;
    if (isFlatLine) {
      pushTag(out, d.p1.price, adapt(d.color), Math.max(1, basePrio));
      return;
    }

    if (basePrio === 0) return;
    pushTag(out, d.p1.price, adapt(d.color), basePrio);
    if (d.p2 && Math.abs(d.p2.price - d.p1.price) > 1e-9) {
      pushTag(out, d.p2.price, adapt(d.color), basePrio);
    }
  };

  if (visible) {
    for (const d of drawings) emitForItem(d, false);
  }
  if (draft) emitForItem(draft, true);
  return out;
}
