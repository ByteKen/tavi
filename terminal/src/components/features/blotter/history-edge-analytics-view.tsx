import { useMemo, useState } from 'react';
import { BarChart3, Crosshair, Loader2, Play, RefreshCw } from 'lucide-react';
import { SymbolIcon } from '@/components/shared/symbol-icon';
import { getSymbolSpec } from '@/constants/symbols';
import { getMarketDataset } from '@/hooks/use-market-stream';
import { computeLiveTradeExcursions, computeSessionEdgeSummary } from '@/lib/history/live-trade-excursion-utils';
import { formatCompactSignedMoney } from '@/lib/history/performance-calendar-utils';
import { getBrokerOffsetSec } from '@/lib/market/chart-time-utils';
import { formatRMultiple, formatSignedMoney } from '@/lib/risk/risk-utils';
import { cn } from '@/lib/utils';
import { ensureBarsForTradeReview, jumpToClosedTrade, replayClosedTrade } from '@/stores/trade-review-actions';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { HistoryMistakesBreakdownView } from './history-mistakes-breakdown-view';
import type { JournalEntry, TradeHistoryRecord } from '@/lib/drawings/drawing.types';
import type { Bar, Timeframe } from '@/lib/market/market.types';

interface HistoryEdgeAnalyticsViewProps {
  trades: readonly TradeHistoryRecord[];
  journalEntries?: readonly JournalEntry[];
  isPaper: boolean;
  connected: boolean;
}

const FALLBACK_TFS: readonly Timeframe[] = ['15m', '5m', '1H'];

