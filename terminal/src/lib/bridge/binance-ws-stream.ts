import { getSymbolSpec } from '@/constants/symbols';
import type { LiveTickEvent } from '@/lib/bridge/mt5-mappers';
import type { Bar } from '@/lib/market/market.types';

const WS_ENDPOINTS = [
  'wss://data-stream.binance.vision/stream',
  'wss://stream.binance.com:9443/stream',
];

const USD_TO_USDT_BASES = new Set([
  'BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'ADA', 'DOGE', 'AVAX', 'LINK', 'DOT', 'LTC',
  'SUI', 'TON', 'NEAR', 'APT', 'ARB', 'OP', 'UNI', 'AAVE', 'PAXG', 'EUR', 'GBP', 'AUD',
]);

export function mapBinanceWsSymbol(symbol: string): string {
  const colonIdx = symbol.indexOf(':');
  const raw = colonIdx > 0 ? symbol.slice(colonIdx + 1) : symbol;
  const clean = raw.trim().toUpperCase().replace(/[/_-]/g, '');
  if (clean.endsWith('USDT') || clean.endsWith('USDC') || clean.endsWith('FDUSD') || clean.endsWith('BTC')) {
    return clean.toLowerCase();
  }
  if (clean.endsWith('USD')) {
    const base = clean.slice(0, -3);
    if (USD_TO_USDT_BASES.has(base)) return `${base}USDT`.toLowerCase();
  }
  return clean.toLowerCase();
}

export function mapBinanceWsInterval(tf: string): string {
  const map: Record<string, string> = {
    '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m',
    '1H': '1h', '2H': '2h', '4H': '4h', '6H': '6h', '8H': '8h', '12H': '12h',
    '1D': '1d', '1W': '1w', '1M': '1M',
  };
  return map[tf] ?? '15m';
}

/**
 * Opens a public zero-key Binance combined WebSocket (`bookTicker` + `kline`) for sub-second
 * real-time chart updates, automatically falling back across global endpoints on disconnect.
 */
export function startBinanceRealtimeStream(
  symbol: string,
  wireTf: string,
  onTick: (ev: LiveTickEvent) => void,
): () => void {
  if (typeof WebSocket === 'undefined') return () => {};

  const wsSym = mapBinanceWsSymbol(symbol);
  const interval = mapBinanceWsInterval(wireTf);
  const streams = `${wsSym}@bookTicker/${wsSym}@kline_${interval}`;
  const spec = getSymbolSpec(symbol);
  const pip = Math.max(spec.pipSize, 1e-6);

  let disposed = false;
  let socket: WebSocket | null = null;
  let retryTimer: number | null = null;
  let endpointIdx = 0;
  let attempt = 0;
  let lastBid = 0;
  let lastAsk = 0;
  let lastBar: Bar | null = null;

  const scheduleReconnect = () => {
    if (disposed) return;
    attempt += 1;
    endpointIdx = (endpointIdx + 1) % WS_ENDPOINTS.length;
    const delayMs = Math.min(12_000, 1_500 * Math.pow(1.6, Math.min(attempt, 5)));
    retryTimer = window.setTimeout(connect, delayMs);
  };

  const emit = (tsMs: number) => {
    if (!lastBar || lastBid <= 0) return;
    const ask = lastAsk > 0 ? lastAsk : lastBid;
    const spreadPips = Math.round((Math.max(0, ask - lastBid) / pip) * 10) / 10;
    onTick({
      source: 'api',
      symbol,
      bid: lastBid,
      ask,
      spreadPips,
      timestampMs: tsMs,
      bar: {
        ...lastBar,
        close: lastBid,
        high: Math.max(lastBar.high, lastBid),
        low: Math.min(lastBar.low, lastBid),
      },
    });
  };

  const connect = () => {
    if (disposed) return;
    const url = `${WS_ENDPOINTS[endpointIdx]}?streams=${streams}`;
    try {
      const ws = new WebSocket(url);
      socket = ws;
      ws.onopen = () => { attempt = 0; };
      ws.onmessage = (msg) => {
        if (disposed || typeof msg.data !== 'string') return;
        try {
          const env = JSON.parse(msg.data) as { stream?: string; data?: Record<string, unknown> };
          const data = env.data;
          if (!data) return;
          if (env.stream?.endsWith('@bookTicker')) {
            const b = Number(data.b);
            const a = Number(data.a);
            if (b > 0) {
              lastBid = b;
              lastAsk = a > 0 ? a : b;
              emit(Date.now());
            }
          } else if (data.k && typeof data.k === 'object') {
            const k = data.k as Record<string, unknown>;
            const open = Number(k.o);
            const high = Number(k.h);
            const low = Number(k.l);
            const close = Number(k.c);
            const time = Math.floor(Number(k.t) / 1000);
            const volume = Math.max(0, Math.round(Number(k.v) || 0));
            if (time > 0 && open > 0 && close > 0) {
              lastBar = { time, open, high, low, close, volume };
              if (lastBid <= 0) { lastBid = close; lastAsk = close; }
              emit(Number(data.E) || Date.now());
            }
          }
        } catch {
          // Ignore malformed frames
        }
      };
      ws.onerror = () => { try { ws.close(); } catch { /* ignore */ } };
      ws.onclose = () => {
        if (socket === ws) socket = null;
        scheduleReconnect();
      };
    } catch {
      scheduleReconnect();
    }
  };

  connect();

  return () => {
    disposed = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    if (socket) {
      socket.onclose = null;
      socket.onerror = null;
      socket.onmessage = null;
      try { socket.close(); } catch { /* ignore */ }
      socket = null;
    }
  };
}
