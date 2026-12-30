import { getSymbolSpec } from '@/constants/symbols';
import { computeSpreadPips, createManagedWebSocket, stripVenuePrefix } from './crypto-ws-base';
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
  const clean = stripVenuePrefix(symbol).toUpperCase().replace(/[^A-Z0-9]/g, '');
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
  const wsSym = mapBinanceWsSymbol(symbol);
  if (!wsSym) return () => {};
  const interval = mapBinanceWsInterval(wireTf);
  const streams = `${wsSym}@bookTicker/${wsSym}@kline_${interval}`;
  const pipSize = getSymbolSpec(symbol).pipSize;
  let lastBid = 0;
  let lastAsk = 0;
  let lastBar: Bar | null = null;

  const emit = (tsMs: number) => {
    if (!lastBar || lastBid <= 0) return;
    const ask = lastAsk > 0 ? lastAsk : lastBid;
    onTick({
      source: 'api',
      symbol,
      bid: lastBid,
      ask,
      spreadPips: computeSpreadPips(lastBid, ask, pipSize),
      timestampMs: tsMs,
      bar: {
        ...lastBar,
        close: lastBid,
        high: Math.max(lastBar.high, lastBid),
        low: Math.min(lastBar.low, lastBid),
      },
    });
  };

  return createManagedWebSocket({
    endpointCount: WS_ENDPOINTS.length,
    getUrl: (idx) => `${WS_ENDPOINTS[idx]}?streams=${streams}`,
    onMessage: (raw) => {
      try {
        const env = JSON.parse(raw) as { stream?: string; data?: Record<string, unknown> };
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
      } catch { /* ignore malformed frames */ }
    },
  });
}