function formatHoldDuration(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h < 24 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${Math.floor(h / 24)}d ${h % 24}h`;
}

export function HistoryEdgeAnalyticsView({
  trades, journalEntries = [], isPaper, connected,
}: HistoryEdgeAnalyticsViewProps) {
  const activeTf = useWorkspaceStore((s) => s.timeframe);
  const [loadingBars, setLoadingBars] = useState(false);
  const [barRev, setBarRev] = useState(0);

  const sessions = useMemo(() => computeSessionEdgeSummary(trades), [trades]);
  const maxAbsSessionPnl = useMemo(() => Math.max(1, ...sessions.map((s) => Math.abs(s.netPnl))), [sessions]);
  const uniqueSymbols = useMemo(() => Array.from(new Set(trades.map((t) => t.symbol))), [trades]);

  const excursion = useMemo(() => {
    void barRev;
    if (isPaper || trades.length === 0) return null;
    const barsBySymbol: Record<string, readonly Bar[]> = {};
    const tfs: Timeframe[] = [activeTf, ...FALLBACK_TFS.filter((t) => t !== activeTf)];
    for (const sym of uniqueSymbols) {
      for (const tf of tfs) {
        const ds = getMarketDataset(sym, tf);
        if (ds.bars.length >= 20) { barsBySymbol[sym] = ds.bars; break; }
      }
    }
    return computeLiveTradeExcursions(trades, barsBySymbol, getSymbolSpec, getBrokerOffsetSec());
  }, [isPaper, trades, uniqueSymbols, activeTf, barRev]);

  const handleLoadHistory = async () => {
    if (loadingBars || !connected) return;
    setLoadingBars(true);
    try {
      const targets = uniqueSymbols.slice(0, 6);
      await Promise.all(targets.map((sym) => ensureBarsForTradeReview(sym, activeTf)));
      setBarRev((n) => n + 1);
    } finally {
      setLoadingBars(false);
    }
  };

  if (trades.length === 0 && journalEntries.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
        <BarChart3 className="h-5 w-5 text-ink-muted/60" />
        <p className="text-[12px] font-medium text-ink">No closed trades in this scope</p>
        <p className="max-w-[320px] text-[10.5px] text-ink-muted">
          Switch scope to All or close trades to analyze session edge, setup/mistake leaks, MAE/MFE excursions, and jump into Bar Replay.
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
      {trades.length > 0 && (
        <section className="overflow-hidden rounded-[6px] border border-line bg-surface-deep">
        <div className="flex items-center justify-between border-b border-line px-3.5 py-2">
          <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
            Session Window Edge (UTC)
          </span>
          <span className="font-num text-[10px] text-ink-muted">{trades.length} deals</span>
        </div>
        <table className="w-full border-collapse text-left font-num text-[11px]">
          <thead className="border-b border-line-muted bg-surface/60 font-sans text-[9.5px] font-semibold uppercase tracking-[0.06em] text-ink-muted">
            <tr>
              <th className="px-3.5 py-1.5">Session</th>
              <th className="px-2 py-1.5 text-right">Trades</th>
              <th className="px-2 py-1.5 text-right">Win Rate</th>
              <th className="px-2 py-1.5 text-right">Avg R</th>
              <th className="px-2 py-1.5 text-right">PF</th>
              <th className="px-3.5 py-1.5 text-right">Net P&amp;L</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line-muted/60">
            {sessions.map((row) => {
              const barPct = row.trades > 0 ? Math.min(100, (Math.abs(row.netPnl) / maxAbsSessionPnl) * 100) : 0;
              const tone = row.netPnl > 0.004 ? 'text-bull-bright' : row.netPnl < -0.004 ? 'text-bear-bright' : 'text-ink-muted';
              return (
                <tr key={row.session} className={cn('hover:bg-hover/40', row.trades === 0 && 'opacity-45')}>
                  <td className="px-3.5 py-2 font-sans">
                    <div className="font-medium text-ink">{row.label}</div>
                    <div className="font-num text-[9px] text-ink-muted">{row.hoursUtc}</div>
                  </td>
                  <td className="px-2 py-2 text-right text-ink-secondary">
                    {row.trades > 0 ? `${row.trades} (${row.wins}W/${row.losses}L)` : '—'}
                  </td>
                  <td className="px-2 py-2 text-right text-ink">{row.trades > 0 ? `${row.winRatePct.toFixed(0)}%` : '—'}</td>
                  <td className={cn('px-2 py-2 text-right', row.avgR > 0 ? 'text-bull-bright' : row.avgR < 0 ? 'text-bear-bright' : 'text-ink-muted')}>
                    {row.avgR !== 0 ? formatRMultiple(row.avgR) : '—'}
                  </td>
                  <td className="px-2 py-2 text-right text-ink-secondary">
                    {row.profitFactor === null ? '—' : Number.isFinite(row.profitFactor) ? row.profitFactor.toFixed(2) : '∞'}
                  </td>
                  <td className="px-3.5 py-2 text-right">
                    <div className={cn('font-semibold', tone)}>{row.trades > 0 ? formatSignedMoney(row.netPnl) : '—'}</div>
                    {row.trades > 0 && (
                      <div className="mt-1 ml-auto h-[2px] w-20 overflow-hidden rounded-full bg-line">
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
      )}

      <HistoryMistakesBreakdownView entries={journalEntries} trades={trades} />

      {/* Live MT5 MAE / MFE Excursion Audit (hidden in Paper mode) */}
      {!isPaper && excursion && (
        <section className="overflow-hidden rounded-[6px] border border-line bg-surface-deep">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3.5 py-2">
            <div>
              <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
                Execution Excursion (MAE / MFE)
              </span>
              <span className="ml-2 font-num text-[9.5px] text-ink-muted">
                {excursion.matchedCount}/{excursion.totalCount} matched to {activeTf} bars
              </span>
            </div>
            {connected && excursion.matchedCount < excursion.totalCount && (
              <button
                type="button"
                disabled={loadingBars}
                onClick={() => void handleLoadHistory()}
                className="inline-flex h-[24px] items-center gap-1 rounded-[4px] border border-line bg-elevated px-2 text-[10px] font-medium text-ink-secondary hover:border-line-focus hover:text-ink disabled:opacity-45 cursor-pointer"
              >
                {loadingBars ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                <span>Load Bar History</span>
              </button>
            )}
          </div>

          {excursion.matchedCount === 0 ? (
            <div className="px-4 py-6 text-center text-[11px] text-ink-muted">
              No cached {activeTf} candles overlap these deals yet. Click <span className="font-medium text-ink">Load Bar History</span> or open the symbol chart to compute MAE &amp; MFE.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-px border-b border-line bg-line sm:grid-cols-4">
                <KpiBox label="Avg MFE (Peak Gain)" value={`+${excursion.avgMfePips.toFixed(1)}p`} sub={formatCompactSignedMoney(excursion.avgMfeUsd)} tone="bull" />
                <KpiBox label="Avg MAE (Peak Heat)" value={`-${excursion.avgMaePips.toFixed(1)}p`} sub={formatCompactSignedMoney(-excursion.avgMaeUsd)} tone="bear" />
                <KpiBox label="Winners Avg MAE" value={`-${excursion.winnersAvgMaePips.toFixed(1)}p`} sub="Stop-tightness check" tone="neutral" />
                <KpiBox label="Avg Profit Giveback" value={`${excursion.avgGivebackPct.toFixed(0)}%`} sub={`Losers peak +${excursion.losersAvgMfePips.toFixed(1)}p`} tone={excursion.avgGivebackPct > 55 ? 'bear' : 'neutral'} />
              </div>

              <div className="max-h-[260px] overflow-y-auto">
                <table className="w-full border-collapse text-left font-num text-[10.5px]">
                  <thead className="sticky top-0 bg-surface font-sans text-[9px] font-semibold uppercase tracking-[0.06em] text-ink-muted">
                    <tr className="border-b border-line-muted">
                      <th className="px-3.5 py-1.5">Trade</th>
                      <th className="px-2 py-1.5 text-right">Realized</th>
                      <th className="px-2 py-1.5 text-right">MFE</th>
                      <th className="px-2 py-1.5 text-right">MAE</th>
                      <th className="px-2 py-1.5 text-right">Giveback</th>
                      <th className="px-2 py-1.5 text-right">Hold</th>
                      <th className="px-3.5 py-1.5 text-right">Review</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-muted/50">
                    {excursion.items.slice(0, 40).map((it) => (
                      <tr key={it.record.id} className="hover:bg-hover/40">
                        <td className="px-3.5 py-1.5 font-sans">
                          <span className="inline-flex items-center gap-1.5">
                            <SymbolIcon symbol={it.record.symbol} size="xs" />
                            <span className="font-semibold text-ink">{it.record.symbol}</span>
                            <span className={cn('rounded-[2px] px-1 text-[8.5px] font-semibold', it.record.side === 'LONG' ? 'bg-bull/18 text-bull-bright' : 'bg-bear/18 text-bear-bright')}>
                              {it.record.side}
                            </span>
                          </span>
                        </td>
                        <td className={cn('px-2 py-1.5 text-right font-semibold', it.record.realizedPnl >= 0 ? 'text-bull-bright' : 'text-bear-bright')}>
                          {formatSignedMoney(it.record.realizedPnl)}
                        </td>
                        <td className="px-2 py-1.5 text-right text-bull-bright">+{it.mfePips.toFixed(1)}p</td>
                        <td className="px-2 py-1.5 text-right text-bear-bright">-{it.maePips.toFixed(1)}p</td>
                        <td className="px-2 py-1.5 text-right text-ink-secondary">{it.givebackPct.toFixed(0)}%</td>
                        <td className="px-2 py-1.5 text-right text-ink-muted">{formatHoldDuration(it.holdMinutes)}</td>
                        <td className="px-3.5 py-1.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button type="button" title="Jump to trade on chart" onClick={() => jumpToClosedTrade(it.record)} className="inline-flex h-5 w-5 items-center justify-center rounded-[3px] border border-transparent text-ink-muted hover:border-line hover:bg-elevated hover:text-ink cursor-pointer">
                              <Crosshair className="h-3 w-3" />
                            </button>
                            <button type="button" title="Replay 20 bars before entry" onClick={() => void replayClosedTrade(it.record)} className="inline-flex h-5 w-5 items-center justify-center rounded-[3px] border border-transparent text-ink-muted hover:border-line hover:bg-elevated hover:text-ink cursor-pointer">
                              <Play className="h-3 w-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}

function KpiBox({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: 'bull' | 'bear' | 'neutral' }) {
  return (
    <div className="bg-surface-deep px-3 py-2 font-num">
      <div className="font-sans text-[9px] font-semibold uppercase tracking-[0.06em] text-ink-muted">{label}</div>
      <div className={cn('mt-0.5 text-[13px] font-semibold', tone === 'bull' ? 'text-bull-bright' : tone === 'bear' ? 'text-bear-bright' : 'text-ink')}>
        {value}
      </div>
      <div className="text-[9.5px] text-ink-muted">{sub}</div>
    </div>
  );
}
