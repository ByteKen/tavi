import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { CornerDownLeft, Crosshair, GripVertical, Link2, PenTool, Pin } from 'lucide-react';
import { MotionConfig } from 'motion/react';
import { ChartView } from '@/components/features/chart/chart-view';
import { DrawingRailView } from '@/components/features/drawing-rail/drawing-rail-view';
import { TimeframePickerView } from '@/components/features/terminal/timeframe-picker-view';
import { AppTooltipLayer } from '@/components/shared/app-tooltip-layer';
import { MacTrafficLights, WindowControls } from '@/components/shared/window-controls';
import { WindowResizeHandles } from '@/components/shared/window-resize-handles';
import { TaviMark } from '@/components/ui/tavi-mark';
import { applyAppThemeDom } from '@/constants/app-themes';
import { usePopoutMarketFeed } from '@/hooks/use-popout-market-feed';
import { useWindowSyncBridge } from '@/hooks/use-window-sync-bridge';
import { isTauriRuntime } from '@/lib/bridge/mt5-client';
import {
  beginPopoutDrag,
  dockPopoutWindow,
  endPopoutDrag,
  setPopoutAlwaysOnTop,
  subscribePopoutDragHover,
} from '@/lib/bridge/popout-window-client';
import { broadcastWindowSync } from '@/lib/market/window-sync-bus';
import { applyUiScale, loadUiScale, UI_SCALE_DEFAULT } from '@/lib/persistence/ui-scale-storage';
import { isLinuxDesktop, isSecondaryClick } from '@/lib/platform';
import { cn } from '@/lib/utils';
import { applyMotionPresetDom, useUiPrefsStore } from '@/stores/ui-prefs-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { PopoutSymbolPicker } from './popout-symbol-picker';
import type { PopoutWindowParams } from '@/lib/bridge/popout-window-client';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';

const INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, canvas, [role="button"], [data-no-drag="true"]';

interface PopoutChartScreenProps {
  initial: PopoutWindowParams;
}

