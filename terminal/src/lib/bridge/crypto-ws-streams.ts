import { getSymbolSpec } from '@/constants/symbols';
import { timeframeSeconds } from '@/lib/market/market-series-utils';
import type { LiveTickEvent } from '@/lib/bridge/mt5-mappers';
import type { Bar, Timeframe } from '@/lib/market/market.types';

function stripVenuePrefix(symbol: string): string {
  const idx = symbol.indexOf(':');
  return idx > 0 ? symbol.slice(idx + 1).trim() : symbol.trim();
}

export function mapCoinbaseWsProduct(symbol: string): string {
  const clean = stripVenuePrefix(symbol).toUpperCase().replace(/[^A-Z0-9/_-]/g, '');
  if (clean.includes('-')) return clean;
  if (clean.includes('/')) return clean.replace('/', '-');
  const flat = clean.replace(/_/g, '');
  for (const q of ['USDT', 'USDC', 'USD']) {
    if (flat.endsWith(q) && flat.length > q.length + 1) return `${flat.slice(0, -q.length)}-USD`;
  }
  return flat;
}

export function mapOkxWsInstId(symbol: string): string {
  const clean = stripVenuePrefix(symbol).toUpperCase().replace(/[^A-Z0-9/_-]/g, '');
  if (clean.includes('-')) {
    const [a, b] = clean.split('-');
    return b === 'USD' ? `${a}-USDT` : clean;
  }
  if (clean.includes('/')) {
    const [a, b] = clean.split('/');
    return b === 'USD' ? `${a}-USDT` : `${a}-${b}`;
  }
  const flat = clean.replace(/_/g, '');
  if (flat.endsWith('USDT') && flat.length > 5) return `${flat.slice(0, -4)}-USDT`;
  if (flat.endsWith('USDC') && flat.length > 5) return `${flat.slice(0, -4)}-USDC`;
  if (flat.endsWith('USD') && flat.length > 4) return `${flat.slice(0, -3)}-USDT`;
  return flat;
}

function buildRollingBar(prev: Bar | null, price: number, tsMs: number, tfSec: number): Bar {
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

/** Public zero-key Coinbase Exchange real-time ticker WebSocket stream. */
export function startCoinbaseRealtimeStream(
  symbol: string,
  wireTf: Timeframe,
  onTick: (ev: LiveTickEvent) => void,
): () => void {
  if (typeof WebSocket === 'undefined') return () => {};
  const productId = mapCoinbaseWsProduct(symbol);
  const pip = Math.max(getSymbolSpec(symbol).pipSize, 1e-6);
  const tfSec = Math.max(60, timeframeSeconds(wireTf));
  let disposed = false;
  let socket: WebSocket | null = null;
  let retryTimer: number | null = null;
  let attempt = 0;
  let curBar: Bar | null = null;

  const scheduleReconnect = () => {
    if (disposed) return;
    attempt += 1;
    retryTimer = window.setTimeout(connect, Math.min(12_000, 1_500 * Math.pow(1.6, Math.min(attempt, 5))));
  };

  const connect = () => {
    if (disposed) return;
    try {
      const ws = new WebSocket('wss://ws-feed.exchange.coinbase.com');
      socket = ws;
      ws.onopen = () => {
        attempt = 0;
        ws.send(JSON.stringify({ type: 'subscribe', product_ids: [productId], channels: ['ticker'] }));
      };
      ws.onmessage = (msg) => {
        if (disposed || typeof msg.data !== 'string') return;
        try {
          const d = JSON.parse(msg.data) as Record<string, unknown>;
          if (d.type !== 'ticker') return;
          const price = Number(d.price) || Number(d.best_bid);
          const bid = Number(d.best_bid) || price;
          const ask = Number(d.best_ask) || bid;
          if (bid <= 0) return;
          const tsMs = typeof d.time === 'string' ? (Date.parse(d.time) || Date.now()) : Date.now();
          curBar = buildRollingBar(curBar, bid, tsMs, tfSec);
          const spreadPips = Math.round((Math.max(0, ask - bid) / pip) * 10) / 10;
          onTick({ source: 'api', symbol, bid, ask, spreadPips, timestampMs: tsMs, bar: curBar });
        } catch { /* ignore malformed frame */ }
      };
      ws.onerror = () => { try { ws.close(); } catch { /* ignore */ } };
      ws.onclose = () => { if (socket === ws) socket = null; scheduleReconnect(); };
    } catch { scheduleReconnect(); }
  };

  connect();
  return () => {
    disposed = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    if (socket) { socket.onclose = null; socket.onerror = null; socket.onmessage = null; try { socket.close(); } catch { /* ignore */ } }
  };
}

/** Public zero-key OKX v5 real-time ticker WebSocket stream. */
export function startOkxRealtimeStream(
  symbol: string,
  wireTf: Timeframe,
  onTick: (ev: LiveTickEvent) => void,
): () => void {
  if (typeof WebSocket === 'undefined') return () => {};
  const instId = mapOkxWsInstId(symbol);
  const pip = Math.max(getSymbolSpec(symbol).pipSize, 1e-6);
  const tfSec = Math.max(60, timeframeSeconds(wireTf));
  let disposed = false;
  let socket: WebSocket | null = null;
  let retryTimer: number | null = null;
  let attempt = 0;
  let curBar: Bar | null = null;

  const scheduleReconnect = () => {
    if (disposed) return;
    attempt += 1;
    retryTimer = window.setTimeout(connect, Math.min(12_000, 1_500 * Math.pow(1.6, Math.min(attempt, 5))));
  };

  const connect = () => {
    if (disposed) return;
    try {
      const ws = new WebSocket('wss://ws.okx.com:8443/ws/v5/public');
      socket = ws;
      ws.onopen = () => {
        attempt = 0;
        ws.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'tickers', instId }] }));
      };
      ws.onmessage = (msg) => {
        if (disposed || typeof msg.data !== 'string') return;
        try {
          const env = JSON.parse(msg.data) as { data?: Array<Record<string, unknown>> };
          const row = env.data?.[0];
          if (!row) return;
          const bid = Number(row.bidPx) || Number(row.last);
          const ask = Number(row.askPx) || bid;
          if (bid <= 0) return;
          const tsMs = Number(row.ts) || Date.now();
          curBar = buildRollingBar(curBar, bid, tsMs, tfSec);
          const spreadPips = Math.round((Math.max(0, ask - bid) / pip) * 10) / 10;
          onTick({ source: 'api', symbol, bid, ask, spreadPips, timestampMs: tsMs, bar: curBar });
        } catch { /* ignore malformed frame */ }
      };
      ws.onerror = () => { try { ws.close(); } catch { /* ignore */ } };
      ws.onclose = () => { if (socket === ws) socket = null; scheduleReconnect(); };
    } catch { scheduleReconnect(); }
  };

  connect();
  return () => {
    disposed = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    if (socket) { socket.onclose = null; socket.onerror = null; socket.onmessage = null; try { socket.close(); } catch { /* ignore */ } }
  };
}
