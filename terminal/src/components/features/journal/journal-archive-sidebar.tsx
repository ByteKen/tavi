import { BookOpen, Image as ImageIcon, Search } from 'lucide-react';
import { formatTradeTimestamp } from '@/lib/history/performance-calendar-utils';
import { cn } from '@/lib/utils';
import { JournalOutcomeBadge } from './journal-badges';
import type { JournalEntry } from '@/lib/drawings/drawing.types';
import type { JournalFilterMode } from '@/lib/history/journal-export-utils';

interface JournalArchiveSidebarProps {
  entries: JournalEntry[];
  totalCount: number;
  activeSymbol: string;
  selectedId: string | null;
  composing: boolean;
  query: string;
  filter: JournalFilterMode;
  onQueryChange: (next: string) => void;
  onFilterChange: (next: JournalFilterMode) => void;
  onSelect: (id: string) => void;
}

export function JournalArchiveSidebar({
  entries,
  totalCount,
  activeSymbol,
  selectedId,
  composing,
  query,
  filter,
  onQueryChange,
  onFilterChange,
  onSelect,
}: JournalArchiveSidebarProps) {
  const filterChips: Array<{ id: JournalFilterMode; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'symbol', label: activeSymbol },
    { id: 'shots', label: 'PNG' },
    { id: 'WIN', label: 'Win' },
    { id: 'LOSS', label: 'Loss' },
  ];

  return (
    <aside className="flex max-h-[190px] shrink-0 flex-col border-b border-line bg-surface-deep/70 md:max-h-none md:w-[258px] md:border-r md:border-b-0">
      <div className="space-y-2 border-b border-line p-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3 w-3 -translate-y-1/2 text-ink-muted" />
          <input
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search symbol, tag, note…"
            className="h-[28px] w-full rounded-[5px] border border-line bg-surface pl-7 pr-2.5 text-[11px] text-ink placeholder:text-ink-muted outline-none transition-colors focus:border-line-focus"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {filterChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => onFilterChange(chip.id)}
              className={cn(
                'rounded-[4px] border px-2 py-0.5 text-[10px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus cursor-pointer',
                filter === chip.id
                  ? 'border-white bg-white font-semibold text-black'
                  : 'border-line bg-surface text-ink-muted hover:border-line-focus hover:text-ink-secondary',
              )}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 divide-y divide-line-muted/70 overflow-y-auto">
        {entries.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1.5 px-5 py-12 text-center">
            <BookOpen className="h-4 w-4 text-ink-muted/45" />
            <p className="text-[11px] font-medium text-ink-secondary">
              {totalCount === 0 ? 'No entries yet' : 'No matching entries'}
            </p>
            <p className="text-[10px] leading-relaxed text-ink-muted">
              {totalCount === 0
                ? 'Saved setups, chart plots, and trade notes appear here.'
                : 'Try clearing search or switching the active filter.'}
            </p>
          </div>
        ) : (
          entries.map((item) => {
            const active = !composing && selectedId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                className={cn(
                  'flex w-full items-start gap-2.5 px-2.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-line-focus cursor-pointer',
                  active ? 'bg-elevated' : 'hover:bg-hover/60',
                )}
              >
                {item.screenshotDataUrl ? (
                  <img
                    src={item.screenshotDataUrl}
                    alt=""
                    className="mt-0.5 h-9 w-[52px] shrink-0 rounded-[4px] border border-line bg-void object-cover"
                  />
                ) : (
                  <div className="mt-0.5 flex h-9 w-[52px] shrink-0 items-center justify-center rounded-[4px] border border-line-muted bg-surface text-ink-muted/45">
                    <ImageIcon className="h-3.5 w-3.5" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate text-[11px] font-semibold text-ink">
                      {item.symbol} <span className="font-num text-[10px] font-normal text-ink-muted">{item.timeframe}</span>
                    </span>
                    <JournalOutcomeBadge outcome={item.outcome} />
                  </div>
                  <p className="mt-0.5 truncate text-[10.5px] text-ink-secondary">
                    {item.title?.trim() || item.setupTag || item.tag}
                  </p>
                  <div className="mt-0.5 flex items-center justify-between font-num text-[9px] text-ink-muted">
                    <span>{item.grade} · {item.setupTag ?? item.tag}</span>
                    <span>{formatTradeTimestamp(item.createdAtUtc).split(' · ')[0]}</span>
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
