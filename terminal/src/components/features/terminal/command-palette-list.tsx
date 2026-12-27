import { Activity, BarChart3, Check, Database, Plug, Plus, Rewind, Settings, Sparkles } from 'lucide-react';
import { SymbolIcon } from '@/components/shared/symbol-icon';
import { cn } from '@/lib/utils';
import type { BrokerSymbolInfo } from '@/lib/bridge/mt5-mappers';
import type { CommandItem, EmptyPaletteState } from './command-palette-utils';

interface CommandPaletteListProps {
  items: ReadonlyArray<CommandItem>;
  activeIdx: number;
  watchSet: ReadonlySet<string>;
  emptyState: EmptyPaletteState;
  onHover: (idx: number) => void;
  onToggleWatch: (symbolCode: string, rawInfo?: BrokerSymbolInfo) => void;
  onEmptyAction: (target: 'data-sources' | 'connect-mt5') => void;
}

export function CommandPaletteList({
  items,
  activeIdx,
  watchSet,
  emptyState,
  onHover,
  onToggleWatch,
  onEmptyAction,
}: CommandPaletteListProps) {
  return (
    <div className="max-h-[340px] overflow-y-auto p-1.5">
      {items.length === 0 ? (
        <div className="flex flex-col items-center gap-2.5 px-4 py-7 text-center">
          <div className="max-w-[380px] text-[11px] leading-relaxed text-ink-muted">{emptyState.message}</div>
          {(emptyState.primaryAction || emptyState.secondaryAction) && (
            <div className="flex items-center gap-2">
              {emptyState.primaryAction && (
                <button
                  type="button"
                  onClick={() => onEmptyAction(emptyState.primaryAction!.target)}
                  className="rounded-[5px] bg-white px-2.5 py-1 text-[10.5px] font-semibold text-black hover:bg-neutral-200 cursor-pointer"
                >
                  {emptyState.primaryAction.label}
                </button>
              )}
              {emptyState.secondaryAction && (
                <button
                  type="button"
                  onClick={() => onEmptyAction(emptyState.secondaryAction!.target)}
                  className="rounded-[5px] border border-line bg-elevated px-2.5 py-1 text-[10.5px] font-medium text-ink-secondary hover:text-ink cursor-pointer"
                >
                  {emptyState.secondaryAction.label}
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        items.map((item, idx) => {
          const pinned = Boolean(item.symbolCode && watchSet.has(item.symbolCode.toUpperCase()));
          return (
            <div
              key={item.id}
              onMouseEnter={() => onHover(idx)}
              className={cn(
                'flex w-full items-center justify-between gap-2 rounded-[4px] px-2 py-1.5 transition-colors',
                idx === activeIdx ? 'bg-hover text-ink' : 'text-ink-secondary hover:bg-hover/70 hover:text-ink',
              )}
            >
              <button type="button" onClick={item.run} className="flex min-w-0 flex-1 items-center gap-2.5 text-left text-[11.5px] cursor-pointer">
                {item.symbolCode ? <SymbolIcon symbol={item.symbolCode} description={item.sublabel} size="sm" /> : <ActionIcon id={item.id} />}
                <span className="flex min-w-0 items-baseline gap-1.5 truncate">
                  <span className={item.symbolCode ? 'font-semibold text-ink' : ''}>{item.label}</span>
                  {item.sublabel && <span className="truncate text-[10.5px] text-ink-muted">{item.sublabel}</span>}
                </span>
              </button>
              <div className="flex shrink-0 items-center gap-1.5">
                {item.inMarketWatch && <span className="font-num text-[8px] text-ink-muted">MW</span>}
                <span className="font-num text-[9px] uppercase tracking-[0.06em] text-ink-muted">{item.hint}</span>
                {item.symbolCode && (
                  <button
                    type="button"
                    title={pinned ? 'In watchlist (click to remove)' : 'Add to watchlist'}
                    aria-label={pinned ? `Remove ${item.symbolCode} from watchlist` : `Add ${item.symbolCode} to watchlist`}
                    onClick={(e) => { e.stopPropagation(); onToggleWatch(item.symbolCode!, item.rawInfo); }}
                    className={cn(
                      'flex h-5 w-5 items-center justify-center rounded-[3px] border transition-colors cursor-pointer',
                      pinned
                        ? 'border-bull/50 bg-bull/15 text-bull-bright hover:border-bear/60 hover:bg-bear/15 hover:text-bear-bright'
                        : 'border-line bg-elevated text-ink-secondary hover:border-white hover:bg-white hover:text-black',
                    )}
                  >
                    {pinned ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                  </button>
                )}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

function ActionIcon({ id }: { id: string }) {
  if (id === 'act-data-sources') return <Database className="h-3.5 w-3.5 shrink-0 text-bull-bright" />;
  if (id === 'act-replay') return <Rewind className="h-3.5 w-3.5 shrink-0 text-amber-300" />;
  if (id === 'act-backtest') return <BarChart3 className="h-3.5 w-3.5 shrink-0 text-amber-300" />;
  if (id === 'act-agent') return <Sparkles className="h-3.5 w-3.5 shrink-0 text-white" />;
  if (id === 'act-settings') return <Settings className="h-3.5 w-3.5 shrink-0 text-ink-secondary" />;
  if (id === 'act-mt5') return <Plug className="h-3.5 w-3.5 shrink-0 text-bull-bright" />;
  return <Activity className="h-3.5 w-3.5 shrink-0 text-ink-muted" />;
}
