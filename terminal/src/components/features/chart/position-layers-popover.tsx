import { useEffect, useRef } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import { motion } from 'motion/react';
import { POSITION_DISPLAY_MODES } from '@/lib/drawings/position-cluster-utils';
import { tickBus } from '@/lib/market/tick-bus';
import { calculatePositionPnl, formatPrice, formatSignedMoney } from '@/lib/risk/risk-utils';
import { cn } from '@/lib/utils';
import { useUiPrefsStore } from '@/stores/ui-prefs-state';
import { toast } from '@/stores/toast-state';
import { executeClusterClose } from '@/stores/workspace-cluster-actions';
import { usePositionBarStore } from './position-bar-state';
import type { Position, SymbolSpec } from '@/lib/market/market.types';
import type { LiveBidAsk } from './position-bar-state';

interface PositionLayersPopoverProps {
  positions: readonly Position[];
  avgEntry: number;
  totalLots: number;
  spec: SymbolSpec;
  replayQuote: LiveBidAsk | null;
  busy: boolean;
  onClosePopover: () => void;
}

export function PositionLayersPopover({
  positions,
  avgEntry,
  totalLots,
  spec,
  replayQuote,
  busy,
  onClosePopover,
}: PositionLayersPopoverProps) {
  const displayMode = useUiPrefsStore((s) => s.prefs.positionDisplayMode);
  const updatePrefs = useUiPrefsStore((s) => s.updatePrefs);
  const drillIntoPosition = usePositionBarStore((s) => s.drillIntoPosition);
  const setHovered = usePositionBarStore((s) => s.setHovered);

  const pnlRefs = useRef<Map<string, HTMLSpanElement>>(new Map());
  const netRef = useRef<HTMLSpanElement>(null);
  const winCountRef = useRef<HTMLSpanElement>(null);
  const lossCountRef = useRef<HTMLSpanElement>(null);

  const symbol = positions[0]?.symbol ?? spec.code;
  const side = positions[0]?.side ?? 'LONG';
  const ids = positions.map((p) => p.id);

  // Single rAF-coalesced live PnL painter for every row inside the popover.
  useEffect(() => {
    let rafId: number | null = null;
    const paint = () => {
      rafId = null;
      const q = replayQuote ?? tickBus.getLatest(symbol);
      let net = 0;
      let wins = 0;
      let losses = 0;
      for (const pos of positions) {
        const mark = q && q.bid > 0 && q.ask > 0 ? (pos.side === 'LONG' ? q.bid : q.ask) : pos.entry;
        const pnl = calculatePositionPnl(pos, mark, spec);
        net += pnl;
        if (pnl > 0.005) wins++;
        else if (pnl < -0.005) losses++;
        const el = pnlRefs.current.get(pos.id);
        if (el) {
          el.textContent = formatSignedMoney(pnl);
          el.style.color = pnl >= 0 ? 'var(--candle-bull-bright)' : 'var(--candle-bear-bright)';
        }
      }
      if (netRef.current) {
        netRef.current.textContent = formatSignedMoney(net);
        netRef.current.style.color = net >= 0 ? 'var(--candle-bull-bright)' : 'var(--candle-bear-bright)';
      }
      if (winCountRef.current) winCountRef.current.textContent = String(wins);
      if (lossCountRef.current) lossCountRef.current.textContent = String(losses);
    };

    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(paint);
    };

    paint();
    if (replayQuote) return;
    const unsub = tickBus.subscribe(symbol, schedule);
    return () => {
      unsub();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [positions, symbol, spec, replayQuote]);

  useEffect(() => () => setHovered(null), [setHovered]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 6, scale: 0.98 }}
      transition={{ duration: 0.12 }}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className="w-[390px] max-w-[calc(100vw-28px)] overflow-hidden rounded-[10px] border border-line-focus bg-elevated/98 shadow-[0_18px_48px_rgba(0,0,0,0.94)] backdrop-blur-md select-none"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
        <div className="flex min-w-0 items-center gap-2 font-num text-[10.5px]">
          <span className={cn('font-semibold', side === 'LONG' ? 'text-bull-bright' : 'text-bear-bright')}>
            {side === 'LONG' ? 'BUY' : 'SELL'} ×{positions.length}
          </span>
          <span className="text-ink-secondary">{totalLots.toFixed(2)}</span>
          <span className="text-ink-muted">AVG {formatPrice(avgEntry, spec.precision)}</span>
          <span ref={netRef} className="font-semibold text-ink">+$0.00</span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <div className="inline-flex items-center rounded-[5px] border border-line bg-surface-deep p-0.5">
            {POSITION_DISPLAY_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => { updatePrefs({ positionDisplayMode: m.id }); toast.info(`Trade pills · ${m.label}`, undefined, { dedupeKey: 'pill-mode' }); }}
                className={cn(
                  'rounded-[3px] px-1.5 py-0.5 font-sans text-[9.5px] font-medium transition-colors cursor-pointer',
                  displayMode === m.id ? 'bg-elevated text-ink shadow-sm' : 'text-ink-muted hover:text-ink-secondary',
                )}
              >
                {m.shortLabel}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-label="Close layers popover"
            onClick={onClosePopover}
            className="flex h-5 w-5 items-center justify-center rounded-[4px] text-ink-muted hover:bg-hover hover:text-ink cursor-pointer"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-1.5 border-b border-line-muted/80 bg-surface-deep/50 px-3 py-1.5 font-num text-[10px]">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void executeClusterClose(ids, { filter: 'profit' })}
            className="inline-flex h-[22px] items-center gap-1 rounded-[4px] border border-bull/35 bg-bull/10 px-2 font-sans text-[10px] font-medium text-bull-bright hover:bg-bull/20 disabled:opacity-40 cursor-pointer"
          >
            <span>Close +Win</span>
            <span ref={winCountRef} className="font-num text-[9.5px] opacity-85">0</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void executeClusterClose(ids, { filter: 'loss' })}
            className="inline-flex h-[22px] items-center gap-1 rounded-[4px] border border-bear/35 bg-bear/10 px-2 font-sans text-[10px] font-medium text-bear-bright hover:bg-bear/20 disabled:opacity-40 cursor-pointer"
          >
            <span>Close -Loss</span>
            <span ref={lossCountRef} className="font-num text-[9.5px] opacity-85">0</span>
          </button>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void executeClusterClose(ids, { fraction: 0.5 })}
          className="h-[22px] rounded-[4px] border border-line bg-elevated px-2 font-num text-[10px] font-medium text-ink-secondary hover:border-line-focus hover:text-ink disabled:opacity-40 cursor-pointer"
        >
          50% All
        </button>
      </div>

      <div className="max-h-[224px] divide-y divide-line-muted/50 overflow-y-auto">
        {positions.map((pos, idx) => (
          <div
            key={pos.id}
            onMouseEnter={() => setHovered(pos.id)}
            onMouseLeave={() => setHovered(null)}
            className="flex items-center justify-between gap-2 px-3 py-1.5 font-num text-[10.5px] transition-colors hover:bg-hover/55"
          >
            <button
              type="button"
              onClick={() => drillIntoPosition(pos.id)}
              className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
            >
              <span className="w-6 shrink-0 text-[9.5px] text-ink-muted">#{idx + 1}</span>
              <span className="w-9 shrink-0 text-ink">{pos.lots.toFixed(2)}</span>
              <span className="text-ink-secondary">@ {formatPrice(pos.entry, spec.precision)}</span>
              {(pos.sl > 0 || pos.tp > 0) && (
                <span className="flex items-center gap-1 text-[9px]">
                  {pos.sl > 0 && <span className="rounded-[2px] bg-bear/15 px-1 text-bear-bright">SL</span>}
                  {pos.tp > 0 && <span className="rounded-[2px] bg-bull/15 px-1 text-bull-bright">TP</span>}
                </span>
              )}
            </button>

            <div className="flex shrink-0 items-center gap-1.5">
              <span
                ref={(el) => {
                  if (el) pnlRefs.current.set(pos.id, el);
                  else pnlRefs.current.delete(pos.id);
                }}
                className="min-w-[62px] text-right font-semibold text-ink"
              >
                +$0.00
              </span>
              <button
                type="button"
                aria-label={`Inspect layer #${idx + 1}`}
                onClick={() => drillIntoPosition(pos.id)}
                className="flex h-[20px] w-[20px] items-center justify-center rounded-[3px] border border-line bg-surface text-ink-muted hover:border-line-focus hover:text-ink cursor-pointer"
              >
                <SlidersHorizontal className="h-2.5 w-2.5" />
              </button>
              <button
                type="button"
                disabled={busy}
                aria-label={`Close layer #${idx + 1}`}
                onClick={() => void executeClusterClose([pos.id], { fraction: 1 })}
                className="flex h-[20px] w-[20px] items-center justify-center rounded-[3px] border border-line bg-surface text-ink-muted hover:border-bear/60 hover:text-bear-bright disabled:opacity-40 cursor-pointer"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </motion.div>
  );
}
