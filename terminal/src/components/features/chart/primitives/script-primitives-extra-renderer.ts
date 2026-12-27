import { resolveScriptX } from './script-objects-renderer';
import type { IChartApi, ISeriesApi, SeriesType } from 'lightweight-charts';
import type { Bar } from '@/lib/market/market.types';
import type { HlineStyleKind, ScriptEvalResult, ScriptLineOutput } from '@/lib/script/script.types';
import type { BarCoordAnchor } from './script-objects-renderer';

function applyDash(ctx: CanvasRenderingContext2D, style: HlineStyleKind): void {
  if (style === 'dashed') ctx.setLineDash([5, 3]);
  else if (style === 'dotted') ctx.setLineDash([2, 2]);
  else ctx.setLineDash([]);
}

function resolveLineEndpoints(
  ln: ScriptLineOutput, w: number, bars: readonly Bar[], chart: IChartApi,
  series: ISeriesApi<SeriesType>, anchor: BarCoordAnchor | null,
): { x1: number; y1: number; x2: number; y2: number } | null {
  const rx1 = resolveScriptX(ln.x1, ln.xloc, bars, chart, anchor);
  const rx2 = resolveScriptX(ln.x2, ln.xloc, bars, chart, anchor);
  const ry1 = series.priceToCoordinate(ln.y1);
  const ry2 = series.priceToCoordinate(ln.y2);
  if (rx1 === null || rx2 === null || ry1 === null || ry2 === null) return null;
  let x1 = rx1, y1 = Number(ry1), x2 = rx2, y2 = Number(ry2);
  if (x2 < x1) { [x1, x2] = [x2, x1]; [y1, y2] = [y2, y1]; }
  const dx = x2 - x1;
  const slope = Math.abs(dx) > 1e-4 ? (y2 - y1) / dx : 0;
  if ((ln.extend === 'left' || ln.extend === 'both') && Math.abs(dx) > 1e-4) { y1 += (0 - x1) * slope; x1 = 0; }
  if ((ln.extend === 'right' || ln.extend === 'both') && Math.abs(dx) > 1e-4) { y2 += (w - x2) * slope; x2 = w; }
  return { x1, y1, x2, y2 };
}

/** Draws Pine `linefill.new(line1, line2, color)` shaded regions between two script lines. */
export function drawScriptLinefills(
  ctx: CanvasRenderingContext2D, w: number, h: number,
  bars: readonly Bar[], results: readonly ScriptEvalResult[],
  chart: IChartApi, series: ISeriesApi<SeriesType>, anchor: BarCoordAnchor | null,
): void {
  for (const res of results) {
    const fills = res.linefills;
    const lines = res.lines;
    if (!fills || fills.length === 0 || !lines || lines.length === 0) continue;
    const byId = new Map(lines.map((l) => [l.id, l]));
    for (const lf of fills) {
      if (!lf.color) continue;
      const l1 = byId.get(lf.line1Id);
      const l2 = byId.get(lf.line2Id);
      if (!l1 || !l2) continue;
      const p1 = resolveLineEndpoints(l1, w, bars, chart, series, anchor);
      const p2 = resolveLineEndpoints(l2, w, bars, chart, series, anchor);
      if (!p1 || !p2) continue;
      const minX = Math.min(p1.x1, p1.x2, p2.x1, p2.x2);
      const maxX = Math.max(p1.x1, p1.x2, p2.x1, p2.x2);
      const minY = Math.min(p1.y1, p1.y2, p2.y1, p2.y2);
      const maxY = Math.max(p1.y1, p1.y2, p2.y1, p2.y2);
      if (maxX < -2 || minX > w + 2 || maxY < -2 || minY > h + 2) continue;
      ctx.save();
      ctx.fillStyle = lf.color;
      ctx.beginPath();
      ctx.moveTo(p1.x1, p1.y1);
      ctx.lineTo(p1.x2, p1.y2);
      ctx.lineTo(p2.x2, p2.y2);
      ctx.lineTo(p2.x1, p2.y1);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }
}

/** Draws Pine `polyline.new(points, curved, closed, ...)` polygons and smooth paths. */
export function drawScriptPolylines(
  ctx: CanvasRenderingContext2D, w: number, h: number,
  bars: readonly Bar[], results: readonly ScriptEvalResult[],
  chart: IChartApi, series: ISeriesApi<SeriesType>, anchor: BarCoordAnchor | null,
): void {
  for (const res of results) {
    const polys = res.polylines;
    if (!polys || polys.length === 0) continue;
    for (const pl of polys) {
      if (pl.points.length < 2) continue;
      const coords: Array<{ x: number; y: number }> = [];
      for (const pt of pl.points) {
        const rawX = pl.xloc === 'bar_time' ? (pt.time ?? pt.index) : (pt.index ?? pt.time);
        if (rawX === null) continue;
        const x = resolveScriptX(rawX, pl.xloc, bars, chart, anchor);
        const y = series.priceToCoordinate(pt.price);
        if (x !== null && y !== null) coords.push({ x, y: Number(y) });
      }
      if (coords.length < 2) continue;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const c of coords) {
        if (c.x < minX) minX = c.x; if (c.x > maxX) maxX = c.x;
        if (c.y < minY) minY = c.y; if (c.y > maxY) maxY = c.y;
      }
      if (maxX < -4 || minX > w + 4 || maxY < -4 || minY > h + 4) continue;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(coords[0].x, coords[0].y);
      if (pl.curved && coords.length >= 3) {
        for (let i = 1; i < coords.length - 1; i += 1) {
          const midX = (coords[i].x + coords[i + 1].x) / 2;
          const midY = (coords[i].y + coords[i + 1].y) / 2;
          ctx.quadraticCurveTo(coords[i].x, coords[i].y, midX, midY);
        }
        const last = coords[coords.length - 1];
        ctx.lineTo(last.x, last.y);
      } else {
        for (let i = 1; i < coords.length; i += 1) ctx.lineTo(coords[i].x, coords[i].y);
      }
      if (pl.closed) ctx.closePath();
      if (pl.fillColor) { ctx.fillStyle = pl.fillColor; ctx.fill(); }
      if (pl.lineColor && pl.lineWidth > 0) {
        ctx.strokeStyle = pl.lineColor;
        ctx.lineWidth = pl.lineWidth;
        applyDash(ctx, pl.lineStyle);
        ctx.stroke();
      }
      ctx.restore();
    }
  }
}

