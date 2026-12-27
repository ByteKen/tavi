import { create } from 'zustand';
import { API_DEFAULT_WATCHLIST, DEFAULT_WATCHLIST, normalizeSymbolCode } from '@/constants/symbols';
import { migrateSymbolListToRaw } from '@/lib/market/broker-symbols';
import type { SymbolCode } from '@/lib/market/market.types';

const LS_KEY = 'tavi.watchlist.v2';
const LEGACY_LS_KEY = 'tavi.watchlist.v1';
const BY_SERVER_KEY = 'tavi.watchlist.byServer.v1';
const DATA_SOURCE_LS_KEY = 'tavi.data-source.v1';
const DATA_API_SCOPE = '__data_api__';
const LEGACY_DEFAULTS = ['XAUUSD', 'EURUSD', 'NAS100', 'GBPJPY'];
export const MAX_WATCHLIST_SYMBOLS = 24;

function isPersistedApiMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(DATA_SOURCE_LS_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { activeSource?: unknown };
    return typeof parsed?.activeSource === 'string' && parsed.activeSource !== 'mt5';
  } catch {
    return false;
  }
}

function sanitizeSymbols(raw: unknown): SymbolCode[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const clean: SymbolCode[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const code = normalizeSymbolCode(item);
    const key = code.toUpperCase();
    if (code.length >= 1 && code.length <= 24 && !seen.has(key)) {
      seen.add(key);
      clean.push(code);
    }
    if (clean.length >= MAX_WATCHLIST_SYMBOLS) break;
  }
  return clean.length > 0 ? clean : null;
}

function readByServerMap(): Record<string, SymbolCode[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(BY_SERVER_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, SymbolCode[]>) : {};
  } catch {
    return {};
  }
}

function writeByServerMap(map: Record<string, SymbolCode[]>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BY_SERVER_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function readMt5Watchlist(): SymbolCode[] {
  if (typeof window === 'undefined') return [...DEFAULT_WATCHLIST];
  try {
    const v2 = sanitizeSymbols(JSON.parse(window.localStorage.getItem(LS_KEY) ?? 'null'));
    if (v2) return v2;
    const v1 = sanitizeSymbols(JSON.parse(window.localStorage.getItem(LEGACY_LS_KEY) ?? 'null'));
    if (v1 && (v1.length !== LEGACY_DEFAULTS.length || v1.some((s, i) => s !== LEGACY_DEFAULTS[i]))) {
      return v1;
    }
    return [...DEFAULT_WATCHLIST];
  } catch {
    return [...DEFAULT_WATCHLIST];
  }
}

function readInitialState(): { symbols: SymbolCode[]; activeServer: string | null } {
  if (isPersistedApiMode()) {
    const savedApi = sanitizeSymbols(readByServerMap()[DATA_API_SCOPE]);
    return { symbols: savedApi ?? [...API_DEFAULT_WATCHLIST], activeServer: DATA_API_SCOPE };
  }
  return { symbols: readMt5Watchlist(), activeServer: null };
}

function persistWatchlist(symbols: SymbolCode[], server: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (server !== DATA_API_SCOPE) {
      window.localStorage.setItem(LS_KEY, JSON.stringify(symbols));
    }
    if (server) {
      const map = readByServerMap();
      map[server] = symbols;
      writeByServerMap(map);
    }
  } catch {
    // Ignore storage quota errors
  }
}

interface WatchlistStore {
  symbols: SymbolCode[];
  activeServer: string | null;
  addSymbol: (code: string) => void;
  removeSymbol: (code: string) => void;
  toggleSymbol: (code: string) => boolean;
  syncForDataSourceMode: (isApiMode: boolean, mt5Server?: string) => void;
  syncForBrokerServer: (
    server: string,
    marketWatchNames: ReadonlyArray<string>,
    aliases: Record<string, string>,
  ) => void;
  replaceWithMarketWatch: (marketWatchNames: ReadonlyArray<string>) => void;
  resetDefaults: () => void;
}

const initialWatchlist = readInitialState();

