import { SymbolIcon } from '@/components/shared/symbol-icon';
import { getSymbolSpec } from '@/constants/symbols';
import { formatTradeTimestamp } from '@/lib/history/performance-calendar-utils';
import { formatPrice } from '@/lib/risk/risk-utils';
import { cn } from '@/lib/utils';
import type { BridgeLogEntry, PendingOrder } from '@/lib/market/market.types';

export { PositionsTableView } from './blotter-positions-table';

export function PendingOrdersTableView({
  orders, eaOutdated, bundledEaVersion, onCancel, onUpdateEa,
}: {
  orders: PendingOrder[]; eaOutdated?: boolean; bundledEaVersion?: string; onCancel: (id: string) => void; onUpdateEa?: () => void;
}) {
  return (
    <table className="w-full border-collapse text-left font-num text-[11px]">
      <thead className="sticky top-0 bg-surface font-sans text-[9.5px] font-semibold uppercase tracking-[0.07em] text-ink-muted">
        <tr className="border-b border-line-muted">
          <th className="px-3 py-1.5">Symbol</th>
          <th className="px-2 py-1.5">Type</th>
          <th className="px-2 py-1.5 text-right">Lots</th>
          <th className="px-2 py-1.5 text-right">Trigger</th>
          <th className="px-2 py-1.5 text-right">SL</th>
          <th className="px-2 py-1.5 text-right">TP</th>
          <th className="px-2 py-1.5">Placed</th>
          <th className="px-3 py-1.5 text-right">Action</th>
        </tr>
      </thead>
      <tbody>
        {orders.length === 0 ? (
          <tr>
            <td colSpan={8} className="px-3 py-6 text-center font-sans text-[11px] text-ink-muted">
              {eaOutdated ? (
                <span>
                  No pending orders synced — update TaviBridge EA to v{bundledEaVersion ?? '1.49'} to stream live MT5 Limit &amp; Stop orders.{' '}
                  {onUpdateEa && (
                    <button type="button" onClick={onUpdateEa} className="underline text-ink hover:text-white cursor-pointer">
                      Update EA
                    </button>
                  )}
                </span>
              ) : (
                'No pending Limit or Stop orders. Place a LIMIT/STOP ticket or add one in MT5 to see it here live.'
              )}
            </td>
          </tr>
        ) : (
          orders.map((ord) => {
            const p = getSymbolSpec(ord.symbol).precision;
            return (
              <tr key={ord.id} className="border-b border-line-muted/70 hover:bg-hover/40">
                <td className="px-3 py-1.5 font-sans font-semibold text-ink">
                  <span className="inline-flex items-center gap-1.5">
                    <SymbolIcon symbol={ord.symbol} size="xs" />
                    {ord.symbol}
                  </span>
                </td>
                <td className={cn('px-2 py-1.5 text-[10px] font-semibold', ord.side === 'LONG' ? 'text-bull-bright' : 'text-bear-bright')}>
                  {ord.side} {ord.orderType}
                </td>
                <td className="px-2 py-1.5 text-right text-ink">{ord.lots.toFixed(2)}</td>
                <td className="px-2 py-1.5 text-right text-ink">{formatPrice(ord.price, p)}</td>
                <td className="px-2 py-1.5 text-right text-bear-bright">{ord.sl > 0 ? formatPrice(ord.sl, p) : '—'}</td>
                <td className="px-2 py-1.5 text-right text-bull-bright">{ord.tp > 0 ? formatPrice(ord.tp, p) : '—'}</td>
                <td className="px-2 py-1.5 text-[10px] text-ink-muted">{formatTradeTimestamp(ord.createdAtUtc)}</td>
                <td className="px-3 py-1.5 text-right">
                  <button
                    type="button"
                    onClick={() => onCancel(ord.id)}
                    className="h-[24px] rounded-[3px] border border-line bg-elevated px-2 text-[10px] text-ink-secondary hover:border-bear/60 hover:text-bear-bright focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus cursor-pointer"
                  >
                    Cancel
                  </button>
                </td>
              </tr>
            );
          })
        )}
      </tbody>
    </table>
  );
}

export function BridgeLogListView({ logs }: { logs: BridgeLogEntry[] }) {
  if (logs.length === 0) {
    return (
      <div className="px-3 py-6 text-center text-[11px] text-ink-muted">
        No MT5 bridge events yet.
      </div>
    );
  }
  return (
    <div className="flex flex-col divide-y divide-line-muted/60 px-3 py-1 font-num text-[10.5px]">
      {logs.map((entry) => (
        <div key={entry.id} className="flex items-center justify-between gap-3 py-1">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="text-ink-muted">{entry.tsUtc}</span>
            <span
              className={cn(
                'rounded-[2px] px-1 text-[9px] font-semibold',
                entry.level === 'FILL'
                  ? 'bg-bull/15 text-bull-bright'
                  : entry.level === 'WARN'
                    ? 'bg-warn/15 text-warn'
                    : 'bg-accent/15 text-accent-bright',
              )}
            >
              {entry.level}
            </span>
            <span className="truncate text-ink-secondary">{entry.message}</span>
          </div>
          {entry.rttMs !== undefined && (
            <span className="shrink-0 text-[10px] text-bull-bright">{entry.rttMs.toFixed(2)}ms</span>
          )}
        </div>
      ))}
    </div>
  );
}
