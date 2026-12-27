import { getSymbolSpec, TIMEFRAMES } from '@/constants/symbols';
import { brokerInfoToSymbolSpec } from '@/lib/market/broker-symbols';
import type { BrokerSymbolInfo } from '@/lib/bridge/mt5-mappers';
import type { Timeframe } from '@/lib/market/market.types';

export type PaletteTab = 'ALL' | 'WATCHLIST' | 'FX' | 'METALS' | 'INDEX' | 'CRYPTO' | 'STOCKS' | 'ACTIONS';

export interface CommandItem {
  id: string;
  tab: Exclude<PaletteTab, 'ALL' | 'WATCHLIST'>;
  symbolCode?: string;
  rawInfo?: BrokerSymbolInfo;
  inMarketWatch?: boolean;
  /** True when the item comes from Watchlist only and is absent from the active live catalog. */
  watchlistOnly?: boolean;
  label: string;
  sublabel?: string;
  hint: string;
  run: () => void;
}

export interface EmptyPaletteState {
  message: string;
  primaryAction?: { label: string; target: 'data-sources' | 'connect-mt5' };
  secondaryAction?: { label: string; target: 'data-sources' | 'connect-mt5' };
}

export const PALETTE_TABS: { id: PaletteTab; label: string }[] = [
  { id: 'ALL', label: 'All' },
  { id: 'WATCHLIST', label: 'Watchlist' },
  { id: 'FX', label: 'Forex' },
  { id: 'METALS', label: 'Metals' },
  { id: 'INDEX', label: 'Indices' },
  { id: 'CRYPTO', label: 'Crypto' },
  { id: 'STOCKS', label: 'Stocks' },
  { id: 'ACTIONS', label: 'Commands' },
];

export function categoryToPaletteTab(cat: string): Exclude<PaletteTab, 'ALL' | 'WATCHLIST' | 'ACTIONS'> {
  if (cat === 'METALS' || cat === 'ENERGY') return 'METALS';
  if (cat === 'INDEX') return 'INDEX';
  if (cat === 'CRYPTO') return 'CRYPTO';
  if (cat === 'STOCKS') return 'STOCKS';
  return 'FX';
}

export function buildActionItems(handlers: {
  openAgent: () => void;
  openSettings: () => void;
  openDataSources: () => void;
  openConnect: () => void;
  toggleReplay: () => void;
  openBacktest: () => void;
  toggleEma: () => void;
  toggleVwap: () => void;
  selectTimeframe: (tf: Timeframe) => void;
}): CommandItem[] {
  return [
    { id: 'act-data-sources', tab: 'ACTIONS', label: 'Manage Market Data Sources & API Keys', hint: 'DATA', run: handlers.openDataSources },
    { id: 'act-replay', tab: 'ACTIONS', label: 'Start / Exit Bar Replay', hint: 'REPLAY', run: handlers.toggleReplay },
    { id: 'act-backtest', tab: 'ACTIONS', label: 'Open Strategy Tester (Backtest)', hint: 'TESTER', run: handlers.openBacktest },
    { id: 'act-settings', tab: 'ACTIONS', label: 'Open Workspace Settings', hint: 'CTRL+,', run: handlers.openSettings },
    { id: 'act-agent', tab: 'ACTIONS', label: 'Open AI Market Analyst Drawer', hint: 'AGENT', run: handlers.openAgent },
    { id: 'act-mt5', tab: 'ACTIONS', label: 'Connect MetaTrader 5 Account', hint: 'MT5', run: handlers.openConnect },
    { id: 'act-ema', tab: 'ACTIONS', label: 'Toggle EMA 21', hint: 'OVERLAY', run: handlers.toggleEma },
    { id: 'act-vwap', tab: 'ACTIONS', label: 'Toggle Session VWAP', hint: 'OVERLAY', run: handlers.toggleVwap },
    ...TIMEFRAMES.map((tf) => ({
      id: `tf-${tf.id}`,
      tab: 'ACTIONS' as const,
      label: `Switch timeframe to ${tf.label}`,
      hint: 'CHART',
      run: () => handlers.selectTimeframe(tf.id),
    })),
  ];
}

function extractVenueBadge(path?: string): string | null {
  if (!path) return null;
  const p = path.toUpperCase();
  if (p.includes('BINANCE')) return 'BINANCE';
  if (p.includes('COINBASE')) return 'COINBASE';
  if (p.includes('OKX')) return 'OKX';
  if (p.includes('OANDA')) return 'OANDA';
  if (p.includes('ALPACA')) return 'ALPACA';
  if (p.includes('TWELVE DATA')) return '12DATA';
  return null;
}

/**
 * Builds Command Palette symbol rows strictly from the active live catalog.
 * Hardcoded offline placeholder lists are never emitted, and saved Watchlist items that are not
 * present in the active feed stay scoped strictly to the Watchlist tab.
 */