export const useWatchlistStore = create<WatchlistStore>((set, get) => ({
  symbols: initialWatchlist.symbols,
  activeServer: initialWatchlist.activeServer,

  addSymbol: (raw) => {
    const code = normalizeSymbolCode(raw);
    if (code.length < 1 || code.length > 24) return;
    const { symbols: cur, activeServer } = get();
    const key = code.toUpperCase();
    if (cur.some((s) => s.toUpperCase() === key) || cur.length >= MAX_WATCHLIST_SYMBOLS) return;
    const next = [...cur, code];
    persistWatchlist(next, activeServer);
    set({ symbols: next });
  },

  removeSymbol: (raw) => {
    const key = normalizeSymbolCode(raw).toUpperCase();
    const { symbols: cur, activeServer } = get();
    if (cur.length <= 1 || !cur.some((s) => s.toUpperCase() === key)) return;
    const next = cur.filter((s) => s.toUpperCase() !== key);
    persistWatchlist(next, activeServer);
    set({ symbols: next });
  },

  toggleSymbol: (raw) => {
    const code = normalizeSymbolCode(raw);
    const key = code.toUpperCase();
    const { symbols: cur, activeServer } = get();
    if (cur.some((s) => s.toUpperCase() === key)) {
      if (cur.length <= 1) return true;
      const next = cur.filter((s) => s.toUpperCase() !== key);
      persistWatchlist(next, activeServer);
      set({ symbols: next });
      return false;
    }
    if (cur.length >= MAX_WATCHLIST_SYMBOLS) return false;
    const next = [...cur, code];
    persistWatchlist(next, activeServer);
    set({ symbols: next });
    return true;
  },

  syncForDataSourceMode: (isApiMode, mt5Server) => {
    const curServer = get().activeServer;
    if (isApiMode) {
      if (curServer === DATA_API_SCOPE) return;
      const savedApi = sanitizeSymbols(readByServerMap()[DATA_API_SCOPE]);
      const next = savedApi ?? [...API_DEFAULT_WATCHLIST];
      persistWatchlist(next, DATA_API_SCOPE);
      set({ symbols: next, activeServer: DATA_API_SCOPE });
      return;
    }
    const targetMt5 = mt5Server?.trim() || null;
    if (curServer !== DATA_API_SCOPE && curServer === targetMt5) return;
    const savedMt5 = targetMt5 ? sanitizeSymbols(readByServerMap()[targetMt5]) : null;
    const next = savedMt5 ?? readMt5Watchlist();
    set({ symbols: next, activeServer: targetMt5 });
  },

  syncForBrokerServer: (rawServer, marketWatchNames, aliases) => {
    const server = rawServer.trim();
    if (!server) return;
    const available = new Set<string>([...marketWatchNames, ...Object.values(aliases)]);
    const saved = sanitizeSymbols(readByServerMap()[server]);

    let next: SymbolCode[];
    if (saved) {
      next = migrateSymbolListToRaw(saved, aliases, available, MAX_WATCHLIST_SYMBOLS);
    } else {
      const migrated = migrateSymbolListToRaw(get().symbols, aliases, available, MAX_WATCHLIST_SYMBOLS);
      const valid = available.size > 0
        ? migrated.filter((s) => available.has(s) || Array.from(available).some((a) => a.toUpperCase() === s.toUpperCase()))
        : migrated;
      if (valid.length >= 6 || marketWatchNames.length === 0) {
        next = valid.length > 0 ? valid : migrated;
      } else {
        const seen = new Set(valid.map((s) => s.toUpperCase()));
        next = [...valid];
        for (const mw of marketWatchNames) {
          if (next.length >= MAX_WATCHLIST_SYMBOLS) break;
          if (!seen.has(mw.toUpperCase())) {
            seen.add(mw.toUpperCase());
            next.push(mw);
          }
        }
      }
    }

    if (next.length === 0) return;
    persistWatchlist(next, server);
    set({ symbols: next, activeServer: server });
  },

  replaceWithMarketWatch: (marketWatchNames) => {
    const clean = sanitizeSymbols([...marketWatchNames]);
    if (!clean) return;
    const { activeServer } = get();
    persistWatchlist(clean, activeServer);
    set({ symbols: clean });
  },

  resetDefaults: () => {
    const isApi = get().activeServer === DATA_API_SCOPE;
    const next = isApi ? [...API_DEFAULT_WATCHLIST] : [...DEFAULT_WATCHLIST];
    const scope = isApi ? DATA_API_SCOPE : null;
    persistWatchlist(next, scope);
    set({ symbols: next, activeServer: scope });
  },
}));
