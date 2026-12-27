import { useMemo, useState } from 'react';
import { computeTradesAnalysis } from '@/lib/backtest/backtest-trades-analysis';
import { formatMoney, formatSignedMoney, formatSignedPct } from '@/lib/risk/risk-utils';
import { cn } from '@/lib/utils';
import type { BacktestReport, ReturnHistogramBin, TradeBucketStats } from '@/lib/backtest/backtest.types';

interface BacktestTradesAnalysisViewProps {
  report: BacktestReport;
}

const fmtPf = (b: TradeBucketStats) => (b.grossLoss === 0 && b.grossProfit > 0 ? '∞' : b.profitFactor.toFixed(2));
const fmtPay = (b: TradeBucketStats) => (b.avgLoss === 0 && b.avgWin > 0 ? '∞' : `${b.payoffRatio.toFixed(2)}×`);

export function BacktestTradesAnalysisView({ report }: BacktestTradesAnalysisViewProps) {
  const analysis = useMemo(
    () => report.analysis ?? computeTradesAnalysis({
      trades: report.trades,
      equityCurve: report.equityCurve,
      bars: [],
      initialCapital: report.metrics.initialCapital,
      finalEquity: report.metrics.finalEquity,
    }),
    [report],
  );
  const { all, long, short } = analysis;

  const rows: Array<{ label: string; all: string; long: string; short: string; tone?: 'pnl' }> = [
    { label: 'Net P&L', all: formatSignedMoney(all.netProfit), long: formatSignedMoney(long.netProfit), short: formatSignedMoney(short.netProfit), tone: 'pnl' },
    { label: 'Gross Profit', all: `+${formatMoney(all.grossProfit)}`, long: `+${formatMoney(long.grossProfit)}`, short: `+${formatMoney(short.grossProfit)}` },
    { label: 'Gross Loss', all: `-${formatMoney(all.grossLoss)}`, long: `-${formatMoney(long.grossLoss)}`, short: `-${formatMoney(short.grossLoss)}` },
    { label: 'Profit Factor', all: fmtPf(all), long: fmtPf(long), short: fmtPf(short) },
    { label: 'Total Trades', all: String(all.totalTrades), long: String(long.totalTrades), short: String(short.totalTrades) },
    { label: 'Win Rate', all: `${all.winRatePct.toFixed(1)}%`, long: `${long.winRatePct.toFixed(1)}%`, short: `${short.winRatePct.toFixed(1)}%` },
    { label: 'Avg Trade', all: formatSignedMoney(all.avgTrade), long: formatSignedMoney(long.avgTrade), short: formatSignedMoney(short.avgTrade), tone: 'pnl' },
    { label: 'Avg Win / Loss', all: `${formatMoney(all.avgWin)} / -${formatMoney(all.avgLoss)}`, long: `${formatMoney(long.avgWin)} / -${formatMoney(long.avgLoss)}`, short: `${formatMoney(short.avgWin)} / -${formatMoney(short.avgLoss)}` },
    { label: 'Payoff Ratio', all: fmtPay(all), long: fmtPay(long), short: fmtPay(short) },
    { label: 'Largest Win', all: `+${formatMoney(all.largestWin)}`, long: `+${formatMoney(long.largestWin)}`, short: `+${formatMoney(short.largestWin)}` },
    { label: 'Largest Loss', all: `-${formatMoney(all.largestLoss)}`, long: `-${formatMoney(long.largestLoss)}`, short: `-${formatMoney(short.largestLoss)}` },
    { label: 'Avg Bars (All / W / L)', all: `${all.avgBarsAll.toFixed(1)} / ${all.avgBarsWin.toFixed(1)} / ${all.avgBarsLoss.toFixed(1)}`, long: `${long.avgBarsAll.toFixed(1)} / ${long.avgBarsWin.toFixed(1)} / ${long.avgBarsLoss.toFixed(1)}`, short: `${short.avgBarsAll.toFixed(1)} / ${short.avgBarsWin.toFixed(1)} / ${short.avgBarsLoss.toFixed(1)}` },
    { label: 'Max Streaks (+W / -L)', all: `+${all.maxConsecutiveWins} / -${all.maxConsecutiveLosses}`, long: `+${long.maxConsecutiveWins} / -${long.maxConsecutiveLosses}`, short: `+${short.maxConsecutiveWins} / -${short.maxConsecutiveLosses}` },
    { label: 'Avg MFE / MAE', all: `+${formatMoney(all.avgMfeUsd)} / -${formatMoney(all.avgMaeUsd)}`, long: `+${formatMoney(long.avgMfeUsd)} / -${formatMoney(long.avgMaeUsd)}`, short: `+${formatMoney(short.avgMfeUsd)} / -${formatMoney(short.avgMaeUsd)}` },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5 overflow-auto bg-surface-deep/45 p-1.5 lg:flex-row lg:overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[6px] border border-line bg-surface lg:max-w-[540px]">
        <div className="flex h-[28px] shrink-0 items-center justify-between border-b border-line-muted px-2.5">
          <span className="text-[9.5px] font-semibold uppercase tracking-[0.07em] text-ink-muted">
            Trades Analysis (All / Long / Short)
          </span>
          <span className="font-num text-[9.5px] text-ink-muted">
            {all.winningTrades}W · {all.losingTrades}L{all.breakevenTrades > 0 ? ` · ${all.breakevenTrades}BE` : ''}
          </span>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full border-collapse font-num text-[10px]">
            <thead className="sticky top-0 bg-surface font-sans text-[9px] font-semibold uppercase tracking-[0.06em] text-ink-muted">
              <tr className="border-b border-line-muted">
                <th className="px-2.5 py-1 text-left">Metric</th>
                <th className="px-2 py-1 text-right">All</th>
                <th className="px-2 py-1 text-right text-bull-bright/85">Long</th>
                <th className="px-2.5 py-1 text-right text-bear-bright/85">Short</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} className="border-b border-line-muted/45 hover:bg-hover/35">
                  <td className="px-2.5 py-1 font-sans text-[10px] text-ink-secondary">{r.label}</td>
                  <td className={cn('px-2 py-1 text-right font-medium', r.tone === 'pnl' ? (r.all.startsWith('-') ? 'text-bear-bright' : 'text-bull-bright') : 'text-ink')}>{r.all}</td>
                  <td className="px-2 py-1 text-right text-ink-secondary">{r.long}</td>
                  <td className="px-2.5 py-1 text-right text-ink-secondary">{r.short}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1.5">
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
          <MiniStat label="Sortino" value={analysis.sortinoRatio.toFixed(2)} tone={analysis.sortinoRatio >= 1.5 ? 'bull' : analysis.sortinoRatio < 0 ? 'bear' : 'neutral'} />
          <MiniStat label="Recovery" value={analysis.recoveryFactor.toFixed(2)} tone={analysis.recoveryFactor >= 2 ? 'bull' : analysis.recoveryFactor < 0 ? 'bear' : 'neutral'} />
          <MiniStat label="Max Run-up" value={`+${analysis.maxRunupPct.toFixed(1)}%`} sub={`+${formatMoney(analysis.maxRunupUsd)}`} tone="bull" />
          <MiniStat label="CAGR" value={analysis.cagrPct !== null ? formatSignedPct(analysis.cagrPct) : 'n/a'} sub={analysis.cagrPct === null ? '< 7d span' : 'Annualized'} tone={analysis.cagrPct !== null && analysis.cagrPct >= 0 ? 'bull' : 'neutral'} />
          <MiniStat
            label="Buy & Hold"
            value={analysis.buyAndHoldPct !== null ? formatSignedPct(analysis.buyAndHoldPct) : 'n/a'}
            sub={analysis.outperformancePct !== null ? `Alpha ${formatSignedPct(analysis.outperformancePct)}` : 'No bar ref'}
            tone={analysis.outperformancePct !== null ? (analysis.outperformancePct >= 0 ? 'bull' : 'bear') : 'neutral'}
          />
        </div>

        <div className="grid min-h-[140px] flex-1 grid-cols-1 gap-1.5 xl:grid-cols-[1fr_180px]">
          <ReturnsHistogramCard bins={analysis.histogram} avgWin={all.avgWin} avgLoss={all.avgLoss} />
          <OutcomeDonutCard wins={all.winningTrades} losses={all.losingTrades} be={all.breakevenTrades} winRate={all.winRatePct} />
        </div>
      </div>
    </div>
  );
}

