import { BookOpen, Calendar, Crosshair, Play, Share2, Tag, TrendingDown, TrendingUp } from 'lucide-react';
import { JournalOutcomeBadge } from '@/components/features/journal/journal-badges';
import { SymbolIcon } from '@/components/shared/symbol-icon';
import { getSymbolSpec } from '@/constants/symbols';
import { formatCompactSignedMoney, formatTradeTimestamp } from '@/lib/history/performance-calendar-utils';
import { formatPrice, formatRMultiple, formatSignedMoney } from '@/lib/risk/risk-utils';
import { cn } from '@/lib/utils';
import { useJournalModalStore } from '@/stores/journal-modal-state';
import { useQuickTagStore } from '@/stores/quick-tag-state';
import { useShareStore } from '@/stores/share-state';
import { jumpToClosedTrade, replayClosedTrade } from '@/stores/trade-review-actions';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { JournalEntry, TradeHistoryRecord } from '@/lib/drawings/drawing.types';
import type { DaySummaryRef } from '@/lib/history/performance-calendar-utils';

interface HistoryDayDetailProps {
  selectedDateKey: string | null;
  dayTrades: TradeHistoryRecord[];
  dayJournal: JournalEntry[];
  bestDay: DaySummaryRef | null;
  worstDay: DaySummaryRef | null;
  onJumpDate: (dateKey: string) => void;
}

