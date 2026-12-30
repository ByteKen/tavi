import { getSymbolSpec } from '@/constants/symbols';
import { startBinanceRealtimeStream } from '@/lib/bridge/binance-ws-stream';
import { startCoinbaseRealtimeStream, startOkxRealtimeStream } from '@/lib/bridge/crypto-ws-streams';
import { dataSourceClient } from '@/lib/bridge/data-source-client';
import { extractErrorMessage } from '@/lib/bridge/mt5-client';
import { recordBrokerTickTime } from '@/lib/market/chart-time-utils';
import {
  getMarketDataset, INITIAL_HISTORY_BARS, setMarketDataset,
} from '@/lib/market/market-history-cache';
import { barTimeMatchesTimeframe, timeframeSeconds, upsertLiveBar } from '@/lib/market/market-series-utils';
import { tickBus } from '@/lib/market/tick-bus';
import { mergeLiveTickIntoResampledBar, resampleBars, resolveFetchPlan } from '@/lib/market/timeframe-utils';
import type { LiveTickEvent } from '@/lib/bridge/mt5-mappers';
import type { MarketDataset } from '@/lib/market/market-series-utils';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';
import type { DataSourceKind } from '@/lib/bridge/data-source-client';

const EMPTY_BAR = { time: 0, open: 0, high: 0, low: 0, close: 0, volume: 0 };

export function isNonRetryableHistoryError(msg: string): boolean {
  return /rate limit|quota|credit|429|api key|not configured|invalid/i.test(msg);
}

export function startRealtimeCryptoStream(
  provider: 'binance' | 'coinbase' | 'okx',
  symbol: SymbolCode,
  timeframe: Timeframe,
  onTick: (ev: LiveTickEvent) => void,
): () => void {
  const plan = resolveFetchPlan(timeframe);
  if (provider === 'binance') return startBinanceRealtimeStream(symbol, plan.wireTf, onTick);
  if (provider === 'coinbase') return startCoinbaseRealtimeStream(symbol, plan.wireTf, onTick);
  return startOkxRealtimeStream(symbol, plan.wireTf, onTick);
}

export function ingestNormalizedLiveTick(params: {
  ev: LiveTickEvent;
  activeSource: DataSourceKind;
  symbol: SymbolCode;
  timeframe: Timeframe;
  allowExactBarMatch: boolean;
  lastTickTs: Map<string, number>;
}): void {
  const { ev, activeSource, symbol, timeframe, allowExactBarMatch, lastTickTs } = params;
  const isMt5Mode = activeSource === 'mt5';
  if ((ev.source === 'mt5' && !isMt5Mode) || (ev.source === 'api' && isMt5Mode)) return;

  const prevTs = lastTickTs.get(ev.symbol) ?? 0;
  if (ev.timestampMs > 0 && prevTs > 0 && ev.timestampMs + 250 < prevTs) return;
  if (ev.timestampMs > 0) {
    lastTickTs.set(ev.symbol, ev.timestampMs);
    recordBrokerTickTime(ev.timestampMs, Date.now(), ev.symbol);
  }

  const spec = getSymbolSpec(symbol);
  const plan = resolveFetchPlan(timeframe);
  const stepSec = timeframeSeconds(plan.nativeTf);
  const mid = Number(((ev.bid + ev.ask) / 2).toFixed(spec.precision));

  const ds = getMarketDataset(symbol, timeframe);
  const lastExisting = ds.bars.length > 0 ? ds.bars[ds.bars.length - 1] : null;
  const exactBarMatch =
    allowExactBarMatch &&
    lastExisting !== null &&
    barTimeMatchesTimeframe(ev.bar.time, stepSec, plan.isResampled ? 0 : lastExisting.time, ev.timestampMs);

  const openDay = ds.openDayPrice || getMarketDataset(symbol, '15m').openDayPrice || lastExisting?.open || mid;
  let finalBar = EMPTY_BAR;
  if (lastExisting) {
    finalBar = exactBarMatch
      ? (plan.isResampled ? mergeLiveTickIntoResampledBar(lastExisting, ev.bar, ev.bid, timeframe) : ev.bar)
      : { ...lastExisting, high: Math.max(lastExisting.high, ev.bid), low: Math.min(lastExisting.low, ev.bid), close: ev.bid };
    upsertLiveBar(ds.bars, finalBar);
  }

  tickBus.publish({
    symbol, bid: ev.bid, ask: ev.ask, mid, spreadPips: ev.spreadPips, timestampMs: ev.timestampMs,
    bar: finalBar, change: mid - openDay, changePct: openDay > 0 ? ((mid - openDay) / openDay) * 100 : 0,
    ema21: mid, vwap: mid,
  });
}

