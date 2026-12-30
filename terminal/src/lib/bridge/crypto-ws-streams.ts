import { getSymbolSpec } from '@/constants/symbols';
import { timeframeSeconds } from '@/lib/market/market-series-utils';
import { buildRollingBar, computeSpreadPips, createManagedWebSocket, stripVenuePrefix } from './crypto-ws-base';
import type { LiveTickEvent } from '@/lib/bridge/mt5-mappers';
import type { Bar, Timeframe } from '@/lib/market/market.types';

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

/** Public zero-key Coinbase Exchange real-time ticker WebSocket stream. */
export function startCoinbaseRealtimeStream(
  symbol: string,
  wireTf: Timeframe,
  onTick: (ev: LiveTickEvent) => void,
): () => void {
  const productId = mapCoinbaseWsProduct(symbol);
  if (!productId) return () => {};
  const pipSize = getSymbolSpec(symbol).pipSize;
  const tfSec = Math.max(60, timeframeSeconds(wireTf));
  let curBar: Bar | null = null;

  return createManagedWebSocket({
    getUrl: () => 'wss://ws-feed.exchange.coinbase.com',
    onOpen: (ws) => {
      ws.send(JSON.stringify({ type: 'subscribe', product_ids: [productId], channels: ['ticker'] }));
    },
    onMessage: (raw) => {
      try {
        const d = JSON.parse(raw) as Record<string, unknown>;
        if (d.type !== 'ticker') return;
        const price = Number(d.price) || Number(d.best_bid);
        const bid = Number(d.best_bid) || price;
        const ask = Number(d.best_ask) || bid;
        if (bid <= 0) return;
        const tsMs = typeof d.time === 'string' ? (Date.parse(d.time) || Date.now()) : Date.now();
        curBar = buildRollingBar(curBar, bid, tsMs, tfSec);
        onTick({ source: 'api', symbol, bid, ask, spreadPips: computeSpreadPips(bid, ask, pipSize), timestampMs: tsMs, bar: curBar });
      } catch { /* ignore malformed frame */ }
    },
  });
}

/** Public zero-key OKX v5 real-time ticker WebSocket stream with 25s ping keepalive. */
export function startOkxRealtimeStream(
  symbol: string,
  wireTf: Timeframe,
  onTick: (ev: LiveTickEvent) => void,
): () => void {
  const instId = mapOkxWsInstId(symbol);
  if (!instId) return () => {};
  const pipSize = getSymbolSpec(symbol).pipSize;
  const tfSec = Math.max(60, timeframeSeconds(wireTf));
  let curBar: Bar | null = null;

  return createManagedWebSocket({
    getUrl: () => 'wss://ws.okx.com:8443/ws/v5/public',
    heartbeatIntervalMs: 25_000,
    heartbeatPayload: 'ping',
    onOpen: (ws) => {
      ws.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'tickers', instId }] }));
    },
    onMessage: (raw) => {
      if (raw === 'pong') return;
      try {
        const env = JSON.parse(raw) as { data?: Array<Record<string, unknown>> };
        const row = env.data?.[0];
        if (!row) return;
        const bid = Number(row.bidPx) || Number(row.last);
        const ask = Number(row.askPx) || bid;
        if (bid <= 0) return;
        const tsMs = Number(row.ts) || Date.now();
        curBar = buildRollingBar(curBar, bid, tsMs, tfSec);
        onTick({ source: 'api', symbol, bid, ask, spreadPips: computeSpreadPips(bid, ask, pipSize), timestampMs: tsMs, bar: curBar });
      } catch { /* ignore malformed frame */ }
    },
  });
}
