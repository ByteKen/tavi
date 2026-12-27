import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { SymbolIcon } from '@/components/shared/symbol-icon';
import { getMarketDataset, subscribeMarketDataset } from '@/hooks/use-market-stream';
import { tickBus } from '@/lib/market/tick-bus';
import { formatPrice, formatSignedPct } from '@/lib/risk/risk-utils';
import { cn } from '@/lib/utils';
import type { OrderSide, SymbolSpec } from '@/lib/market/market.types';

interface WatchlistRowViewProps {
  spec: SymbolSpec;
  active: boolean;
  expanded: boolean;
  canRemove: boolean;
  openSide?: OrderSide;
  onSelect: () => void;
  onRemove: () => void;
}

const SPARK_W = 44;
const SPARK_H = 18;

function applyPctChip(el: HTMLSpanElement | null, pct: number | null): void {
  if (!el) return;
  if (pct === null || !Number.isFinite(pct)) {
    el.textContent = '—';
    el.style.color = 'var(--text-muted)';
    el.style.backgroundColor = 'transparent';
    return;
  }
  const bull = pct >= 0;
  const tone = bull ? 'var(--candle-bull-bright)' : 'var(--candle-bear-bright)';
  el.textContent = formatSignedPct(pct);
  el.style.color = tone;
  el.style.backgroundColor = `color-mix(in srgb, ${tone} 13%, transparent)`;
}