export function publishDatasetHeadTick(symbol: SymbolCode, ds: MarketDataset): void {
  const last = ds.bars[ds.bars.length - 1];
  if (!last) return;
  const spec = getSymbolSpec(symbol);
  const prev = tickBus.getLatest(symbol);
  const bid = prev?.bid ?? last.close;
  const ask = prev?.ask ?? last.close;
  const mid = Number(((bid + ask) / 2).toFixed(spec.precision));
  const openDay = ds.openDayPrice || last.open || mid;
  tickBus.publish({
    symbol, bid, ask, mid,
    spreadPips: prev?.spreadPips ?? 0,
    timestampMs: prev?.timestampMs ?? last.time * 1000,
    bar: last,
    change: mid - openDay,
    changePct: openDay > 0 ? ((mid - openDay) / openDay) * 100 : 0,
    ema21: ds.ema21[ds.ema21.length - 1]?.value ?? last.close,
    vwap: ds.vwap[ds.vwap.length - 1]?.value ?? last.close,
  }, true);
}

/**
 * Fetches chart history with source-aware retry backoff (MT5 `CopyRates` warm-up retries vs
 * single API retry), aborting early on quota/429/auth errors. Returns a disposer function.
 */
export function fetchChartHistoryWithRetry(opts: {
  symbol: SymbolCode;
  timeframe: Timeframe;
  activeSource: DataSourceKind;
  skipIfMinBars?: number;
  publishHeadTick?: boolean;
  onError?: (msg: string) => void;
}): () => void {
  const { symbol, timeframe, activeSource, skipIfMinBars, publishHeadTick = false, onError } = opts;
  let cancelled = false;
  let retryTimer: number | null = null;
  const plan = resolveFetchPlan(timeframe);
  const reqCount = Math.min(10_000, Math.max(INITIAL_HISTORY_BARS, INITIAL_HISTORY_BARS * plan.ratio));
  const retryDelays = activeSource === 'mt5' ? [900, 1_800, 3_000, 5_000] : [1_200];

  const load = (attempt: number) => {
    if (cancelled) return;
    if (skipIfMinBars && getMarketDataset(symbol, timeframe).bars.length >= skipIfMinBars) return;
    void dataSourceClient.fetchHistory(symbol, plan.wireTf, reqCount)
      .then((rawBars) => {
        if (cancelled) return;
        if (rawBars.length === 0 && attempt < retryDelays.length) {
          retryTimer = window.setTimeout(() => { if (!cancelled) load(attempt + 1); }, retryDelays[attempt]);
          return;
        }
        const bars = plan.isResampled ? resampleBars(rawBars, timeframe) : rawBars;
        if (bars.length === 0 && skipIfMinBars) return;
        const ds = setMarketDataset(symbol, timeframe, bars, getSymbolSpec(symbol).precision, true);
        if (publishHeadTick) publishDatasetHeadTick(symbol, ds);
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = extractErrorMessage(err);
        if (attempt < retryDelays.length && !isNonRetryableHistoryError(msg)) {
          retryTimer = window.setTimeout(() => { if (!cancelled) load(attempt + 1); }, retryDelays[attempt]);
          return;
        }
        onError?.(msg);
      });
  };

  load(0);
  return () => {
    cancelled = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
  };
}