export function buildSymbolCommandItems(params: {
  hasLiveCatalog: boolean;
  watchlist: ReadonlyArray<string>;
  brokerSymbols: ReadonlyArray<BrokerSymbolInfo>;
  remoteResults: ReadonlyArray<BrokerSymbolInfo> | null;
  query: string;
  onSelect: (code: string, info?: BrokerSymbolInfo) => void;
}): CommandItem[] {
  const { hasLiveCatalog, watchlist, brokerSymbols, remoteResults, query, onSelect } = params;
  const q = query.trim();
  const out: CommandItem[] = [];
  const seenKey = new Set<string>();
  const liveCodesUpper = new Set<string>();

  if (hasLiveCatalog) {
    const source: BrokerSymbolInfo[] = remoteResults !== null ? [...remoteResults] : [...brokerSymbols];
    for (const info of source) {
      const venue = extractVenueBadge(info.path);
      const upper = info.name.toUpperCase();
      const key = `${venue ?? 'MT5'}:${upper}`;
      if (!info.name || seenKey.has(key)) continue;
      seenKey.add(key);
      liveCodesUpper.add(upper);
      const spec = brokerInfoToSymbolSpec(info);
      out.push({
        id: `sym-${key}`,
        tab: categoryToPaletteTab(spec.category),
        symbolCode: info.name,
        rawInfo: info,
        inMarketWatch: info.selected,
        label: info.name,
        sublabel: spec.name,
        hint: venue ? `${venue} · ${spec.category}` : spec.category,
        run: () => onSelect(info.name, info),
      });
    }
  }

  // Keep user-pinned watchlist symbols accessible strictly in the Watchlist tab even if absent
  // from the current query page or offline, without leaking them into live category tabs.
  if (!q) {
    for (const code of watchlist) {
      const upper = code.toUpperCase();
      if (!upper || liveCodesUpper.has(upper) || seenKey.has(`WL:${upper}`)) continue;
      seenKey.add(`WL:${upper}`);
      const spec = getSymbolSpec(code);
      out.push({
        id: `wl-${spec.code}`,
        tab: categoryToPaletteTab(spec.category),
        symbolCode: spec.code,
        watchlistOnly: true,
        label: spec.code,
        sublabel: spec.name,
        hint: spec.category,
        run: () => onSelect(spec.code),
      });
    }
  }

  return out;
}

export function filterPaletteItems(params: {
  items: ReadonlyArray<CommandItem>;
  query: string;
  tab: PaletteTab;
  watchSet: ReadonlySet<string>;
  hasLiveCatalog: boolean;
  hasRemoteResults: boolean;
  brokerAliases: Record<string, string>;
}): CommandItem[] {
  const { items, query, tab, watchSet, hasLiveCatalog, hasRemoteResults, brokerAliases } = params;
  const q = query.trim().toLowerCase();
  const aliasTarget = q ? brokerAliases[q.toUpperCase()]?.toLowerCase() : undefined;

  const base = items.filter((item) => {
    if (tab === 'WATCHLIST') return Boolean(item.symbolCode && watchSet.has(item.symbolCode.toUpperCase()));
    if (item.watchlistOnly) return false;
    if (tab !== 'ALL') return item.tab === tab;
    return true;
  });

  if (!q) {
    if (tab === 'ALL') {
      const pinned = base.filter((i) => i.symbolCode && watchSet.has(i.symbolCode.toUpperCase()));
      const extra = base.filter((i) => i.symbolCode && !watchSet.has(i.symbolCode.toUpperCase())).slice(0, 14);
      const acts = base.filter((i) => !i.symbolCode).slice(0, 6);
      return [...pinned, ...extra, ...acts];
    }
    return base;
  }

  return base.filter((i) => {
    if (hasLiveCatalog && hasRemoteResults && i.symbolCode) return true;
    const lbl = i.label.toLowerCase();
    return (
      lbl.includes(q) ||
      (aliasTarget ? lbl.includes(aliasTarget) : false) ||
      (i.sublabel?.toLowerCase().includes(q) ?? false) ||
      i.hint.toLowerCase().includes(q)
    );
  });
}

export function describeEmptyPaletteState(params: {
  searching: boolean;
  query: string;
  tab: PaletteTab;
  apiCatalogActive: boolean;
  hasLiveCatalog: boolean;
}): EmptyPaletteState {
  const { searching, query, tab, apiCatalogActive, hasLiveCatalog } = params;
  const q = query.trim();
  if (searching) return { message: q ? `Searching live symbols for "${q}"...` : 'Loading live symbols...' };
  if (q) return { message: `No matching ${apiCatalogActive ? 'symbols' : 'MT5 symbols'} or commands for "${q}".` };
  if (tab === 'WATCHLIST') return { message: 'Your watchlist is empty. Search a live symbol and click + to pin it.' };
  if (apiCatalogActive) {
    if (tab === 'FX' || tab === 'METALS' || tab === 'INDEX') {
      const label = tab === 'FX' ? 'Forex' : tab === 'METALS' ? 'Metals' : 'Indices';
      return {
        message: `No ${label} symbols from your active data sources. Add an OANDA or Twelve Data key, or switch to MetaTrader 5.`,
        primaryAction: { label: 'Open Data Sources', target: 'data-sources' },
      };
    }
    if (tab === 'STOCKS') {
      return {
        message: 'No Stocks symbols from your active data sources. Add an Alpaca or Twelve Data key, or switch to MetaTrader 5.',
        primaryAction: { label: 'Open Data Sources', target: 'data-sources' },
      };
    }
    return {
      message: 'No live symbols returned by your active data sources. Check your enabled providers or network connection.',
      primaryAction: { label: 'Open Data Sources', target: 'data-sources' },
    };
  }
  if (!hasLiveCatalog) {
    return {
      message: 'Connect MetaTrader 5 to browse live broker symbols, or switch to free Market Data APIs.',
      primaryAction: { label: 'Connect MT5', target: 'connect-mt5' },
      secondaryAction: { label: 'Data Sources', target: 'data-sources' },
    };
  }
  const tabLabel = PALETTE_TABS.find((t) => t.id === tab)?.label ?? 'matching';
  return { message: `No ${tabLabel} symbols listed in your connected MT5 broker catalog.` };
}
