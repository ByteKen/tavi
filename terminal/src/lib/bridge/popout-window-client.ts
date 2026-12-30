import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '@/lib/bridge/mt5-client';
import { isValidTimeframe } from '@/lib/market/timeframe-utils';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';

export interface PopoutWindowParams {
  winId: string;
  symbol: SymbolCode;
  timeframe: Timeframe;
  syncSymbol: boolean;
  syncCrosshair: boolean;
}

export interface OpenPopoutOptions {
  symbol: SymbolCode;
  timeframe: Timeframe;
  syncSymbol?: boolean;
  syncCrosshair?: boolean;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface PopoutDockEvent {
  winId: string;
  symbol: SymbolCode;
  timeframe: Timeframe;
  zone: 'tab' | 'chart' | 'auto';
}

export interface PopoutDragHoverEvent {
  winId: string;
  symbol: SymbolCode;
  timeframe: Timeframe;
  zone: 'tab' | 'chart' | 'auto' | null;
}

interface InjectedPopoutPayload {
  winId?: string;
  symbol?: string;
  timeframe?: string;
  syncSymbol?: boolean;
  syncCrosshair?: boolean;
}

function readInjectedPopout(): InjectedPopoutPayload | null {
  if (typeof window === 'undefined') return null;
  const raw = (window as unknown as { __TAVI_POPOUT__?: InjectedPopoutPayload }).__TAVI_POPOUT__;
  return raw && typeof raw === 'object' ? raw : null;
}

/**
 * Resolves pop-out window bootstrap parameters from either the native Rust
 * `initialization_script` payload (`window.__TAVI_POPOUT__`) or `?window=chart&...` query params.
 */
export function parsePopoutWindowParams(search: string): PopoutWindowParams | null {
  const injected = readInjectedPopout();
  if (injected) {
    const rawSym = (injected.symbol ?? '').trim();
    const rawTf = (injected.timeframe ?? '').trim();
    return {
      winId: (injected.winId ?? '').trim() || `chart-popout-${Date.now()}`,
      symbol: (rawSym || 'XAUUSD') as SymbolCode,
      timeframe: isValidTimeframe(rawTf) ? (rawTf as Timeframe) : '15m',
      syncSymbol: Boolean(injected.syncSymbol),
      syncCrosshair: injected.syncCrosshair !== false,
    };
  }

  const params = new URLSearchParams(search);
  if (params.get('window') !== 'chart') return null;
  const rawSym = (params.get('symbol') ?? '').trim();
  const rawTf = (params.get('tf') ?? '').trim();
  const winId = (params.get('winId') ?? '').trim() || `chart-popout-${Date.now()}`;
  return {
    winId,
    symbol: (rawSym || 'XAUUSD') as SymbolCode,
    timeframe: isValidTimeframe(rawTf) ? (rawTf as Timeframe) : '15m',
    syncSymbol: params.get('syncSymbol') === '1',
    syncCrosshair: params.get('syncCrosshair') !== '0',
  };
}

/** Opens a native frameless multi-monitor Tauri chart window (or popup window in browser dev). */
export async function openChartPopoutWindow(opts: OpenPopoutOptions): Promise<string | null> {
  const syncSymbol = opts.syncSymbol ?? false;
  const syncCrosshair = opts.syncCrosshair ?? true;

  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string>('open_chart_popout_window', {
      input: {
        symbol: opts.symbol,
        timeframe: opts.timeframe,
        syncSymbol,
        syncCrosshair,
        x: opts.x,
        y: opts.y,
        width: opts.width,
        height: opts.height,
      },
    });
  }

  if (typeof window === 'undefined') return null;
  const winId = `chart-popout-${Date.now()}`;
  const url = `${window.location.origin}${window.location.pathname}?window=chart&winId=${encodeURIComponent(winId)}&symbol=${encodeURIComponent(opts.symbol)}&tf=${encodeURIComponent(opts.timeframe)}&syncSymbol=${syncSymbol ? '1' : '0'}&syncCrosshair=${syncCrosshair ? '1' : '0'}`;
  const left = typeof opts.x === 'number' ? Math.round(opts.x - 480) : 120;
  const top = typeof opts.y === 'number' ? Math.round(opts.y - 30) : 90;
  window.open(url, winId, `popup=yes,width=${opts.width ?? 980},height=${opts.height ?? 640},left=${left},top=${top}`);
  return winId;
}

export async function setPopoutAlwaysOnTop(pinned: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return pinned;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<boolean>('set_popout_always_on_top', { pinned });
}

/** Atomically docks a pop-out chart back into `main` (smart split snap or tab) and closes the pop-out window. */
export async function dockPopoutWindow(
  symbol: SymbolCode,
  timeframe: Timeframe,
  zone: 'tab' | 'chart' | 'auto' = 'auto',
): Promise<void> {
  if (!isTauriRuntime()) {
    window.close();
    return;
  }
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('dock_popout_window', { symbol, timeframe, zone });
}

export async function beginPopoutDrag(symbol: SymbolCode, timeframe: Timeframe): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke('begin_popout_drag', { symbol, timeframe });
}

export async function endPopoutDrag(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke('end_popout_drag');
}

export async function subscribePopoutDockEvents(onDock: (ev: PopoutDockEvent) => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<PopoutDockEvent>('tavi://popout-dock', (e) => { if (e.payload) onDock(e.payload); });
}

export async function subscribePopoutDragHover(onHover: (ev: PopoutDragHoverEvent) => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<PopoutDragHoverEvent>('tavi://popout-drag-hover', (e) => { if (e.payload) onHover(e.payload); });
}
