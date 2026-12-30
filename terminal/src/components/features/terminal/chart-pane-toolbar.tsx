import { ExternalLink, GripVertical, Maximize2 } from 'lucide-react';
import { SymbolIcon } from '@/components/shared/symbol-icon';
import { cn } from '@/lib/utils';
import type { SymbolCode, Timeframe } from '@/lib/market/market.types';

const QUICK_TFS: readonly Timeframe[] = ['1m', '5m', '15m', '1H', '4H', '1D'];

interface ChartPaneToolbarProps {
  symbol: SymbolCode;
  timeframe: Timeframe;
  active: boolean;
  onFocus: () => void;
  onStartDrag: (e: React.PointerEvent<HTMLElement>) => void;
  onSelectTimeframe: (tf: Timeframe) => void;
  onPopout: () => void;
  onMaximize: () => void;
}

/** Slim 26px per-pane header strip shown only in multi-pane split layouts (draggable to swap or detach). */
export function ChartPaneToolbar({
  symbol,
  timeframe,
  active,
  onFocus,
  onStartDrag,
  onSelectTimeframe,
  onPopout,
  onMaximize,
}: ChartPaneToolbarProps) {
  const showCustomBadge = !QUICK_TFS.includes(timeframe);

  return (
    <div
      onMouseDown={onFocus}
      onPointerDown={onStartDrag}
      className={cn(
        'flex h-[26px] shrink-0 select-none items-center justify-between gap-2 border-b border-line px-1.5 text-[10px] transition-colors cursor-grab active:cursor-grabbing',
        active ? 'bg-elevated/90' : 'bg-surface-deep/90',
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span title="Drag to swap pane · Pull out for new window" className="inline-flex items-center">
          <GripVertical className="h-3 w-3 shrink-0 text-ink-muted/65" aria-hidden="true" />
        </span>
        <span
          aria-hidden="true"
          className={cn('h-1.5 w-1.5 shrink-0 rounded-full transition-colors', active ? 'bg-white' : 'bg-ink-muted/35')}
        />
        <SymbolIcon symbol={symbol} size="xs" />
        <span className={cn('truncate font-sans text-[10.5px] font-semibold', active ? 'text-ink' : 'text-ink-secondary')}>
          {symbol}
        </span>
        {showCustomBadge && (
          <span className="rounded-[3px] border border-white/60 bg-white px-1 py-0.2 font-num text-[9px] font-semibold text-black">
            {timeframe}
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <div className="flex items-center gap-0.5 font-num">
          {QUICK_TFS.map((tf) => {
            const isSel = timeframe === tf;
            return (
              <button
                key={tf}
                type="button"
                onClick={(e) => { e.stopPropagation(); onFocus(); onSelectTimeframe(tf); }}
                className={cn(
                  'h-[18px] rounded-[3px] px-1.5 text-[9.5px] font-medium transition-colors cursor-pointer',
                  isSel
                    ? 'bg-white font-semibold text-black'
                    : 'text-ink-muted hover:bg-hover hover:text-ink',
                )}
              >
                {tf}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          title="Pop out to new window"
          aria-label={`Pop out ${symbol} ${timeframe} to new window`}
          onClick={(e) => { e.stopPropagation(); onPopout(); }}
          className="ml-1 flex h-[18px] w-[18px] items-center justify-center rounded-[3px] text-ink-muted transition-colors hover:bg-hover hover:text-ink cursor-pointer"
        >
          <ExternalLink className="h-2.5 w-2.5" />
        </button>

        <button
          type="button"
          title="Expand pane"
          aria-label={`Expand ${symbol} ${timeframe} to full screen`}
          onClick={(e) => { e.stopPropagation(); onMaximize(); }}
          className="flex h-[18px] w-[18px] items-center justify-center rounded-[3px] text-ink-muted transition-colors hover:bg-hover hover:text-ink cursor-pointer"
        >
          <Maximize2 className="h-2.5 w-2.5" />
        </button>
      </div>
    </div>
  );
}
