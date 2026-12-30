import { getMarketDataset } from '@/lib/market/market-history-cache';
import { useAgentStore } from '@/stores/agent-state';
import { useChartAppearanceStore } from '@/stores/chart-appearance-state';
import { getEffectiveChartBars } from '@/stores/replay-state';
import {
  assessChartViewport,
  buildReframeLogicalRange,
  computeReframePriceRange,
  formatSnapshotBadgeLabel,
} from './chart-snapshot-guard';
import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import type { Bar, SymbolCode, Timeframe } from '@/lib/market/market.types';
import type { PriceRangeLike, SnapshotMode } from './chart-snapshot-guard';

export interface CapturedChartPng {
  symbol: SymbolCode;
  timeframe: Timeframe;
  width: number;
  height: number;
  dataUrl: string;
  mode?: SnapshotMode;
}

export interface CaptureChartOptions {
  /** Silently reframe an empty/scrolled-away viewport, then restore user position synchronously. */
  allowReframe?: boolean;
  /** Fall back to the last valid cached snapshot if the chart is squished or still loading bars. */
  allowFallback?: boolean;
}

export interface RenderChartPngOptions extends CaptureChartOptions {
  series?: ISeriesApi<'Candlestick'> | null;
  bars?: readonly Bar[];
}

export interface SnapshotCanvasGeometry {
  width: number;
  height: number;
  plotLeft: number;
  plotWidth: number;
  plotHeight: number;
  cssToOut: number;
}

export interface CompositeCanvasOptions {
  badgeOverride?: string;
  afterDraw?: (ctx: CanvasRenderingContext2D, geom: SnapshotCanvasGeometry) => void;
}

type CaptureFn = (options?: CaptureChartOptions) => CapturedChartPng | null;

let activeCapture: CaptureFn | null = null;
const lastGoodByKey = new Map<string, CapturedChartPng>();

function cacheKey(symbol: SymbolCode, timeframe: Timeframe): string {
  return `${symbol.toUpperCase()}|${timeframe}`;
}

export function getCachedChartPng(symbol: SymbolCode, timeframe: Timeframe): CapturedChartPng | null {
  const local = lastGoodByKey.get(cacheKey(symbol, timeframe));
  if (local) return { ...local, mode: 'cached' };
  const stored = useAgentStore.getState().snapshotsBySymbol[symbol.toUpperCase()];
  if (stored && stored.timeframe === timeframe && stored.dataUrl) {
    return { symbol: stored.symbol as SymbolCode, timeframe: stored.timeframe as Timeframe, width: stored.width, height: stored.height, dataUrl: stored.dataUrl, mode: 'cached' };
  }
  return null;
}

export function registerChartSnapshotter(fn: CaptureFn | null): () => void {
  activeCapture = fn;
  return () => { if (activeCapture === fn) activeCapture = null; };
}

export function captureActiveChartPng(options?: CaptureChartOptions): CapturedChartPng | null {
  return activeCapture ? activeCapture(options) : null;
}

function readPanePriceRange(
  chart: IChartApi,
  series: ISeriesApi<'Candlestick'> | null | undefined,
  paneHeight: number,
): PriceRangeLike | null {
  try {
    const native = chart.priceScale('right').getVisibleRange();
    if (native && Number.isFinite(native.from) && Number.isFinite(native.to) && native.to > native.from) {
      return { from: native.from, to: native.to };
    }
    if (!series) return null;
    const low = series.coordinateToPrice(Math.max(20, paneHeight));
    const high = series.coordinateToPrice(0);
    if (low === null || high === null) return null;
    const lo = Math.min(Number(low), Number(high));
    const hi = Math.max(Number(low), Number(high));
    return Number.isFinite(lo) && Number.isFinite(hi) && hi > lo ? { from: lo, to: hi } : null;
  } catch {
    return null;
  }
}

