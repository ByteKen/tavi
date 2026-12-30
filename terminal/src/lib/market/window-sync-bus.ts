import { isTauriRuntime } from '@/lib/bridge/mt5-client';
import type { DrawingRevealState } from '@/components/features/chart/primitives/drawing-reveal-utils';
import type { AppThemeId } from '@/constants/app-themes';
import type { DrawingItem } from '@/lib/drawings/drawing.types';
import type { SymbolCode, Timeframe } from './market.types';

export type WindowSyncMessage =
  | { kind: 'crosshair'; sourceId: string; paneId: string; symbol: SymbolCode; timeSec: number | null; price: number | null }
  | { kind: 'symbol'; sourceId: string; symbol: SymbolCode }
  | { kind: 'drawings'; sourceId: string; drawings: DrawingItem[]; reveal?: DrawingRevealState | null }
  | { kind: 'plan-reveal'; sourceId: string; reveal: DrawingRevealState | null }
  | { kind: 'theme'; sourceId: string; appTheme: AppThemeId }
  | { kind: 'popout-symbol'; sourceId: string; symbol: SymbolCode | null }
  | { kind: 'dock-tab'; sourceId: string; symbol: SymbolCode; timeframe: Timeframe };

type WindowSyncPayload =
  | { kind: 'crosshair'; paneId: string; symbol: SymbolCode; timeSec: number | null; price: number | null }
  | { kind: 'symbol'; symbol: SymbolCode }
  | { kind: 'drawings'; drawings: DrawingItem[]; reveal?: DrawingRevealState | null }
  | { kind: 'plan-reveal'; reveal: DrawingRevealState | null }
  | { kind: 'theme'; appTheme: AppThemeId }
  | { kind: 'popout-symbol'; symbol: SymbolCode | null }
  | { kind: 'dock-tab'; symbol: SymbolCode; timeframe: Timeframe };

const CHANNEL_NAME = 'tavi.window.sync.v1';
const CROSSHAIR_IPC_INTERVAL_MS = 16;

function resolveInstanceId(): string {
  if (typeof window === 'undefined') return 'ssr';
  const injected = (window as unknown as { __TAVI_POPOUT__?: { winId?: string } }).__TAVI_POPOUT__;
  if (injected?.winId) return injected.winId;
  return new URLSearchParams(window.location.search).get('winId') || `main-${Math.random().toString(36).slice(2, 8)}`;
}

const INSTANCE_ID = resolveInstanceId();

type Listener = (msg: WindowSyncMessage) => void;
const listeners = new Set<Listener>();
let channel: BroadcastChannel | null = null;
let tauriListening = false;
let cachedInvoke: ((cmd: string, args?: Record<string, unknown>) => Promise<unknown>) | null = null;
let lastCrosshairRelayMs = 0;

function dispatchInbound(data: WindowSyncMessage | null | undefined): void {
  if (!data || typeof data !== 'object' || data.sourceId === INSTANCE_ID) return;
  for (const fn of listeners) fn(data);
}

function ensureTransport(): void {
  if (isTauriRuntime()) {
    if (tauriListening) return;
    tauriListening = true;
    void import('@tauri-apps/api/event')
      .then(({ listen }) => listen<WindowSyncMessage>('tavi://window-sync', (ev) => dispatchInbound(ev.payload)))
      .catch(() => { tauriListening = false; });
    return;
  }
  if (channel || typeof BroadcastChannel === 'undefined') return;
  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (ev: MessageEvent<WindowSyncMessage>) => dispatchInbound(ev.data);
  } catch {
    channel = null;
  }
}

export function getWindowInstanceId(): string {
  return INSTANCE_ID;
}

/**
 * Broadcasts cross-window sync payloads via native Rust IPC (`tavi://window-sync`) inside Tauri
 * so Windows WebView2, macOS WKWebView, and Linux WebKitGTK stay 100% synced even under COOP/COEP.
 */
export function broadcastWindowSync(payload: WindowSyncPayload): void {
  const msg = { ...payload, sourceId: INSTANCE_ID };

  if (isTauriRuntime()) {
    if (payload.kind === 'crosshair' && payload.timeSec !== null) {
      const now = performance.now();
      if (now - lastCrosshairRelayMs < CROSSHAIR_IPC_INTERVAL_MS) return;
      lastCrosshairRelayMs = now;
    }
    if (cachedInvoke) {
      void cachedInvoke('relay_window_sync', { payload: msg }).catch(() => {});
      return;
    }
    void import('@tauri-apps/api/core')
      .then(({ invoke }) => {
        cachedInvoke = invoke;
        return invoke('relay_window_sync', { payload: msg });
      })
      .catch(() => {});
    return;
  }

  ensureTransport();
  if (!channel) return;
  try {
    channel.postMessage(msg);
  } catch {
    // Ignore closed channel or cloning errors
  }
}

export function subscribeWindowSync(listener: Listener): () => void {
  ensureTransport();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Tracks symbols currently displayed in detached pop-out windows so the main MT5 stream subscribes them too. */
const externalSymbols = new Map<string, SymbolCode>();
const externalListeners = new Set<() => void>();

export function updatePopoutExternalSymbol(sourceId: string, symbol: SymbolCode | null): void {
  const prev = externalSymbols.get(sourceId) ?? null;
  if (prev === symbol) return;
  if (symbol) externalSymbols.set(sourceId, symbol);
  else externalSymbols.delete(sourceId);
  for (const fn of externalListeners) fn();
}

export function getPopoutExternalSymbols(): SymbolCode[] {
  return Array.from(new Set(externalSymbols.values()));
}

export function subscribePopoutExternalSymbols(listener: () => void): () => void {
  externalListeners.add(listener);
  return () => { externalListeners.delete(listener); };
}
