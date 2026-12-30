import { useEffect, useState } from 'react';
import { AnimatePresence, MotionConfig } from 'motion/react';
import { GhostProposalModal } from '@/components/features/agent/ghost-proposal-modal';
import { AlertModal } from '@/components/features/alerts/alert-modal';
import { AlertToastStack } from '@/components/features/alerts/alert-toast-stack';
import { HistoryCalendarModal } from '@/components/features/blotter/history-calendar-modal';
import { NewsCalendarModal } from '@/components/features/blotter/news-calendar-modal';
import { JournalModal } from '@/components/features/journal/journal-modal';
import { PostTradeQuickTagCard } from '@/components/features/journal/post-trade-quick-tag-card';
import { ScriptEditorModal } from '@/components/features/script/script-editor-modal';
import { SettingsModal } from '@/components/features/settings/settings-modal';
import { BootSplashOverlay } from '@/components/features/terminal/boot-splash-overlay';
import { CommandPaletteModal } from '@/components/features/terminal/command-palette-modal';
import { ConnectMt5Modal } from '@/components/features/terminal/connect-mt5-modal';
import { IndicatorsModal } from '@/components/features/terminal/indicators-modal';
import { PopoutDockOverlay } from '@/components/features/terminal/popout-dock-overlay';
import { TerminalScreen } from '@/components/features/terminal/terminal-screen';
import { UpdateChangelogModal } from '@/components/features/terminal/update-changelog-modal';
import { AppToastStack } from '@/components/shared/app-toast-stack';
import { AppTooltipLayer } from '@/components/shared/app-tooltip-layer';
import { EditableContextMenu } from '@/components/shared/editable-context-menu';
import { useAgentBridge } from '@/hooks/use-agent-bridge';
import { useAlertEngine } from '@/hooks/use-alert-engine';
import { useAppToastBridge } from '@/hooks/use-app-toast-bridge';
import { useChatWatchEngine } from '@/hooks/use-chat-watch-engine';
import { useMarketStream } from '@/hooks/use-market-stream';
import { usePostTradeQuickTag } from '@/hooks/use-post-trade-quick-tag';
import { useWindowSyncBridge } from '@/hooks/use-window-sync-bridge';
import { isTauriRuntime, mt5Client } from '@/lib/bridge/mt5-client';
import { isWindowsDesktop } from '@/lib/platform';
import { saveWorkspacePrefs } from '@/lib/persistence/chart-state-storage';
import { loadCloseToTray } from '@/lib/persistence/mt5-accounts-storage';
import {
  applyUiScale,
  formatUiScalePct,
  loadUiScale,
  stepUiScale,
  subscribeUiScale,
  UI_SCALE_DEFAULT,
} from '@/lib/persistence/ui-scale-storage';
import { workspaceStorage } from '@/lib/persistence/workspace-storage';
import { applyAppThemeDom } from '@/constants/app-themes';
import { useDrawingStore } from '@/stores/drawing-state';
import { toast } from '@/stores/toast-state';
import { applyMotionPresetDom, useUiPrefsStore } from '@/stores/ui-prefs-state';
import { useUpdateStore } from '@/stores/update-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { EditableContextMenuState, EditableElement } from '@/components/shared/editable-context-menu';

const NON_TEXT_INPUT_TYPES = new Set([
  'button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit',
]);

