import type { Bar } from '@/lib/market/market.types';
import type { CardAccentTone } from './share-card-primitives';

/**
 * Draws a borderless, ambient studio graphic on the right side of the Trade Card:
 * subtle concentric rings, a faint Tavi emblem silhouette, and an organic price-candle wave.
 * Zero borders, zero boxes, zero clipart.
 */
export function drawTradePosterArt(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  tone: CardAccentTone,
  bars: readonly Bar[],
  logoImg: HTMLImageElement | null,
): void {
  const cx = w * 0.84;
  const cy = h * 0.44;

  ctx.save();

  // Concentric diffused studio arcs (clean monochrome light rings)
  const rings: ReadonlyArray<{ r: number; fill?: string; stroke?: string }> = [
    { r: 420, fill: 'rgba(255, 255, 255, 0.018)' },
    { r: 325, fill: 'rgba(255, 255, 255, 0.022)', stroke: 'rgba(255, 255, 255, 0.045)' },
    { r: 220, fill: 'rgba(255, 255, 255, 0.026)', stroke: 'rgba(255, 255, 255, 0.05)' },
  ];
  for (const ring of rings) {
    ctx.beginPath();
    ctx.arc(cx, cy, ring.r, 0, Math.PI * 2);
    if (ring.fill) {
      ctx.fillStyle = ring.fill;
      ctx.fill();
    }
    if (ring.stroke) {
      ctx.strokeStyle = ring.stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  // Subtle ambient Tavi emblem etched cleanly into the right-side light field
  if (logoImg && logoImg.naturalWidth > 0) {
    ctx.save();
    ctx.globalAlpha = 0.065;
    const emblemSize = 264;
    ctx.drawImage(logoImg, cx - emblemSize / 2, cy - emblemSize / 2, emblemSize, emblemSize);
    ctx.restore();
  }

  // Whisper-subtle borderless candle wave along the right silhouette
  const startX = w * 0.62;
  const endX = w * 0.96;
  const bandTop = h * 0.2;
  const bandBot = h * 0.72;
  const tintRgb = tone === 'bull'
    ? '16, 212, 158'
    : tone === 'bear'
      ? '246, 70, 93'
      : '244, 245, 247';

  if (bars.length >= 8) {
    const sample = bars.slice(-22);
    let lo = Infinity;
    let hi = -Infinity;
    for (const b of sample) {
      if (b.low < lo) lo = b.low;
      if (b.high > hi) hi = b.high;
    }
    const span = Math.max(1e-6, hi - lo);
    const toY = (p: number) => bandTop + ((hi - p) / span) * (bandBot - bandTop);
    const step = (endX - startX) / sample.length;
    const bodyW = Math.max(4, Math.min(8, Math.floor(step * 0.48)));

    for (let i = 0; i < sample.length; i += 1) {
      const b = sample[i];
      const bx = Math.round(startX + i * step + step / 2) + 0.5;
      // Fade gently in from left and out at far right
      const edgeFade = Math.sin(((i + 0.5) / sample.length) * Math.PI);
      const alpha = 0.05 + edgeFade * 0.14;
      const hy = toY(b.high);
      const ly = toY(b.low);
      const oy = toY(b.open);
      const cyBar = toY(b.close);

      ctx.strokeStyle = `rgba(${tintRgb}, ${(alpha * 0.75).toFixed(3)})`;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(bx, hy);
      ctx.lineTo(bx, ly);
      ctx.stroke();

      ctx.fillStyle = `rgba(${tintRgb}, ${alpha.toFixed(3)})`;
      ctx.fillRect(Math.round(bx - bodyW / 2), Math.min(oy, cyBar), bodyW, Math.max(2, Math.abs(cyBar - oy)));
    }
  } else {
    // Minimalist directional curve sweep when no cached bars are loaded
    const rising = tone !== 'bear';
    ctx.beginPath();
    ctx.moveTo(startX, rising ? bandBot - 40 : bandTop + 40);
    ctx.bezierCurveTo(
      startX + 120, rising ? bandBot - 75 : bandTop + 80,
      endX - 160, rising ? bandTop + 120 : bandBot - 110,
      endX, rising ? bandTop + 26 : bandBot - 26,
    );
    const lineGrad = ctx.createLinearGradient(startX, 0, endX, 0);
    lineGrad.addColorStop(0, `rgba(${tintRgb}, 0)`);
    lineGrad.addColorStop(0.55, `rgba(${tintRgb}, 0.22)`);
    lineGrad.addColorStop(1, `rgba(${tintRgb}, 0.04)`);
    ctx.strokeStyle = lineGrad;
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }

  ctx.restore();
}
