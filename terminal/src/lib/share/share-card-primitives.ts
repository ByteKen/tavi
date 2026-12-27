import taviLogoUrl from '@/assets/tavi-logo.png';
import { pad2, parseTradeDate } from '@/lib/history/performance-calendar-utils';
import { formatClock12h } from '@/lib/market/chart-time-utils';
import { formatUtcOffsetTag } from '@/lib/market/header-clock-utils';
import { resolveTimezoneOffsetMin } from '@/stores/chart-appearance-state';
import type { ChartTimezoneId } from '@/stores/chart-appearance-state';

export type CardAccentTone = 'bull' | 'bear' | 'neutral';

export const SHARE_CARD_W = 1200;
export const SHARE_CARD_H = 675;
export const TAVI_SHARE_DISPLAY_URL = 'github.com/ByteKen/tavi';

/** Studio-lit charcoal & calibrated monochrome palette with Tavi semantic emerald/crimson. */
export const CARD_PALETTE = {
  bgDark: '#0C0E12',
  bgMid: '#13161C',
  bgLight: '#232832',
  panel: 'rgba(255, 255, 255, 0.032)',
  panelElevated: 'rgba(255, 255, 255, 0.06)',
  hairline: 'rgba(255, 255, 255, 0.08)',
  hairlineStrong: 'rgba(255, 255, 255, 0.14)',
  bull: '#10D49E',
  bullSoft: 'rgba(16, 212, 158, 0.14)',
  bullBorder: 'rgba(16, 212, 158, 0.34)',
  bear: '#F6465D',
  bearSoft: 'rgba(246, 70, 93, 0.14)',
  bearBorder: 'rgba(246, 70, 93, 0.34)',
  ink: '#F4F5F7',
  inkSecondary: '#9098A6',
  inkMuted: '#68707E',
} as const;

let logoPromise: Promise<HTMLImageElement | null> | null = null;
let cachedLogoImg: HTMLImageElement | null = null;

export function getCachedTaviLogoImage(): HTMLImageElement | null {
  return cachedLogoImg;
}

/** Preloads and caches the official transparent Tavi emblem for crisp Canvas 2D compositing. */
export function loadTaviLogoImage(): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  if (cachedLogoImg) return Promise.resolve(cachedLogoImg);
  if (!logoPromise) {
    logoPromise = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => { cachedLogoImg = img; resolve(img); };
      img.onerror = () => resolve(null);
      img.src = taviLogoUrl;
    });
  }
  return logoPromise;
}

export function createHiDpiCanvas(w = SHARE_CARD_W, h = SHARE_CARD_H): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} | null {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

export function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number, r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

/**
 * Paints a seamless, studio-lit matte obsidian backdrop lifting softly toward the upper-right,
 * with zero boxes, zero dot grids, and zero neon fog.
 */
export function drawStudioBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  intensity: 'poster' | 'statement',
): void {
  const base = ctx.createLinearGradient(0, h, w, 0);
  base.addColorStop(0, CARD_PALETTE.bgDark);
  base.addColorStop(0.56, CARD_PALETTE.bgMid);
  base.addColorStop(1, intensity === 'poster' ? CARD_PALETTE.bgLight : '#1B1F27');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  // Soft diffused studio key light on upper-right (monochrome cool slate, never neon)
  const keyLight = ctx.createRadialGradient(w * 0.84, h * 0.24, 10, w * 0.84, h * 0.24, w * 0.54);
  keyLight.addColorStop(0, intensity === 'poster' ? 'rgba(255, 255, 255, 0.085)' : 'rgba(255, 255, 255, 0.045)');
  keyLight.addColorStop(0.6, 'rgba(255, 255, 255, 0.015)');
  keyLight.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = keyLight;
  ctx.fillRect(0, 0, w, h);
}

/** Draws Tavi's clean unboxed header for statement cards. */
export function drawStatementHeader(
  ctx: CanvasRenderingContext2D,
  w: number,
  subtitle: string,
  rightPill: string,
  logoImg: HTMLImageElement | null,
): void {
  const pad = 48;
  const midY = 42;

  let cx = pad;
  if (logoImg && logoImg.naturalWidth > 0) {
    ctx.drawImage(logoImg, cx, midY - 14, 28, 28);
    cx += 38;
  }

  ctx.fillStyle = CARD_PALETTE.ink;
  ctx.font = '800 18px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('TAVI', cx, midY);
  cx += ctx.measureText('TAVI').width;

  if (subtitle.trim()) {
    cx += 14;
    ctx.fillStyle = CARD_PALETTE.hairlineStrong;
    ctx.fillRect(cx, midY - 9, 1, 18);
    cx += 14;
    ctx.fillStyle = CARD_PALETTE.inkSecondary;
    ctx.font = '500 12px "JetBrains Mono", monospace';
    ctx.fillText(subtitle.trim().toUpperCase(), cx, midY);
  }

  if (rightPill) {
    ctx.font = '600 11.5px "JetBrains Mono", monospace';
    const tw = ctx.measureText(rightPill).width + 22;
    drawRoundedRectPath(ctx, w - pad - tw, midY - 13, tw, 26, 6);
    ctx.fillStyle = CARD_PALETTE.panel;
    ctx.fill();
    ctx.strokeStyle = CARD_PALETTE.hairline;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = CARD_PALETTE.ink;
    ctx.textAlign = 'right';
    ctx.fillText(rightPill, w - pad - 11, midY + 0.5);
    ctx.textAlign = 'left';
  }
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Formats a share card timestamp in Tavi's active display timezone (matches HeaderClockView 1:1). */
export function formatShareCardTimestamp(
  rawUtc: string,
  kind: 'OPEN' | 'CLOSED',
  tzId: ChartTimezoneId = 'local',
  brokerOffsetSec: number | null = null,
  nowMs = Date.now(),
): string {
  const parsed = kind === 'CLOSED' ? parseTradeDate(rawUtc) : null;
  const epochMs = parsed ? parsed.getTime() : nowMs;
  const resolved = resolveTimezoneOffsetMin(tzId);

  if (resolved === 'broker') {
    const valid = brokerOffsetSec !== null && Number.isFinite(brokerOffsetSec);
    const dt = new Date(epochMs + (valid ? brokerOffsetSec * 1000 : 0));
    const tag = valid ? `MT5 ${formatUtcOffsetTag(Math.round(brokerOffsetSec / 60))}` : 'UTC';
    return `${MONTHS_SHORT[dt.getUTCMonth()]} ${pad2(dt.getUTCDate())}, ${dt.getUTCFullYear()} · ${formatClock12h(dt.getUTCHours(), dt.getUTCMinutes(), false)} ${tag}`;
  }

  if (typeof resolved === 'number') {
    const dt = new Date(epochMs + resolved * 60_000);
    const tag = tzId === 'america_ny' ? 'NY' : tzId === 'europe_london' ? 'LDN' : tzId === 'asia_tokyo' ? 'TYO' : formatUtcOffsetTag(resolved);
    return `${MONTHS_SHORT[dt.getUTCMonth()]} ${pad2(dt.getUTCDate())}, ${dt.getUTCFullYear()} · ${formatClock12h(dt.getUTCHours(), dt.getUTCMinutes(), false)} ${tag}`;
  }

  const dt = new Date(epochMs);
  const tag = formatUtcOffsetTag(-dt.getTimezoneOffset());
  return `${MONTHS_SHORT[dt.getMonth()]} ${pad2(dt.getDate())}, ${dt.getFullYear()} · ${formatClock12h(dt.getHours(), dt.getMinutes(), false)} ${tag}`;
}
