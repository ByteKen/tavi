import { getAppTheme } from '@/constants/app-themes';
import { useUiPrefsStore } from '@/stores/ui-prefs-state';
import type { DrawingAxisTag } from '@/lib/drawings/drawing-axis-tags-utils';
import type { ISeriesApi } from 'lightweight-charts';

export interface PriceAxisBadgeState {
  price: number;
  priceText: string;
  countdownText: string;
  color: string;
}

const AXIS_FONT_SIZE = 12;
const TICK_LENGTH = 5;
const BORDER_SIZE = 1;
const PAD_H = (AXIS_FONT_SIZE / 12) * TICK_LENGTH;
const TEXT_X = Math.round(BORDER_SIZE + TICK_LENGTH + PAD_H);
const PRICE_ROW_H = 18;
const TIMER_ROW_H = 14;
const BOTTOM_PAD = 3;
const CROSSHAIR_PILL_H = 19;
const DRAWING_PILL_H = 19;
const DRAWING_PILL_GAP = 20;

export function priceBadgeEquals(
  a: PriceAxisBadgeState | null,
  b: PriceAxisBadgeState | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.price === b.price &&
    a.priceText === b.priceText &&
    a.countdownText === b.countdownText &&
    a.color === b.color
  );
}

function drawDrawingAxisTags(
  ctx: CanvasRenderingContext2D,
  mediaWidth: number,
  mediaHeight: number,
  series: ISeriesApi<'Candlestick'>,
  tags: readonly DrawingAxisTag[],
  precision: number,
  liveTop: number,
  liveBottom: number,
): void {
  if (tags.length === 0) return;
  const ordered = [...tags].sort((a, b) => b.priority - a.priority);
  const claimedYs: number[] = [];

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = '600 11.5px "JetBrains Mono", monospace';

  for (const tag of ordered) {
    const rawY = series.priceToCoordinate(tag.price);
    if (rawY === null) continue;
    const y = Number(rawY);
    if (!Number.isFinite(y) || y < -DRAWING_PILL_H || y > mediaHeight + DRAWING_PILL_H) continue;

    const pillTop = Math.round(y - DRAWING_PILL_H / 2);
    const pillBottom = pillTop + DRAWING_PILL_H;
    // Let live price pill keep priority without messy peeking edges behind it
    if (pillBottom > liveTop - 1 && pillTop < liveBottom + 1) continue;
    if (claimedYs.some((cy) => Math.abs(cy - y) < DRAWING_PILL_GAP)) continue;
    claimedYs.push(y);

    const text = tag.price.toFixed(precision);
    const textW = Math.ceil(ctx.measureText(text).width);
    const pillX = 4;
    const pillW = Math.min(mediaWidth - pillX - 1, Math.ceil(textW + (TEXT_X - pillX) + 6));

    ctx.fillStyle = tag.bgColor;
    ctx.beginPath();
    ctx.roundRect(pillX, pillTop, pillW, DRAWING_PILL_H, 4);
    ctx.fill();

    ctx.fillStyle = tag.textColor;
    ctx.fillText(text, TEXT_X, pillTop + DRAWING_PILL_H / 2 + 0.5);
  }
  ctx.restore();
}

/**
 * Draws TradingView-style colored drawing price-axis pills, the live candle price + countdown pill,
 * and the top-priority crosshair price badge on lightweight-charts' right price-axis canvas.
 */
