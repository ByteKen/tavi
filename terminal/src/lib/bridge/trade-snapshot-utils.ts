import { renderClosedTradeOverlays } from '@/components/features/chart/primitives/closed-trades-renderer';
import { getSymbolSpec, stripBrokerSuffix } from '@/constants/symbols';
import { parseTradeDate } from '@/lib/history/history-format-utils';
import { resolveTradeBarWindow } from '@/lib/history/live-trade-excursion-utils';
import { eventUtcMsToChartSec, getBrokerOffsetSec } from '@/lib/market/chart-time-utils';
import { getMarketDataset } from '@/lib/market/market-history-cache';
import { timeframeSeconds } from '@/lib/market/market-series-utils';
import { formatPrice } from '@/lib/risk/risk-utils';
import { getEffectiveChartBars } from '@/stores/replay-state';
import { compositeChartCanvas } from './chart-snapshot-utils';
import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import type { ClosedTradeOverlayItem } from '@/lib/drawings/closed-trade-overlay-utils';
import type { TradeHistoryRecord } from '@/lib/drawings/drawing.types';
import type { Bar, SymbolCode, Timeframe } from '@/lib/market/market.types';
import type { CapturedChartPng, SnapshotCanvasGeometry } from './chart-snapshot-utils';

export interface TradeFrameWindow {
  openIdx: number;
  closeIdx: number;
  logicalRange: { from: number; to: number };
  priceRange: { from: number; to: number };
  overlay: ClosedTradeOverlayItem;
}

type TradeCaptureFn = (trade: TradeHistoryRecord) => CapturedChartPng | null;
let activeTradeCapture: TradeCaptureFn | null = null;

export function registerTradeChartSnapshotter(fn: TradeCaptureFn | null): () => void {
  activeTradeCapture = fn;
  return () => { if (activeTradeCapture === fn) activeTradeCapture = null; };
}

/** Captures a verified chart PNG framed on `trade` with Entry->Exit plot stamped. Returns `null` if bars do not cover the trade. */
export function captureTradeChartPng(trade: TradeHistoryRecord): CapturedChartPng | null {
  return activeTradeCapture ? activeTradeCapture(trade) : null;
}

function normSymbol(s: string): string {
  return stripBrokerSuffix(s.replace(/\.[a-z0-9]+$/i, '')).toUpperCase();
}

/** Computes a verified framing window and overlay for `trade`, returning `null` if `bars` do not cover `trade`. */
export function buildTradeFrameWindow(
  trade: TradeHistoryRecord,
  activeSymbol: SymbolCode,
  bars: readonly Bar[],
  stepSec: number,
  brokerOffsetSec: number | null = 0,
): TradeFrameWindow | null {
  if (bars.length < 3 || normSymbol(trade.symbol) !== normSymbol(activeSymbol)) return null;
  const closedDt = parseTradeDate(trade.closedAtUtc);
  if (!closedDt) return null;
  const closedSec = eventUtcMsToChartSec(closedDt.getTime(), brokerOffsetSec);
  const tolerance = Math.max(stepSec * 4, 300);
  if (closedSec < bars[0].time - tolerance || closedSec > bars[bars.length - 1].time + tolerance) {
    return null;
  }

  const win = resolveTradeBarWindow(trade, bars, brokerOffsetSec);
  if (!win) return null;

  const spanBars = Math.max(1, win.closeIdx - win.openIdx);
  const padLeft = Math.max(28, Math.min(60, Math.round(spanBars * 0.8 + 24)));
  const padRight = Math.max(16, Math.min(36, Math.round(spanBars * 0.4 + 14)));
  const from = Math.max(-2, win.openIdx - padLeft);
  const to = Math.max(from + 36, win.closeIdx + padRight);

  const startI = Math.max(0, Math.floor(from));
  const endI = Math.min(bars.length - 1, Math.ceil(to));
  let minP = Math.min(trade.entry, trade.exit);
  let maxP = Math.max(trade.entry, trade.exit);
  for (let i = startI; i <= endI; i += 1) {
    if (bars[i].low < minP) minP = bars[i].low;
    if (bars[i].high > maxP) maxP = bars[i].high;
  }
  const priceSpan = Math.max(maxP - minP, Math.abs(maxP) * 0.0015, 1e-4);
  const padP = priceSpan * 0.16;

  return {
    openIdx: win.openIdx,
    closeIdx: win.closeIdx,
    logicalRange: { from, to },
    priceRange: { from: minP - padP, to: maxP + padP },
    overlay: {
      id: trade.id,
      side: trade.side,
      entry: trade.entry,
      exit: trade.exit,
      openTime: win.openTime,
      closeTime: win.closeTime,
      lots: trade.lots,
      realizedPnl: trade.realizedPnl,
      rMultiple: trade.rMultiple,
      isWin: trade.realizedPnl > 0.004,
      isLoss: trade.realizedPnl < -0.004,
      estimatedOpen: win.estimatedOpen,
    },
  };
}

function drawMicroPricePill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  accent: string,
  alignRight: boolean,
  minX: number,
  maxX: number,
): void {
  ctx.save();
  ctx.font = '600 9.5px "JetBrains Mono", ui-monospace, monospace';
  const w = Math.ceil(ctx.measureText(text).width) + 10;
  const h = 15;
  const rx = Math.max(minX + 4, Math.min(maxX - w - 4, alignRight ? x - w : x));
  const ry = y - h / 2;
  ctx.fillStyle = 'rgba(15, 16, 20, 0.9)';
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(rx, ry, w, h, 3);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = accent;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, rx + 5, y + 0.5);
  ctx.restore();
}