export function compositeChartCanvas(
  chart: IChartApi,
  symbol: SymbolCode,
  timeframe: Timeframe,
  mode: Exclude<SnapshotMode, 'cached'>,
  extra?: CompositeCanvasOptions,
): CapturedChartPng | null {
  // addTopLayer=true includes zOrder:'top' ISeriesPrimitive layers (drawings, axis tags);
  // includeCrosshair=false keeps snapshots free of transient cursor lines.
  const raw = chart.takeScreenshot(true, false);
  if (raw.width <= 0 || raw.height <= 0) return null;
  const scale = raw.width > 1280 ? 1280 / raw.width : 1;
  const w = Math.max(1, Math.round(raw.width * scale));
  const h = Math.max(1, Math.round(raw.height * scale));

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const appearance = useChartAppearanceStore.getState().appearance;
  if (appearance.bgType === 'solid') {
    ctx.fillStyle = appearance.bgTop;
  } else {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, appearance.bgTop);
    grad.addColorStop(1, appearance.bgBottom);
    ctx.fillStyle = grad;
  }
  ctx.fillRect(0, 0, w, h);

  if (appearance.showWatermark) {
    ctx.save();
    ctx.fillStyle = appearance.watermarkColor;
    ctx.font = `600 ${Math.round(Math.min(w, h) * 0.09)}px Inter, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${symbol}, ${timeframe.replace('m', '')}`, w / 2, h / 2);
    ctx.restore();
  }

  ctx.drawImage(raw, 0, 0, w, h);

  if (extra?.afterDraw) {
    const pane = chart.paneSize();
    const leftW = chart.priceScale('left').width();
    const rightW = chart.priceScale('right').width();
    const cssTotalW = Math.max(1, leftW + pane.width + rightW);
    const cssToOut = w / cssTotalW;
    extra.afterDraw(ctx, {
      width: w,
      height: h,
      plotLeft: leftW * cssToOut,
      plotWidth: pane.width * cssToOut,
      plotHeight: pane.height * cssToOut,
      cssToOut,
    });
  }

  const badgeText = extra?.badgeOverride ?? formatSnapshotBadgeLabel(symbol, timeframe, mode);
  ctx.save();
  ctx.font = '600 11px "JetBrains Mono", monospace';
  const badgeW = Math.ceil(ctx.measureText(badgeText).width) + 18;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
  ctx.fillRect(10, 10, badgeW, 22);
  ctx.fillStyle = '#e5e5e5';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, 19, 21);
  ctx.restore();

  return { symbol, timeframe, width: w, height: h, dataUrl: out.toDataURL('image/png'), mode };
}

/**
 * Captures a verified chart PNG. Rejects blank/squished viewports, silently reframes
 * scrolled-away views (restoring the user's position synchronously), and falls back to the
 * last valid cached snapshot when needed.
 */
export function renderChartPng(
  chart: IChartApi,
  symbol: SymbolCode,
  timeframe: Timeframe,
  options?: RenderChartPngOptions,
): CapturedChartPng | null {
  const allowReframe = options?.allowReframe !== false;
  const allowFallback = options?.allowFallback !== false;
  try {
    const bars = options?.bars ?? getEffectiveChartBars(symbol, timeframe, getMarketDataset(symbol, timeframe).bars);
    const pane = chart.paneSize();
    const ts = chart.timeScale();
    const ps = chart.priceScale('right');
    const logicalRange = ts.getVisibleLogicalRange();
    const priceRange = readPanePriceRange(chart, options?.series, pane.height);

    const check = assessChartViewport({
      bars, logicalRange, priceRange, paneWidth: pane.width, paneHeight: pane.height,
    });

    if (check.status === 'no_bars' || check.status === 'squished') {
      return allowFallback ? getCachedChartPng(symbol, timeframe) : null;
    }

    if (check.status === 'out_of_bars' || check.status === 'out_of_price') {
      if (!allowReframe) return allowFallback ? getCachedChartPng(symbol, timeframe) : null;
      const prevAutoScale = ps.options().autoScale !== false;
      const prevPrice = prevAutoScale ? null : ps.getVisibleRange();
      const targetLogical = buildReframeLogicalRange(bars.length);
      const targetPrice = computeReframePriceRange(bars, targetLogical);
      try {
        ts.setVisibleLogicalRange(targetLogical);
        if (targetPrice) {
          ps.setAutoScale(false);
          ps.setVisibleRange(targetPrice);
        } else {
          ps.setAutoScale(true);
        }
        const shot = compositeChartCanvas(chart, symbol, timeframe, 'auto-framed');
        if (shot) lastGoodByKey.set(cacheKey(symbol, timeframe), shot);
        return shot ?? (allowFallback ? getCachedChartPng(symbol, timeframe) : null);
      } finally {
        if (logicalRange) ts.setVisibleLogicalRange(logicalRange);
        if (prevAutoScale) {
          ps.setAutoScale(true);
        } else if (prevPrice) {
          ps.setAutoScale(false);
          ps.setVisibleRange(prevPrice);
        }
      }
    }

    const mode = check.isHistoricalView ? 'historical' : 'live';
    const shot = compositeChartCanvas(chart, symbol, timeframe, mode);
    if (shot) lastGoodByKey.set(cacheKey(symbol, timeframe), shot);
    return shot;
  } catch {
    return allowFallback ? getCachedChartPng(symbol, timeframe) : null;
  }
}
