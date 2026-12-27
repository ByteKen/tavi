import { describe, expect, it } from 'vitest';
import { mapBinanceWsInterval, mapBinanceWsSymbol } from '@/lib/bridge/binance-ws-stream';
import { mapCoinbaseWsProduct, mapOkxWsInstId } from '@/lib/bridge/crypto-ws-streams';
import { getBrokerOffsetSec, setChartClockUtcMode } from '@/lib/market/chart-time-utils';
import { resolveBarCountdownText } from '@/lib/market/market-series-utils';
import {
  DATA_SOURCE_SWITCH_COOLDOWN_MS,
  formatActiveFeedLabel,
  isApiDataSourceReady,
  resolveHeaderSourceBadge,
  resolveRealtimeWsProvider,
  useDataSourceStore,
} from '@/stores/data-source-state';
import type { DataSourceConfig, DataSourceKeyStatus, DataSourceStatus } from '@/lib/bridge/data-source-client';
import type { BridgeStatus } from '@/lib/market/market.types';

const OFFLINE_BRIDGE: BridgeStatus = {
  connected: false, transport: 'disconnected', rttMs: 0, p99RttMs: 0, recentRtts: [],
  ticksPerSec: 0, accountLabel: 'Not connected', serverName: 'MT5 offline', supervisorState: 'IDLE',
};

const LIVE_BRIDGE: BridgeStatus = {
  ...OFFLINE_BRIDGE, connected: true, transport: 'NAMED_PIPE', rttMs: 1.4,
  accountLabel: 'MT5 #12345', serverName: 'Demo-Server', supervisorState: 'CONNECTED',
};

const AUTO_CFG: DataSourceConfig = {
  activeSource: 'auto', oandaEnv: 'practice', enabledSources: ['binance', 'coinbase', 'okx'],
};

const BASE_KEYS: DataSourceKeyStatus[] = [
  { provider: 'auto', configured: true, keyHint: null, requiresKey: false },
  { provider: 'mt5', configured: true, keyHint: null, requiresKey: false },
  { provider: 'binance', configured: true, keyHint: null, requiresKey: false },
  { provider: 'coinbase', configured: true, keyHint: null, requiresKey: false },
  { provider: 'okx', configured: true, keyHint: null, requiresKey: false },
  { provider: 'oanda', configured: true, keyHint: 'oand…9876', requiresKey: true },
  { provider: 'alpaca', configured: true, keyHint: 'PK12…9999', requiresKey: true },
  { provider: 'twelvedata', configured: false, keyHint: null, requiresKey: true },
];

