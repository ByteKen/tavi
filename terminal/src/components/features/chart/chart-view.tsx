import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { ALL_TOOL_ITEMS } from '@/constants/drawing-tools';
import { getSymbolSpec } from '@/constants/symbols';
import { isDrawingVisibleOnTimeframe } from '@/lib/drawings/fib-presets';
import { buildPositionBadgeInputs } from '@/lib/drawings/position-line-badge-utils';
import { tickBus } from '@/lib/market/tick-bus';
import { calculatePositionPnl, formatPrice, formatSignedMoney } from '@/lib/risk/risk-utils';
import { useAgentStore } from '@/stores/agent-state';
import { useBrokerSymbolsStore } from '@/stores/broker-symbols-state';
import { useChartAppearanceStore } from '@/stores/chart-appearance-state';
import { useDrawingPrefsStore } from '@/stores/drawing-prefs-state';
import { useDrawingStore } from '@/stores/drawing-state';
import { useIsPaperMode, usePaperTradingStore } from '@/stores/paper-trading-state';
import { useReplayStore } from '@/stores/replay-state';
import { useTradeRulesStore } from '@/stores/trade-rules-state';
import { useUiPrefsStore } from '@/stores/ui-prefs-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { ReplayControlBar } from '@/components/features/replay/replay-control-bar';
import { ReplayCutOverlay } from '@/components/features/replay/replay-cut-overlay';
import { ChartContextMenu } from './chart-context-menu';
import { ChartEmptyOverlay } from './chart-empty-overlay';
import { ChartNewsMarkers } from './chart-news-markers';
import { ChartOhlcHeader } from './chart-ohlc-header';
import { ChartScriptTablesOverlay } from './chart-script-tables-overlay';
import { ChartSubpaneOverlays } from './chart-subpane-overlays';
import { DrawingToolbarView } from './drawing-toolbar-view';
import { FibSettingsModal } from './fib-settings/fib-settings-modal';
import { IndicatorSettingsModal } from './indicator-settings/indicator-settings-modal';
import { InlineTextEditorOverlay } from './inline-text-editor-overlay';
import { armedToolHint } from './multi-point-draft-utils';
import { PendingOrderBarView } from './pending-order-bar-view';
import { usePositionBarStore } from './position-bar-state';
import { PositionChartBarView } from './position-chart-bar-view';
import { QuickDrawBarView } from './quick-draw-bar-view';
import { RadialFavoritesMenu } from './radial-favorites-menu';
import { useChartAppearanceSync } from './use-chart-appearance-sync';
import { useChartEngine } from './use-chart-engine';
import { useChartOrderOverlay } from './use-chart-order-overlay';
import { useChartPhysics } from './use-chart-physics';
import { useChartPriceLines } from './use-chart-price-lines';
import { useChartScripts } from './use-chart-scripts';
import { useChartSessionOverlay } from './use-chart-session-overlay';
import { useChartSnapshotRegistration } from './use-chart-snapshot-registration';
import { useChartViewportSync } from './use-chart-viewport-sync';
import { useClosedTradeOverlays } from './use-closed-trade-overlays';
import { useDrawingInteractions } from './use-drawing-interactions';
import { usePriceAxisUx } from './use-price-axis-ux';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';
import type { ChartContextMenuState } from './chart-context-menu';
import type { HoveredBarSnapshot } from './chart-ohlc-header';

export interface ChartViewProps {
  paneId?: string;
  symbolOverride?: SymbolCode;
  timeframeOverride?: Timeframe;
  isActivePane?: boolean;
  syncCrosshair?: boolean;
  compactHeader?: boolean;
  onFocusPane?: () => void;
}

