import { create } from 'zustand';
import {
  dataSourceClient,
  DEFAULT_DATA_PROVIDER_PRESETS,
  DEFAULT_ENABLED_SOURCES,
} from '@/lib/bridge/data-source-client';
import { setChartClockUtcMode } from '@/lib/market/chart-time-utils';
import type {
  DataProviderPreset,
  DataSourceConfig,
  DataSourceKeyStatus,
  DataSourceKind,
  DataSourceStatus,
  DataSourceTestResult,
  OandaEnvironment,
} from '@/lib/bridge/data-source-client';

export {
  formatActiveFeedLabel,
  isApiDataSourceReady,
  resolveHeaderSourceBadge,
  resolveRealtimeWsProvider,
} from './data-source-badge-utils';
export type { HeaderSourceBadge } from './data-source-badge-utils';

const STORAGE_KEY = 'tavi.data-source.v1';
const VALID_SOURCES = new Set<string>(['auto', 'mt5', 'binance', 'coinbase', 'okx', 'oanda', 'alpaca', 'twelvedata']);
const VALID_OANDA_ENVS = new Set<string>(['practice', 'live']);
export const DATA_SOURCE_SWITCH_COOLDOWN_MS = 2_500;

export const DEFAULT_DATA_SOURCE_CONFIG: DataSourceConfig = {
  activeSource: 'mt5',
  oandaEnv: 'practice',
  enabledSources: [...DEFAULT_ENABLED_SOURCES],
  disabledSources: [],
};

function sanitizeSourceList(list: unknown): DataSourceKind[] {
  return Array.isArray(list)
    ? list.filter((s): s is DataSourceKind => typeof s === 'string' && VALID_SOURCES.has(s))
    : [];
}

export function loadPersistedDataSourceConfig(): DataSourceConfig {
  if (typeof window === 'undefined' || !window.localStorage) return { ...DEFAULT_DATA_SOURCE_CONFIG };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DATA_SOURCE_CONFIG };
    const parsed = JSON.parse(raw) as Partial<DataSourceConfig>;
    const enabled = sanitizeSourceList(parsed.enabledSources);
    const disabled = sanitizeSourceList(parsed.disabledSources);
    return {
      activeSource: typeof parsed.activeSource === 'string' && VALID_SOURCES.has(parsed.activeSource)
        ? parsed.activeSource as DataSourceKind : 'mt5',
      oandaEnv: typeof parsed.oandaEnv === 'string' && VALID_OANDA_ENVS.has(parsed.oandaEnv)
        ? parsed.oandaEnv as OandaEnvironment : 'practice',
      enabledSources: enabled.length > 0 ? enabled : [...DEFAULT_ENABLED_SOURCES],
      disabledSources: disabled,
    };
  } catch {
    return { ...DEFAULT_DATA_SOURCE_CONFIG };
  }
}

export function savePersistedDataSourceConfig(cfg: DataSourceConfig): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg)); } catch { /* ignore */ }
}

function defaultStatus(cfg: DataSourceConfig): DataSourceStatus {
  const short = cfg.activeSource === 'twelvedata' ? 'TWELVE DATA' : cfg.activeSource.toUpperCase();
  return {
    activeSource: cfg.activeSource, resolvedSource: null, connected: false, streaming: false,
    label: short, detail: cfg.activeSource === 'mt5' ? 'MetaTrader 5 local bridge' : `${short} feed ready`,
    readOnlyExecution: cfg.activeSource !== 'mt5', rateLimitRemaining: null, lastError: null,
  };
}

export interface SwitchSourceResult {
  switched: boolean;
  cooldownRemainingMs?: number;
}

interface DataSourceStore {
  config: DataSourceConfig;
  keyStatuses: DataSourceKeyStatus[];
  presets: DataProviderPreset[];
  status: DataSourceStatus;
  hydrated: boolean;
  switching: boolean;
  switchCooldownUntil: number;
  switchVersion: number;
  hydrate: () => Promise<void>;
  applyDataSourceConfig: (next: DataSourceConfig, opts?: { bypassCooldown?: boolean }) => Promise<SwitchSourceResult>;
  setActiveSource: (activeSource: DataSourceKind, oandaEnv?: OandaEnvironment, opts?: { bypassCooldown?: boolean }) => Promise<SwitchSourceResult>;
  bumpSwitchVersion: () => void;
  toggleEnabledSource: (provider: DataSourceKind) => Promise<void>;
  saveApiKey: (provider: DataSourceKind, apiKey: string) => Promise<DataSourceKeyStatus>;
  deleteApiKey: (provider: DataSourceKind) => Promise<DataSourceKeyStatus>;
  testConnection: (provider: DataSourceKind, opts?: { apiKeyOverride?: string; oandaEnv?: OandaEnvironment }) => Promise<DataSourceTestResult>;
  applyStatus: (status: DataSourceStatus) => void;
}

const initialConfig = loadPersistedDataSourceConfig();
setChartClockUtcMode(initialConfig.activeSource !== 'mt5');

