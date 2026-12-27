import { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { SymbolIcon } from '@/components/shared/symbol-icon';
import { cn } from '@/lib/utils';
import { useChartTabsStore } from '@/stores/chart-tabs-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { ChartTabSymbolPopover } from './chart-tab-symbol-popover';
import type { SymbolCode } from '@/lib/market/market.types';

interface PopoverState {
  mode: 'add' | 'replace';
  tabId?: string;
  currentSymbol?: SymbolCode;
  anchorRect: DOMRect;
}

export function ChartTabsBar() {
  const symbol = useWorkspaceStore((s) => s.symbol);
  const timeframe = useWorkspaceStore((s) => s.timeframe);

  const tabs = useChartTabsStore((s) => s.tabs);
  const activeTabId = useChartTabsStore((s) => s.activeTabId);
  const activateTab = useChartTabsStore((s) => s.activateTab);
  const addTab = useChartTabsStore((s) => s.addTab);
  const closeTab = useChartTabsStore((s) => s.closeTab);
  const replaceTabSymbol = useChartTabsStore((s) => s.replaceTabSymbol);
  const syncActiveTab = useChartTabsStore((s) => s.syncActiveTab);

  const [popover, setPopover] = useState<PopoverState | null>(null);
  const stripRef = useRef<HTMLDivElement>(null);

  // Keep active tab synced when symbol/timeframe changes from timeframe bar, watchlist, Ctrl+K, or tickets
  useEffect(() => {
    syncActiveTab(symbol, timeframe);
  }, [symbol, timeframe, syncActiveTab]);

  const handleWheelScroll = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = stripRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY;
    }
  };

  const openAddPopover = (e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setPopover((prev) => (prev?.mode === 'add' ? null : { mode: 'add', anchorRect: rect }));
  };

  const openReplacePopover = (tabId: string, curSymbol: SymbolCode, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    setPopover({ mode: 'replace', tabId, currentSymbol: curSymbol, anchorRect: rect });
  };

  const canClose = tabs.length > 1;

  return (
    <div className="flex h-[34px] w-full shrink-0 select-none items-stretch border-b border-line bg-surface">
      <div
        ref={stripRef}
        role="tablist"
        aria-label="Chart symbol tabs"
        onWheel={handleWheelScroll}
        className="flex min-w-0 flex-1 items-stretch overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              title={`${tab.symbol} (${tab.timeframe}) - Double-click to change symbol`}
              onClick={() => activateTab(tab.id)}
              onDoubleClick={(e) => openReplacePopover(tab.id, tab.symbol, e.currentTarget)}
              onAuxClick={(e) => {
                if (e.button === 1 && canClose) {
                  e.preventDefault();
                  closeTab(tab.id);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  activateTab(tab.id);
                }
              }}
              className={cn(
                'group relative flex h-full shrink-0 items-center gap-1.5 border-r border-line/55 px-2.5 text-[11.5px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-line-focus cursor-pointer',
                active
                  ? 'bg-surface-deep text-ink font-medium'
                  : 'bg-surface text-ink-secondary hover:bg-hover/55 hover:text-ink',
              )}
            >
              <SymbolIcon symbol={tab.symbol} size="xs" />
              <span className="tracking-tight whitespace-nowrap">{tab.symbol}</span>
              <span className="font-num text-[10px] text-ink-muted whitespace-nowrap">{tab.timeframe}</span>

              {canClose && (
                <button
                  type="button"
                  aria-label={`Close ${tab.symbol} tab`}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                  className={cn(
                    'ml-0.5 flex h-4 w-4 items-center justify-center rounded-[4px] text-ink-muted transition-all hover:bg-hover hover:text-ink cursor-pointer',
                    active ? 'opacity-70 hover:opacity-100' : 'opacity-0 group-hover:opacity-100',
                  )}
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              )}

              {active && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-2 bottom-0 h-[1.5px] rounded-full bg-accent"
                />
              )}
            </div>
          );
        })}

        <button
          type="button"
          onClick={openAddPopover}
          aria-label="Add symbol tab"
          title="Open another symbol in a new tab"
          className={cn(
            'mx-1 flex h-[26px] w-[26px] shrink-0 self-center items-center justify-center rounded-[6px] text-ink-muted transition-colors duration-150 hover:bg-hover/80 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus cursor-pointer',
            popover?.mode === 'add' && 'bg-active text-ink ring-1 ring-inset ring-white/[0.06]',
          )}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {popover && (
        <ChartTabSymbolPopover
          anchorRect={popover.anchorRect}
          mode={popover.mode}
          currentSymbol={popover.currentSymbol}
          onSelect={(nextSym) => {
            if (popover.mode === 'replace' && popover.tabId) {
              replaceTabSymbol(popover.tabId, nextSym);
            } else {
              addTab(nextSym);
            }
          }}
          onClose={() => setPopover(null)}
        />
      )}
    </div>
  );
}