export function renderPriceAxisBadge(
  ctx: CanvasRenderingContext2D,
  mediaWidth: number,
  mediaHeight: number,
  series: ISeriesApi<'Candlestick'>,
  badge: PriceAxisBadgeState | null,
  crosshairY: number | null = null,
  precision = 2,
  drawingTags: readonly DrawingAxisTag[] = [],
): void {
  if (mediaWidth < 24 || mediaHeight < 20) return;

  let liveTop = Infinity;
  let liveBottom = -Infinity;
  let liveRect: { pillTop: number; pillW: number; pillH: number; hasTimer: boolean } | null = null;

  if (badge) {
    const rawY = series.priceToCoordinate(badge.price);
    if (rawY !== null) {
      const y = Number(rawY);
      if (Number.isFinite(y) && y >= -16 && y <= mediaHeight + 16) {
        const hasTimer = badge.countdownText.length > 0;
        ctx.font = '500 12px "JetBrains Mono", monospace';
        const priceW = Math.ceil(ctx.measureText(badge.priceText).width);
        let timerW = 0;
        if (hasTimer) {
          ctx.font = '400 10.5px "JetBrains Mono", monospace';
          timerW = Math.ceil(ctx.measureText(badge.countdownText).width);
        }
        const pillW = Math.min(mediaWidth - 2, Math.ceil(TEXT_X + Math.max(priceW, timerW) + PAD_H + 1));
        const pillH = hasTimer ? PRICE_ROW_H + TIMER_ROW_H + BOTTOM_PAD : PRICE_ROW_H + 3;
        const pillTop = Math.round(y - (hasTimer ? PRICE_ROW_H / 2 + 0.5 : pillH / 2));
        liveTop = pillTop;
        liveBottom = pillTop + pillH;
        liveRect = { pillTop, pillW, pillH, hasTimer };
      }
    }
  }

  // Draw colored drawing price-axis pills underneath live candle & crosshair pills
  drawDrawingAxisTags(ctx, mediaWidth, mediaHeight, series, drawingTags, precision, liveTop, liveBottom);

  if (badge && liveRect) {
    const { pillTop, pillW, pillH, hasTimer } = liveRect;
    const chrome = getAppTheme(useUiPrefsStore.getState().prefs.appTheme).chartChrome;
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = badge.color;
    ctx.strokeStyle = chrome.liveBadgeBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(0, pillTop, pillW, pillH, [0, 4, 4, 0]);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '500 12px "JetBrains Mono", monospace';
    ctx.fillText(badge.priceText, TEXT_X, pillTop + (hasTimer ? PRICE_ROW_H / 2 + 1 : pillH / 2 + 0.5));
    if (hasTimer) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
      ctx.font = '400 10.5px "JetBrains Mono", monospace';
      ctx.fillText(badge.countdownText, TEXT_X, pillTop + PRICE_ROW_H + TIMER_ROW_H / 2 + 0.5);
    }
    ctx.restore();
  }

  // Re-draw crosshair price badge on top whenever it overlaps the live candle pill or drawing pills
  if (crosshairY === null || !Number.isFinite(crosshairY) || crosshairY < 0 || crosshairY > mediaHeight) return;
  const chTop = Math.round(crosshairY - CROSSHAIR_PILL_H / 2);
  const chBottom = chTop + CROSSHAIR_PILL_H;
  const hitsLive = chBottom >= liveTop - 2 && chTop <= liveBottom + 2;
  const hitsDrawing = drawingTags.length > 0 && drawingTags.some((t) => {
    const ty = series.priceToCoordinate(t.price);
    return ty !== null && Math.abs(Number(ty) - crosshairY) <= CROSSHAIR_PILL_H;
  });
  if (!hitsLive && !hitsDrawing) return;

  const rawPrice = series.coordinateToPrice(crosshairY);
  if (rawPrice === null || !Number.isFinite(Number(rawPrice))) return;
  const text = Number(rawPrice).toFixed(precision);

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = '500 12px "JetBrains Mono", monospace';
  const textW = Math.ceil(ctx.measureText(text).width);
  const pillW = Math.min(mediaWidth - 1, Math.ceil(TEXT_X + textW + PAD_H + 2));

  const chrome = getAppTheme(useUiPrefsStore.getState().prefs.appTheme).chartChrome;
  ctx.fillStyle = chrome.crosshairLabelBg;
  ctx.strokeStyle = chrome.isLight ? 'rgba(255, 255, 255, 0.35)' : 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(0, chTop, pillW, CROSSHAIR_PILL_H, [0, 4, 4, 0]);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = chrome.crosshairLabelText;
  ctx.fillText(text, TEXT_X, chTop + CROSSHAIR_PILL_H / 2 + 0.5);
  ctx.restore();
}