describe('data-source-state multi-source routing & helpers', () => {
  it('evaluates API source readiness across auto, zero-key crypto, and keyed feeds', () => {
    expect(isApiDataSourceReady({ ...AUTO_CFG, activeSource: 'mt5' }, BASE_KEYS)).toBe(false);
    expect(isApiDataSourceReady(AUTO_CFG, BASE_KEYS)).toBe(true);
    expect(isApiDataSourceReady({ ...AUTO_CFG, activeSource: 'coinbase' }, BASE_KEYS)).toBe(true);
    expect(isApiDataSourceReady({ ...AUTO_CFG, activeSource: 'okx' }, BASE_KEYS)).toBe(true);
    expect(isApiDataSourceReady({ ...AUTO_CFG, activeSource: 'alpaca' }, BASE_KEYS)).toBe(true);
    expect(isApiDataSourceReady({ ...AUTO_CFG, activeSource: 'twelvedata' }, BASE_KEYS)).toBe(false);
  });

  it('resolves combined Auto header badges and OHLC labels isolated from MT5', () => {
    const autoBin = resolveHeaderSourceBadge(
      AUTO_CFG,
      { activeSource: 'auto', resolvedSource: 'binance', connected: true, streaming: true, label: 'BINANCE', detail: 'Binance live', readOnlyExecution: true, rateLimitRemaining: null, lastError: null },
      OFFLINE_BRIDGE,
    );
    expect(autoBin.label).toBe('API · BINANCE LIVE');
    expect(autoBin.suffix).toBe('RT');

    const mt5Live = resolveHeaderSourceBadge(
      { ...AUTO_CFG, activeSource: 'mt5' },
      { activeSource: 'mt5', resolvedSource: null, connected: false, streaming: false, label: 'MT5', detail: 'MT5', readOnlyExecution: false, rateLimitRemaining: null, lastError: null },
      LIVE_BRIDGE,
    );
    expect(mt5Live.label).toBe('MT5 LIVE');
    expect(mt5Live.suffix).toBe('1.4ms');

    expect(formatActiveFeedLabel(
      AUTO_CFG,
      { activeSource: 'auto', resolvedSource: 'binance', connected: true, streaming: true, label: 'BINANCE', detail: '', readOnlyExecution: true, rateLimitRemaining: null, lastError: null },
      false,
    )).toBe('Binance');
    expect(formatActiveFeedLabel(
      { ...AUTO_CFG, activeSource: 'mt5' },
      { activeSource: 'mt5', resolvedSource: null, connected: false, streaming: false, label: 'MT5', detail: '', readOnlyExecution: false, rateLimitRemaining: null, lastError: null },
      true,
    )).toBe('MT5 Raw');

    const tdCredits = resolveHeaderSourceBadge(
      { ...AUTO_CFG, activeSource: 'twelvedata' },
      { activeSource: 'twelvedata', resolvedSource: 'twelvedata', connected: true, streaming: false, label: 'TWELVE DATA', detail: 'Twelve Data', readOnlyExecution: true, rateLimitRemaining: 6, lastError: null },
      OFFLINE_BRIDGE,
    );
    expect(tdCredits.label).toBe('TWELVE DATA LIVE');
    expect(tdCredits.suffix).toBe('6 cr');
  });

  it('routes zero-key real-time WebSockets accurately in Auto and prefixed modes', () => {
    const idle: DataSourceStatus = {
      activeSource: 'auto', resolvedSource: null, connected: false, streaming: false,
      label: 'AUTO', detail: 'Auto', readOnlyExecution: true, rateLimitRemaining: null, lastError: null,
    };
    expect(resolveRealtimeWsProvider('BTCUSD', AUTO_CFG, idle)).toBe('binance');
    expect(resolveRealtimeWsProvider('ETH-USD', AUTO_CFG, idle)).toBe('coinbase');
    expect(resolveRealtimeWsProvider('SUI-USDT', AUTO_CFG, idle)).toBe('okx');
    expect(resolveRealtimeWsProvider('COINBASE:BTCUSD', AUTO_CFG, idle)).toBe('coinbase');
    expect(resolveRealtimeWsProvider('XAUUSD', AUTO_CFG, idle)).toBeNull();
    expect(resolveRealtimeWsProvider('NVDA', AUTO_CFG, idle)).toBeNull();

    expect(mapBinanceWsSymbol('BINANCE:BTCUSD')).toBe('btcusdt');
    expect(mapBinanceWsInterval('1H')).toBe('1h');
    expect(mapCoinbaseWsProduct('ETHUSDT')).toBe('ETH-USD');
    expect(mapOkxWsInstId('SOLUSD')).toBe('SOL-USDT');
  });

  it('uses pure UTC clock offset (0) in Market Data API mode so bar countdown renders live', () => {
    setChartClockUtcMode(true);
    expect(getBrokerOffsetSec()).toBe(0);
    const barStart = 1_700_000_100;
    const nowMs = (barStart + 300) * 1000;
    const label = resolveBarCountdownText({
      lastBarTimeSec: barStart,
      stepSec: 900,
      utcNowMs: nowMs,
      brokerOffsetSec: getBrokerOffsetSec(),
      connected: true,
      lastTickBrokerMs: nowMs,
      lastLiveTickLocalMs: nowMs,
    });
    expect(label).toBe('10:00');
    setChartClockUtcMode(false);
  });

  it('enforces cooldown limiter when rapidly switching between MT5 and Market Data APIs', async () => {
    useDataSourceStore.setState({
      config: { activeSource: 'mt5', oandaEnv: 'practice', enabledSources: ['binance', 'coinbase', 'okx'] },
      switching: false,
      switchCooldownUntil: 0,
      switchVersion: 0,
    });

    const first = await useDataSourceStore.getState().setActiveSource('auto');
    expect(first.switched).toBe(true);
    expect(useDataSourceStore.getState().config.activeSource).toBe('auto');
    expect(useDataSourceStore.getState().switchVersion).toBe(1);
    expect(useDataSourceStore.getState().switchCooldownUntil).toBeGreaterThan(Date.now());

    // Immediate switch back is rate-limited
    const blocked = await useDataSourceStore.getState().setActiveSource('mt5');
    expect(blocked.switched).toBe(false);
    expect(blocked.cooldownRemainingMs).toBeGreaterThan(0);
    expect(blocked.cooldownRemainingMs).toBeLessThanOrEqual(DATA_SOURCE_SWITCH_COOLDOWN_MS);
    expect(useDataSourceStore.getState().config.activeSource).toBe('auto');

    // Pausing and re-enabling a configured keyed provider commits via applyDataSourceConfig
    const paused = await useDataSourceStore.getState().applyDataSourceConfig(
      { activeSource: 'auto', oandaEnv: 'practice', enabledSources: ['binance', 'coinbase', 'okx'], disabledSources: ['twelvedata'] },
      { bypassCooldown: true },
    );
    expect(paused.switched).toBe(true);
    expect(useDataSourceStore.getState().config.disabledSources).toEqual(['twelvedata']);
  });
});