export const WatchlistRowView = memo(function WatchlistRowView({
  spec,
  active,
  expanded,
  canRemove,
  openSide,
  onSelect,
  onRemove,
}: WatchlistRowViewProps) {
  const gradId = useId();
  const bidRef = useRef<HTMLSpanElement>(null);
  const pctRef = useRef<HTMLSpanElement>(null);
  const spreadRef = useRef<HTMLSpanElement>(null);
  const prevBidRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const [spark, setSpark] = useState<number[]>(() => getMarketDataset(spec.code, '15m').sparkline);

  useEffect(() => {
    const applyHistoryFallback = (ds: ReturnType<typeof getMarketDataset>) => {
      setSpark(ds.sparkline);
      if (tickBus.getLatest(spec.code) || ds.bars.length === 0) return;
      const last = ds.bars[ds.bars.length - 1];
      const base = ds.openDayPrice || ds.bars[0].open || last.open;
      const pct = base > 0 ? ((last.close - base) / base) * 100 : 0;
      if (bidRef.current) bidRef.current.textContent = formatPrice(last.close, spec.precision);
      applyPctChip(pctRef.current, pct);
    };
    applyHistoryFallback(getMarketDataset(spec.code, '15m'));
    return subscribeMarketDataset(spec.code, '15m', applyHistoryFallback);
  }, [spec.code, spec.precision]);

  useEffect(() => {
    prevBidRef.current = tickBus.getLatest(spec.code)?.bid ?? null;
    if (!tickBus.getLatest(spec.code) && getMarketDataset(spec.code, '15m').bars.length === 0) {
      if (bidRef.current) bidRef.current.textContent = '—';
      applyPctChip(pctRef.current, null);
      if (spreadRef.current) spreadRef.current.textContent = '';
    }
    const unsub = tickBus.subscribe(spec.code, (quote) => {
      if (bidRef.current) {
        bidRef.current.textContent = formatPrice(quote.bid, spec.precision);
        const prev = prevBidRef.current;
        if (prev !== null && quote.bid !== prev) {
          bidRef.current.style.color =
            quote.bid > prev ? 'var(--candle-bull-bright)' : 'var(--candle-bear-bright)';
          if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
          flashTimerRef.current = window.setTimeout(() => {
            if (bidRef.current) bidRef.current.style.color = '';
            flashTimerRef.current = null;
          }, 260);
        }
        prevBidRef.current = quote.bid;
      }
      applyPctChip(pctRef.current, quote.changePct);
      if (spreadRef.current) {
        spreadRef.current.textContent = quote.spreadPips > 0 ? `sp ${quote.spreadPips.toFixed(1)}` : '';
      }
    });
    return () => {
      unsub();
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    };
  }, [spec.code, spec.precision]);

  const sparkGeo = useMemo(() => {
    if (spark.length < 2) return null;
    const min = Math.min(...spark);
    const max = Math.max(...spark);
    const range = Math.max(max - min, 1e-6);
    const coords = spark.map((v, i) => ({
      x: (i / (spark.length - 1)) * (SPARK_W - 2) + 1,
      y: SPARK_H - 3 - ((v - min) / range) * (SPARK_H - 6),
    }));
    const line = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const area = `${coords[0].x.toFixed(1)},${SPARK_H} ${line} ${coords[coords.length - 1].x.toFixed(1)},${SPARK_H}`;
    return { line, area, last: coords[coords.length - 1] };
  }, [spark]);

  const positive = spark.length >= 2 ? spark[spark.length - 1] >= spark[0] : true;
  const strokeTone = positive ? 'var(--candle-bull-bright)' : 'var(--candle-bear-bright)';

  return (
    <div
      className={cn(
        'group relative w-full transition-colors',
        active ? 'bg-elevated/85' : 'hover:bg-hover/50',
      )}
    >
      {active && (
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-1.5 left-0 w-[2px] rounded-r-full bg-accent" />
      )}

      <button
        type="button"
        onClick={onSelect}
        className="grid w-full grid-cols-[minmax(0,1fr)_44px_minmax(96px,auto)] items-center gap-2 px-2.5 py-2 text-left cursor-pointer"
      >
        <div className="flex min-w-0 items-center gap-2">
          <SymbolIcon symbol={spec.code} size="sm" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[11.5px] font-semibold leading-tight tracking-[-0.01em] text-ink">
                {spec.code}
              </span>
              {openSide && (
                <span
                  className={cn(
                    'shrink-0 rounded-[3px] px-1 py-[1px] font-num text-[8px] font-semibold uppercase tracking-[0.03em] leading-none',
                    openSide === 'LONG' ? 'bg-bull/18 text-bull-bright' : 'bg-bear/18 text-bear-bright',
                  )}
                >
                  {openSide === 'LONG' ? 'LONG' : 'SHORT'}
                </span>
              )}
            </div>
            {expanded && spec.name.trim().toUpperCase() !== spec.code.trim().toUpperCase() && (
              <div className="mt-0.5 truncate text-[9.5px] leading-tight text-ink-muted">
                {spec.name}
              </div>
            )}
          </div>
        </div>

        <svg viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} className="h-[18px] w-[44px] shrink-0 overflow-visible">
          {sparkGeo ? (
            <>
              <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={strokeTone} stopOpacity="0.22" />
                  <stop offset="100%" stopColor={strokeTone} stopOpacity="0" />
                </linearGradient>
              </defs>
              <polygon fill={`url(#${gradId})`} points={sparkGeo.area} />
              <polyline
                fill="none"
                stroke={strokeTone}
                strokeWidth="1.25"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={sparkGeo.line}
              />
              <circle cx={sparkGeo.last.x} cy={sparkGeo.last.y} r="1.45" fill={strokeTone} />
            </>
          ) : (
            <line x1="2" y1="9" x2="42" y2="9" stroke="currentColor" className="text-line" strokeWidth="1" strokeDasharray="2 2" />
          )}
        </svg>

        <div className="flex flex-col items-end whitespace-nowrap">
          <span
            ref={bidRef}
            className="font-num text-[11.5px] font-semibold leading-tight tracking-[-0.01em] text-ink transition-colors duration-200 whitespace-nowrap"
          >
            —
          </span>
          <div className="mt-0.5 flex items-center justify-end gap-1.5 whitespace-nowrap">
            {expanded && (
              <span ref={spreadRef} className="font-num text-[9px] leading-none text-ink-muted/85 whitespace-nowrap" />
            )}
            <span
              ref={pctRef}
              className="rounded-[3px] px-1 py-[1px] font-num text-[9.5px] font-medium leading-none text-ink-muted whitespace-nowrap"
            >
              —
            </span>
          </div>
        </div>
      </button>

      {canRemove && (
        <button
          type="button"
          aria-label={`Remove ${spec.code}`}
          onClick={(e) => { e.stopPropagation(); onRemove(); }}
          className="pointer-events-none absolute right-1.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-[4px] border border-line bg-surface/95 text-ink-muted opacity-0 shadow-sm backdrop-blur-sm transition-opacity hover:border-bear/55 hover:text-bear-bright group-hover:pointer-events-auto group-hover:opacity-100 cursor-pointer"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
});
