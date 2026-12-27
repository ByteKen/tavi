import type {
  DataSourceConfig,
  DataSourceKeyStatus,
  DataSourceKind,
  DataSourceStatus,
} from '@/lib/bridge/data-source-client';
import type { BridgeStatus } from '@/lib/market/market.types';

const ZERO_KEY_CRYPTO = new Set<DataSourceKind>(['binance', 'coinbase', 'okx']);

export interface HeaderSourceBadge {
  label: string;
  tone: 'bull' | 'warn' | 'bear' | 'muted';
  pulse: boolean;
  title: string;
  suffix?: string;
}

export function isApiDataSourceReady(config: DataSourceConfig, keyStatuses: readonly DataSourceKeyStatus[]): boolean {
  if (config.activeSource === 'mt5') return false;
  if (config.activeSource === 'auto' || ZERO_KEY_CRYPTO.has(config.activeSource)) return true;
  return Boolean(keyStatuses.find((k) => k.provider === config.activeSource)?.configured);
}

/** Resolves which public zero-key crypto WebSocket (if any) should drive sub-second ticks for `symbol`. */
export function resolveRealtimeWsProvider(
  symbol: string,
  config: DataSourceConfig,
  status: DataSourceStatus,
): 'binance' | 'coinbase' | 'okx' | null {
  const upper = symbol.trim().toUpperCase();
  if (upper.startsWith('BINANCE:')) return 'binance';
  if (upper.startsWith('COINBASE:') || upper.startsWith('CB:')) return 'coinbase';
  if (upper.startsWith('OKX:')) return 'okx';
  if (config.activeSource === 'binance' || config.activeSource === 'coinbase' || config.activeSource === 'okx') {
    return config.activeSource;
  }
  if (config.activeSource === 'auto') {
    if (status.resolvedSource === 'binance' || status.resolvedSource === 'coinbase' || status.resolvedSource === 'okx') {
      return status.resolvedSource;
    }
    const flat = upper.replace(/[/_-]/g, '');
    const isCrypto = /(USDT|USDC|FDUSD)$/.test(flat) || /^(BTC|ETH|SOL|XRP|BNB|ADA|DOGE|AVAX|LINK|DOT|LTC|SUI|TON|PAXG|XAUT)USD$/.test(flat);
    if (!isCrypto) return null;
    if (upper.endsWith('-USD') && config.enabledSources.includes('coinbase')) return 'coinbase';
    if (upper.endsWith('-USDT') && config.enabledSources.includes('okx')) return 'okx';
    if (config.enabledSources.includes('binance')) return 'binance';
    if (config.enabledSources.includes('coinbase')) return 'coinbase';
    if (config.enabledSources.includes('okx')) return 'okx';
  }
  return null;
}

export function formatActiveFeedLabel(
  config: DataSourceConfig,
  dataStatus: DataSourceStatus,
  mt5Connected: boolean,
): string {
  if (config.activeSource === 'mt5') return mt5Connected ? 'MT5 Raw' : 'MT5 Offline';
  const venue = dataStatus.resolvedSource ?? config.activeSource;
  switch (venue) {
    case 'binance': return 'Binance';
    case 'coinbase': return 'Coinbase';
    case 'okx': return 'OKX';
    case 'oanda': return config.oandaEnv === 'live' ? 'OANDA Live' : 'OANDA Practice';
    case 'alpaca': return 'Alpaca IEX';
    case 'twelvedata': return 'Twelve Data';
    default: return 'Data API';
  }
}

export function resolveHeaderSourceBadge(
  config: DataSourceConfig,
  dataStatus: DataSourceStatus,
  bridge: BridgeStatus,
): HeaderSourceBadge {
  const resolved = dataStatus.resolvedSource;
  if (config.activeSource !== 'mt5') {
    const venueLabel = dataStatus.label && dataStatus.label !== 'MT5' ? dataStatus.label : config.activeSource.toUpperCase();
    const prefix = config.activeSource === 'auto' && resolved && resolved !== 'auto' && resolved !== 'mt5'
      ? `API · ${venueLabel}`
      : venueLabel;
    if (dataStatus.lastError) {
      return { label: `${prefix} ERR`, tone: 'bear', pulse: false, title: `${dataStatus.lastError} - Click to manage Data Sources` };
    }
    if (dataStatus.connected) {
      const suffix = dataStatus.rateLimitRemaining !== null ? `${dataStatus.rateLimitRemaining} cr` : dataStatus.streaming ? 'RT' : undefined;
      return {
        label: `${prefix} LIVE`,
        tone: 'bull',
        pulse: dataStatus.streaming,
        title: `${dataStatus.detail} (Read-only Market Data API) - Click to switch Data Sources`,
        suffix,
      };
    }
    return { label: prefix === 'AUTO' ? 'DATA APIs' : prefix, tone: 'warn', pulse: false, title: `${dataStatus.detail} - Click to configure Data Sources` };
  }

  const brokerOffline = bridge.connected && Boolean(bridge.supervisorError?.startsWith('Broker offline:'));
  if (brokerOffline) return { label: 'BROKER OFFLINE', tone: 'warn', pulse: false, title: bridge.supervisorError ?? 'Broker offline' };
  if (bridge.connected) {
    return {
      label: 'MT5 LIVE', tone: 'bull', pulse: true,
      title: `Connected to ${bridge.accountLabel} (${bridge.serverName}) - Click to switch account`,
      suffix: `${bridge.rttMs.toFixed(1)}ms`,
    };
  }
  if (bridge.supervisorState === 'ERROR') return { label: 'MT5 AUTH ERR', tone: 'bear', pulse: false, title: bridge.supervisorError ?? 'MT5 auth error' };
  if (bridge.supervisorState === 'UPDATING') return { label: 'MT5 UPDATING', tone: 'warn', pulse: true, title: 'MetaTrader 5 LiveUpdate in progress' };
  if (bridge.supervisorState === 'WAITING_HANDSHAKE') return { label: 'MT5 BOOTING', tone: 'warn', pulse: true, title: 'Waiting for TaviBridge EA handshake' };
  if (bridge.supervisorState === 'RECONNECTING') return { label: 'MT5 RETRY', tone: 'warn', pulse: false, title: 'Reconnecting to MetaTrader 5' };
  return { label: 'CONNECT MT5', tone: 'warn', pulse: false, title: 'Configure MetaTrader 5 or switch to Market Data APIs' };
}