export function ChartView({
  paneId = 'pane-0', symbolOverride, timeframeOverride, isActivePane = true,
  syncCrosshair = false, compactHeader = false, onFocusPane,
}: ChartViewProps = {}) {
  const wsSymbol = useWorkspaceStore((s) => s.symbol);
  const wsTimeframe = useWorkspaceStore((s) => s.timeframe);
  const symbol = symbolOverride ?? wsSymbol;
  const timeframe = timeframeOverride ?? wsTimeframe;
  const positions = useWorkspaceStore((s) => s.positions);
  const replayActive = useReplayStore((s) => s.status === 'active');
  const paperPositions = useReplayStore((s) => s.paper.positions);
  const paperMode = useIsPaperMode();
  const livePaperPositions = usePaperTradingStore((s) => s.account.positions);
  const activePositions = replayActive ? paperPositions : paperMode ? livePaperPositions : positions;
  const ghostOrders = useWorkspaceStore((s) => s.ghostOrders);
  const showEma = useWorkspaceStore((s) => s.showEma);
  const showVwap = useWorkspaceStore((s) => s.showVwap);
  const showVolume = useWorkspaceStore((s) => s.showVolume);
  const activeTool = useWorkspaceStore((s) => s.activeTool);
  const drawingsVisible = useWorkspaceStore((s) => s.drawingsVisible);
  const chartPanMode = useWorkspaceStore((s) => s.chartPanMode);
  const resetChartViewSeq = useWorkspaceStore((s) => s.resetChartViewSeq);

  const allDrawings = useDrawingStore((s) => s.drawings);
  const selectedId = useDrawingStore((s) => s.selectedId);
  const editingTextId = useDrawingStore((s) => s.editingTextId);
  const selectedIds = usePositionBarStore((s) => s.selectedIds);
  const hoveredIds = usePositionBarStore((s) => s.hoveredIds);
  const draftSl = usePositionBarStore((s) => s.draftSl);
  const draftTp = usePositionBarStore((s) => s.draftTp);
  const positionDisplayMode = useUiPrefsStore((s) => s.prefs.positionDisplayMode);
  useBrokerSymbolsStore((s) => s.version);
  const planReveal = useAgentStore((s) => s.planReveal);
  const appearance = useChartAppearanceStore((s) => s.appearance);
  const stayInDrawingMode = useDrawingPrefsStore((s) => s.stayInDrawingMode);
  const selectedEmoji = useDrawingPrefsStore((s) => s.selectedEmoji);

  const wrapperRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const hoveredRef = useRef<HoveredBarSnapshot | null>(null);
  const hoverCallbackRef = useRef<(snap: HoveredBarSnapshot | null) => void>(() => {});
  const [contextMenu, setContextMenu] = useState<ChartContextMenuState | null>(null);
  const spec = getSymbolSpec(symbol);

  const symbolDrawings = useMemo(() => allDrawings.filter((d) => d.symbol === symbol && !d.hidden && isDrawingVisibleOnTimeframe(d, timeframe)), [allDrawings, symbol, timeframe]);
  const paneReveal = useMemo(() => (planReveal && symbolDrawings.some((d) => Boolean(planReveal.entries[d.id])) ? planReveal : null), [planReveal, symbolDrawings]);
  const selectedDrawing = useMemo(() => symbolDrawings.find((d) => d.id === selectedId) ?? null, [symbolDrawings, selectedId]);
  const symbolPositions = useMemo(() => activePositions.filter((p) => p.symbol === symbol), [activePositions, symbol]);
  const selectedPositions = useMemo(() => {
    if (selectedIds.length === 0) return [];
    const set = new Set(selectedIds);
    return symbolPositions.filter((p) => set.has(p.id));
  }, [symbolPositions, selectedIds]);
  const symbolGhosts = useMemo(() => ghostOrders.filter((g) => g.symbol === symbol), [ghostOrders, symbol]);
  const positionOverlays = useMemo(() => buildPositionBadgeInputs(symbolPositions, symbol, null, null, null, null), [symbolPositions, symbol]);
  const positionSelection = useMemo(() => ({ selectedIds, hoveredIds, draftSl, draftTp }), [selectedIds, hoveredIds, draftSl, draftTp]);
  const { chart, candleSeries, primitive, hasBars, viewportRestoredRef } = useChartEngine({ containerRef, symbol, timeframe, precision: spec.precision, showEma, showVwap, showVolume, onHover: hoverCallbackRef, paneId, isActivePane, syncCrosshair });
  const { overlays: closedTradeOverlays, focusedTradeId } = useClosedTradeOverlays(symbol, timeframe, hasBars);
  useEffect(() => { primitive?.updateState({ drawings: symbolDrawings, visible: drawingsVisible, selectedId, editingTextId, ghostOrders: symbolGhosts, positionOverlays, positionDisplayMode, positionSelection, closedTradeOverlays, focusedClosedTradeId: focusedTradeId, isReplay: replayActive, reveal: paneReveal }); }, [primitive, symbolDrawings, drawingsVisible, selectedId, editingTextId, symbolGhosts, positionOverlays, positionDisplayMode, positionSelection, closedTradeOverlays, focusedTradeId, replayActive, paneReveal]);
  useEffect(() => (primitive && positionOverlays.length > 0 ? tickBus.subscribe(symbol, () => primitive.requestRedraw()) : undefined), [primitive, symbol, positionOverlays.length]);
  useEffect(() => (primitive ? useTradeRulesStore.subscribe(() => primitive.requestRedraw()) : undefined), [primitive]);
  const { slTpDrag, consumeRightClickCancel } = useDrawingInteractions({ containerRef, chart, series: candleSeries, primitive, spec, symbol, timeframe });
  const { activePendingOrders, selectedPendingOrder, pendingDrag, pickModeLabel } = useChartOrderOverlay({ containerRef, chart, series: candleSeries, primitive, spec });

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (consumeRightClickCancel()) { setContextMenu(null); return; }
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    let price: number | null = null;
    try {
      const raw = candleSeries?.coordinateToPrice(y);
      if (raw !== null && raw !== undefined && Number.isFinite(Number(raw))) price = Number(raw);
    } catch { /* disposed */ }
    setContextMenu({ x, y, price });
  };

  useChartSnapshotRegistration({ chart, candleSeries, symbol, timeframe, hasBars, isActivePane });
  useChartAppearanceSync(chart, candleSeries, timeframe);
  usePriceAxisUx({ containerRef, chart, series: candleSeries, primitive, symbol, timeframe, pipSize: spec.pipSize, precision: spec.precision });
  const { glideToLogicalRange } = useChartPhysics({ containerRef, chart, series: candleSeries, primitive, symbol, timeframe, hasBars });
  useChartViewportSync({ containerRef, chart, series: candleSeries, primitive, symbol, timeframe, hasBars, panMode: chartPanMode, resetSeq: resetChartViewSeq, isActivePane, viewportRestoredRef, glideToLogicalRange });
  useChartPriceLines({ chart, series: candleSeries, symbol, timeframe, positions: activePositions, pendingOrders: activePendingOrders });
  useChartSessionOverlay(candleSeries, symbol, timeframe, spec.precision);
  useChartScripts({ chart, candleSeries, symbol, timeframe, precision: spec.precision, showVolume });

  const dragPnl = slTpDrag ? calculatePositionPnl({ side: slTpDrag.side, lots: slTpDrag.lots, entry: slTpDrag.entry }, slTpDrag.price, spec) : 0;
  const dragPips = slTpDrag ? Math.abs(slTpDrag.price - slTpDrag.entry) / spec.pipSize : 0;

  const canvasBg =
    appearance.bgType === 'solid'
      ? appearance.bgTop
      : `linear-gradient(180deg, ${appearance.bgTop} 0%, ${appearance.bgBottom} 100%)`;

  return (
    <div ref={wrapperRef} onPointerDownCapture={onFocusPane} style={{ background: canvasBg }} className="chart-canvas-bg relative h-full w-full overflow-hidden">
      {appearance.showWatermark && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center">
          <span style={{ color: appearance.watermarkColor }} className={compactHeader ? 'font-sans text-[38px] font-semibold tracking-[0.03em]' : 'font-sans text-[58px] font-semibold tracking-[0.03em]'}>
            {symbol}, {timeframe.replace('m', '')}
          </span>
        </div>
      )}
      <div ref={containerRef} onContextMenu={handleContextMenu} className="relative z-10 h-full w-full" />
      <ChartNewsMarkers containerRef={containerRef} chart={chart} series={candleSeries} symbol={symbol} timeframe={timeframe} hasBars={hasBars} />
      {!hasBars && <ChartEmptyOverlay symbol={symbol} timeframe={timeframe} />}

      {/* Top HUD Overlay Layer */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-col gap-1.5">
        <ChartOhlcHeader hoveredRef={hoveredRef} onHoverBinder={(fn) => { hoverCallbackRef.current = fn; }} symbolOverride={symbol} timeframeOverride={timeframe} compact={compactHeader} />
      </div>
      <ChartScriptTablesOverlay />
      <ChartSubpaneOverlays wrapperRef={wrapperRef} containerRef={containerRef} chart={chart} />

      {isActivePane && <QuickDrawBarView boundsRef={wrapperRef} />}
      {isActivePane && <RadialFavoritesMenu boundsRef={wrapperRef} />}
      <InlineTextEditorOverlay chart={chart} series={candleSeries} boundsRef={wrapperRef} />
      {isActivePane && <ReplayCutOverlay chart={chart} />}
      {isActivePane && <ReplayControlBar />}

      {/* Live SL/TP or Pending Order Dragging Readout Pill */}
      {slTpDrag && (
        <div
          className="pointer-events-none absolute right-[76px] z-30 -translate-y-1/2 rounded-[4px] border bg-elevated/95 px-2 py-1 font-num text-[10px] font-medium shadow-lg whitespace-nowrap"
          style={{ top: Math.max(24, slTpDrag.y), borderColor: slTpDrag.field === 'tp' ? '#089981' : '#f23645', color: slTpDrag.field === 'tp' ? '#0fb397' : '#f5505e' }}
        >
          {slTpDrag.field.toUpperCase()} {formatPrice(slTpDrag.price, spec.precision)}{(slTpDrag.layerCount ?? 1) > 1 ? ` · ×${slTpDrag.layerCount}` : ''} · {dragPips.toFixed(0)}p · {formatSignedMoney(dragPnl)}
        </div>
      )}
      {pendingDrag && (
        <div
          className="pointer-events-none absolute right-[76px] z-30 -translate-y-1/2 rounded-[4px] border bg-elevated/95 px-2 py-1 font-num text-[10px] font-medium shadow-lg whitespace-nowrap"
          style={{ top: Math.max(24, pendingDrag.y), borderColor: pendingDrag.field === 'tp' ? '#089981' : pendingDrag.field === 'sl' ? '#f23645' : '#f0c56d', color: pendingDrag.field === 'tp' ? '#0fb397' : pendingDrag.field === 'sl' ? '#f5505e' : '#f0c56d' }}
        >
          {pendingDrag.field === 'price' ? `${pendingDrag.side === 'LONG' ? 'BUY' : 'SELL'} ${pendingDrag.orderType} ${formatPrice(pendingDrag.price, spec.precision)}` : `${pendingDrag.field.toUpperCase()} ${formatPrice(pendingDrag.price, spec.precision)} · ${Math.round(Math.abs(pendingDrag.price - pendingDrag.entryPrice) / spec.pipSize)}p · ${formatSignedMoney(calculatePositionPnl({ side: pendingDrag.side, lots: pendingDrag.lots, entry: pendingDrag.entryPrice }, pendingDrag.price, spec))}`}
        </div>
      )}

      {/* Contextual Floating Drawing / Open Position / Pending Order Toolbar */}
      {isActivePane && (
        <AnimatePresence>
          {selectedDrawing ? <DrawingToolbarView drawing={selectedDrawing} spec={spec} /> : selectedPendingOrder ? <PendingOrderBarView order={selectedPendingOrder} spec={spec} chart={chart} /> : selectedPositions.length > 0 ? <PositionChartBarView positions={selectedPositions} allSymbolPositions={symbolPositions} spec={spec} chart={chart} /> : null}
        </AnimatePresence>
      )}

      {pickModeLabel ? (
        <div className="pointer-events-none glass-pill absolute bottom-9 left-3 z-20 flex items-center gap-1.5 rounded-[4px] border border-amber-400/60 px-2.5 py-1 text-[10px] text-amber-200">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-300" /><span className="font-medium">{pickModeLabel}</span>
        </div>
      ) : activeTool !== 'crosshair' && (
        <div className="pointer-events-none glass-pill absolute bottom-9 left-3 z-20 flex items-center gap-1.5 rounded-[4px] border border-line-focus px-2.5 py-1 text-[10px] text-ink">
          <span className="h-1.5 w-1.5 rounded-full bg-white" />
          <span className="font-medium">{activeTool === 'emoji' ? (<>Emoji <span className="font-emoji">{selectedEmoji}</span></>) : (ALL_TOOL_ITEMS[activeTool]?.label ?? activeTool)}</span>
          <span className="text-ink-muted">· {armedToolHint(activeTool, stayInDrawingMode)}</span>
        </div>
      )}

      <AnimatePresence>
        {contextMenu && (
          <ChartContextMenu
            menu={contextMenu}
            boundsWidth={wrapperRef.current?.clientWidth ?? 800}
            boundsHeight={wrapperRef.current?.clientHeight ?? 600}
            spec={spec}
            symbolOverride={symbol}
            onClose={() => setContextMenu(null)}
          />
        )}
      </AnimatePresence>
      {isActivePane && <FibSettingsModal />}
      {isActivePane && <IndicatorSettingsModal />}
    </div>
  );
}
