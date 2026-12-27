import { formatCompactSignedMoney } from '@/lib/history/performance-calendar-utils';
import { CARD_PALETTE, drawRoundedRectPath } from './share-card-primitives';
import { classifyCalendarDayTone, formatCalendarDayPct } from './share-trade-card-utils';
import type { MonthCalendarData } from '@/lib/history/performance-calendar-utils';
import type { SharePrivacyMode } from '@/stores/share-state';

/** Matches buildMonthCalendar column ordering (Monday = 0 .. Sunday = 6). */
export const CALENDAR_DAY_HEADERS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;

export function drawGradientSparklinePanel(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number,
  values: readonly number[], stroke: string, label: string, rightLabel: string,
): void {
  drawRoundedRectPath(ctx, x, y, w, h, 8);
  ctx.fillStyle = CARD_PALETTE.panel;
  ctx.fill();
  ctx.strokeStyle = CARD_PALETTE.hairline;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = CARD_PALETTE.inkMuted;
  ctx.font = '600 10px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(label, x + 16, y + 12);

  if (rightLabel) {
    ctx.fillStyle = CARD_PALETTE.inkSecondary;
    ctx.font = '500 10.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(rightLabel, x + w - 16, y + 12);
    ctx.textAlign = 'left';
  }

  if (values.length < 2) {
    ctx.fillStyle = CARD_PALETTE.inkMuted;
    ctx.font = '500 11px Inter, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('No closed trades in this month yet', x + w / 2, y + h * 0.62);
    ctx.textAlign = 'left';
    return;
  }

  let lo = 0;
  let hi = 0;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const span = Math.max(1, hi - lo);
  const px = x + 16;
  const pw = w - 32;
  const py = y + 36;
  const ph = h - 50;
  const toX = (i: number) => px + (i / (values.length - 1)) * pw;
  const toY = (v: number) => py + (1 - (v - lo) / span) * ph;
  const zeroY = toY(0);

  ctx.save();
  ctx.setLineDash([3, 4]);
  ctx.strokeStyle = CARD_PALETTE.hairlineStrong;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(px, zeroY);
  ctx.lineTo(px + pw, zeroY);
  ctx.stroke();
  ctx.restore();

  const fillTop = stroke === CARD_PALETTE.bull
    ? 'rgba(16, 212, 158, 0.14)'
    : stroke === CARD_PALETTE.bear
      ? 'rgba(246, 70, 93, 0.14)'
      : 'rgba(244, 245, 247, 0.06)';
  const grad = ctx.createLinearGradient(0, py, 0, py + ph);
  grad.addColorStop(0, fillTop);
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

  ctx.beginPath();
  values.forEach((v, i) => {
    if (i === 0) ctx.moveTo(toX(i), toY(v));
    else ctx.lineTo(toX(i), toY(v));
  });
  ctx.lineTo(px + pw, zeroY);
  ctx.lineTo(px, zeroY);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.beginPath();
  values.forEach((v, i) => {
    if (i === 0) ctx.moveTo(toX(i), toY(v));
    else ctx.lineTo(toX(i), toY(v));
  });
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 2;
  ctx.stroke();

  const lastX = toX(values.length - 1);
  const lastY = toY(values[values.length - 1]);
  ctx.beginPath();
  ctx.arc(lastX, lastY, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = stroke;
  ctx.fill();
  ctx.strokeStyle = CARD_PALETTE.bgMid;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

export function drawMonthlyCalendarPanel(
  ctx: CanvasRenderingContext2D,
  gx: number, gy: number, gw: number, gh: number,
  calendar: MonthCalendarData,
  accountBalance: number,
  privacyMode: SharePrivacyMode,
  monthLabel: string,
): void {
  drawRoundedRectPath(ctx, gx, gy, gw, gh, 8);
  ctx.fillStyle = CARD_PALETTE.panel;
  ctx.fill();
  ctx.strokeStyle = CARD_PALETTE.hairline;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = CARD_PALETTE.ink;
  ctx.font = '700 13px Inter, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(monthLabel, gx + 20, gy + 24);

  const legendItems: ReadonlyArray<{ label: string; color: string; xOffset: number }> = [
    { label: 'Win', color: CARD_PALETTE.bull, xOffset: 168 },
    { label: 'Loss', color: CARD_PALETTE.bear, xOffset: 112 },
    { label: 'Flat', color: CARD_PALETTE.inkMuted, xOffset: 54 },
  ];
  ctx.font = '500 10px "JetBrains Mono", monospace';
  for (const leg of legendItems) {
    const lx = gx + gw - leg.xOffset;
    ctx.fillStyle = leg.color;
    ctx.fillRect(lx, gy + 20.5, 7, 7);
    ctx.fillStyle = CARD_PALETTE.inkSecondary;
    ctx.fillText(leg.label, lx + 11, gy + 24.5);
  }

  ctx.strokeStyle = CARD_PALETTE.hairline;
  ctx.beginPath();
  ctx.moveTo(gx + 20, gy + 44);
  ctx.lineTo(gx + gw - 20, gy + 44);
  ctx.stroke();

  const pad = 20;
  const colGap = 6;
  const colW = (gw - pad * 2 - colGap * 6) / 7;
  ctx.font = '600 9.5px "JetBrains Mono", monospace';
  ctx.fillStyle = CARD_PALETTE.inkMuted;
  ctx.textAlign = 'center';
  for (let c = 0; c < 7; c += 1) {
    ctx.fillText(CALENDAR_DAY_HEADERS[c], gx + pad + c * (colW + colGap) + colW / 2, gy + 60);
  }

  const weeks = calendar.weeks.slice(0, 6);
  const rowGap = 6;
  const gridTop = gy + 74;
  const rowH = Math.min(66, (gh - 92 - Math.max(0, weeks.length - 1) * rowGap) / Math.max(1, weeks.length));

  weeks.forEach((wk, r) => {
    wk.days.forEach((day, c) => {
      const cx = gx + pad + c * (colW + colGap);
      const cy = gridTop + r * (rowH + rowGap);
      drawRoundedRectPath(ctx, cx, cy, colW, rowH, 5);

      if (!day.inMonth) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.012)';
        ctx.fill();
        return;
      }

      const dayTone = day.tradeCount > 0 ? classifyCalendarDayTone(day.netPnl) : 'neutral';

      if (day.tradeCount === 0) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.026)';
        ctx.fill();
        ctx.strokeStyle = day.isToday ? 'rgba(244, 245, 247, 0.52)' : CARD_PALETTE.hairline;
        ctx.lineWidth = 1;
        ctx.stroke();
      } else if (dayTone === 'neutral') {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
        ctx.fill();
        ctx.strokeStyle = day.isToday ? 'rgba(244, 245, 247, 0.52)' : CARD_PALETTE.hairlineStrong;
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        const alpha = 0.1 + day.intensity * 0.18;
        ctx.fillStyle = dayTone === 'bull'
          ? `rgba(16, 212, 158, ${alpha.toFixed(2)})`
          : `rgba(246, 70, 93, ${alpha.toFixed(2)})`;
        ctx.fill();
        ctx.strokeStyle = day.isToday
          ? 'rgba(244, 245, 247, 0.6)'
          : dayTone === 'bull'
            ? CARD_PALETTE.bullBorder
            : CARD_PALETTE.bearBorder;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      ctx.fillStyle = day.tradeCount > 0 ? CARD_PALETTE.ink : CARD_PALETTE.inkMuted;
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(String(day.dayOfMonth), cx + 8, cy + 7);

      if (day.tradeCount > 0) {
        ctx.fillStyle = CARD_PALETTE.inkSecondary;
        ctx.font = '500 9px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        ctx.fillText(`${day.tradeCount}T`, cx + colW - 7, cy + 7.5);

        const pctText = formatCalendarDayPct(day.netPnl, accountBalance);
        const valText = privacyMode === 'full'
          ? (dayTone === 'neutral' ? '$0' : formatCompactSignedMoney(day.netPnl))
          : pctText ?? `${Math.round(day.winRatePct)}%`;

        ctx.fillStyle = dayTone === 'bull'
          ? CARD_PALETTE.bull
          : dayTone === 'bear'
            ? CARD_PALETTE.bear
            : CARD_PALETTE.inkSecondary;
        ctx.font = '700 11px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(valText.slice(0, 9), cx + 8, cy + rowH - 7);
      }
    });
  });
}
