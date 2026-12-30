import { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, Tag } from 'lucide-react';
import { computeJournalEdgeSummary } from '@/lib/history/journal-edge-utils';
import { formatRMultiple, formatSignedMoney } from '@/lib/risk/risk-utils';
import { cn } from '@/lib/utils';
import type { JournalEntry, TradeHistoryRecord } from '@/lib/drawings/drawing.types';

interface HistoryMistakesBreakdownViewProps {
  entries: readonly JournalEntry[];
  trades: readonly TradeHistoryRecord[];
}

/** Setup Expectancy & Mistake-Cost Breakdown inside Analytics (hidden until >= 1 tagged entry exists). */
export function HistoryMistakesBreakdownView({
  entries,
  trades,
}: HistoryMistakesBreakdownViewProps) {
  const report = useMemo(() => computeJournalEdgeSummary(entries, trades), [entries, trades]);

  if (report.taggedCount === 0) return null;

  const maxAbsSetupPnl = Math.max(1, ...report.setups.map((s) => Math.abs(s.netPnl)));
  const maxAbsMistakePnl = Math.max(1, ...report.mistakes.map((m) => Math.abs(m.netPnl)));
  const showDisciplineBar = report.clean.count > 0 || report.mistakeTrades.count > 0;

  return (
    <div className="space-y-3">
      {showDisciplineBar && (
        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-[6px] border border-line bg-line sm:grid-cols-3">
          <div className="bg-surface-deep px-3.5 py-2.5 font-num">
            <div className="flex items-center gap-1.5 font-sans text-[9px] font-semibold uppercase tracking-[0.07em] text-ink-muted">
              <CheckCircle2 className="h-3 w-3 text-bull-bright" /> Clean Execution
            </div>
            <div className={cn('mt-1 text-[13.5px] font-semibold', report.clean.netPnl >= 0 ? 'text-bull-bright' : 'text-bear-bright')}>
              {report.clean.pnlCount > 0 ? formatSignedMoney(report.clean.netPnl) : `${report.clean.count} logged`}
            </div>
            <div className="mt-0.5 text-[9.5px] text-ink-muted">
              {report.clean.count} trade{report.clean.count === 1 ? '' : 's'}
              {report.clean.wins + report.clean.losses > 0 ? ` · ${report.clean.winRatePct.toFixed(0)}% WR` : ''}
              {report.clean.avgR !== null ? ` · ${formatRMultiple(report.clean.avgR)}` : ''}
            </div>
          </div>

          <div className="bg-surface-deep px-3.5 py-2.5 font-num">
            <div className="flex items-center gap-1.5 font-sans text-[9px] font-semibold uppercase tracking-[0.07em] text-ink-muted">
              <AlertTriangle className="h-3 w-3 text-[#e2c48c]" /> Mistake-Tagged Trades
            </div>
            <div className={cn('mt-1 text-[13.5px] font-semibold', report.mistakeTrades.netPnl < -0.004 ? 'text-bear-bright' : 'text-ink')}>
              {report.mistakeTrades.pnlCount > 0 ? formatSignedMoney(report.mistakeTrades.netPnl) : `${report.mistakeTrades.count} logged`}
            </div>
            <div className="mt-0.5 text-[9.5px] text-ink-muted">
              {report.mistakeTrades.count} trade{report.mistakeTrades.count === 1 ? '' : 's'}
              {report.mistakeTrades.wins + report.mistakeTrades.losses > 0 ? ` · ${report.mistakeTrades.winRatePct.toFixed(0)}% WR` : ''}
            </div>
          </div>

          <div className="bg-surface-deep px-3.5 py-2.5 font-num">
            <div className="font-sans text-[9px] font-semibold uppercase tracking-[0.07em] text-ink-muted">
              Cost of Mistakes
            </div>
            <div className={cn('mt-1 text-[13.5px] font-semibold', report.mistakeTrades.avoidableLossUsd > 0 ? 'text-bear-bright' : 'text-ink-muted')}>
              {report.mistakeTrades.avoidableLossUsd > 0
                ? formatSignedMoney(-report.mistakeTrades.avoidableLossUsd)
                : '$0.00'}
            </div>
            <div className="mt-0.5 text-[9.5px] text-ink-muted">
              Unique loss leakage across mistakes
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {/* Setup Expectancy Table */}
        <section className="overflow-hidden rounded-[6px] border border-line bg-surface-deep">
          <div className="flex items-center justify-between border-b border-line px-3.5 py-2">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
              <Tag className="h-3 w-3" /> Setup Edge Breakdown
            </span>
            <span className="font-num text-[9.5px] text-ink-muted">
              {report.taggedCount} tagged
            </span>
          </div>
          <table className="w-full border-collapse text-left font-num text-[10.5px]">
            <thead className="border-b border-line-muted bg-surface/60 font-sans text-[9px] font-semibold uppercase tracking-[0.06em] text-ink-muted">
              <tr>
                <th className="px-3.5 py-1.5">Setup</th>
                <th className="px-2 py-1.5 text-right">Trades</th>
                <th className="px-2 py-1.5 text-right">WR</th>
                <th className="px-2 py-1.5 text-right">Avg R</th>
                <th className="px-3.5 py-1.5 text-right">Net P&amp;L</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-muted/60">
              {report.setups.map((row) => {
                const decided = row.wins + row.losses;
                const barPct = row.pnlCount > 0 ? Math.min(100, (Math.abs(row.netPnl) / maxAbsSetupPnl) * 100) : 0;
                const tone = row.netPnl > 0.004 ? 'text-bull-bright' : row.netPnl < -0.004 ? 'text-bear-bright' : 'text-ink-muted';
                return (
                  <tr key={row.tag} className="hover:bg-hover/40">
                    <td className="px-3.5 py-2 font-sans font-medium text-ink">{row.tag}</td>
                    <td className="px-2 py-2 text-right text-ink-secondary">
                      {row.count} <span className="text-ink-muted">({row.wins}W/{row.losses}L)</span>
                    </td>
                    <td className="px-2 py-2 text-right text-ink">
                      {decided > 0 ? `${row.winRatePct.toFixed(0)}%` : '—'}
                    </td>
                    <td className={cn('px-2 py-2 text-right', row.avgR !== null && row.avgR > 0 ? 'text-bull-bright' : row.avgR !== null && row.avgR < 0 ? 'text-bear-bright' : 'text-ink-muted')}>
                      {row.avgR !== null ? formatRMultiple(row.avgR) : '—'}
                    </td>
                    <td className="px-3.5 py-2 text-right">
                      <div className={cn('font-semibold', row.pnlCount > 0 ? tone : 'text-ink-muted')}>
                        {row.pnlCount > 0 ? formatSignedMoney(row.netPnl) : '—'}
                      </div>
                      {row.pnlCount > 0 && (
                        <div className="mt-1 ml-auto h-[2px] w-16 overflow-hidden rounded-full bg-line">
                          <div className={cn('h-full', row.netPnl >= 0 ? 'bg-bull-bright' : 'bg-bear-bright')} style={{ width: `${barPct}%` }} />
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        {/* Mistake Cost Breakdown */}
        <section className="overflow-hidden rounded-[6px] border border-line bg-surface-deep">
          <div className="flex items-center justify-between border-b border-line px-3.5 py-2">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
              <AlertTriangle className="h-3 w-3 text-[#e2c48c]" /> Cost of Mistakes
            </span>
            <span className="font-num text-[9.5px] text-ink-muted">
              {report.mistakes.length} leak{report.mistakes.length === 1 ? '' : 's'}
            </span>
          </div>
          {report.mistakes.length === 0 ? (
            <div className="px-4 py-8 text-center text-[11px] text-ink-muted">
              No execution mistakes tagged in this scope.
            </div>
          ) : (
            <table className="w-full border-collapse text-left font-num text-[10.5px]">
              <thead className="border-b border-line-muted bg-surface/60 font-sans text-[9px] font-semibold uppercase tracking-[0.06em] text-ink-muted">
                <tr>
                  <th className="px-3.5 py-1.5">Mistake</th>
                  <th className="px-2 py-1.5 text-right">Count</th>
                  <th className="px-2 py-1.5 text-right">WR</th>
                  <th className="px-3.5 py-1.5 text-right">Net Impact</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-muted/60">
                {report.mistakes.map((row) => {
                  const decided = row.wins + row.losses;
                  const barPct = row.pnlCount > 0 ? Math.min(100, (Math.abs(row.netPnl) / maxAbsMistakePnl) * 100) : 0;
                  const tone = row.netPnl < -0.004 ? 'text-bear-bright' : row.netPnl > 0.004 ? 'text-bull-bright' : 'text-ink-muted';
                  return (
                    <tr key={row.tag} className="hover:bg-hover/40">
                      <td className="px-3.5 py-2 font-sans font-medium text-[#e2c48c]">{row.tag}</td>
                      <td className="px-2 py-2 text-right text-ink-secondary">{row.count}</td>
                      <td className="px-2 py-2 text-right text-ink">
                        {decided > 0 ? `${row.winRatePct.toFixed(0)}%` : '—'}
                      </td>
                      <td className="px-3.5 py-2 text-right">
                        <div className={cn('font-semibold', row.pnlCount > 0 ? tone : 'text-ink-muted')}>
                          {row.pnlCount > 0 ? formatSignedMoney(row.netPnl) : '—'}
                        </div>
                        {row.pnlCount > 0 && (
                          <div className="mt-1 ml-auto h-[2px] w-16 overflow-hidden rounded-full bg-line">
                            <div className={cn('h-full', row.netPnl >= 0 ? 'bg-bull-bright' : 'bg-bear-bright')} style={{ width: `${barPct}%` }} />
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
}
