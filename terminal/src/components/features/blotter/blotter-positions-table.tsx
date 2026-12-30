import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { getSymbolSpec } from '@/constants/symbols';
import { tickBus } from '@/lib/market/tick-bus';
import { groupBlotterPositions } from '@/lib/risk/position-group-utils';
import {
  calculatePositionPnl,
  calculateRMultiple,
  formatPrice,
  formatRMultiple,
  formatSignedMoney,
} from '@/lib/risk/risk-utils';
import { GroupSummaryRow, PositionRow } from './blotter-position-rows';
import { CloseAllPositionsControl } from './close-all-positions-control';
import type { Position, SymbolCode } from '@/lib/market/market.types';
import type { BulkCloseScope } from '@/lib/risk/bulk-close-utils';
import type { LiveCellRefs } from './blotter-position-rows';

export interface PositionsTableProps {
  positions: Position[];
  activeSymbol: SymbolCode;
  closingIds?: string[];
  replayMark?: number | null;
  onBe: (id: string) => void;
  onHalf: (id: string) => void;
  onClose: (id: string) => void;
  onCloseScope: (scope: BulkCloseScope) => void;
  onGroupBe?: (ids: string[], avgEntry: number, symbol: SymbolCode) => void;
  onGroupHalf?: (ids: string[]) => void;
  onGroupClose?: (ids: string[]) => void;
}

function paintLiveCells(
  cells: LiveCellRefs | undefined,
  mark: number | undefined,
  fallbackEntry: number,
  pnl: number,
  riskUsd: number,
  precision: number,
) {
  if (!cells) return;
  const hasMark = typeof mark === 'number' && mark > 0;
  const color = pnl >= 0 ? 'var(--candle-bull-bright)' : 'var(--candle-bear-bright)';
  if (cells.mark) cells.mark.textContent = formatPrice(hasMark ? mark : fallbackEntry, precision);
  if (cells.r) {
    cells.r.textContent = riskUsd > 0 ? formatRMultiple(calculateRMultiple(pnl, riskUsd)) : '—';
    cells.r.style.color = riskUsd > 0 ? color : 'var(--text-muted)';
  }
  if (cells.pnl) {
    cells.pnl.textContent = formatSignedMoney(pnl);
    cells.pnl.style.color = color;
  }
}