export function RootLayout() {
  const symbol = useWorkspaceStore((s) => s.symbol);
  const timeframe = useWorkspaceStore((s) => s.timeframe);
  const appTheme = useUiPrefsStore((s) => s.prefs.appTheme);
  const motionPreset = useUiPrefsStore((s) => s.prefs.motionPreset);
  const [editableMenu, setEditableMenu] = useState<EditableContextMenuState | null>(null);

  useEffect(() => { applyAppThemeDom(appTheme); }, [appTheme]);
  useEffect(() => { applyMotionPresetDom(motionPreset); }, [motionPreset]);

  useMarketStream(symbol, timeframe);
  useAgentBridge(symbol, timeframe);
  useAlertEngine();
  useChatWatchEngine();
  useAppToastBridge();
  usePostTradeQuickTag();
  useWindowSyncBridge({ role: 'main' });

  useEffect(() => {
    const saved = loadUiScale();
    if (saved !== UI_SCALE_DEFAULT) applyUiScale(saved, 'boot');
    const unsubScale = subscribeUiScale((next, source) => {
      if (source !== 'user') return;
      toast.info(`UI Scale · ${formatUiScalePct(next)}`, undefined, { dedupeKey: 'ui-scale', icon: 'scale', durationMs: 1400 });
    });
    const onZoomKey = (e: KeyboardEvent) => {
      if (!isTauriRuntime() || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key === '=' || e.key === '+' || e.code === 'NumpadAdd') {
        e.preventDefault(); applyUiScale(stepUiScale(loadUiScale(), 1));
      } else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
        e.preventDefault(); applyUiScale(stepUiScale(loadUiScale(), -1));
      } else if (e.key === '0' || e.code === 'Numpad0') {
        e.preventDefault(); applyUiScale(UI_SCALE_DEFAULT);
      }
    };
    const onContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      const editable = resolveEditableContextTarget(e.target);
      // WKWebView (macOS) & WebKitGTK (Linux) block `navigator.clipboard.readText()` under `tauri://`,
      // so preserve the native dark-mode editable menu on Unix while hiding browser menus elsewhere.
      if (editable && !isWindowsDesktop()) {
        setEditableMenu(null);
        return;
      }
      e.preventDefault();
      setEditableMenu(editable ? { x: e.clientX, y: e.clientY, target: editable } : null);
    };
    window.addEventListener('keydown', onZoomKey);
    window.addEventListener('contextmenu', onContextMenu);
    return () => {
      unsubScale();
      window.removeEventListener('keydown', onZoomKey);
      window.removeEventListener('contextmenu', onContextMenu);
    };
  }, []);

  useEffect(() => {
    void mt5Client.setCloseToTray(loadCloseToTray()).catch(() => {});
    const updates = useUpdateStore.getState();
    void updates.initRuntimeVersions().then(() => {
      if (isTauriRuntime()) void useUpdateStore.getState().checkForUpdates('boot');
    });
    void workspaceStorage.load().then((snap) => {
      useDrawingStore.getState().hydrate(snap?.drawings);
      if (snap) {
        useWorkspaceStore.getState().hydrateRecords(snap.history, snap.journal);
      }
    });
    let prevKey = '';
    let saveTimer: number | null = null;
    const unsub = useWorkspaceStore.subscribe((s) => {
      const prefs = {
        symbol: s.symbol, timeframe: s.timeframe, chartPanMode: s.chartPanMode,
        showEma: s.showEma, showVwap: s.showVwap, showVolume: s.showVolume,
        magnetSnap: s.magnetSnap, drawingsLocked: s.drawingsLocked, drawingsVisible: s.drawingsVisible,
        rightDockTab: s.rightDockTab, rightDockOpen: s.rightDockOpen, rightDockWidth: s.rightDockWidth,
        blotterTab: s.blotterTab, blotterOpen: s.blotterOpen, blotterHeight: s.blotterHeight,
      };
      const key = JSON.stringify(prefs);
      if (key !== prevKey) {
        prevKey = key;
        if (saveTimer !== null) window.clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => {
          saveTimer = null;
          saveWorkspacePrefs(prefs);
        }, 250);
      }
    });
    return () => {
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      unsub();
    };
  }, []);

  const motionTransition =
    motionPreset === 'reduced'
      ? { duration: 0 }
      : motionPreset === 'relaxed'
        ? { duration: 0.28, ease: [0.16, 1, 0.3, 1] as const }
        : { duration: 0.11, ease: [0.16, 1, 0.3, 1] as const };

  return (
    <MotionConfig reducedMotion={motionPreset === 'reduced' ? 'always' : 'user'} transition={motionTransition}>
      <div className="h-screen w-screen overflow-hidden bg-surface text-ink">
        <TerminalScreen />

        <ConnectMt5Modal />
        <CommandPaletteModal />
        <IndicatorsModal />
        <SettingsModal />
        <HistoryCalendarModal />
        <NewsCalendarModal />
        <JournalModal />
        <ScriptEditorModal />
        <AlertModal />
        <GhostProposalModal />
        <AlertToastStack />
        <PostTradeQuickTagCard />
        <AppToastStack />
        <AppTooltipLayer />
        <UpdateChangelogModal />
        <PopoutDockOverlay />
        <BootSplashOverlay />

        <AnimatePresence>
          {editableMenu && (
            <EditableContextMenu
              menu={editableMenu}
              onClose={() => setEditableMenu(null)}
            />
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}

function resolveEditableContextTarget(target: EventTarget | null): EditableElement | null {
  const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  const editable = el?.closest('textarea, input');
  if (editable instanceof HTMLTextAreaElement && !editable.disabled) return editable;
  if (editable instanceof HTMLInputElement && !editable.disabled && !NON_TEXT_INPUT_TYPES.has(editable.type)) {
    return editable;
  }
  return null;
}