function formatDateHeading(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function HistoryDayDetailPanel({
  selectedDateKey,
  dayTrades,
  dayJournal,
  bestDay,
  worstDay,
  onJumpDate,
}: HistoryDayDetailProps) {
  const dayNet = dayTrades.reduce((acc, t) => acc + t.realizedPnl, 0);
  const wins = dayTrades.filter((t) => t.realizedPnl > 0.004).length;
  const losses = dayTrades.filter((t) => t.realizedPnl < -0.004).length;
  const taggedIds = new Set(useWorkspaceStore((s) => s.journal).map((j) => j.tradeId).filter(Boolean));

  return (
    <aside className="flex min-h-0 flex-col border-t border-line bg-surface-deep lg:border-t-0 lg:border-l">
      <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
        <div className="min-w-0">
          <div className="text-[9.5px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
            Day Breakdown
          </div>
          <div className="truncate text-[12px] font-semibold text-ink">
            {selectedDateKey ? formatDateHeading(selectedDateKey) : 'Select a day'}
          </div>
        </div>
        {selectedDateKey && dayTrades.length > 0 && (
          <div className="text-right font-num">
            <div
              className={cn(
                'text-[12.5px] font-semibold',
                dayNet > 0.004 ? 'text-bull-bright' : dayNet < -0.004 ? 'text-bear-bright' : 'text-ink',
              )}
            >
              {formatSignedMoney(dayNet)}
            </div>
            <div className="text-[9.5px] text-ink-muted">
              {wins}W · {losses}L
            </div>
          </div>
        )}
      </div>

      {(bestDay || worstDay) && (
        <div className="grid grid-cols-2 gap-1.5 border-b border-line-muted px-3 py-2">
          {bestDay && (
            <button
              type="button"
              onClick={() => onJumpDate(bestDay.dateKey)}
              className="flex flex-col rounded-[4px] border border-bull/25 bg-bull/8 px-2 py-1.5 text-left transition-colors hover:border-bull/55 cursor-pointer"
            >
              <span className="flex items-center gap-1 text-[8.5px] font-semibold uppercase tracking-[0.06em] text-bull-bright">
                <TrendingUp className="h-2.5 w-2.5" /> Best Day
              </span>
              <span className="font-num text-[11px] font-semibold text-bull-bright">
                {formatCompactSignedMoney(bestDay.netPnl)}
              </span>
              <span className="font-num text-[8.5px] text-ink-muted">{bestDay.dateKey}</span>
            </button>
          )}
          {worstDay && worstDay.netPnl < 0 && (
            <button
              type="button"
              onClick={() => onJumpDate(worstDay.dateKey)}
              className="flex flex-col rounded-[4px] border border-bear/25 bg-bear/8 px-2 py-1.5 text-left transition-colors hover:border-bear/55 cursor-pointer"
            >
              <span className="flex items-center gap-1 text-[8.5px] font-semibold uppercase tracking-[0.06em] text-bear-bright">
                <TrendingDown className="h-2.5 w-2.5" /> Worst Day
              </span>
              <span className="font-num text-[11px] font-semibold text-bear-bright">
                {formatCompactSignedMoney(worstDay.netPnl)}
              </span>
              <span className="font-num text-[8.5px] text-ink-muted">{worstDay.dateKey}</span>
            </button>
          )}
        </div>
      )}

      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {!selectedDateKey ? (
          <div className="flex flex-col items-center justify-center gap-1.5 py-10 text-center text-[11px] text-ink-muted">
            <Calendar className="h-4 w-4 opacity-50" />
            <span>Click any day on the calendar to inspect fills and journal notes.</span>
          </div>
        ) : dayTrades.length === 0 && dayJournal.length === 0 ? (
          <div className="py-10 text-center text-[11px] text-ink-muted">
            No closed deals or notes on {selectedDateKey}.
          </div>
        ) : (
          <>
            {dayTrades.map((rec) => {
              const p = getSymbolSpec(rec.symbol).precision;
              const win = rec.realizedPnl > 0.004;
              const loss = rec.realizedPnl < -0.004;
              return (
                <div
                  key={rec.id}
                  className="overflow-hidden rounded-[5px] border border-line bg-elevated px-2.5 py-2 font-num text-[10.5px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5 font-sans">
                      <SymbolIcon symbol={rec.symbol} size="xs" />
                      <span className="truncate font-semibold text-ink">{rec.symbol}</span>
                      <span className={cn('shrink-0 rounded-[2px] px-1 py-0.2 text-[8.5px] font-semibold', rec.side === 'LONG' ? 'bg-bull/18 text-bull-bright' : 'bg-bear/18 text-bear-bright')}>
                        {rec.side}
                      </span>
                      <span className="shrink-0 font-num text-[9.5px] text-ink-muted">{rec.lots.toFixed(2)}</span>
                    </div>
                    <span className={cn('shrink-0 font-semibold', win ? 'text-bull-bright' : loss ? 'text-bear-bright' : 'text-ink-secondary')}>
                      {formatSignedMoney(rec.realizedPnl)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[9.5px] text-ink-muted">
                    <span className="truncate">{formatPrice(rec.entry, p)} → {formatPrice(rec.exit, p)}</span>
                    <span className={cn('shrink-0', win ? 'text-bull-bright' : loss ? 'text-bear-bright' : 'text-ink-muted')}>
                      {rec.rMultiple !== 0 ? formatRMultiple(rec.rMultiple) : '—'}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-line-muted/50 pt-1.5 font-sans text-[9.5px] text-ink-muted">
                    <span className="truncate">
                      {rec.note ?? 'Closed'}
                      {formatTradeTimestamp(rec.closedAtUtc).split(' · ')[1] && (
                        <span className="font-num"> · {formatTradeTimestamp(rec.closedAtUtc).split(' · ')[1]}</span>
                      )}
                    </span>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button" aria-label={`Tag ${rec.symbol} setup and mistakes`} title={taggedIds.has(rec.id) ? 'Edit Setup / Mistake Tag' : 'Quick-Tag Setup & Mistakes'}
                        onClick={() => useQuickTagStore.getState().openForTrade(rec)}
                        className={cn('flex h-5 w-5 items-center justify-center rounded-[3px] border border-transparent transition-colors hover:border-line hover:bg-surface cursor-pointer', taggedIds.has(rec.id) ? 'text-[#e2c48c]' : 'text-ink-muted hover:text-ink')}
                      >
                        <Tag className="h-2.5 w-2.5" />
                      </button>
                      <button
                        type="button" aria-label={`View ${rec.symbol} trade on chart`} title="View on Chart"
                        onClick={() => jumpToClosedTrade(rec)}
                        className="flex h-5 w-5 items-center justify-center rounded-[3px] border border-transparent text-ink-muted transition-colors hover:border-line hover:bg-surface hover:text-ink cursor-pointer"
                      >
                        <Crosshair className="h-2.5 w-2.5" />
                      </button>
                      <button
                        type="button" aria-label={`Replay ${rec.symbol} trade`} title="Replay 20 bars before entry"
                        onClick={() => void replayClosedTrade(rec)}
                        className="flex h-5 w-5 items-center justify-center rounded-[3px] border border-transparent text-ink-muted transition-colors hover:border-line hover:bg-surface hover:text-ink cursor-pointer"
                      >
                        <Play className="h-2.5 w-2.5" />
                      </button>
                      <button
                        type="button" aria-label={`Share ${rec.symbol} trade card`} title="Share Trade Card"
                        onClick={() => { useWorkspaceStore.getState().setHistoryModalOpen(false); useShareStore.getState().openShare({ tab: 'trade', tradeId: rec.id }); }}
                        className="flex h-5 w-5 items-center justify-center rounded-[3px] border border-transparent text-ink-muted transition-colors hover:border-line hover:bg-surface hover:text-ink cursor-pointer"
                      >
                        <Share2 className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}

            {dayJournal.length > 0 && (
              <div className="pt-1">
                <div className="mb-1.5 flex items-center gap-1 text-[9.5px] font-semibold uppercase tracking-[0.07em] text-ink-muted">
                  <BookOpen className="h-3 w-3" /> Journal Notes ({dayJournal.length})
                </div>
                <div className="space-y-1.5">
                  {dayJournal.map((j) => (
                    <button
                      key={j.id}
                      type="button"
                      onClick={() => {
                        useWorkspaceStore.getState().setHistoryModalOpen(false);
                        useJournalModalStore.getState().openEntry(j.id);
                      }}
                      className="block w-full rounded-[4px] border border-line-muted bg-surface px-2.5 py-2 text-left text-[10px] transition-colors hover:border-line-focus hover:bg-hover/40 cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="font-semibold text-ink">{j.symbol}</span>
                          <span className="rounded-[2px] border border-line bg-elevated px-1 font-num text-[8.5px] text-ink">
                            {j.grade}
                          </span>
                          <span className="truncate text-[9.5px] text-ink-muted">{j.tag}</span>
                        </div>
                        <JournalOutcomeBadge outcome={j.outcome} />
                      </div>
                      {j.screenshotDataUrl && (
                        <img
                          src={j.screenshotDataUrl}
                          alt={`${j.symbol} journal screenshot`}
                          className="mt-1.5 h-[76px] w-full rounded-[3px] border border-line bg-surface-deep object-cover"
                        />
                      )}
                      {j.title?.trim() && <div className="mt-1 font-medium text-ink">{j.title.trim()}</div>}
                      <p className="mt-0.5 line-clamp-2 text-ink-secondary">{j.note}</p>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
