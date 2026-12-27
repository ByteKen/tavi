import { isTauriRuntime } from '@/lib/bridge/mt5-client';
import type { BrokerSymbolsCatalog } from '@/lib/bridge/mt5-mappers';
import type { Bar, SymbolCode, Timeframe } from '@/lib/market/market.types';

export type DataSourceKind =
  | 'auto'
  | 'mt5'
  | 'binance'
  | 'coinbase'
  | 'okx'
  | 'oanda'
  | 'alpaca'
  | 'twelvedata';

export type OandaEnvironment = 'practice' | 'live';

export interface DataSourceConfig {
  activeSource: DataSourceKind;
  oandaEnv: OandaEnvironment;
  enabledSources: DataSourceKind[];
  disabledSources?: DataSourceKind[];
}

export interface DataSourceKeyStatus {
  provider: DataSourceKind;
  configured: boolean;
  keyHint: string | null;
  requiresKey: boolean;
}

export interface DataProviderPreset {
  id: DataSourceKind;
  name: string;
  shortLabel: string;
  tagline: string;
  markets: string;
  requiresKey: boolean;
  rateLimitNote: string;
  signupUrl: string | null;
  keyPlaceholder: string | null;
  defaultSymbols: string[];
}

export interface DataSourceStatus {
  activeSource: DataSourceKind;
  resolvedSource: DataSourceKind | null;
  connected: boolean;
  streaming: boolean;
  label: string;
  detail: string;
  readOnlyExecution: boolean;
  rateLimitRemaining: number | null;
  lastError: string | null;
}

export interface DataSourceSettingsResponse {
  config: DataSourceConfig;
  keyStatuses: DataSourceKeyStatus[];
  presets: DataProviderPreset[];
  status: DataSourceStatus;
}

export interface DataSourceTestResult {
  provider: DataSourceKind;
  ok: boolean;
  latencyMs: number;
  detail: string;
  samplePrice: number | null;
  rateLimitRemaining: number | null;
}

export const DEFAULT_ENABLED_SOURCES: DataSourceKind[] = ['binance', 'coinbase', 'okx'];

