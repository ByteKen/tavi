import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { getMarketDataset } from '@/hooks/use-market-stream';
import { dataSourceClient } from '@/lib/bridge/data-source-client';
import { mt5Client } from '@/lib/bridge/mt5-client';
import { cn } from '@/lib/utils';
import { useBacktestStore } from '@/stores/backtest-state';
import { ingestBrokerSymbolsCatalog, useBrokerSymbolsStore } from '@/stores/broker-symbols-state';
import { useChartTabsStore } from '@/stores/chart-tabs-state';
import { useDataSourceStore } from '@/stores/data-source-state';
import { useReplayStore } from '@/stores/replay-state';
import { useWatchlistStore } from '@/stores/watchlist-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { CommandPaletteList } from './command-palette-list';
import {
  buildActionItems,
  buildSymbolCommandItems,
  describeEmptyPaletteState,
  filterPaletteItems,
  PALETTE_TABS,
} from './command-palette-utils';
import type { BrokerSymbolInfo } from '@/lib/bridge/mt5-mappers';
import type { PaletteTab } from './command-palette-utils';

export function CommandPaletteModal() {
  const open = useWorkspaceStore((s) => s.commandPaletteOpen);
  const setOpen = useWorkspaceStore((s) => s.setCommandPaletteOpen);
  const openOrActivateTab = useChartTabsStore((s) => s.openOrActivateTab);
  const setTimeframe = useWorkspaceStore((s) => s.setTimeframe);
  const openSettingsModal = useWorkspaceStore((s) => s.openSettingsModal);
  const setRightDockTab = useWorkspaceStore((s) => s.setRightDockTab);
  const setConnectModalOpen = useWorkspaceStore((s) => s.setConnectModalOpen);
  const toggleEma = useWorkspaceStore((s) => s.toggleEma);
  const toggleVwap = useWorkspaceStore((s) => s.toggleVwap);
  const connected = useWorkspaceStore((s) => s.bridge.connected);
  const activeSource = useDataSourceStore((s) => s.config.activeSource);
  const dataSourceConnected = useDataSourceStore((s) => s.status.connected);
  const apiCatalogActive = activeSource !== 'mt5';
  const { symbols: watchlist, toggleSymbol } = useWatchlistStore();
  const { symbols: brokerSymbols, totalCount: brokerTotal, server: brokerServer, aliases: brokerAliases, registerDiscovered } = useBrokerSymbolsStore();
  const hasLiveCatalog = apiCatalogActive ? true : (connected && (brokerSymbols.length > 0 || brokerTotal > 0));

  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<PaletteTab>('ALL');
  const [activeIdx, setActiveIdx] = useState(0);
  const [remoteResults, setRemoteResults] = useState<BrokerSymbolInfo[] | null>(null);
  const [searching, setSearching] = useState(false);
  const searchSeqRef = useRef(0);

  useEffect(() => {
    if (open) {
      setActiveIdx(0); setTab('ALL');
      if (!apiCatalogActive && connected && brokerSymbols.length === 0) {
        void mt5Client.getSymbols(false).then(ingestBrokerSymbolsCatalog).catch(() => {});
      }
    } else {
      setQuery(''); setRemoteResults(null); setSearching(false);
    }
  }, [open, connected, apiCatalogActive, brokerSymbols.length]);

  useEffect(() => {
    const raw = query.trim();
    if (!open || !hasLiveCatalog || tab === 'ACTIONS' || tab === 'WATCHLIST' || (!raw && !apiCatalogActive)) {
      setRemoteResults(null); setSearching(false);
      return;
    }
    const effectiveQuery = brokerAliases[raw.toUpperCase()] ?? raw;
    const seq = ++searchSeqRef.current;
    setSearching(true);
    const timer = window.setTimeout(() => {
      const searchPromise = apiCatalogActive
        ? dataSourceClient.searchSymbols(raw, 60)
        : mt5Client.searchSymbols(effectiveQuery, 60);
      void searchPromise
        .then((res) => { if (seq === searchSeqRef.current) { setRemoteResults(res.symbols ?? []); setActiveIdx(0); } })
        .catch(() => { if (seq === searchSeqRef.current) setRemoteResults(null); })
        .finally(() => { if (seq === searchSeqRef.current) setSearching(false); });
    }, raw ? 140 : 0);
    return () => window.clearTimeout(timer);
  }, [open, hasLiveCatalog, apiCatalogActive, dataSourceConnected, query, tab, brokerAliases]);

  const watchSet = useMemo(() => new Set(watchlist.map((s) => s.toUpperCase())), [watchlist]);

  const items = useMemo(() => {
    const close = () => { setOpen(false); setQuery(''); };
    const openBacktest = () => {
      const ws = useWorkspaceStore.getState();
      if (!ws.blotterOpen) ws.toggleBlotter();
      ws.setBlotterTab('backtest');
      if (ws.blotterHeight < 240) ws.setBlotterHeight(276);
      close();
    };
    const toggleReplay = () => {
      const rep = useReplayStore.getState();
      if (rep.status !== 'idle') { rep.exitReplay(); close(); return; }
      const ws = useWorkspaceStore.getState();
      const bt = useBacktestStore.getState();
      const bars = bt.dataSource === 'csv' && bt.csvDataset ? bt.csvDataset.bars : getMarketDataset(ws.symbol, ws.timeframe).bars;
      if (bars.length >= 2) { rep.enterPickMode(ws.symbol, ws.timeframe); close(); } else openBacktest();
    };
    const symbols = buildSymbolCommandItems({
      hasLiveCatalog, watchlist, brokerSymbols: apiCatalogActive ? [] : brokerSymbols, remoteResults, query,
      onSelect: (code, info) => { if (info) registerDiscovered([info]); openOrActivateTab(code); close(); },
    });
    const actions = buildActionItems({
      openAgent: () => { setRightDockTab('agent'); close(); },
      openSettings: () => { close(); openSettingsModal('appearance'); },
      openDataSources: () => { close(); openSettingsModal('data-sources'); },
      openConnect: () => { close(); setConnectModalOpen(true); },
      toggleReplay, openBacktest,
      toggleEma: () => { toggleEma(); close(); },
      toggleVwap: () => { toggleVwap(); close(); },
      selectTimeframe: (tf) => { setTimeframe(tf); close(); },
    });
    return [...symbols, ...actions];
  }, [
    hasLiveCatalog, apiCatalogActive, watchlist, brokerSymbols, remoteResults, query, registerDiscovered,
    setOpen, openOrActivateTab, setTimeframe, openSettingsModal, setRightDockTab, setConnectModalOpen, toggleEma, toggleVwap,
  ]);

  const filtered = useMemo(
    () => filterPaletteItems({ items, query, tab, watchSet, hasLiveCatalog, hasRemoteResults: remoteResults !== null, brokerAliases }),
    [items, query, tab, watchSet, hasLiveCatalog, remoteResults, brokerAliases],
  );

  const emptyState = useMemo(
    () => describeEmptyPaletteState({ searching, query, tab, apiCatalogActive, hasLiveCatalog }),
    [searching, query, tab, apiCatalogActive, hasLiveCatalog],
  );

  const runEmptyAction = (target: 'data-sources' | 'connect-mt5') => {
    setOpen(false);
    setQuery('');
    if (target === 'data-sources') openSettingsModal('data-sources');
    else setConnectModalOpen(true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIdx((i) => (filtered.length === 0 ? 0 : (i + 1) % filtered.length)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIdx((i) => (filtered.length === 0 ? 0 : (i - 1 + filtered.length) % filtered.length)); }
    else if (e.key === 'Enter' && filtered[activeIdx]) { e.preventDefault(); filtered[activeIdx].run(); }
    else if (e.key === 'Escape') setOpen(false);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 px-4 pt-[12vh] backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.98, y: -6 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98, y: -6 }}
            transition={{ duration: 0.14 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[530px] overflow-hidden rounded-[8px] border border-line bg-surface shadow-[0_24px_60px_rgba(0,0,0,0.9)]"
          >
            <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
              {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-secondary" /> : <Search className="h-3.5 w-3.5 text-ink-secondary" />}
              <input
                autoFocus type="text" value={query}
                onChange={(e) => { setQuery(e.target.value); setActiveIdx(0); }}
                onKeyDown={handleKeyDown}
                placeholder={activeSource === 'auto' ? 'Search live symbols (or BINANCE:BTCUSDT) or command…' : apiCatalogActive ? `Search ${activeSource.toUpperCase()} live symbols or commands…` : hasLiveCatalog ? `Search ${brokerTotal.toLocaleString()} raw MT5 symbols (${brokerServer || 'broker'})…` : 'Search commands or connect a data source…'}
                className="w-full bg-transparent text-[12px] text-ink placeholder:text-ink-muted outline-none"
              />
              {hasLiveCatalog && (
                <span className="hidden sm:inline shrink-0 rounded-[3px] border border-bull/35 bg-bull/12 px-1.5 py-0.5 font-num text-[8.5px] font-semibold text-bull-bright">
                  {activeSource === 'auto' ? 'MULTI-SOURCE' : apiCatalogActive ? activeSource.toUpperCase() : 'MT5 RAW'}
                </span>
              )}
              <kbd className="rounded-[3px] border border-line bg-elevated px-1.5 py-0.5 font-num text-[9px] text-ink-muted">ESC</kbd>
            </div>

            <div className="flex items-center gap-1 overflow-x-auto border-b border-line bg-surface-deep px-2.5 py-1.5">
              {PALETTE_TABS.map((t) => (
                <button
                  key={t.id} type="button"
                  onClick={() => { setTab(t.id); setActiveIdx(0); }}
                  className={cn(
                    'shrink-0 rounded-[4px] px-2 py-0.5 text-[10px] font-medium transition-colors cursor-pointer',
                    tab === t.id ? 'bg-white text-black' : 'text-ink-muted hover:bg-hover hover:text-ink',
                  )}
                >
                  {t.label}
                  {t.id === 'WATCHLIST' && <span className="ml-1 font-num text-[9px] opacity-70">{watchlist.length}</span>}
                </button>
              ))}
            </div>

            <CommandPaletteList
              items={filtered}
              activeIdx={activeIdx}
              watchSet={watchSet}
              emptyState={emptyState}
              onHover={setActiveIdx}
              onToggleWatch={(code, rawInfo) => { if (rawInfo) registerDiscovered([rawInfo]); toggleSymbol(code); }}
              onEmptyAction={runEmptyAction}
            />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
