import { formatMoney, formatSignedMoney, formatSignedPct } from '@/lib/risk/risk-utils';
import {
  drawGradientSparklinePanel,
  drawMonthlyCalendarPanel,
} from './share-calendar-grid-renderer';
import {
  CARD_PALETTE,
  createHiDpiCanvas,
  drawRoundedRectPath,
  drawStatementHeader,
  drawStudioBackdrop,
  SHARE_CARD_H,
  SHARE_CARD_W,
  TAVI_SHARE_DISPLAY_URL,
} from './share-card-primitives';
import { classifyCalendarDayTone } from './share-trade-card-utils';
import type { EquityCurvePoint, MonthCalendarData } from '@/lib/history/performance-calendar-utils';
import type { SharePrivacyMode } from '@/stores/share-state';

const FULL_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export interface MonthlyPerformanceCardOptions {
  calendar: MonthCalendarData;
  equityCurve: readonly EquityCurvePoint[];
  accountBalance: number;
  privacyMode: SharePrivacyMode;
  symbolFilter: string;
  serverName?: string;
  traderName?: string;
  logoImg: HTMLImageElement | null;
}

function drawMatrixCell(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, h: number,
  label: string, value: string, sub: string, valueColor: string = CARD_PALETTE.ink,
): void {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = CARD_PALETTE.inkMuted;
  ctx.font = '600 9.5px "JetBrains Mono", monospace';
  ctx.fillText(label.toUpperCase(), x + 16, y + 12);

  ctx.fillStyle = valueColor;
  ctx.font = '700 20px "JetBrains Mono", monospace';
  ctx.fillText(value, x + 16, y + 30);

  ctx.fillStyle = CARD_PALETTE.inkSecondary;
  ctx.font = '500 10.5px "JetBrains Mono", monospace';
  ctx.fillText(sub, x + 16, y + h - 22);
}

