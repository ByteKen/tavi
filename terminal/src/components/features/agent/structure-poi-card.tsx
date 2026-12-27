import { useMemo, useState } from 'react';
import { formatPrice } from '@/lib/risk/risk-utils';
import { cn } from '@/lib/utils';
import { formatRelativeBars, formatStatusTag, sortActivePois } from './structure-view-utils';
import type { PoisSnapshotDto } from '@/lib/bridge/agent-context-v2.types';
import type { SymbolSpec } from '@/lib/market/market.types';

type PoiTabId = 'fvg' | 'ob' | 'liq' | 'sweeps';

interface StructurePoiCardProps {
  pois: PoisSnapshotDto;
  spec: SymbolSpec;
}

const MAX_VISIBLE_ITEMS = 6;

export function StructurePoiCard({ pois, spec }: StructurePoiCardProps) {
  const sorted = useMemo(() => sortActivePois(pois), [pois]);
  const [selectedTab, setSelectedTab] = useState<PoiTabId | null>(null);

  const tabs: Array<{ id: PoiTabId; label: string; count: number }> = [
    { id: 'fvg', label: 'FVG', count: sorted.fvgs.length },
    { id: 'ob', label: 'OB', count: sorted.orderBlocks.length },
    { id: 'liq', label: 'Liq', count: sorted.liquidityPools.length },
    { id: 'sweeps', label: 'Sweeps', count: sorted.recentSweeps.length },
  ];

  const defaultTab = tabs.find((t) => t.count > 0)?.id ?? 'fvg';
  const activeTab = selectedTab ?? defaultTab;
  const prec = spec.precision;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[9.5px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
          Points of Interest
        </span>
        <span className="font-num text-[9px] text-ink-muted">
          {sorted.fvgs.length + sorted.orderBlocks.length + sorted.liquidityPools.length + sorted.recentSweeps.length} total
        </span>
      </div>

      <div className="overflow-hidden rounded-[6px] border border-line bg-surface-deep">
        <div className="grid grid-cols-4 border-b border-line bg-elevated/60 p-0.5">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSelectedTab(tab.id)}
                className={cn(
                  'flex items-center justify-center gap-1 rounded-[4px] py-1 font-num text-[9.5px] transition-colors duration-150 cursor-pointer',
                  active
                    ? 'bg-active font-semibold text-ink'
                    : 'text-ink-muted hover:text-ink-secondary',
                )}
              >
                <span>{tab.label}</span>
                <span className={cn('text-[8.5px]', active ? 'text-ink-secondary' : 'opacity-65')}>
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="divide-y divide-line-muted font-num text-[10px]">
          {activeTab === 'fvg' && (
            sorted.fvgs.length === 0 ? (
              <EmptyPoiRow label="No active Fair Value Gaps" />
            ) : (
              sorted.fvgs.slice(0, MAX_VISIBLE_ITEMS).map((fvg) => {
                const st = formatStatusTag(fvg.status);
                const lo = fvg.status === 'PARTIAL' ? fvg.remainingLow : fvg.low;
                const hi = fvg.status === 'PARTIAL' ? fvg.remainingHigh : fvg.high;
                const fillNote = fvg.status === 'PARTIAL' ? `${Math.round(fvg.filledPct)}%` : `${fvg.sizeAtr.toFixed(1)} ATR`;
                return (
                  <div key={fvg.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <SideBadge bull={fvg.side === 'BULLISH'} />
                        <span className="truncate text-ink">
                          {formatPrice(lo, prec)} - {formatPrice(hi, prec)}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[8.5px] text-ink-muted">
                        CE {formatPrice(fvg.ce, prec)} · {fillNote}
                      </div>
                    </div>
                    <StatusPill label={st.label} active={st.active} />
                  </div>
                );
              })
            )
          )}

          {activeTab === 'ob' && (
            sorted.orderBlocks.length === 0 ? (
              <EmptyPoiRow label="No active Order Blocks" />
            ) : (
              sorted.orderBlocks.slice(0, MAX_VISIBLE_ITEMS).map((ob) => {
                const st = formatStatusTag(ob.status);
                return (
                  <div key={ob.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <SideBadge bull={ob.side === 'BULLISH'} />
                      <span className="truncate text-ink">
                        {formatPrice(ob.low, prec)} - {formatPrice(ob.high, prec)}
                      </span>
                    </div>
                    <StatusPill label={st.label} active={st.active} />
                  </div>
                );
              })
            )
          )}

          {activeTab === 'liq' && (
            sorted.liquidityPools.length === 0 ? (
              <EmptyPoiRow label="No Equal High/Low liquidity pools" />
            ) : (
              sorted.liquidityPools.slice(0, MAX_VISIBLE_ITEMS).map((pool) => {
                const st = formatStatusTag(pool.status);
                return (
                  <div key={pool.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className={cn('text-[9px] font-semibold', pool.side === 'BSL' ? 'text-bull-bright' : 'text-bear-bright')}>
                          {pool.kind}
                        </span>
                        <span className="text-ink">{formatPrice(pool.level, prec)}</span>
                      </div>
                      <div className="mt-0.5 text-[8.5px] text-ink-muted">
                        {pool.side} · {pool.touches} touches
                      </div>
                    </div>
                    <StatusPill label={st.label} active={st.active} />
                  </div>
                );
              })
            )
          )}

          {activeTab === 'sweeps' && (
            sorted.recentSweeps.length === 0 ? (
              <EmptyPoiRow label="No recent liquidity sweeps" />
            ) : (
              sorted.recentSweeps.slice(0, MAX_VISIBLE_ITEMS).map((sw) => {
                const isLowSweep = sw.kind.toUpperCase().includes('LOW') || sw.kind.toUpperCase().includes('SSL');
                return (
                  <div key={sw.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className={cn('text-[9px] font-semibold', isLowSweep ? 'text-bull-bright' : 'text-bear-bright')}>
                          {sw.kind.replace(/_/g, ' ')}
                        </span>
                        <span className="text-ink">{formatPrice(sw.level, prec)}</span>
                      </div>
                      <div className="mt-0.5 text-[8.5px] text-ink-muted">
                        Wick {formatPrice(sw.wickExtreme, prec)} · {sw.penetrationAtr.toFixed(2)} ATR
                      </div>
                    </div>
                    <span className="shrink-0 text-[8.5px] text-ink-muted">
                      {formatRelativeBars(sw.barsAgo)}
                    </span>
                  </div>
                );
              })
            )
          )}
        </div>
      </div>
    </div>
  );
}

function SideBadge({ bull }: { bull: boolean }) {
  return (
    <span className={cn('text-[8.5px] font-semibold', bull ? 'text-bull-bright' : 'text-bear-bright')}>
      {bull ? 'BULL' : 'BEAR'}
    </span>
  );
}

function StatusPill({ label, active }: { label: string; active: boolean }) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-[3px] border px-1.5 py-0.5 text-[8px] font-semibold tracking-[0.04em]',
        active ? 'border-line-focus/70 bg-elevated text-ink-secondary' : 'border-line bg-surface-deep text-ink-muted',
      )}
    >
      {label}
    </span>
  );
}

function EmptyPoiRow({ label }: { label: string }) {
  return <div className="px-2.5 py-3 text-center font-sans text-[10px] text-ink-muted">{label}</div>;
}
