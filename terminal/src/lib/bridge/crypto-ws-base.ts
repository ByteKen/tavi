import type { Bar } from '@/lib/market/market.types';

export interface ManagedWsConfig {
  getUrl: (endpointIdx: number) => string;
  endpointCount?: number;
  onOpen?: (ws: WebSocket) => void;
  onMessage: (raw: string) => void;
  heartbeatIntervalMs?: number;
  heartbeatPayload?: string;
}

export function stripVenuePrefix(symbol: string): string {
  const idx = symbol.indexOf(':');
  return idx > 0 ? symbol.slice(idx + 1).trim() : symbol.trim();
}

export function computeSpreadPips(bid: number, ask: number, pipSize: number): number {
  const pip = Math.max(pipSize, 1e-6);
  return Math.round((Math.max(0, ask - bid) / pip) * 10) / 10;
}

export function buildRollingBar(prev: Bar | null, price: number, tsMs: number, tfSec: number): Bar {
  const bucket = Math.floor(tsMs / 1000 / tfSec) * tfSec;
  if (prev && prev.time === bucket) {
    return {
      ...prev,
      high: Math.max(prev.high, price),
      low: Math.min(prev.low, price),
      close: price,
      volume: prev.volume + 1,
    };
  }
  return { time: bucket, open: price, high: price, low: price, close: price, volume: 1 };
}

/**
 * Shared reconnect + optional keepalive WebSocket runner for public zero-key crypto streams.
 * Prevents timer leaks on rapid symbol switches and supports multi-endpoint failover.
 */
export function createManagedWebSocket(cfg: ManagedWsConfig): () => void {
  if (typeof WebSocket === 'undefined') return () => {};
  const count = Math.max(1, cfg.endpointCount ?? 1);
  let disposed = false;
  let socket: WebSocket | null = null;
  let retryTimer: number | null = null;
  let pingTimer: number | null = null;
  let endpointIdx = 0;
  let attempt = 0;

  const clearTimers = () => {
    if (retryTimer !== null) { window.clearTimeout(retryTimer); retryTimer = null; }
    if (pingTimer !== null) { window.clearInterval(pingTimer); pingTimer = null; }
  };

  const scheduleReconnect = () => {
    if (disposed || retryTimer !== null) return;
    attempt += 1;
    endpointIdx = (endpointIdx + 1) % count;
    const baseDelay = Math.min(12_000, 1_500 * Math.pow(1.6, Math.min(attempt, 5)));
    const jitter = Math.round(baseDelay * (0.85 + Math.random() * 0.3));
    retryTimer = window.setTimeout(() => { retryTimer = null; connect(); }, jitter);
  };

  const connect = () => {
    if (disposed) return;
    try {
      const ws = new WebSocket(cfg.getUrl(endpointIdx));
      socket = ws;
      ws.onopen = () => {
        if (disposed || socket !== ws) return;
        attempt = 0;
        cfg.onOpen?.(ws);
        if (cfg.heartbeatIntervalMs && cfg.heartbeatPayload) {
          if (pingTimer !== null) window.clearInterval(pingTimer);
          const payload = cfg.heartbeatPayload;
          pingTimer = window.setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              try { ws.send(payload); } catch { /* reconnect via onclose */ }
            }
          }, cfg.heartbeatIntervalMs);
        }
      };
      ws.onmessage = (msg) => {
        if (disposed || typeof msg.data !== 'string') return;
        cfg.onMessage(msg.data);
      };
      ws.onerror = () => { try { ws.close(); } catch { /* ignore */ } };
      ws.onclose = () => {
        if (socket === ws) {
          socket = null;
          if (pingTimer !== null) { window.clearInterval(pingTimer); pingTimer = null; }
          scheduleReconnect();
        }
      };
    } catch {
      scheduleReconnect();
    }
  };

  connect();
  return () => {
    disposed = true;
    clearTimers();
    if (socket) {
      socket.onopen = null;
      socket.onclose = null;
      socket.onerror = null;
      socket.onmessage = null;
      try { socket.close(); } catch { /* ignore */ }
      socket = null;
    }
  };
}