export const useDataSourceStore = create<DataSourceStore>((set, get) => ({
  config: initialConfig,
  keyStatuses: DEFAULT_DATA_PROVIDER_PRESETS.map((p) => ({
    provider: p.id, configured: !p.requiresKey, keyHint: null, requiresKey: p.requiresKey,
  })),
  presets: DEFAULT_DATA_PROVIDER_PRESETS,
  status: defaultStatus(initialConfig),
  hydrated: false,
  switching: false,
  switchCooldownUntil: 0,
  switchVersion: 0,

  hydrate: async () => {
    try {
      const res = await dataSourceClient.getSettings();
      if (!res) { set({ hydrated: true }); return; }
      savePersistedDataSourceConfig(res.config);
      setChartClockUtcMode(res.config.activeSource !== 'mt5');
      set({
        config: res.config, keyStatuses: res.keyStatuses,
        presets: res.presets.length > 0 ? res.presets : DEFAULT_DATA_PROVIDER_PRESETS,
        status: res.status, hydrated: true,
      });
    } catch { set({ hydrated: true }); }
  },

  applyDataSourceConfig: async (next, opts) => {
    const state = get();
    if (state.switching) return { switched: false, cooldownRemainingMs: 500 };
    const prev = state.config;
    const prevDisabled = prev.disabledSources ?? [];
    const nextDisabled = next.disabledSources ?? prevDisabled;
    const same = next.activeSource === prev.activeSource
      && next.oandaEnv === prev.oandaEnv
      && next.enabledSources.join(',') === prev.enabledSources.join(',')
      && nextDisabled.join(',') === prevDisabled.join(',');
    if (same) return { switched: false };

    const remaining = state.switchCooldownUntil - Date.now();
    if (!opts?.bypassCooldown && remaining > 0) return { switched: false, cooldownRemainingMs: remaining };

    const cleanEnabled = next.enabledSources.length > 0 ? next.enabledSources : prev.enabledSources;
    const payload: DataSourceConfig = {
      activeSource: next.activeSource, oandaEnv: next.oandaEnv,
      enabledSources: cleanEnabled, disabledSources: nextDisabled,
    };
    set({ switching: true });
    try {
      // Persist to Rust FIRST before committing React state so useMarketStream never fetches against a stale backend mode
      const res = await dataSourceClient.saveConfig(payload);
      const committed = res?.config ?? payload;
      savePersistedDataSourceConfig(committed);
      setChartClockUtcMode(committed.activeSource !== 'mt5');
      set((s) => ({
        config: committed,
        keyStatuses: res?.keyStatuses ?? s.keyStatuses,
        presets: res?.presets?.length ? res.presets : s.presets,
        status: res?.status ?? defaultStatus(committed),
        switching: false,
        switchCooldownUntil: Date.now() + DATA_SOURCE_SWITCH_COOLDOWN_MS,
        switchVersion: s.switchVersion + 1,
      }));
      return { switched: true };
    } catch (err) {
      set({ switching: false });
      throw err;
    }
  },

  setActiveSource: async (activeSource, oandaEnv, opts) => {
    const prev = get().config;
    return get().applyDataSourceConfig(
      { activeSource, oandaEnv: oandaEnv ?? prev.oandaEnv, enabledSources: prev.enabledSources, disabledSources: prev.disabledSources ?? [] },
      opts,
    );
  },

  bumpSwitchVersion: () => set((s) => ({ switchVersion: s.switchVersion + 1 })),

  toggleEnabledSource: async (provider) => {
    const state = get();
    if (state.switching) return;
    const prev = state.config;
    const has = prev.enabledSources.includes(provider);
    const nextEnabled = has ? prev.enabledSources.filter((s) => s !== provider) : [...prev.enabledSources, provider];
    if (nextEnabled.length === 0) return;
    const next: DataSourceConfig = { ...prev, enabledSources: nextEnabled };
    set({ switching: true });
    try {
      const res = await dataSourceClient.saveConfig(next);
      const committed = res?.config ?? next;
      savePersistedDataSourceConfig(committed);
      set((s) => ({
        config: committed,
        keyStatuses: res?.keyStatuses ?? s.keyStatuses,
        presets: res?.presets?.length ? res.presets : s.presets,
        status: res?.status ?? s.status,
        switching: false,
        switchVersion: s.switchVersion + 1,
      }));
    } catch (err) {
      set({ switching: false });
      throw err;
    }
  },

  saveApiKey: async (provider, apiKey) => {
    const updated = await dataSourceClient.saveApiKey(provider, apiKey);
    set((s) => {
      const nextDisabled = (s.config.disabledSources ?? []).filter((p) => p !== provider);
      const nextCfg = nextDisabled.length !== (s.config.disabledSources ?? []).length
        ? { ...s.config, disabledSources: nextDisabled } : s.config;
      if (nextCfg !== s.config) savePersistedDataSourceConfig(nextCfg);
      return { config: nextCfg, keyStatuses: s.keyStatuses.map((k) => (k.provider === provider ? updated : k)) };
    });
    return updated;
  },

  deleteApiKey: async (provider) => {
    const updated = await dataSourceClient.deleteApiKey(provider);
    set((s) => ({ keyStatuses: s.keyStatuses.map((k) => (k.provider === provider ? updated : k)) }));
    return updated;
  },

  testConnection: async (provider, opts) => dataSourceClient.testConnection(provider, opts),
  applyStatus: (status) => set({ status }),
}));

if (import.meta.hot) import.meta.hot.dispose(() => window.location.reload());