/** Draws Pine `plotcandle(...)` and `plotbar(...)` custom OHLC series strictly culled to visible bounds. */
export function drawScriptPlotCandles(
  ctx: CanvasRenderingContext2D, w: number, _h: number,
  results: readonly ScriptEvalResult[], series: ISeriesApi<SeriesType>,
  anchor: BarCoordAnchor, i0: number, i1: number,
): void {
  const spacing = anchor.spacing;
  const bodyW = Math.max(1, Math.min(24, Math.floor(spacing * 0.7)));
  const halfW = bodyW / 2;
  const tickW = Math.max(2, Math.floor(spacing * 0.36));

  for (const res of results) {
    const groups = res.plotCandles;
    if (!groups || groups.length === 0) continue;
    for (const grp of groups) {
      const start = Math.max(0, i0);
      const end = Math.min(grp.points.length - 1, i1);
      for (let i = start; i <= end; i += 1) {
        const pt = grp.points[i];
        if (!pt || pt.open === null || pt.high === null || pt.low === null || pt.close === null || !pt.color) continue;
        const x = anchor.x + (i - anchor.idx) * spacing;
        if (x < -spacing || x > w + spacing) continue;
        const yo = series.priceToCoordinate(pt.open), yh = series.priceToCoordinate(pt.high);
        const yl = series.priceToCoordinate(pt.low), yc = series.priceToCoordinate(pt.close);
        if (yo === null || yh === null || yl === null || yc === null) continue;
        const pxX = Math.round(x) + 0.5;

        ctx.save();
        if (grp.isBar) {
          ctx.strokeStyle = pt.color;
          ctx.lineWidth = Math.max(1, Math.min(2, Math.floor(spacing * 0.16)));
          ctx.beginPath();
          ctx.moveTo(pxX, Number(yh)); ctx.lineTo(pxX, Number(yl));
          ctx.moveTo(pxX - tickW, Number(yo)); ctx.lineTo(pxX, Number(yo));
          ctx.moveTo(pxX, Number(yc)); ctx.lineTo(pxX + tickW, Number(yc));
          ctx.stroke();
        } else {
          ctx.strokeStyle = pt.wickColor ?? pt.color;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(pxX, Number(yh)); ctx.lineTo(pxX, Number(yl));
          ctx.stroke();
          const top = Math.min(Number(yo), Number(yc));
          const bot = Math.max(Number(yo), Number(yc));
          const bh = Math.max(1, bot - top);
          ctx.fillStyle = pt.color;
          ctx.fillRect(x - halfW, top, bodyW, bh);
          if (pt.borderColor && pt.borderColor !== pt.color && bodyW >= 3) {
            ctx.strokeStyle = pt.borderColor;
            ctx.strokeRect(Math.round(x - halfW) + 0.5, Math.round(top) + 0.5, Math.max(1, bodyW - 1), Math.max(1, bh - 1));
          }
        }
        ctx.restore();
      }
    }
  }
}
