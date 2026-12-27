import { CalendarClock } from 'lucide-react';
import { isMarketContextV2, toOverlayStructure } from '@/lib/bridge/agent-client';
import { formatPrice } from '@/lib/risk/risk-utils';
import { cn } from '@/lib/utils';
import { StructureLevelsCard } from './structure-levels-card';
import { StructurePoiCard } from './structure-poi-card';
import { clampPct, dealingZoneTone, formatCompactZoneLabel } from './structure-view-utils';
import type { AnyMarketContextSnapshot, MarketBias } from '@/lib/bridge/agent-client';
import type { DealingRangeDto, EventContextDto } from '@/lib/bridge/agent-context-v2.types';
import type { SymbolSpec, Timeframe } from '@/lib/market/market.types';
import type { StructureLevelTone } from './structure-view-utils';

interface StructureReadoutCardProps {
  spec: SymbolSpec;
  timeframe: Timeframe;
  context: AnyMarketContextSnapshot | null;
}

function biasClasses(bias?: MarketBias): string {
  if (bias === 'BULLISH') return 'border-bull/45 bg-bull/12 text-bull-bright';
  if (bias === 'BEARISH') return 'border-bear/45 bg-bear/12 text-bear-bright';
  return 'border-line bg-surface-deep text-ink-secondary';
}

function toneTextClass(tone: StructureLevelTone): string {
  if (tone === 'bull') return 'text-bull-bright';
  if (tone === 'bear') return 'text-bear-bright';
  return 'text-ink-secondary';
}

function closedMarketBadgeLabel(state: string): string {
  if (state === 'CLOSED_WEEKEND') return 'WEEKEND';
  if (state === 'DISCONNECTED') return 'OFFLINE';
  if (state === 'STALE_FEED') return 'STALE';
  return 'CLOSED';
}

export function StructureReadoutCard({ spec, timeframe, context }: StructureReadoutCardProps) {
  const st = toOverlayStructure(context);
  const v2 = isMarketContextV2(context) ? context : null;
  const marketStatus = v2?.marketStatus ?? null;
  const isMarketClosed = Boolean(marketStatus && !marketStatus.isOpen);
  const sessionBadge = isMarketClosed && marketStatus
    ? closedMarketBadgeLabel(marketStatus.state)
    : st?.session.replace(/_/g, ' ');
  const regimeLabel = isMarketClosed && marketStatus
    ? marketStatus.state.replace(/_/g, ' ')
    : v2?.regime?.state.replace(/_/g, ' ');

  return (
    <>
      <div className="rounded-[6px] border border-line bg-elevated/85 p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-num text-[11px] font-semibold tracking-tight text-ink">
            {spec.code} · {timeframe}
          </span>
          <div className="flex items-center gap-1.5">
            {sessionBadge && (
              <span
                title={marketStatus?.summary}
                className={cn(
                  'rounded-[4px] border px-1.5 py-0.5 font-num text-[8.5px] uppercase',
                  isMarketClosed
                    ? 'border-amber-400/35 bg-amber-400/10 text-amber-200'
                    : 'border-line bg-surface-deep text-ink-secondary',
                )}
              >
                {sessionBadge}
              </span>
            )}
            <span className={cn('rounded-[4px] border px-1.5 py-0.5 font-num text-[8.5px] font-semibold', biasClasses(st?.bias))}>
              {st ? st.bias : 'NO DATA'}
            </span>
          </div>
        </div>

        {v2?.eventContext && <EventAlertStrip eventCtx={v2.eventContext} />}

        {st && st.barCount > 0 ? (
          <div className="mt-2 grid grid-cols-3 gap-2 rounded-[5px] border border-line bg-surface-deep px-2.5 py-2 font-num text-[10px]">
            <MetricCell
              label={v2?.regime ? `ATR-14 · P${Math.round(v2.regime.atrPercentile60)}` : 'ATR-14'}
              value={st.atr14 > 0 ? formatPrice(st.atr14, spec.precision) : '--'}
            />
            <MetricCell label="EMA-21" value={formatPrice(st.ema21, spec.precision)} />
            <MetricCell label="VWAP" value={formatPrice(st.vwapSession, spec.precision)} />
          </div>
        ) : (
          <p className="mt-2 text-[10px] leading-relaxed text-ink-muted">
            {v2 && !v2.dataReady
              ? `Cache warming (${v2.error ?? 'TIMEFRAME_CACHE_UNAVAILABLE'}). Bias guarded as UNKNOWN.`
              : 'Connect MetaTrader 5 to compute live Rust swings, BOS/CHoCH, ATR-14, VWAP, and POIs.'}
          </p>
        )}

        {v2?.htfSummary && (
          <div className="mt-2 grid grid-cols-4 gap-1 font-num text-[8.5px]">
            {(['1D', '4H', '1H', '15m'] as const).map((tf) => {
              const item = v2.htfSummary?.[tf];
              const label = item?.dataReady ? item.bias.slice(0, 4) : 'UNK';
              const tip = item?.zone && item.pricePosPct !== undefined
                ? `${tf}: ${item.bias} (${item.pricePosPct.toFixed(0)}% ${item.zone.replace(/_/g, ' ')})`
                : `${tf}: ${item?.bias ?? 'UNKNOWN'}`;
              return (
                <div
                  key={tf}
                  title={tip}
                  className={cn('flex items-center justify-between rounded-[4px] border px-1.5 py-1', biasClasses(item?.bias))}
                >
                  <span className="opacity-75">{tf}</span>
                  <span className="font-semibold">{label}</span>
                </div>
              );
            })}
          </div>
        )}

        {v2?.structure?.dealingRange && (
          <DealingRangeGauge range={v2.structure.dealingRange} precision={spec.precision} />
        )}

        {v2?.regime && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-line/70 pt-2 font-num text-[8.5px] text-ink-muted">
            <span title={marketStatus?.summary} className="truncate">
              {regimeLabel} · ER {v2.regime.efficiencyRatio20.toFixed(2)}
            </span>
            <div className="flex items-center gap-2 text-ink-secondary">
              <span>Vol {v2.regime.volumeRatio.toFixed(1)}x</span>
              {v2.quote && (
                <span title={v2.quote.spreadToAtrPct !== undefined ? `Spread is ${v2.quote.spreadToAtrPct.toFixed(1)}% of ATR-14` : undefined}>
                  Spr {v2.quote.spreadPips.toFixed(1)}p
                </span>
              )}
            </div>
          </div>
        )}

        {v2?.regime?.tradabilityFlags && v2.regime.tradabilityFlags.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {v2.regime.tradabilityFlags.slice(0, 4).map((flag) => (
              <span
                key={flag}
                className="rounded-[3px] border border-line bg-surface-deep px-1.5 py-0.5 font-num text-[8px] uppercase tracking-[0.04em] text-ink-muted"
              >
                {flag.replace(/_/g, ' ')}
              </span>
            ))}
          </div>
        )}
      </div>

      <StructureLevelsCard spec={spec} st={st} v2={v2} />

      {v2?.pois && <StructurePoiCard pois={v2.pois} spec={spec} />}

      {!v2 && st && st.sweeps.length > 0 && (
        <div className="rounded-[6px] border border-line bg-surface-deep px-2.5 py-1.5 font-num text-[9.5px] text-ink-secondary">
          Latest sweep: {st.sweeps[st.sweeps.length - 1].kind.replace(/_/g, ' ')} @{' '}
          {formatPrice(st.sweeps[st.sweeps.length - 1].level, spec.precision)}
        </div>
      )}
    </>
  );
}

