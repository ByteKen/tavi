import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, RefreshCw, Search, X } from 'lucide-react';
import { getSymbolSpec } from '@/constants/symbols';
import { getMarketDataset } from '@/hooks/use-market-stream';
import { tickBus } from '@/lib/market/tick-bus';
import { cn } from '@/lib/utils';
import { useBrokerSymbolsStore } from '@/stores/broker-symbols-state';
import { formatActiveFeedLabel, useDataSourceStore } from '@/stores/data-source-state';
import { useIsPaperMode, usePaperTradingStore } from '@/stores/paper-trading-state';
import { useReplayStore } from '@/stores/replay-state';
import { useWatchlistStore } from '@/stores/watchlist-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { WatchlistRowView } from './watchlist-row-view';
import type { OrderSide } from '@/lib/market/market.types';

interface MiniWatchlistCardProps {
  expanded?: boolean;
}

type SortKey = 'default' | 'symbol-asc' | 'symbol-desc' | 'chg-desc' | 'chg-asc';

function readSymbolChangePct(code: string): number {
  const latest = tickBus.getLatest(code);
  if (latest && Number.isFinite(latest.changePct)) return latest.changePct;
  const ds = getMarketDataset(code, '15m');
  if (ds.bars.length === 0) return -Infinity;
  const last = ds.bars[ds.bars.length - 1];
  const base = ds.openDayPrice || ds.bars[0].open || last.open;
  return base > 0 ? ((last.close - base) / base) * 100 : 0;
}