function stampTradePlotOnCanvas(
  ctx: CanvasRenderingContext2D,
  geom: SnapshotCanvasGeometry,
  frame: TradeFrameWindow,
  precision: number,
  logicalToX: (idx: number) => number | null,
  priceToY: (price: number) => number | null,
): void {
  const x1 = logicalToX(frame.openIdx);
  const x2 = logicalToX(frame.closeIdx);
  const y1 = priceToY(frame.overlay.entry);
  const y2 = priceToY(frame.overlay.exit);
  if (x1 === null || x2 === null || y1 === null || y2 === null) return;

  const tone = frame.overlay.isWin ? '#0fb397' : frame.overlay.isLoss ? '#f5505e' : '#9498a3';
  const entryTone = frame.overlay.side === 'LONG' ? '#4d82ff' : '#f5505e';
  const boxLeft = Math.min(x1, x2);
  const boxW = Math.max(12, Math.abs(x2 - x1));
  const boxTop = Math.min(y1, y2);
  const boxH = Math.max(3, Math.abs(y2 - y1));

  ctx.save();
  ctx.beginPath();
  ctx.rect(geom.plotLeft, 0, geom.plotWidth, geom.plotHeight);
  ctx.clip();

  // Translucent shaded entry->exit outcome band
  ctx.fillStyle = frame.overlay.isWin ? 'rgba(8, 153, 129, 0.14)' : frame.overlay.isLoss ? 'rgba(242, 54, 69, 0.14)' : 'rgba(148, 152, 163, 0.12)';
  ctx.fillRect(boxLeft, boxTop, boxW, boxH);

  // Dashed horizontal Entry & Exit level guides
  const lineStart = Math.max(geom.plotLeft, boxLeft - 22);
  const lineEnd = Math.min(geom.plotLeft + geom.plotWidth, boxLeft + boxW + 22);
  ctx.setLineDash([4, 3]);
  ctx.lineWidth = 1;
  ctx.strokeStyle = entryTone;
  ctx.globalAlpha = 0.65;
  ctx.beginPath(); ctx.moveTo(lineStart, y1); ctx.lineTo(lineEnd, y1); ctx.stroke();
  ctx.strokeStyle = tone;
  ctx.beginPath(); ctx.moveTo(lineStart, y2); ctx.lineTo(lineEnd, y2); ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;

  // Entry triangle, Exit diamond, dashed connector & R/P&L pill
  renderClosedTradeOverlays(
    ctx,
    [frame.overlay],
    frame.overlay.id,
    geom.plotLeft + geom.plotWidth,
    geom.plotHeight,
    (timeSec) => (timeSec === frame.overlay.openTime ? x1 : x2),
    priceToY,
  );

  // Crisp IN price pill anchored left of entry
  const minX = geom.plotLeft;
  const maxX = geom.plotLeft + geom.plotWidth;
  drawMicroPricePill(ctx, `IN ${formatPrice(frame.overlay.entry, precision)}`, x1 - 9, y1, entryTone, true, minX, maxX);
  ctx.restore();
}

/** Silently frames `chart` on `trade`, stamps Entry->Exit plot onto the PNG, and restores user viewport synchronously. */
export function renderTradePlotPng(
  chart: IChartApi,
  series: ISeriesApi<'Candlestick'> | null,
  symbol: SymbolCode,
  timeframe: Timeframe,
  trade: TradeHistoryRecord,
): CapturedChartPng | null {
  if (!series) return null;
  const bars = getEffectiveChartBars(symbol, timeframe, getMarketDataset(symbol, timeframe).bars);
  const frame = buildTradeFrameWindow(trade, symbol, bars, timeframeSeconds(timeframe), getBrokerOffsetSec());
  if (!frame) return null;

  const ts = chart.timeScale();
  const ps = chart.priceScale('right');
  const prevLogical = ts.getVisibleLogicalRange();
  const prevAutoScale = ps.options().autoScale !== false;
  const prevPrice = prevAutoScale ? null : ps.getVisibleRange();
  const precision = getSymbolSpec(symbol).precision;

  try {
    ts.setVisibleLogicalRange(frame.logicalRange);
    ps.setAutoScale(false);
    ps.setVisibleRange(frame.priceRange);

    return compositeChartCanvas(chart, symbol, timeframe, 'historical', {
      badgeOverride: `${symbol} · ${timeframe} · ${trade.side} PLOT`,
      afterDraw: (ctx, geom) => {
        stampTradePlotOnCanvas(
          ctx,
          geom,
          frame,
          precision,
          (idx) => {
            const c = ts.logicalToCoordinate(idx as never);
            return c !== null && Number.isFinite(Number(c)) ? geom.plotLeft + Number(c) * geom.cssToOut : null;
          },
          (price) => {
            const c = series.priceToCoordinate(price);
            return c !== null && Number.isFinite(Number(c)) ? Number(c) * geom.cssToOut : null;
          },
        );
      },
    });
  } catch {
    return null;
  } finally {
    if (prevLogical) ts.setVisibleLogicalRange(prevLogical);
    if (prevAutoScale) ps.setAutoScale(true);
    else if (prevPrice) { ps.setAutoScale(false); ps.setVisibleRange(prevPrice); }
  }
}