/** Paints Tavi's 1200x675 Monthly Performance card onto a target canvas. */
export function paintCalendarPerformanceCard(
  canvas: HTMLCanvasElement,
  opts: MonthlyPerformanceCardOptions,
): boolean {
  const { calendar, equityCurve, accountBalance, privacyMode, symbolFilter, serverName, traderName, logoImg } = opts;
  if (canvas.width !== SHARE_CARD_W) canvas.width = SHARE_CARD_W;
  if (canvas.height !== SHARE_CARD_H) canvas.height = SHARE_CARD_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const w = SHARE_CARD_W;
  const h = SHARE_CARD_H;
  const s = calendar.monthSummary;
  const tone = classifyCalendarDayTone(s.netPnl);
  const heroColor = tone === 'bull' ? CARD_PALETTE.bull : tone === 'bear' ? CARD_PALETTE.bear : CARD_PALETTE.ink;
  const monthLabel = `${FULL_MONTHS[calendar.monthIndex]} ${calendar.year}`;
  const headerPill = symbolFilter === 'ALL' ? monthLabel.toUpperCase() : `${symbolFilter} · ${monthLabel.toUpperCase()}`;
  const cleanTrader = traderName?.trim().slice(0, 28) ?? '';
  const handleText = cleanTrader ? (cleanTrader.startsWith('@') ? cleanTrader : `@${cleanTrader}`) : '';
  const cleanServer = serverName?.trim().slice(0, 28) ?? '';

  drawStudioBackdrop(ctx, w, h, 'statement');
  drawStatementHeader(ctx, w, 'Monthly Performance', headerPill, logoImg);

  const lx = 48;
  const lw = 472;
  const heroY = 86;
  const heroH = 152;
  drawRoundedRectPath(ctx, lx, heroY, lw, heroH, 8);
  ctx.fillStyle = CARD_PALETTE.panel;
  ctx.fill();
  ctx.strokeStyle = CARD_PALETTE.hairline;
  ctx.lineWidth = 1;
  ctx.stroke();

  const retPct = accountBalance > 0 ? (s.netPnl / accountBalance) * 100 : null;
  const heroValue = privacyMode === 'full'
    ? (tone === 'neutral' ? '$0.00' : formatSignedMoney(s.netPnl))
    : retPct !== null
      ? (tone === 'neutral' ? '0.00%' : formatSignedPct(retPct))
      : `${s.winRatePct.toFixed(1)}% WR`;

  ctx.fillStyle = CARD_PALETTE.inkMuted;
  ctx.font = '600 10px "JetBrains Mono", monospace';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(privacyMode === 'full' ? 'NET MONTHLY P&L' : 'MONTHLY RETURN', lx + 20, heroY + 16);

  const badgeText = privacyMode === 'full' && retPct !== null
    ? formatSignedPct(retPct)
    : `${s.totalTrades} ${s.totalTrades === 1 ? 'DEAL' : 'DEALS'}`;
  ctx.font = '600 10.5px "JetBrains Mono", monospace';
  const bw = ctx.measureText(badgeText).width + 16;
  drawRoundedRectPath(ctx, lx + lw - 20 - bw, heroY + 13, bw, 21, 5);
  ctx.fillStyle = CARD_PALETTE.panelElevated;
  ctx.fill();
  ctx.strokeStyle = CARD_PALETTE.hairlineStrong;
  ctx.stroke();
  ctx.fillStyle = heroColor;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, lx + lw - 20 - 8, heroY + 24);
  ctx.textAlign = 'left';

  ctx.fillStyle = heroColor;
  ctx.font = '700 50px "JetBrains Mono", monospace';
  ctx.textBaseline = 'top';
  ctx.fillText(heroValue, lx + 18, heroY + 40);

  const grossTot = s.grossProfit + s.grossLoss;
  const winShare = grossTot > 0 ? Math.min(1, Math.max(0, s.grossProfit / grossTot)) : 0.5;
  const barX = lx + 20;
  const barY = heroY + 112;
  const barW = lw - 40;
  ctx.fillStyle = grossTot > 0 ? 'rgba(246, 70, 93, 0.52)' : CARD_PALETTE.hairlineStrong;
  ctx.fillRect(barX, barY, barW, 4);
  if (grossTot > 0 && winShare > 0) {
    ctx.fillStyle = CARD_PALETTE.bull;
    ctx.fillRect(barX, barY, Math.max(3, barW * winShare), 4);
  }

  ctx.font = '500 10.5px "JetBrains Mono", monospace';
  ctx.textBaseline = 'top';
  if (privacyMode === 'full') {
    ctx.fillStyle = CARD_PALETTE.bull;
    ctx.fillText(`+${formatMoney(s.grossProfit)}`, barX, barY + 10);
    ctx.fillStyle = CARD_PALETTE.bear;
    ctx.textAlign = 'right';
    ctx.fillText(`-${formatMoney(s.grossLoss)}`, barX + barW, barY + 10);
    ctx.textAlign = 'left';
  } else {
    ctx.fillStyle = CARD_PALETTE.bull;
    ctx.fillText(`${s.wins} Wins`, barX, barY + 10);
    ctx.fillStyle = CARD_PALETTE.bear;
    ctx.textAlign = 'right';
    ctx.fillText(`${s.losses} Losses`, barX + barW, barY + 10);
    ctx.textAlign = 'left';
  }

  // Unified 2x2 Metrics Matrix
  const matY = heroY + heroH + 12;
  const matH = 166;
  const halfW = lw / 2;
  const halfH = matH / 2;
  drawRoundedRectPath(ctx, lx, matY, lw, matH, 8);
  ctx.fillStyle = CARD_PALETTE.panel;
  ctx.fill();
  ctx.strokeStyle = CARD_PALETTE.hairline;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(lx + halfW, matY);
  ctx.lineTo(lx + halfW, matY + matH);
  ctx.moveTo(lx, matY + halfH);
  ctx.lineTo(lx + lw, matY + halfH);
  ctx.stroke();

  const pfLabel = s.profitFactor === null ? '∞' : s.profitFactor.toFixed(2);
  const greenDayPct = s.tradingDays > 0 ? Math.round((s.winDays / s.tradingDays) * 100) : 0;

  drawMatrixCell(
    ctx, lx, matY, halfH,
    'Win Rate', `${s.winRatePct.toFixed(1)}%`,
    `${s.wins}W · ${s.losses}L${s.breakeven > 0 ? ` · ${s.breakeven}BE` : ''}`,
    s.winRatePct >= 50 && s.totalTrades > 0 ? CARD_PALETTE.bull : CARD_PALETTE.ink,
  );
  drawMatrixCell(
    ctx, lx + halfW, matY, halfH,
    'Profit Factor', pfLabel,
    s.avgLoss > 0 ? `Payoff ${(s.avgWin / s.avgLoss).toFixed(2)}x` : `${s.totalTrades} closed deals`,
    s.profitFactor !== null && s.profitFactor >= 1.5 ? CARD_PALETTE.bull : CARD_PALETTE.ink,
  );
  drawMatrixCell(
    ctx, lx, matY + halfH, halfH,
    'Green Days', `${s.winDays} / ${s.tradingDays}`,
    `${greenDayPct}% profitable sessions`,
    greenDayPct >= 50 && s.tradingDays > 0 ? CARD_PALETTE.bull : CARD_PALETTE.ink,
  );
  drawMatrixCell(
    ctx, lx + halfW, matY + halfH, halfH,
    'Streaks', `+${s.maxWinStreak}W / -${s.maxLossStreak}L`,
    `${s.tradingDays} active days`,
    CARD_PALETTE.ink,
  );

  const spY = matY + matH + 12;
  const spH = h - 72 - spY;
  const dealCountLabel = s.totalTrades > 0 ? `${s.totalTrades} ${s.totalTrades === 1 ? 'deal' : 'deals'}` : '';
  drawGradientSparklinePanel(ctx, lx, spY, lw, spH, equityCurve.map((p) => p.cumPnl), heroColor, 'CUMULATIVE EQUITY CURVE', dealCountLabel);
  drawMonthlyCalendarPanel(ctx, 536, 86, 616, h - 72 - 86, calendar, accountBalance, privacyMode, monthLabel);

  // Clean unboxed footer: ALWAYS shows app link on left, @handle on right (zero QR, zero Local Ledger)
  const footY = h - 36;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = CARD_PALETTE.ink;
  ctx.font = '600 12.5px "JetBrains Mono", monospace';
  ctx.fillText(TAVI_SHARE_DISPLAY_URL, lx, footY);

  if (cleanServer) {
    const linkW = ctx.measureText(TAVI_SHARE_DISPLAY_URL).width;
    ctx.fillStyle = CARD_PALETTE.inkMuted;
    ctx.font = '500 11.5px "JetBrains Mono", monospace';
    ctx.fillText(`  ·  ${cleanServer}`, lx + linkW, footY);
  }

  if (handleText) {
    ctx.textAlign = 'right';
    ctx.fillStyle = CARD_PALETTE.ink;
    ctx.font = '600 13.5px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(handleText, w - 48, footY);
  }
  ctx.textAlign = 'left';

  return true;
}

/** Renders Tavi's Monthly Performance card offscreen and encodes as a PNG data URL. */
export function renderCalendarPerformanceCardPng(opts: MonthlyPerformanceCardOptions): string | null {
  const created = createHiDpiCanvas(SHARE_CARD_W, SHARE_CARD_H);
  if (!created) return null;
  return paintCalendarPerformanceCard(created.canvas, opts) ? created.canvas.toDataURL('image/png') : null;
}
