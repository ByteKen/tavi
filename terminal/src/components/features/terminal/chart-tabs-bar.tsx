import { useEffect, useRef, useState } from 'react';
import { ExternalLink, GripHorizontal, Plus, X } from 'lucide-react';
import { SymbolIcon } from '@/components/shared/symbol-icon';
import { cn } from '@/lib/utils';
import { useChartTabsStore } from '@/stores/chart-tabs-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { ChartTabSymbolPopover } from './chart-tab-symbol-popover';
import { useTabDragDetach } from './use-tab-drag-detach';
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
  const { drag, startTabDrag, shouldSuppressClick } = useTabDragDetach(stripRef);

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
          const isDragging = drag?.tabId === tab.id;
          return (
            <div
              key={tab.id}
              data-chart-tab-id={tab.id}
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              title={`${tab.symbol} · ${tab.timeframe} — Drag to reorder or pull out`}
              onPointerDown={(e) => startTabDrag(tab, e)}
              onClick={() => { if (!shouldSuppressClick()) activateTab(tab.id); }}
              onDoubleClick={(e) => { if (!shouldSuppressClick()) openReplacePopover(tab.id, tab.symbol, e.currentTarget); }}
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
                'group relative flex h-full shrink-0 items-center gap-1.5 border-r border-line/55 px-2.5 text-[11.5px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-line-focus',
                isDragging ? 'cursor-grabbing opacity-45' : 'cursor-pointer',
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

      {drag && (
        <div
          style={{
            left: Math.max(12, Math.min(window.innerWidth - 240, drag.clientX + 14)),
            top: Math.max(12, Math.min(window.innerHeight - 44, drag.clientY + 14)),
          }}
          className={cn(
            'pointer-events-none fixed z-[110] flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1.5 text-[11px] font-medium shadow-[0_10px_28px_rgba(0,0,0,0.6)]',
            drag.willDetach
              ? 'border-[#e2c48c]/75 bg-elevated text-[#e2c48c]'
              : 'border-line-focus bg-elevated text-ink',
          )}
        >
          {drag.willDetach ? (
            <ExternalLink className="h-3 w-3 shrink-0" />
          ) : (
            <GripHorizontal className="h-3 w-3 shrink-0 text-ink-muted" />
          )}
          <SymbolIcon symbol={drag.symbol} size="xs" />
          <span className="whitespace-nowrap">
            {drag.willDetach
              ? `Release to open ${drag.symbol} · ${drag.timeframe} window`
              : `${drag.symbol} · ${drag.timeframe} — pull down to pop out`}
          </span>
        </div>
      )}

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
