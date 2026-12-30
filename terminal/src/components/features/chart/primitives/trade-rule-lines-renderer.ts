import { formatPrice } from '@/lib/risk/risk-utils';
import { isLivePaperModeActive } from '@/stores/paper-trading-state';
import { useReplayStore } from '@/stores/replay-state';
import { useTradeRulesStore } from '@/stores/trade-rules-state';
import type { PositionBadgeInput } from '@/lib/drawings/position-line-badge-utils';
import type { SymbolSpec } from '@/lib/market/market.types';

interface RuleGuideLine {
  price: number;
  label: string;
  color: string;
  bg: string;
}

/**
 * Draws crisp dashed chart guide lines & compact tags for trader-armed Auto-BE / TP1 / TP2 rules
 * on open Live MT5 positions (zero overhead when no rules are armed).
 */
export function renderArmedTradeRuleLines(
  ctx: CanvasRenderingContext2D,
  positions: readonly PositionBadgeInput[],
  canvasWidth: number,
  canvasHeight: number,
  spec: SymbolSpec,
  priceToY: (price: number) => number | null,
): void {
  if (isLivePaperModeActive() || useReplayStore.getState().status === 'active') return;
  const rulesByTicket = useTradeRulesStore.getState().rulesByTicket;
  if (Object.keys(rulesByTicket).length === 0) return;

  const guides: RuleGuideLine[] = [];
  for (const pos of positions) {
    const rule = rulesByTicket[pos.id];
    if (!rule) continue;
    if (rule.autoBeTrigger > 0 && !rule.autoBeFired) {
      guides.push({
        price: rule.autoBeTrigger,
        label: `BE TRIG · ${formatPrice(rule.autoBeTrigger, spec.precision)}`,
        color: '#e2c48c',
        bg: 'rgba(30, 26, 18, 0.92)',
      });
    }
    if (rule.tp1Price > 0 && rule.tp1ClosePct > 0 && !rule.tp1Fired) {
      guides.push({
        price: rule.tp1Price,
        label: `TP1 ${Math.round(rule.tp1ClosePct)}%${rule.tp1MoveBe ? ' +BE' : ''}`,
        color: '#34d399',
        bg: 'rgba(13, 31, 26, 0.92)',
      });
    }
    if (rule.tp2Price > 0 && rule.tp2ClosePct > 0 && !rule.tp2Fired) {
      guides.push({
        price: rule.tp2Price,
        label: `TP2 ${Math.round(rule.tp2ClosePct)}%`,
        color: '#2dd4bf',
        bg: 'rgba(13, 30, 32, 0.92)',
      });
    }
  }
  if (guides.length === 0) return;

  ctx.save();
  ctx.font = '600 9.5px "JetBrains Mono", monospace';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  for (const g of guides) {
    const rawY = priceToY(g.price);
    if (rawY === null || !Number.isFinite(rawY) || rawY < 10 || rawY > canvasHeight - 10) continue;
    const y = Math.round(rawY) + 0.5;

    ctx.strokeStyle = g.color;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvasWidth, y);
    ctx.stroke();
    ctx.setLineDash([]);

    const tw = Math.ceil(ctx.measureText(g.label).width);
    const padX = 6;
    const tagW = tw + padX * 2;
    const tagH = 17;
    const tagX = 12;
    const tagTop = Math.round(y - tagH / 2);

    ctx.globalAlpha = 0.95;
    ctx.fillStyle = g.bg;
    ctx.beginPath();
    ctx.roundRect(tagX, tagTop, tagW, tagH, 4);
    ctx.fill();
    ctx.strokeStyle = g.color;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.roundRect(tagX + 0.5, tagTop + 0.5, tagW - 1, tagH - 1, 4);
    ctx.stroke();
    ctx.fillStyle = g.color;
    ctx.fillText(g.label, tagX + padX, y + 0.5);
  }
  ctx.restore();
}
