import { useEffect, useMemo, useRef } from 'react';
import { ExternalLink, Move } from 'lucide-react';
import { ChartView } from '@/components/features/chart/chart-view';
import { PanelResizer } from '@/components/ui/panel-resizer';
import { useSecondaryPaneStreams } from '@/hooks/use-secondary-pane-streams';
import { openChartPopoutWindow } from '@/lib/bridge/popout-window-client';
import { cn } from '@/lib/utils';
import { useChartLayoutStore, visiblePaneIds } from '@/stores/chart-layout-state';
import { toast } from '@/stores/toast-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { ChartPaneToolbar } from './chart-pane-toolbar';
import { usePaneDragDetach } from './use-pane-drag-detach';
import type { ChartPaneId } from '@/stores/chart-layout-state';

/**
 * Renders either the zero-overhead single-pane `<ChartView />` or a resizable,
 * crosshair-synced 2-pane (`2v` / `2h`) or 3-pane (`3`) multi-timeframe workspace
 * with drag-to-swap and drag-outside-to-pop-out multi-monitor window detaching.
 */
export function ChartSplitContainer() {
  const mode = useChartLayoutStore((s) => s.mode);
  const activePaneId = useChartLayoutStore((s) => s.activePaneId);
  const panes = useChartLayoutStore((s) => s.panes);
  const syncSymbol = useChartLayoutStore((s) => s.syncSymbol);
  const syncCrosshair = useChartLayoutStore((s) => s.syncCrosshair);
  const splitMain = useChartLayoutStore((s) => s.splitMain);
  const splitSub = useChartLayoutStore((s) => s.splitSub);
  const setActivePane = useChartLayoutStore((s) => s.setActivePane);
  const setPaneTimeframe = useChartLayoutStore((s) => s.setPaneTimeframe);
  const maximizePane = useChartLayoutStore((s) => s.maximizePane);
  const setSplitMain = useChartLayoutStore((s) => s.setSplitMain);
  const setSplitSub = useChartLayoutStore((s) => s.setSplitSub);
  const resetSplits = useChartLayoutStore((s) => s.resetSplits);

  const wsSymbol = useWorkspaceStore((s) => s.symbol);
  const wsTimeframe = useWorkspaceStore((s) => s.timeframe);
  const rootRef = useRef<HTMLDivElement>(null);
  const subColRef = useRef<HTMLDivElement>(null);
  const { drag, startPaneDrag } = usePaneDragDetach(rootRef);

  useEffect(() => { useChartLayoutStore.getState().applyWorkspaceSymbol(wsSymbol); }, [wsSymbol]);
  useEffect(() => { useChartLayoutStore.getState().applyWorkspaceTimeframe(wsTimeframe); }, [wsTimeframe]);

  const secondaryTargets = useMemo(() => {
    if (mode === '1') return [];
    return visiblePaneIds(mode)
      .filter((id) => !(panes[id].symbol === wsSymbol && panes[id].timeframe === wsTimeframe))
      .map((id) => ({ symbol: panes[id].symbol, timeframe: panes[id].timeframe }));
  }, [mode, panes, wsSymbol, wsTimeframe]);

  useSecondaryPaneStreams(secondaryTargets);

  if (mode === '1') return <ChartView />;

  const handlePopoutPane = (paneId: ChartPaneId) => {
    const cfg = panes[paneId];
    void openChartPopoutWindow({
      symbol: cfg.symbol, timeframe: cfg.timeframe, syncSymbol, syncCrosshair,
    }).then(() => {
      useChartLayoutStore.getState().detachPane(paneId);
      toast.info('Popped out chart window', `${cfg.symbol} · ${cfg.timeframe}`, { dedupeKey: 'chart-popout' });
    }).catch(() => toast.error('Could not open pop-out window'));
  };

  const renderPane = (paneId: ChartPaneId) => {
    const cfg = panes[paneId];
    const isActive = activePaneId === paneId;
    const isDropTarget = drag?.dropTargetPaneId === paneId;
    const isDraggingSelf = drag?.paneId === paneId;
    return (
      <div
        key={paneId}
        data-chart-pane-id={paneId}
        className={cn(
          'relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-void transition-shadow',
          isDropTarget ? 'ring-2 ring-inset ring-white/60' : isActive ? 'ring-1 ring-inset ring-white/25' : '',
          isDraggingSelf && 'opacity-80',
        )}
      >
        <ChartPaneToolbar
          symbol={cfg.symbol}
          timeframe={cfg.timeframe}
          active={isActive}
          onFocus={() => setActivePane(paneId)}
          onStartDrag={(e) => startPaneDrag(paneId, e)}
          onSelectTimeframe={(tf) => setPaneTimeframe(paneId, tf)}
          onPopout={() => handlePopoutPane(paneId)}
          onMaximize={() => maximizePane(paneId)}
        />
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <ChartView
            paneId={paneId}
            symbolOverride={cfg.symbol}
            timeframeOverride={cfg.timeframe}
            isActivePane={isActive}
            syncCrosshair={syncCrosshair}
            compactHeader
            onFocusPane={() => setActivePane(paneId)}
          />
        </div>
      </div>
    );
  };

  const dragGhost = drag && (
    <div
      style={{
        left: Math.max(12, Math.min(window.innerWidth - 220, drag.clientX + 14)),
        top: Math.max(12, Math.min(window.innerHeight - 44, drag.clientY + 14)),
      }}
      className={cn(
        'pointer-events-none fixed z-[100] flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1.5 text-[10.5px] font-medium shadow-[0_8px_24px_rgba(0,0,0,0.55)]',
        drag.willDetach
          ? 'border-[#e2c48c]/70 bg-elevated text-[#e2c48c]'
          : 'border-line-focus bg-elevated text-ink',
      )}
    >
      {drag.willDetach ? <ExternalLink className="h-3 w-3 shrink-0" /> : <Move className="h-3 w-3 shrink-0 text-ink-muted" />}
      <span>
        {drag.willDetach
          ? `Release to pop out ${drag.symbol} · ${drag.timeframe}`
          : drag.dropTargetPaneId
            ? `Swap with ${panes[drag.dropTargetPaneId].symbol} · ${panes[drag.dropTargetPaneId].timeframe}`
            : `Drag outside window to pop out`}
      </span>
    </div>
  );

  if (mode === '2v') {
    return (
      <div ref={rootRef} className="flex h-full w-full overflow-hidden">
        <div style={{ width: `${splitMain * 100}%` }} className="flex h-full min-w-0 shrink-0 flex-col overflow-hidden">{renderPane('pane-0')}</div>
        <PanelResizer orientation="vertical" onResize={(dx) => setSplitMain(useChartLayoutStore.getState().splitMain - dx / Math.max(200, rootRef.current?.clientWidth ?? 1000))} onDoubleClick={resetSplits} />
        <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">{renderPane('pane-1')}</div>
        {dragGhost}
      </div>
    );
  }

  if (mode === '2h') {
    return (
      <div ref={rootRef} className="flex h-full w-full flex-col overflow-hidden">
        <div style={{ height: `${splitMain * 100}%` }} className="flex min-h-0 w-full shrink-0 flex-col overflow-hidden">{renderPane('pane-0')}</div>
        <PanelResizer orientation="horizontal" onResize={(dy) => setSplitMain(useChartLayoutStore.getState().splitMain - dy / Math.max(200, rootRef.current?.clientHeight ?? 600))} onDoubleClick={resetSplits} />
        <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">{renderPane('pane-1')}</div>
        {dragGhost}
      </div>
    );
  }

  return (
    <div ref={rootRef} className="flex h-full w-full overflow-hidden">
      <div style={{ width: `${splitMain * 100}%` }} className="flex h-full min-w-0 shrink-0 flex-col overflow-hidden">{renderPane('pane-0')}</div>
      <PanelResizer orientation="vertical" onResize={(dx) => setSplitMain(useChartLayoutStore.getState().splitMain - dx / Math.max(200, rootRef.current?.clientWidth ?? 1000))} onDoubleClick={resetSplits} />
      <div ref={subColRef} className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
        <div style={{ height: `${splitSub * 100}%` }} className="flex min-h-0 w-full shrink-0 flex-col overflow-hidden">{renderPane('pane-1')}</div>
        <PanelResizer orientation="horizontal" onResize={(dy) => setSplitSub(useChartLayoutStore.getState().splitSub - dy / Math.max(200, subColRef.current?.clientHeight ?? 600))} onDoubleClick={resetSplits} />
        <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">{renderPane('pane-2')}</div>
      </div>
      {dragGhost}
    </div>
  );
}