/** Lightweight multi-monitor detached chart window with live ticks, shared drawings, synced crosshair, and drag-back-to-dock. */
export function PopoutChartScreen({ initial }: PopoutChartScreenProps) {
  const [symbol, setSymbol] = useState<SymbolCode>(initial.symbol);
  const [timeframe, setTimeframe] = useState<Timeframe>(initial.timeframe);
  const [syncSymbol, setSyncSymbol] = useState<boolean>(initial.syncSymbol);
  const [syncCrosshair, setSyncCrosshair] = useState<boolean>(initial.syncCrosshair);
  const [showRail, setShowRail] = useState<boolean>(false);
  const [pinnedOnTop, setPinnedOnTop] = useState<boolean>(false);
  const [dockZone, setDockZone] = useState<'tab' | 'chart' | 'auto' | null>(null);

  const appTheme = useUiPrefsStore((s) => s.prefs.appTheme);
  const motionPreset = useUiPrefsStore((s) => s.prefs.motionPreset);

  useEffect(() => { applyAppThemeDom(appTheme); }, [appTheme]);
  useEffect(() => { applyMotionPresetDom(motionPreset); }, [motionPreset]);
  useEffect(() => {
    const saved = loadUiScale();
    if (saved !== UI_SCALE_DEFAULT) applyUiScale(saved, 'boot');
  }, []);

  useEffect(() => {
    useWorkspaceStore.setState({ symbol, timeframe });
    document.title = `Tavi · ${symbol} ${timeframe}`;
  }, [symbol, timeframe]);

  useEffect(() => {
    let active = true;
    let off = () => {};
    void subscribePopoutDragHover((ev) => {
      if (active && ev.winId === initial.winId) setDockZone(ev.zone);
    }).then((fn) => { if (active) off = fn; else fn(); });
    return () => { active = false; off(); };
  }, [initial.winId]);

  usePopoutMarketFeed(symbol, timeframe);
  useWindowSyncBridge({
    role: 'popout',
    syncSymbol,
    onRemoteSymbol: (nextSym) => setSymbol(nextSym),
  });

  const handleManualSymbol = (next: SymbolCode) => {
    setSymbol(next);
    if (syncSymbol) setSyncSymbol(false);
  };

  const handleTogglePin = () => {
    const next = !pinnedOnTop;
    setPinnedOnTop(next);
    void setPopoutAlwaysOnTop(next).catch(() => setPinnedOnTop(!next));
  };

  const handleDockToMain = () => {
    broadcastWindowSync({ kind: 'popout-symbol', symbol: null });
    if (!isTauriRuntime()) {
      broadcastWindowSync({ kind: 'dock-tab', symbol, timeframe });
      window.close();
      return;
    }
    void dockPopoutWindow(symbol, timeframe, 'auto').catch(() => {});
  };

  const handleHeaderMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (!isTauriRuntime() || e.button !== 0 || isSecondaryClick(e)) return;
    if ((e.target as Element | null)?.closest(INTERACTIVE_SELECTOR)) return;

    e.preventDefault();
    if (e.detail === 2) {
      void getCurrentWindow().toggleMaximize().catch(() => {});
      return;
    }
    // Rust `begin_popout_drag` registers dock tracking AND initiates native `start_dragging()` atomically.
    void beginPopoutDrag(symbol, timeframe).catch(() => {
      void getCurrentWindow().startDragging().catch(() => {});
    });
    // Linux X11 WM grabs may fire early `blur`; finalize via pointerup / unpressed move + Rust settle fallback.
    if (isLinuxDesktop()) {
      const done = () => {
        window.removeEventListener('pointerup', done, true);
        window.removeEventListener('pointermove', onMove, true);
        void endPopoutDrag().catch(() => {});
      };
      const onMove = (ev: PointerEvent) => { if (ev.buttons === 0) done(); };
      window.addEventListener('pointerup', done, true);
      window.addEventListener('pointermove', onMove, true);
    }
  };

  return (
    <MotionConfig reducedMotion={motionPreset === 'reduced' ? 'always' : 'user'}>
      <div
        className={cn(
          'flex h-screen w-screen flex-col overflow-hidden bg-void text-ink transition-shadow',
          dockZone && 'ring-2 ring-inset ring-[#e2c48c]/85',
        )}
      >
        <WindowResizeHandles />

        <header
          onMouseDown={handleHeaderMouseDown}
          className="flex h-[38px] w-full shrink-0 cursor-grab select-none items-center justify-between gap-2 border-b border-line bg-surface pl-2 pr-0 text-[11.5px] active:cursor-grabbing"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <MacTrafficLights />
            <GripVertical className="h-3.5 w-3.5 shrink-0 text-ink-muted/70" aria-hidden="true" />
            <TaviMark className="h-[15px] w-[15px] shrink-0" />
            <PopoutSymbolPicker symbol={symbol} onSelect={handleManualSymbol} />
            <span aria-hidden="true" className="mx-0.5 h-3.5 w-px shrink-0 bg-line" />
            <div className="min-w-0">
              <TimeframePickerView timeframe={timeframe} onSelect={setTimeframe} />
            </div>
            <div aria-hidden="true" className="h-full min-w-[20px] flex-1" />
            {dockZone && (
              <span className="ml-1 inline-flex shrink-0 items-center gap-1 rounded-[4px] border border-[#e2c48c]/70 bg-[#e2c48c]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#e2c48c]">
                <CornerDownLeft className="h-2.5 w-2.5" />
                Release to dock
              </span>
            )}
          </div>

          <div className="flex h-full shrink-0 items-center gap-1">
            <TogglePill
              active={syncSymbol}
              title={syncSymbol ? 'Unlink symbol from main window' : 'Link symbol to main window'}
              onClick={() => setSyncSymbol((v) => !v)}
              icon={<Link2 className="h-3 w-3" />}
              label="Sync"
            />
            <TogglePill
              active={syncCrosshair}
              title={syncCrosshair ? 'Crosshair synced across windows' : 'Crosshair independent'}
              onClick={() => setSyncCrosshair((v) => !v)}
              icon={<Crosshair className="h-3 w-3" />}
            />
            <TogglePill
              active={showRail}
              title="Drawing toolbar"
              onClick={() => setShowRail((v) => !v)}
              icon={<PenTool className="h-3 w-3" />}
            />
            <TogglePill
              active={pinnedOnTop}
              title={pinnedOnTop ? 'Unpin always on top' : 'Pin always on top'}
              onClick={handleTogglePin}
              icon={<Pin className="h-3 w-3" />}
            />
            <TogglePill
              active={false}
              title="Dock back to main window"
              onClick={handleDockToMain}
              icon={<CornerDownLeft className="h-3 w-3" />}
              label="Dock"
            />
            <WindowControls />
          </div>
        </header>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          {showRail && <DrawingRailView />}
          <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
            <ChartView
              paneId={initial.winId}
              symbolOverride={symbol}
              timeframeOverride={timeframe}
              isActivePane
              syncCrosshair={syncCrosshair}
            />
          </main>
        </div>
        <AppTooltipLayer />
      </div>
    </MotionConfig>
  );
}

function TogglePill({
  active, title, onClick, icon, label,
}: {
  active: boolean; title: string; onClick: () => void; icon: React.ReactNode; label?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'inline-flex h-[24px] items-center gap-1 rounded-[4px] border px-1.5 text-[10px] font-medium transition-colors cursor-pointer',
        active
          ? 'border-line-focus bg-elevated text-ink'
          : 'border-transparent text-ink-muted hover:bg-hover hover:text-ink-secondary',
      )}
    >
      {icon}
      {label && <span className="hidden sm:inline">{label}</span>}
    </button>
  );
}