function DealingRangeGauge({ range, precision }: { range: DealingRangeDto; precision: number }) {
  const pos = clampPct(range.pricePosPct);
  const zoneTone = toneTextClass(dealingZoneTone(range.zone));
  return (
    <div className="mt-2.5 rounded-[5px] border border-line bg-surface-deep px-2.5 py-2 font-num">
      <div className="flex items-center justify-between text-[8.5px]">
        <span className="uppercase tracking-[0.06em] text-ink-muted">Dealing Range</span>
        <span className={cn('font-semibold', zoneTone)}>
          {Math.round(pos)}% · {formatCompactZoneLabel(range.zone)}
        </span>
      </div>
      <div className="relative mt-1.5 h-1.5 w-full overflow-visible rounded-full bg-elevated">
        <div
          className="h-full w-full rounded-full opacity-55"
          style={{ background: 'linear-gradient(90deg, rgba(8,153,129,0.5) 0%, rgba(166,166,176,0.18) 50%, rgba(242,54,69,0.5) 100%)' }}
        />
        <span className="absolute top-[-2px] left-1/2 h-2.5 w-px -translate-x-1/2 bg-ink-muted/60" />
        <span
          className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-surface-deep bg-ink shadow-xs"
          style={{ left: `${pos}%` }}
        />
      </div>
      <div className="mt-1.5 flex items-center justify-between text-[8.5px] text-ink-muted">
        <span>L {formatPrice(range.low, precision)}</span>
        <span className="text-ink-secondary">EQ {formatPrice(range.equilibrium, precision)}</span>
        <span>H {formatPrice(range.high, precision)}</span>
      </div>
    </div>
  );
}

function EventAlertStrip({ eventCtx }: { eventCtx: EventContextDto }) {
  const next = eventCtx.nextHighImpact;
  const recent = eventCtx.recentHighImpact;
  const showNext = next && (eventCtx.mode !== 'NORMAL' || (next.minutesUntil !== undefined && next.minutesUntil <= 120));
  const detail = showNext ? next : eventCtx.mode !== 'NORMAL' ? recent : null;
  if (!detail) return null;
  const timing = detail.minutesUntil !== undefined ? `in ${detail.minutesUntil}m` : detail.minutesSince !== undefined ? `${detail.minutesSince}m ago` : eventCtx.mode.replace(/_/g, ' ');
  return (
    <div className="mt-2 flex items-center justify-between gap-2 rounded-[4px] border border-amber-400/30 bg-amber-400/8 px-2 py-1 font-num text-[9px] text-amber-200">
      <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
        <CalendarClock className="h-3 w-3 shrink-0" />
        <span className="truncate">{detail.currency} · {detail.name}</span>
      </span>
      <span className="shrink-0 font-semibold">{timing}</span>
    </div>
  );
}

function MetricCell({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[8.5px] text-ink-muted">{label}</div>
      <div className="mt-0.5 font-medium text-ink">{value}</div>
    </div>
  );
}