export function MiniWatchlistCard({ expanded = false }: MiniWatchlistCardProps) {
  const activeSymbol = useWorkspaceStore((s) => s.symbol);
  const setSymbol = useWorkspaceStore((s) => s.setSymbol);
  const setCommandPaletteOpen = useWorkspaceStore((s) => s.setCommandPaletteOpen);
  const wsPositions = useWorkspaceStore((s) => s.positions);
  const mt5Connected = useWorkspaceStore((s) => s.bridge.connected);
  const replayActive = useReplayStore((s) => s.status === 'active');
  const replayPositions = useReplayStore((s) => s.paper.positions);
  const paperMode = useIsPaperMode();
  const paperPositions = usePaperTradingStore((s) => s.account.positions);
  const watchlist = useWatchlistStore((s) => s.symbols);
  const removeSymbol = useWatchlistStore((s) => s.removeSymbol);
  const replaceWithMarketWatch = useWatchlistStore((s) => s.replaceWithMarketWatch);
  const brokerVersion = useBrokerSymbolsStore((s) => s.version);
  const brokerSymbols = useBrokerSymbolsStore((s) => s.symbols);
  const dataConfig = useDataSourceStore((s) => s.config);
  const dataStatus = useDataSourceStore((s) => s.status);

  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('default');

  const isMt5Mode = dataConfig.activeSource === 'mt5';
  const feedLabel = formatActiveFeedLabel(dataConfig, dataStatus, mt5Connected);
  const canRemove = watchlist.length > 1;
  const mwNames = useMemo(
    () => (isMt5Mode ? brokerSymbols.filter((s) => s.selected).map((s) => s.name) : []),
    [isMt5Mode, brokerSymbols],
  );

  const openSideBySymbol = useMemo(() => {
    const active = replayActive ? replayPositions : paperMode ? paperPositions : wsPositions;
    const map = new Map<string, OrderSide>();
    for (const pos of active) {
      const key = pos.symbol.toUpperCase();
      if (!map.has(key)) map.set(key, pos.side);
    }
    return map;
  }, [replayActive, replayPositions, paperMode, paperPositions, wsPositions]);

  const specs = useMemo(() => {
    const base = watchlist.map((code) => getSymbolSpec(code));
    const q = query.trim().toLowerCase();
    const filtered = q
      ? base.filter((s) => s.code.toLowerCase().includes(q) || s.name.toLowerCase().includes(q))
      : base;
    if (sort === 'default') return filtered;
    const copy = [...filtered];
    if (sort === 'symbol-asc') copy.sort((a, b) => a.code.localeCompare(b.code));
    else if (sort === 'symbol-desc') copy.sort((a, b) => b.code.localeCompare(a.code));
    else if (sort === 'chg-desc') copy.sort((a, b) => readSymbolChangePct(b.code) - readSymbolChangePct(a.code));
    else if (sort === 'chg-asc') copy.sort((a, b) => readSymbolChangePct(a.code) - readSymbolChangePct(b.code));
    return copy;
  }, [watchlist, brokerVersion, query, sort]);

  const handleRemove = (code: string) => {
    if (!canRemove) return;
    const nextFallback = watchlist.find((s) => s !== code);
    removeSymbol(code);
    if (code === activeSymbol && nextFallback) setSymbol(nextFallback);
  };

  const toggleSymbolSort = () =>
    setSort((cur) => (cur === 'symbol-asc' ? 'symbol-desc' : cur === 'symbol-desc' ? 'default' : 'symbol-asc'));
  const toggleChgSort = () =>
    setSort((cur) => (cur === 'chg-desc' ? 'chg-asc' : cur === 'chg-asc' ? 'default' : 'chg-desc'));

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center gap-1.5 px-2.5 py-2">
        <div className="relative flex min-w-0 flex-1 items-center">
          <Search className="pointer-events-none absolute left-2 h-3 w-3 text-ink-muted" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter symbols..."
            aria-label="Filter watchlist symbols"
            className="h-[26px] w-full rounded-[5px] border border-line bg-surface-deep pl-6 pr-6 text-[11px] text-ink placeholder:text-ink-muted/80 outline-none transition-colors focus:border-line-focus"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear filter"
              onClick={() => setQuery('')}
              className="absolute right-1.5 flex h-4 w-4 items-center justify-center rounded-[3px] text-ink-muted hover:text-ink cursor-pointer"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          )}
        </div>

        <span className="hidden sm:inline-flex h-[26px] shrink-0 items-center rounded-[5px] border border-line/80 bg-elevated/70 px-1.5 font-num text-[9px] font-medium uppercase tracking-[0.04em] text-ink-muted">
          {feedLabel}
        </span>

        {mwNames.length > 0 && (
          <button
            type="button"
            aria-label="Mirror MT5 Market Watch symbols"
            onClick={() => replaceWithMarketWatch(mwNames)}
            className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] border border-line bg-elevated text-ink-secondary transition-colors hover:border-line-focus hover:bg-hover hover:text-ink cursor-pointer"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
        )}

        <button
          type="button"
          aria-label="Add symbol to watchlist"
          onClick={() => setCommandPaletteOpen(true)}
          className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] border border-line bg-elevated text-ink-secondary transition-colors hover:border-line-focus hover:bg-hover hover:text-ink cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_44px_minmax(96px,auto)] items-center gap-2 border-y border-line-muted/75 bg-surface-deep/55 px-2.5 py-1 text-[9px] font-semibold uppercase tracking-[0.07em] text-ink-muted select-none">
        <button
          type="button"
          onClick={toggleSymbolSort}
          className={cn(
            'inline-flex items-center gap-1 text-left transition-colors hover:text-ink cursor-pointer',
            (sort === 'symbol-asc' || sort === 'symbol-desc') && 'text-ink',
          )}
        >
          <span>Symbol ({specs.length})</span>
          {sort === 'symbol-asc' && <ArrowUp className="h-2.5 w-2.5" />}
          {sort === 'symbol-desc' && <ArrowDown className="h-2.5 w-2.5" />}
        </button>

        <span className="text-center font-num text-[8.5px]">15m</span>

        <button
          type="button"
          onClick={toggleChgSort}
          className={cn(
            'inline-flex items-center justify-end gap-1 text-right transition-colors hover:text-ink cursor-pointer',
            (sort === 'chg-desc' || sort === 'chg-asc') && 'text-ink',
          )}
        >
          {sort === 'chg-desc' && <ArrowDown className="h-2.5 w-2.5" />}
          {sort === 'chg-asc' && <ArrowUp className="h-2.5 w-2.5" />}
          <span>Last / Chg</span>
        </button>
      </div>

      <div className="min-h-0 flex-1 divide-y divide-line-muted/45 overflow-y-auto">
        {specs.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
            <span className="text-[11px] text-ink-muted">No watchlist symbols match &ldquo;{query}&rdquo;</span>
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              className="rounded-[5px] border border-line bg-elevated px-2.5 py-1 text-[10.5px] font-medium text-ink transition-colors hover:border-line-focus cursor-pointer"
            >
              Browse all symbols (Ctrl+K)
            </button>
          </div>
        ) : (
          specs.map((spec) => (
            <WatchlistRowView
              key={spec.code}
              spec={spec}
              active={spec.code === activeSymbol}
              expanded={expanded}
              canRemove={canRemove}
              openSide={openSideBySymbol.get(spec.code.toUpperCase())}
              onSelect={() => setSymbol(spec.code)}
              onRemove={() => handleRemove(spec.code)}
            />
          ))
        )}
      </div>
    </section>
  );
}