export function PositionsTableView({
  positions, activeSymbol, closingIds = [], replayMark = null,
  onBe, onHalf, onClose, onCloseScope, onGroupBe, onGroupHalf, onGroupClose,
}: PositionsTableProps) {
  const groups = useMemo(() => groupBlotterPositions(positions), [positions]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [confirmGroupKey, setConfirmGroupKey] = useState<string | null>(null);
  const cellRefs = useRef<Map<string, LiveCellRefs>>(new Map());

  const bindCell = (key: string, field: keyof LiveCellRefs) => (el: HTMLTableCellElement | null) => {
    const existing = cellRefs.current.get(key) ?? { mark: null, r: null, pnl: null };
    existing[field] = el;
    if (!existing.mark && !existing.r && !existing.pnl) cellRefs.current.delete(key);
    else cellRefs.current.set(key, existing);
  };

  useEffect(() => {
    if (!confirmGroupKey) return;
    const id = window.setTimeout(() => setConfirmGroupKey(null), 3500);
    return () => window.clearTimeout(id);
  }, [confirmGroupKey]);

  // Single rAF-coalesced live PnL painter across all visible group and child rows.
  useEffect(() => {
    let rafId: number | null = null;
    const paintAll = () => {
      rafId = null;
      for (const grp of groups) {
        const spec = getSymbolSpec(grp.symbol);
        const q = replayMark !== null ? null : tickBus.getLatest(grp.symbol);
        const mark = replayMark !== null ? replayMark : (q ? (grp.side === 'LONG' ? q.bid : q.ask) : undefined);
        const hasMark = typeof mark === 'number' && mark > 0;
        if (grp.collapsible) {
          const pnl = hasMark
            ? calculatePositionPnl({ side: grp.side, lots: grp.totalLots, entry: grp.avgEntry }, mark, spec)
            : grp.positions.reduce((acc, p) => acc + (p.profit ?? 0), 0);
          paintLiveCells(cellRefs.current.get(`grp:${grp.key}`), mark, grp.avgEntry, pnl, grp.totalRiskUsd, spec.precision);
        }
        if (!grp.collapsible || expanded[grp.key]) {
          for (const pos of grp.positions) {
            const pnl = hasMark ? calculatePositionPnl(pos, mark, spec) : (pos.profit ?? 0);
            paintLiveCells(cellRefs.current.get(`row:${pos.id}`), mark, pos.entry, pnl, pos.riskUsd, spec.precision);
          }
        }
      }
    };
    const schedule = () => { if (rafId === null) rafId = window.requestAnimationFrame(paintAll); };
    paintAll();
    if (replayMark !== null || positions.length === 0) return;
    const unsub = tickBus.subscribeAll(schedule);
    return () => { unsub(); if (rafId !== null) window.cancelAnimationFrame(rafId); };
  }, [groups, expanded, replayMark, positions.length]);

  const toggleGroup = (key: string) => setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));

  return (
    <table className="w-full border-collapse text-left font-num text-[11px]">
      <thead className="sticky top-0 z-10 bg-surface font-sans text-[9.5px] font-semibold uppercase tracking-[0.07em] text-ink-muted">
        <tr className="border-b border-line-muted">
          <th className="px-3 py-1.5">Symbol</th>
          <th className="px-2 py-1.5">Side</th>
          <th className="px-2 py-1.5 text-right">Lots</th>
          <th className="px-2 py-1.5 text-right">Entry</th>
          <th className="px-2 py-1.5 text-right">Mark</th>
          <th className="px-2 py-1.5 text-right">SL</th>
          <th className="px-2 py-1.5 text-right">TP</th>
          <th className="px-2 py-1.5 text-right">R-Mult</th>
          <th className="px-2 py-1.5 text-right">Unrealized</th>
          <th className="px-3 py-1.5 text-right">
            <CloseAllPositionsControl positions={positions} activeSymbol={activeSymbol} closingCount={closingIds.length} replayMark={replayMark} onCloseScope={onCloseScope} />
          </th>
        </tr>
      </thead>
      <tbody>
        {positions.length === 0 ? (
          <tr>
            <td colSpan={10} className="px-3 py-6 text-center font-sans text-[11px] text-ink-muted">
              No open positions. Connect MetaTrader 5 and use One-Click HUD or Shift+B / Shift+S to trade.
            </td>
          </tr>
        ) : (
          groups.map((grp) => {
            const isExpanded = Boolean(expanded[grp.key]);
            return (
              <Fragment key={grp.key}>
                {grp.collapsible && (
                  <GroupSummaryRow
                    group={grp}
                    activeSymbol={activeSymbol}
                    expanded={isExpanded}
                    confirming={confirmGroupKey === grp.key}
                    closing={grp.positions.some((p) => closingIds.includes(p.id))}
                    bindCell={bindCell}
                    onToggle={() => toggleGroup(grp.key)}
                    onBe={() => onGroupBe?.(grp.positions.map((p) => p.id), grp.avgEntry, grp.symbol)}
                    onHalf={() => onGroupHalf?.(grp.positions.map((p) => p.id))}
                    onClose={() => {
                      if (confirmGroupKey !== grp.key) { setConfirmGroupKey(grp.key); return; }
                      setConfirmGroupKey(null);
                      onGroupClose?.(grp.positions.map((p) => p.id));
                    }}
                  />
                )}
                {(!grp.collapsible || isExpanded) && grp.positions.map((pos) => (
                  <PositionRow
                    key={pos.id}
                    pos={pos}
                    activeSymbol={activeSymbol}
                    nested={grp.collapsible}
                    closing={closingIds.includes(pos.id)}
                    bindCell={bindCell}
                    onBe={() => onBe(pos.id)}
                    onHalf={() => onHalf(pos.id)}
                    onClose={() => onClose(pos.id)}
                  />
                ))}
              </Fragment>
            );
          })
        )}
      </tbody>
    </table>
  );
}
