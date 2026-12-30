import { ChevronDown, ChevronRight, Share2, X } from 'lucide-react';
import { usePositionBarStore } from '@/components/features/chart/position-bar-state';
import { SymbolIcon } from '@/components/shared/symbol-icon';
import { getSymbolSpec } from '@/constants/symbols';
import { formatPrice } from '@/lib/risk/risk-utils';
import { cn } from '@/lib/utils';
import { useShareStore } from '@/stores/share-state';
import type { Position, SymbolCode } from '@/lib/market/market.types';
import type { BlotterPositionGroup } from '@/lib/risk/position-group-utils';

export interface LiveCellRefs {
  mark: HTMLTableCellElement | null;
  r: HTMLTableCellElement | null;
  pnl: HTMLTableCellElement | null;
}

type BindCell = (key: string, field: keyof LiveCellRefs) => (el: HTMLTableCellElement | null) => void;

export function GroupSummaryRow({
  group, activeSymbol, expanded, confirming, closing, bindCell, onToggle, onBe, onHalf, onClose,
}: {
  group: BlotterPositionGroup; activeSymbol: SymbolCode; expanded: boolean; confirming: boolean; closing: boolean;
  bindCell: BindCell; onToggle: () => void; onBe: () => void; onHalf: () => void; onClose: () => void;
}) {
  const spec = getSymbolSpec(group.symbol);
  const k = `grp:${group.key}`;
  const selectOnChart = () => {
    if (group.symbol === activeSymbol) usePositionBarStore.getState().selectCluster(group.positions.map((p) => p.id));
  };
  const slLabel = group.sharedSl > 0 ? formatPrice(group.sharedSl, spec.precision) : group.slCount > 0 ? `Mixed (${group.slCount})` : '—';
  const tpLabel = group.sharedTp > 0 ? formatPrice(group.sharedTp, spec.precision) : group.tpCount > 0 ? `Mixed (${group.tpCount})` : '—';

  return (
    <tr className="border-b border-line-muted bg-elevated/45 transition-colors hover:bg-hover/55">
      <td className="px-3 py-1.5 font-sans font-semibold text-ink">
        <span className="inline-flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggle}
            aria-label={expanded ? 'Collapse layers' : 'Expand layers'}
            className="flex h-4 w-4 items-center justify-center rounded-[3px] text-ink-muted hover:bg-hover hover:text-ink cursor-pointer"
          >
            {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          </button>
          <button type="button" onClick={selectOnChart} className="inline-flex items-center gap-1.5 cursor-pointer">
            <SymbolIcon symbol={group.symbol} size="xs" />
            <span>{group.symbol}</span>
          </button>
        </span>
      </td>
      <td className="px-2 py-1.5">
        <button
          type="button"
          onClick={selectOnChart}
          className={cn(
            'rounded-[3px] px-1.5 py-0.5 text-[9px] font-semibold tracking-[0.05em] cursor-pointer',
            group.side === 'LONG' ? 'bg-bull/18 text-bull-bright' : 'bg-bear/18 text-bear-bright',
          )}
        >
          {group.side} ×{group.count}
        </button>
      </td>
      <td className="px-2 py-1.5 text-right font-semibold text-ink">{group.totalLots.toFixed(2)}</td>
      <td className="px-2 py-1.5 text-right text-ink-secondary">AVG {formatPrice(group.avgEntry, spec.precision)}</td>
      <td ref={bindCell(k, 'mark')} className="px-2 py-1.5 text-right text-ink">{formatPrice(group.avgEntry, spec.precision)}</td>
      <td className="px-2 py-1.5 text-right text-bear-bright">{slLabel}</td>
      <td className="px-2 py-1.5 text-right text-bull-bright">{tpLabel}</td>
      <td ref={bindCell(k, 'r')} className="px-2 py-1.5 text-right font-medium text-ink-muted">—</td>
      <td ref={bindCell(k, 'pnl')} className="px-2 py-1.5 text-right font-semibold text-bull-bright">+$0.00</td>
      <td className="px-3 py-1.5 text-right">
        <div className="inline-flex items-center gap-1.5">
          <button type="button" disabled={closing} onClick={onBe} className="h-[24px] rounded-[3px] border border-line bg-elevated px-1.5 text-[10px] font-medium text-ink-secondary hover:border-line-focus hover:text-ink disabled:opacity-40 cursor-pointer">AVG BE</button>
          <button type="button" disabled={closing} onClick={onHalf} className="h-[24px] min-w-[30px] rounded-[3px] border border-line bg-elevated px-1.5 text-[10px] font-medium text-ink-secondary hover:border-line-focus hover:text-ink disabled:opacity-40 cursor-pointer">50%</button>
          <button
            type="button"
            disabled={closing}
            onClick={onClose}
            className={cn(
              'h-[24px] rounded-[3px] border px-2 text-[10px] font-semibold disabled:opacity-40 cursor-pointer',
              confirming ? 'border-bear bg-bear text-white' : 'border-bear/45 bg-bear/12 text-bear-bright hover:bg-bear/22',
            )}
          >
            {confirming ? `Close ${group.count}?` : `×${group.count}`}
          </button>
        </div>
      </td>
    </tr>
  );
}

export function PositionRow({
  pos, activeSymbol, nested, closing, bindCell, onBe, onHalf, onClose,
}: {
  pos: Position; activeSymbol: SymbolCode; nested: boolean; closing: boolean;
  bindCell: BindCell; onBe: () => void; onHalf: () => void; onClose: () => void;
}) {
  const spec = getSymbolSpec(pos.symbol);
  const k = `row:${pos.id}`;
  const selectRow = () => { if (pos.symbol === activeSymbol) usePositionBarStore.getState().select(pos.id); };

  return (
    <tr className={cn('border-b border-line-muted/70 transition-colors hover:bg-hover/40', nested && 'bg-surface-deep/35')}>
      <td className={cn('py-1.5 font-sans font-semibold text-ink', nested ? 'pl-8 pr-3' : 'px-3')}>
        <button type="button" onClick={selectRow} className="inline-flex items-center gap-1.5 cursor-pointer">
          {!nested && <SymbolIcon symbol={pos.symbol} size="xs" />}
          <span className={nested ? 'font-num text-[10px] font-normal text-ink-muted' : undefined}>
            {nested ? `#${pos.id.slice(-4)}` : pos.symbol}
          </span>
        </button>
      </td>
      <td className="px-2 py-1.5">
        <span className={cn('rounded-[3px] px-1.5 py-0.5 text-[9px] font-semibold tracking-[0.05em]', pos.side === 'LONG' ? 'bg-bull/18 text-bull-bright' : 'bg-bear/18 text-bear-bright')}>
          {pos.side}
        </span>
      </td>
      <td className="px-2 py-1.5 text-right text-ink">{pos.lots.toFixed(2)}</td>
      <td className="px-2 py-1.5 text-right text-ink-secondary">{formatPrice(pos.entry, spec.precision)}</td>
      <td ref={bindCell(k, 'mark')} className="px-2 py-1.5 text-right text-ink">{formatPrice(pos.entry, spec.precision)}</td>
      <td className="px-2 py-1.5 text-right text-bear-bright">{pos.sl > 0 ? formatPrice(pos.sl, spec.precision) : '—'}</td>
      <td className="px-2 py-1.5 text-right text-bull-bright">{pos.tp > 0 ? formatPrice(pos.tp, spec.precision) : '—'}</td>
      <td ref={bindCell(k, 'r')} className="px-2 py-1.5 text-right font-medium text-ink-muted">—</td>
      <td ref={bindCell(k, 'pnl')} className="px-2 py-1.5 text-right font-semibold text-bull-bright">+$0.00</td>
      <td className="px-3 py-1.5 text-right">
        <div className="inline-flex items-center gap-1.5">
          <button type="button" aria-label={`Share ${pos.symbol} position card`} onClick={() => useShareStore.getState().openShare({ tab: 'trade', tradeId: pos.id })} className="flex h-[24px] w-[24px] items-center justify-center rounded-[3px] border border-line bg-elevated text-ink-secondary hover:border-line-focus hover:text-ink cursor-pointer"><Share2 className="h-3 w-3" /></button>
          <button type="button" disabled={closing} aria-label={`Move ${pos.symbol} stop loss to breakeven`} onClick={onBe} className="h-[24px] min-w-[26px] rounded-[3px] border border-line bg-elevated px-1.5 text-[10px] font-medium text-ink-secondary hover:border-line-focus hover:text-ink disabled:opacity-40 cursor-pointer">BE</button>
          <button type="button" disabled={closing} aria-label={`Close half of ${pos.symbol} position`} onClick={onHalf} className="h-[24px] min-w-[30px] rounded-[3px] border border-line bg-elevated px-1.5 text-[10px] font-medium text-ink-secondary hover:border-line-focus hover:text-ink disabled:opacity-40 cursor-pointer">50%</button>
          <button type="button" disabled={closing} aria-label={`Close ${pos.symbol} position`} onClick={onClose} className="flex h-[24px] w-[24px] items-center justify-center rounded-[3px] border border-line bg-elevated text-ink-secondary hover:border-bear/60 hover:text-bear-bright disabled:opacity-40 cursor-pointer"><X className="h-3 w-3" /></button>
        </div>
      </td>
    </tr>
  );
}
