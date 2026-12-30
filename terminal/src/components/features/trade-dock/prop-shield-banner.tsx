import { useEffect, useState } from 'react';
import { CalendarClock, Clock, Lock, ShieldAlert, Unlock } from 'lucide-react';
import { formatCountdownClock } from '@/lib/risk/prop-shield-utils';
import { usePropShieldStore } from '@/stores/prop-shield-state';
import { toast } from '@/stores/toast-state';
import type { LivePropShieldSnapshot } from '@/hooks/use-prop-shield';

interface PropShieldBannerProps {
  shield: LivePropShieldSnapshot;
}

/**
 * Contextual banner inside OrderTicketCard for active News Blackout or Tilt Guards.
 * Zero footprint when clear; every block supports deliberate 2-step override and never blocks closing positions.
 */
export function PropShieldBanner({ shield }: PropShieldBannerProps) {
  const overrideNewsEvent = usePropShieldStore((s) => s.overrideNewsEvent);
  const relockNewsEvent = usePropShieldStore((s) => s.relockNewsEvent);
  const overrideTiltForToday = usePropShieldStore((s) => s.overrideTiltForToday);
  const overrideCooldown = usePropShieldStore((s) => s.overrideCooldown);
  const relockTilt = usePropShieldStore((s) => s.relockTilt);

  const [confirmKind, setConfirmKind] = useState<'news' | 'tilt' | null>(null);

  useEffect(() => {
    if (!confirmKind) return;
    const id = window.setTimeout(() => setConfirmKind(null), 6000);
    return () => window.clearTimeout(id);
  }, [confirmKind]);

  if (shield.replayActive) return null;

  const { news, tilt, config } = shield;
  const showNews = !shield.paperMode && news.state !== 'clear' && news.event && news.eventKey;
  const showTilt = tilt.blocked || tilt.overridden;
  if (!showNews && !showTilt) return null;

  const newsTiming = news.deltaSec !== null
    ? news.deltaSec >= 0 ? `in ${formatCountdownClock(news.deltaSec)}` : `${formatCountdownClock(-news.deltaSec)} ago`
    : '';

  return (
    <div className="flex flex-col gap-1.5">
      {showNews && news.event && news.eventKey && (
        news.state === 'warn' ? (
          <div className="flex items-center justify-between gap-2 rounded-[4px] border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[10px] text-amber-200">
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <CalendarClock className="h-3 w-3 shrink-0 text-amber-300" />
              <span className="truncate">
                <strong className="font-semibold">{news.event.country}</strong> {news.event.title}
              </span>
            </span>
            <span className="shrink-0 font-num text-[9.5px] font-medium text-amber-300">{newsTiming}</span>
          </div>
        ) : news.state === 'overridden' ? (
          <div className="flex items-center justify-between gap-2 rounded-[4px] border border-amber-500/45 bg-amber-500/10 px-2.5 py-1.5 text-[10px] text-amber-200">
            <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
              <Unlock className="h-3 w-3 shrink-0 text-amber-300" />
              <span className="truncate">News block overridden ({news.event.country} · {newsTiming})</span>
            </span>
            <button
              type="button"
              onClick={() => {
                relockNewsEvent(news.eventKey!);
                toast.info('News blackout re-enabled', news.event?.title, { dedupeKey: 'prop-news', icon: 'lock' });
              }}
              className="shrink-0 rounded-[3px] border border-amber-400/40 px-1.5 py-0.5 font-num text-[9px] font-semibold text-amber-200 hover:bg-amber-400/15 cursor-pointer"
            >
              Re-lock
            </button>
          </div>
        ) : (
          <BlockCard
            icon={<CalendarClock className="h-3.5 w-3.5 shrink-0" />}
            title="News Blackout Active"
            badge={`±${config.newsWindowMin}m`}
            body={`${news.event.country} ${news.event.title} (${newsTiming}). New entries paused; open positions can still be managed or closed.`}
            confirming={confirmKind === 'news'}
            triggerLabel="Override for this event…"
            confirmLabel="Confirm Trade Through News"
            onArm={() => setConfirmKind('news')}
            onCancel={() => setConfirmKind(null)}
            onConfirm={() => {
              setConfirmKind(null);
              overrideNewsEvent(news.eventKey!);
              toast.warning('News blackout overridden', `${news.event?.country} ${news.event?.title}`, { dedupeKey: 'prop-news' });
            }}
          />
        )
      )}

      {showTilt && (
        tilt.overridden ? (
          <div className="flex items-center justify-between gap-2 rounded-[4px] border border-amber-500/45 bg-amber-500/10 px-2.5 py-1.5 text-[10px] text-amber-200">
            <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
              <Unlock className="h-3 w-3 shrink-0 text-amber-300" />
              <span className="truncate">
                {tilt.kind === 'max-trades'
                  ? `Trade cap overridden (${tilt.tradesToday}/${config.maxTradesPerDay} today)`
                  : `Cooldown overridden (${tilt.lossStreak}L streak)`}
              </span>
            </span>
            <button
              type="button"
              onClick={() => {
                relockTilt();
                toast.info('Tilt guard re-enabled', undefined, { dedupeKey: 'prop-tilt', icon: 'lock' });
              }}
              className="shrink-0 rounded-[3px] border border-amber-400/40 px-1.5 py-0.5 font-num text-[9px] font-semibold text-amber-200 hover:bg-amber-400/15 cursor-pointer"
            >
              Re-lock
            </button>
          </div>
        ) : (
          <BlockCard
            icon={tilt.kind === 'cooldown' ? <Clock className="h-3.5 w-3.5 shrink-0" /> : <Lock className="h-3.5 w-3.5 shrink-0" />}
            title={tilt.kind === 'cooldown' ? 'Loss-Streak Cooldown' : 'Daily Trade Cap Reached'}
            badge={tilt.kind === 'cooldown'
              ? formatCountdownClock(tilt.cooldownRemainingSec)
              : `${tilt.tradesToday}/${config.maxTradesPerDay}`}
            body={tilt.kind === 'cooldown'
              ? `${tilt.lossStreak} consecutive losses today. New entries paused; open positions can still be closed.`
              : `Reached ${config.maxTradesPerDay} closed trades today (resets 00:00 UTC). Open positions can still be closed.`}
            confirming={confirmKind === 'tilt'}
            triggerLabel={tilt.kind === 'cooldown' ? 'Override Cooldown…' : 'Override Cap for Today…'}
            confirmLabel="Confirm Override"
            onArm={() => setConfirmKind('tilt')}
            onCancel={() => setConfirmKind(null)}
            onConfirm={() => {
              setConfirmKind(null);
              if (tilt.kind === 'cooldown' && tilt.cooldownEndMs !== null) {
                overrideCooldown(tilt.cooldownEndMs);
                toast.warning('Loss cooldown overridden', 'Trade with discipline', { dedupeKey: 'prop-tilt' });
              } else {
                overrideTiltForToday();
                toast.warning('Daily trade cap overridden', 'Resets at 00:00 UTC', { dedupeKey: 'prop-tilt' });
              }
            }}
          />
        )
      )}
    </div>
  );
}