export const DEFAULT_DATA_PROVIDER_PRESETS: DataProviderPreset[] = [
  {
    id: 'auto', name: 'Combined APIs (Auto)', shortLabel: 'AUTO',
    tagline: 'Combines free crypto exchanges + your FX/Gold/Stock API keys (isolated from MT5)',
    markets: 'Crypto + Forex + Gold + US Stocks & ETFs',
    requiresKey: false, rateLimitNote: 'Zero-key crypto via Binance/Coinbase/OKX + your saved FX/Stock keys',
    signupUrl: null, keyPlaceholder: null, defaultSymbols: ['BTCUSD', 'XAUUSD', 'EURUSD', 'NVDA'],
  },
  {
    id: 'mt5', name: 'MetaTrader 5', shortLabel: 'MT5',
    tagline: 'Local broker feed + live order execution via TaviBridge EA',
    markets: 'Forex, Gold, Indices, Crypto (Broker Feed)',
    requiresKey: false, rateLimitNote: 'Direct local TCP / Named Pipe (zero API limits)',
    signupUrl: null, keyPlaceholder: null, defaultSymbols: ['XAUUSD', 'EURUSD', 'GBPUSD', 'BTCUSD'],
  },
  {
    id: 'binance', name: 'Binance Public', shortLabel: 'BINANCE',
    tagline: 'Real-time crypto spot charts & deep history with zero API key',
    markets: 'Crypto Spot (BTC, ETH, SOL, XRP, PAXG)',
    requiresKey: false, rateLimitNote: 'Real-time WebSocket + REST (no signup required)',
    signupUrl: null, keyPlaceholder: null, defaultSymbols: ['BTCUSD', 'ETHUSD', 'SOLUSD', 'PAXGUSDT'],
  },
  {
    id: 'coinbase', name: 'Coinbase Public', shortLabel: 'COINBASE',
    tagline: 'Real-time USD crypto spot pairs with zero API key',
    markets: 'Crypto USD Spot (BTC-USD, ETH-USD, SOL-USD)',
    requiresKey: false, rateLimitNote: 'Real-time public WebSocket + REST (no signup required)',
    signupUrl: null, keyPlaceholder: null, defaultSymbols: ['BTC-USD', 'ETH-USD', 'SOL-USD', 'LINK-USD'],
  },
  {
    id: 'okx', name: 'OKX Public', shortLabel: 'OKX',
    tagline: 'Global altcoin spot & Tether Gold (XAUT) with zero API key',
    markets: 'Crypto Spot & XAUT Gold (BTC, TON, SUI, XAUT)',
    requiresKey: false, rateLimitNote: 'Real-time public WebSocket + REST (no signup required)',
    signupUrl: null, keyPlaceholder: null, defaultSymbols: ['BTC-USDT', 'TON-USDT', 'SUI-USDT', 'XAUT-USDT'],
  },
  {
    id: 'twelvedata', name: 'Twelve Data', shortLabel: 'TWELVE DATA',
    tagline: 'Global Forex, Gold, Stocks, ETFs & Crypto with a free API key',
    markets: 'Forex, Metals, Global Stocks, ETFs, Crypto',
    requiresKey: true, rateLimitNote: 'Free tier: 8 req/min, 800 req/day (hybrid WS for supported symbols + cached quota-paced REST)',
    signupUrl: 'https://twelvedata.com/register', keyPlaceholder: 'Paste Twelve Data API key...',
    defaultSymbols: ['XAUUSD', 'EURUSD', 'AAPL', 'NVDA'],
  },
  {
    id: 'alpaca', name: 'Alpaca Markets', shortLabel: 'ALPACA',
    tagline: 'Real-time US Stocks & ETFs (IEX) via free Paper API key',
    markets: 'US Stocks & ETFs (AAPL, NVDA, TSLA, SPY, QQQ)',
    requiresKey: true, rateLimitNote: 'Free tier: 200 req/min real-time IEX quotes & 10k bars/call',
    signupUrl: 'https://app.alpaca.markets/signup', keyPlaceholder: 'KEY_ID:SECRET_KEY (colon-separated)',
    defaultSymbols: ['AAPL', 'NVDA', 'TSLA', 'SPY'],
  },
  {
    id: 'oanda', name: 'OANDA v20', shortLabel: 'OANDA',
    tagline: 'Real-time FX, Gold & CFD streams (US/UK/EU/AU/SG/CA fxTrade accounts)',
    markets: 'Forex, Gold (XAU), Silver, Major Indices',
    requiresKey: true, rateLimitNote: 'Live HTTPS stream + 5,000 candles/call. API tokens require an eligible fxTrade account (unavailable on OANDA Global Markets / OGM demos).',
    signupUrl: 'https://developer.oanda.com/rest-live-v20/introduction/', keyPlaceholder: 'Paste OANDA v20 API token...',
    defaultSymbols: ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'],
  },
];

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export const dataSourceClient = {
  isNative: isTauriRuntime,
  async getSettings(): Promise<DataSourceSettingsResponse | null> {
    return isTauriRuntime() ? call<DataSourceSettingsResponse>('get_data_source_settings') : null;
  },
  async saveConfig(config: DataSourceConfig): Promise<DataSourceSettingsResponse | null> {
    return isTauriRuntime() ? call<DataSourceSettingsResponse>('save_data_source_settings', { config }) : null;
  },
  async saveApiKey(provider: DataSourceKind, apiKey: string): Promise<DataSourceKeyStatus> {
    return call<DataSourceKeyStatus>('save_data_source_api_key', { provider, apiKey });
  },
  async deleteApiKey(provider: DataSourceKind): Promise<DataSourceKeyStatus> {
    return call<DataSourceKeyStatus>('delete_data_source_api_key', { provider });
  },
  async testConnection(
    provider: DataSourceKind,
    opts?: { apiKeyOverride?: string; oandaEnv?: OandaEnvironment },
  ): Promise<DataSourceTestResult> {
    return call<DataSourceTestResult>('test_data_source_connection', {
      provider,
      apiKeyOverride: opts?.apiKeyOverride?.trim() || null,
      oandaEnv: opts?.oandaEnv ?? null,
    });
  },
  async fetchHistory(symbol: SymbolCode, timeframe: Timeframe, count = 1500, beforeTime?: number): Promise<Bar[]> {
    if (!isTauriRuntime()) return [];
    return call<Bar[]>('fetch_market_history', { symbol, timeframe, count, beforeTime: beforeTime ?? null });
  },
  async subscribeStream(symbols: SymbolCode[], timeframe: Timeframe): Promise<void> {
    if (!isTauriRuntime()) return;
    await call('subscribe_market_stream', { symbols, timeframe });
  },
  async searchSymbols(query: string, limit = 60): Promise<BrokerSymbolsCatalog> {
    if (!isTauriRuntime()) return { server: '', total: 0, aliases: {}, symbols: [] };
    return call<BrokerSymbolsCatalog>('search_market_symbols', { query, limit });
  },
  async subscribeStatus(onStatus: (status: DataSourceStatus) => void): Promise<() => void> {
    if (!isTauriRuntime()) return () => {};
    const { listen } = await import('@tauri-apps/api/event');
    return listen<DataSourceStatus>('tavi://data-source-status', (ev) => onStatus(ev.payload));
  },
};
