import {
  CARD_PALETTE,
  createHiDpiCanvas,
  drawStudioBackdrop,
  SHARE_CARD_H,
  SHARE_CARD_W,
  TAVI_SHARE_DISPLAY_URL,
} from './share-card-primitives';
import { drawTradePosterArt } from './share-trade-backdrop-art';
import { computeTradeCardMetrics, selectRelevantChartSliceBars } from './share-trade-card-utils';
import type { Bar } from '@/lib/market/market.types';
import type { ChartTimezoneId } from '@/stores/chart-appearance-state';
import type { SharePrivacyMode } from '@/stores/share-state';
import type { ShareTradeItem, TradeCardHeroMetric } from './share-trade-card-utils';

export interface TradeEntryCardOptions {
  item: ShareTradeItem;
  metric: TradeCardHeroMetric;
  privacyMode: SharePrivacyMode;
  accountBalance: number;
  serverName?: string;
  traderName?: string;
  bars?: readonly Bar[];
  timeframeLabel?: string;
  timezone?: ChartTimezoneId;
  brokerOffsetSec?: number | null;
  nowMs?: number;
  logoImg: HTMLImageElement | null;
}

/** Paints Tavi's clean, borderless 1200x675 studio Trade Card directly onto a target canvas. */
export function paintTradeEntryCard(
  canvas: HTMLCanvasElement,
  opts: TradeEntryCardOptions,
): boolean {
  const {
    item, metric, privacyMode, accountBalance, serverName, traderName,
    bars, timezone, brokerOffsetSec, nowMs, logoImg,
  } = opts;
  if (canvas.width !== SHARE_CARD_W) canvas.width = SHARE_CARD_W;
  if (canvas.height !== SHARE_CARD_H) canvas.height = SHARE_CARD_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const w = SHARE_CARD_W;
  const h = SHARE_CARD_H;
  const metrics = computeTradeCardMetrics(
    item, metric, privacyMode, accountBalance, timezone, brokerOffsetSec, nowMs,
  );
  const heroColor = metrics.tone === 'bull'
    ? CARD_PALETTE.bull
    : metrics.tone === 'bear'
      ? CARD_PALETTE.bear
      : CARD_PALETTE.ink;

  drawStudioBackdrop(ctx, w, h, 'poster');

  const relevantBars = selectRelevantChartSliceBars(bars, item);
  drawTradePosterArt(ctx, w, h, metrics.tone, relevantBars, logoImg);

  const leftX = 76;

  // 1. Clean Top-Left Brand Lockup (unboxed, spacious)
  const brandY = 62;
  let bx = leftX;
  if (logoImg && logoImg.naturalWidth > 0) {
    ctx.drawImage(logoImg, bx, brandY, 38, 38);
    bx += 50;
  }
  const cleanServer = serverName?.trim().slice(0, 26) ?? '';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = CARD_PALETTE.ink;
  ctx.font = '800 24px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText('TAVI', bx, brandY + 19);

  if (cleanServer) {
    const sepX = bx + ctx.measureText('TAVI').width + 16;
    ctx.fillStyle = CARD_PALETTE.hairlineStrong;
    ctx.fillRect(sepX, brandY + 9, 1.25, 20);
    ctx.fillStyle = CARD_PALETTE.inkSecondary;
    ctx.font = '500 13.5px "JetBrains Mono", monospace';
    ctx.fillText(cleanServer, sepX + 16, brandY + 19.5);
  }

  // 2. Clean Spec Strip: Long | 0.50 Lots (or Open/Closed) | XAUUSD
  const specY = 166;
  let sx = leftX;
  const sideLabel = item.side === 'LONG' ? 'Long' : 'Short';
  ctx.fillStyle = item.side === 'LONG' ? CARD_PALETTE.bull : CARD_PALETTE.bear;
  ctx.font = '700 24px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText(sideLabel, sx, specY);
  sx += ctx.measureText(sideLabel).width + 20;

  ctx.fillStyle = CARD_PALETTE.hairlineStrong;
  ctx.fillRect(sx, specY - 11, 1.5, 22);
  sx += 22;

  const midSpec = privacyMode === 'full'
    ? `${item.lots.toFixed(2)} Lots`
    : item.kind === 'OPEN'
      ? 'Open'
      : 'Closed';
  ctx.fillStyle = CARD_PALETTE.inkSecondary;
  ctx.font = '500 22px "JetBrains Mono", monospace';
  ctx.fillText(midSpec, sx, specY);
  sx += ctx.measureText(midSpec).width + 20;

  ctx.fillStyle = CARD_PALETTE.hairlineStrong;
  ctx.fillRect(sx, specY - 11, 1.5, 22);
  sx += 22;

  ctx.fillStyle = CARD_PALETTE.ink;
  ctx.font = '700 24px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText(item.symbol, sx, specY);

  // 3. Monumental Crisp Hero Return (unboxed, generous negative space, zero shadowBlur)
  const spacedHero = metrics.heroValue.startsWith('+') || metrics.heroValue.startsWith('-')
    ? (metrics.heroValue.includes('$')
      ? metrics.heroValue
      : `${metrics.heroValue[0]} ${metrics.heroValue.slice(1)}`)
    : metrics.heroValue;
  const heroSize = spacedHero.length > 10 ? 72 : spacedHero.length > 8 ? 82 : 94;
  ctx.fillStyle = heroColor;
  ctx.font = `700 ${heroSize}px "JetBrains Mono", monospace`;
  ctx.textBaseline = 'top';
  ctx.fillText(spacedHero, leftX - 4, 214);

  // 4. Two Ultra-Clean Unboxed Price Rows (zero borders, zero table lines)
  const priceRows: ReadonlyArray<{ label: string; value: string }> = [
    { label: 'Entry Price', value: metrics.entryFormatted },
    { label: metrics.lastOrExitLabel, value: metrics.lastOrExitFormatted },
  ];
  let py = 382;
  for (const row of priceRows) {
    ctx.textBaseline = 'middle';
    ctx.fillStyle = CARD_PALETTE.inkSecondary;
    ctx.font = '500 24px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(row.label, leftX, py);

    ctx.fillStyle = CARD_PALETTE.ink;
    ctx.font = '600 28px "JetBrains Mono", monospace';
    ctx.fillText(row.value, leftX + 204, py);
    py += 54;
  }

  // 5. Bottom-Left App Link (ALWAYS visible — zero QR, zero Position Ref, zero Local Ledger)
  const footerY = h - 98;
  ctx.textBaseline = 'top';
  ctx.fillStyle = CARD_PALETTE.inkMuted;
  ctx.font = '500 13.5px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText('Get the Tavi Desktop App', leftX, footerY);

  ctx.fillStyle = CARD_PALETTE.ink;
  ctx.font = '600 17px "JetBrains Mono", monospace';
  ctx.fillText(TAVI_SHARE_DISPLAY_URL, leftX, footerY + 24);

  // 6. Bottom-Right Handle & Timestamp
  const rightX = w - 76;
  const cleanTrader = traderName?.trim().slice(0, 28) ?? '';
  const handle = cleanTrader ? (cleanTrader.startsWith('@') ? cleanTrader : `@${cleanTrader}`) : '';

  if (handle) {
    ctx.font = '700 24px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
    const hw = ctx.measureText(handle).width;
    if (logoImg && logoImg.naturalWidth > 0) {
      ctx.drawImage(logoImg, rightX - hw - 36, footerY - 2, 26, 26);
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = CARD_PALETTE.ink;
    ctx.fillText(handle, rightX, footerY - 2);
  }

  ctx.textAlign = 'right';
  ctx.fillStyle = CARD_PALETTE.inkMuted;
  ctx.font = '500 13.5px "JetBrains Mono", monospace';
  ctx.fillText(metrics.timestampLabel, rightX, handle ? footerY + 34 : footerY + 24);
  ctx.textAlign = 'left';

  return true;
}

/** Renders a Trade Card offscreen and returns a PNG data URL. */
export function renderTradeEntryCardPng(opts: TradeEntryCardOptions): string | null {
  const created = createHiDpiCanvas(SHARE_CARD_W, SHARE_CARD_H);
  if (!created) return null;
  return paintTradeEntryCard(created.canvas, opts) ? created.canvas.toDataURL('image/png') : null;
}
