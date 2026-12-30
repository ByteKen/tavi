import { useEffect, useRef } from 'react';
import { hasActiveReveal } from '@/components/features/chart/primitives/drawing-reveal-utils';
import { subscribePopoutDockEvents } from '@/lib/bridge/popout-window-client';
import { publishSyncedCrosshair } from '@/lib/market/chart-crosshair-bus';
import {
  broadcastWindowSync,
  subscribeWindowSync,
  updatePopoutExternalSymbol,
} from '@/lib/market/window-sync-bus';
import { useAgentStore } from '@/stores/agent-state';
import { useChartLayoutStore } from '@/stores/chart-layout-state';
import { useChartTabsStore } from '@/stores/chart-tabs-state';
import { useDrawingStore } from '@/stores/drawing-state';
import { toast } from '@/stores/toast-state';
import { useUiPrefsStore } from '@/stores/ui-prefs-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';

interface UseWindowSyncBridgeOptions {
  role: 'main' | 'popout';
  syncSymbol?: boolean;
  onRemoteSymbol?: (symbol: SymbolCode) => void;
}

function handleMainDockRequest(symbol: SymbolCode, timeframe: Timeframe, zone: 'tab' | 'chart' | 'auto'): void {
  if (zone === 'tab') {
    useChartTabsStore.getState().dockTab(symbol, timeframe);
    toast.info('Docked to chart tabs', `${symbol} · ${timeframe}`, { dedupeKey: 'chart-dock' });
    return;
  }
  const placed = useChartLayoutStore.getState().dockChartIntoSplit(symbol, timeframe);
  if (placed === 'pane') {
    toast.info('Snapped into split layout', `${symbol} · ${timeframe}`, { dedupeKey: 'chart-dock' });
  } else {
    useChartTabsStore.getState().dockTab(symbol, timeframe);
    toast.info('Docked to chart tabs', `${symbol} · ${timeframe}`, { dedupeKey: 'chart-dock' });
  }
}

/**
 * Keeps detached pop-out windows and the main workstation in lockstep over BroadcastChannel + native Tauri IPC:
 * 120 FPS cross-monitor crosshair, live shared drawings, theme sync, symbol linking, and atomic re-docking.
 */
export function useWindowSyncBridge({
  role,
  syncSymbol = false,
  onRemoteSymbol,
}: UseWindowSyncBridgeOptions): void {
  const suppressDrawingRef = useRef(false);
  const suppressRevealRef = useRef(false);
  const suppressThemeRef = useRef(false);
  const optsRef = useRef({ role, syncSymbol, onRemoteSymbol });
  optsRef.current = { role, syncSymbol, onRemoteSymbol };

  useEffect(() => {
    const unsubRemote = subscribeWindowSync((msg) => {
      if (msg.kind === 'crosshair') {
        publishSyncedCrosshair(
          {
            sourcePaneId: `remote:${msg.sourceId}:${msg.paneId}`,
            symbol: msg.symbol,
            timeSec: msg.timeSec,
            price: msg.price,
          },
          true,
        );
        return;
      }

      if (msg.kind === 'plan-reveal') {
        suppressRevealRef.current = true;
        try {
          useAgentStore.getState().applyRemoteReveal(msg.reveal);
        } finally {
          suppressRevealRef.current = false;
        }
        return;
      }

      if (msg.kind === 'drawings') {
        if (msg.reveal) {
          suppressRevealRef.current = true;
          try {
            useAgentStore.getState().applyRemoteReveal(msg.reveal);
          } finally {
            suppressRevealRef.current = false;
          }
        }
        suppressDrawingRef.current = true;
        try {
          useDrawingStore.setState({ drawings: msg.drawings });
        } finally {
          suppressDrawingRef.current = false;
        }
        return;
      }

      if (msg.kind === 'theme') {
        if (useUiPrefsStore.getState().prefs.appTheme !== msg.appTheme) {
          suppressThemeRef.current = true;
          try {
            useUiPrefsStore.getState().updatePrefs({ appTheme: msg.appTheme });
          } finally {
            suppressThemeRef.current = false;
          }
        }
        return;
      }

      if (msg.kind === 'symbol' && optsRef.current.role === 'popout' && optsRef.current.syncSymbol) {
        optsRef.current.onRemoteSymbol?.(msg.symbol);
        return;
      }

      if (msg.kind === 'popout-symbol' && optsRef.current.role === 'main') {
        updatePopoutExternalSymbol(msg.sourceId, msg.symbol);
        return;
      }

      if (msg.kind === 'dock-tab' && optsRef.current.role === 'main') {
        handleMainDockRequest(msg.symbol, msg.timeframe, 'auto');
      }
    });

    let active = true;
    let unsubNativeDock = () => {};
    if (role === 'main') {
      void subscribePopoutDockEvents((ev) => {
        if (!active) return;
        updatePopoutExternalSymbol(ev.winId, null);
        handleMainDockRequest(ev.symbol, ev.timeframe, ev.zone);
      }).then((fn) => {
        if (active) unsubNativeDock = fn;
        else fn();
      });
    }

    const unsubReveal = useAgentStore.subscribe((state, prev) => {
      if (suppressRevealRef.current || state.planReveal === prev.planReveal) return;
      broadcastWindowSync({ kind: 'plan-reveal', reveal: state.planReveal });
    });

    const unsubDrawings = useDrawingStore.subscribe((state, prev) => {
      if (suppressDrawingRef.current || state.drawings === prev.drawings) return;
      const rev = useAgentStore.getState().planReveal;
      const activeReveal = rev && hasActiveReveal(rev, Math.max(0, Date.now() - rev.startedAtMs)) ? rev : undefined;
      broadcastWindowSync({ kind: 'drawings', drawings: state.drawings, reveal: activeReveal });
    });

    const unsubTheme = useUiPrefsStore.subscribe((state, prev) => {
      if (suppressThemeRef.current || state.prefs.appTheme === prev.prefs.appTheme) return;
      broadcastWindowSync({ kind: 'theme', appTheme: state.prefs.appTheme });
    });

    let unsubWsSymbol: (() => void) | undefined;
    if (role === 'main') {
      unsubWsSymbol = useWorkspaceStore.subscribe((state, prev) => {
        if (state.symbol !== prev.symbol) {
          broadcastWindowSync({ kind: 'symbol', symbol: state.symbol });
        }
      });
    }

    return () => {
      active = false;
      unsubRemote();
      unsubNativeDock();
      unsubReveal();
      unsubDrawings();
      unsubTheme();
      unsubWsSymbol?.();
    };
  }, [role]);
}