function MiniStat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone: 'bull' | 'bear' | 'neutral' }) {
  return (
    <div className="flex flex-col justify-between rounded-[6px] border border-line bg-surface px-2 py-1.5">
      <span className="truncate text-[8.5px] font-semibold uppercase tracking-[0.07em] text-ink-muted">{label}</span>
      <span className={cn('mt-0.5 truncate font-num text-[12px] font-semibold leading-none', tone === 'bull' ? 'text-bull-bright' : tone === 'bear' ? 'text-bear-bright' : 'text-ink')}>
        {value}
      </span>
      {sub && <span className="mt-0.5 truncate font-num text-[8.5px] text-ink-muted">{sub}</span>}
    </div>
  );
}

function ReturnsHistogramCard({ bins, avgWin, avgLoss }: { bins: readonly ReturnHistogramBin[]; avgWin: number; avgLoss: number }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const maxCount = Math.max(1, ...bins.map((b) => b.count));
  const active = hoverIdx !== null ? bins[hoverIdx] : null;
  return (
    <div className="flex min-h-0 flex-col rounded-[6px] border border-line bg-surface px-2.5 py-2">
      <div className="flex items-center justify-between gap-2 text-[9.5px]">
        <span className="font-semibold uppercase tracking-[0.07em] text-ink-muted">Returns Distribution</span>
        <span className="font-num text-[9px] text-ink-muted">
          {active
            ? `${formatSignedMoney(active.binMin)} to ${formatSignedMoney(active.binMax)} · ${active.count} trades`
            : `Avg +${formatMoney(avgWin)} / -${formatMoney(avgLoss)}`}
        </span>
      </div>
      {bins.length === 0 ? (
        <div className="flex flex-1 items-center justify-center text-[10.5px] text-ink-muted">No closed trades yet.</div>
      ) : (
        <div className="mt-2 flex min-h-[84px] flex-1 items-end gap-1 pt-2">
          {bins.map((b, i) => {
            const hPct = b.count > 0 ? Math.max(8, Math.round((b.count / maxCount) * 100)) : 2;
            return (
              <div
                key={`${b.binMin}_${i}`}
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
                className="flex h-full flex-1 flex-col items-center justify-end gap-0.5 cursor-crosshair"
              >
                {b.count > 0 && <span className="font-num text-[8.5px] text-ink-muted">{b.count}</span>}
                <div
                  className={cn(
                    'w-full rounded-t-[2px] transition-opacity',
                    b.count === 0 ? 'bg-line-muted/40' : b.isPositive ? 'bg-bull/80' : 'bg-bear/80',
                    hoverIdx !== null && hoverIdx !== i && 'opacity-45',
                  )}
                  style={{ height: `${hPct}%` }}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function OutcomeDonutCard({ wins, losses, be, winRate }: { wins: number; losses: number; be: number; winRate: number }) {
  const total = Math.max(1, wins + losses + be);
  const r = 34;
  const circ = 2 * Math.PI * r;
  const winLen = (wins / total) * circ;
  const lossLen = (losses / total) * circ;
  return (
    <div className="flex flex-col items-center justify-between rounded-[6px] border border-line bg-surface px-2.5 py-2">
      <span className="self-start text-[9px] font-semibold uppercase tracking-[0.07em] text-ink-muted">Outcomes</span>
      <div className="relative flex h-[86px] w-[86px] items-center justify-center">
        <svg viewBox="0 0 84 84" className="h-full w-full -rotate-90">
          <circle cx="42" cy="42" r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="8" />
          {losses > 0 && <circle cx="42" cy="42" r={r} fill="none" stroke="#f23645" strokeWidth="8" strokeDasharray={`${lossLen} ${circ}`} strokeDashoffset={-winLen} />}
          {wins > 0 && <circle cx="42" cy="42" r={r} fill="none" stroke="#0fb397" strokeWidth="8" strokeDasharray={`${winLen} ${circ}`} />}
        </svg>
        <div className="absolute flex flex-col items-center font-num">
          <span className="text-[12px] font-semibold text-ink">{winRate.toFixed(1)}%</span>
          <span className="text-[8px] uppercase text-ink-muted">Win Rate</span>
        </div>
      </div>
      <div className="flex w-full items-center justify-between font-num text-[9px] text-ink-muted">
        <span className="text-bull-bright">{wins}W</span>
        <span className="text-bear-bright">{losses}L</span>
        <span>{be}BE</span>
      </div>
    </div>
  );
}