function BlockCard({
  icon, title, badge, body, confirming, triggerLabel, confirmLabel, onArm, onCancel, onConfirm,
}: {
  icon: React.ReactNode;
  title: string;
  badge: string;
  body: string;
  confirming: boolean;
  triggerLabel: string;
  confirmLabel: string;
  onArm: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-[5px] border border-bear/65 bg-bear/14 px-2.5 py-2 text-[10.5px]">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-bear-bright">{icon}{title}</span>
        <span className="rounded-[3px] border border-bear/50 bg-bear/20 px-1.5 py-0.5 font-num text-[9px] font-semibold text-bear-bright">{badge}</span>
      </div>
      <p className="text-[10px] leading-relaxed text-ink-secondary">{body}</p>
      {!confirming ? (
        <button
          type="button"
          onClick={onArm}
          className="flex h-[26px] w-full items-center justify-center gap-1.5 rounded-[4px] border border-line bg-surface-deep/85 text-[10px] font-medium text-ink-secondary transition-colors hover:border-line-focus hover:text-ink cursor-pointer"
        >
          <ShieldAlert className="h-3 w-3" />
          {triggerLabel}
        </button>
      ) : (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onConfirm}
            className="h-[26px] flex-1 rounded-[4px] border border-bear/70 bg-bear px-2 text-[10px] font-semibold text-white transition-colors hover:bg-sell-hover cursor-pointer"
          >
            {confirmLabel}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="h-[26px] rounded-[4px] border border-line bg-surface-deep px-2.5 text-[10px] font-medium text-ink-secondary hover:text-ink cursor-pointer"
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
