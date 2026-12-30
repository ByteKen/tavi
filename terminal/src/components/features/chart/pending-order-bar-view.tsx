import { useEffect, useState } from 'react';
import { ArrowRight, Loader2, X } from 'lucide-react';
import { motion } from 'motion/react';
import { getCurrentReplayBar } from '@/lib/backtest/replay-timeframe-utils';
import { tickBus } from '@/lib/market/tick-bus';
import { formatPrice } from '@/lib/risk/risk-utils';
import { cn } from '@/lib/utils';
import { useIsPaperMode } from '@/stores/paper-trading-state';
import { executeCancelPendingOrder, executeModifyPendingOrder } from '@/stores/pending-order-actions';
import { useReplayStore } from '@/stores/replay-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import {
  computePendingOrderRr,
  computePendingSpawnPrice,
  usePendingOrderBarStore,
  validatePendingOrderDraft,
} from './pending-order-bar-state';
import type { IChartApi } from 'lightweight-charts';
import type { PendingOrder, SymbolSpec } from '@/lib/market/market.types';
import type { LiveBidAsk } from './position-bar-state';

interface PendingOrderBarViewProps {
  order: PendingOrder;
  spec: SymbolSpec;
  chart: IChartApi | null;
}

/**
 * Reuses Tavi's bottom-center floating capsule toolbar for selected pending Limit/Stop orders:
 * one-click Cancel, live draggable trigger price, SL/TP toggles, R:R badge, and → Apply.
 */
export function PendingOrderBarView({ order, spec, chart }: PendingOrderBarViewProps) {
  const requireConfirmation = useWorkspaceStore((s) => s.riskGuards.requireConfirmation);
  const replayActive = useReplayStore((s) => s.status === 'active');
  const paperMode = useIsPaperMode();
  const replayCursor = useReplayStore((s) => s.cursorIndex);
  const replaySourceBars = useReplayStore((s) => s.sourceBars);
  const replayFormingBar = useReplayStore((s) => s.formingBar);
  const replaySpread = useReplayStore((s) => s.config.spreadPips);

  const bar = usePendingOrderBarStore();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [quote, setQuote] = useState<LiveBidAsk | null>(() => {
    const q = tickBus.getLatest(order.symbol);
    return q ? { bid: q.bid, ask: q.ask } : null;
  });

  useEffect(() => {
    setConfirmCancel(false);
    if (replayActive) {
      const b = getCurrentReplayBar(replaySourceBars, replayCursor, replayFormingBar);
      if (b) {
        const half = (replaySpread * spec.pipSize) / 2;
        setQuote({ bid: b.close - half, ask: b.close + half });
      }
      return;
    }
    let rafId: number | null = null;
    const unsub = tickBus.subscribe(order.symbol, (q) => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => { rafId = null; setQuote({ bid: q.bid, ask: q.ask }); });
    });
    return () => { unsub(); if (rafId !== null) window.cancelAnimationFrame(rafId); };
  }, [order.id, order.symbol, replayActive, replayCursor, replaySourceBars, replayFormingBar, replaySpread, spec.pipSize]);

  useEffect(() => {
    if (!confirmCancel) return;
    const id = window.setTimeout(() => setConfirmCancel(false), 3500);
    return () => window.clearTimeout(id);
  }, [confirmCancel]);

  const eps = Math.pow(10, -(spec.precision + 1));
  const effPrice = bar.draftPrice !== null ? bar.draftPrice : order.price;
  const effSl = bar.draftSl !== null ? bar.draftSl : order.sl;
  const effTp = bar.draftTp !== null ? bar.draftTp : order.tp;
  const priceDirty = bar.draftPrice !== null && Math.abs(effPrice - order.price) > eps;
  const slDirty = bar.draftSl !== null && Math.abs(effSl - order.sl) > eps;
  const tpDirty = bar.draftTp !== null && Math.abs(effTp - order.tp) > eps;
  const dirty = priceDirty || slDirty || tpDirty;

  const validationErr = dirty ? validatePendingOrderDraft(order, effPrice, effSl, effTp, quote) : null;
  const rr = computePendingOrderRr(order.side, effPrice, effSl, effTp);
  const sideWord = order.side === 'LONG' ? 'BUY' : 'SELL';
  const modePrefix = replayActive ? 'SIM ' : paperMode ? 'PAPER ' : '';

  const toggleLine = (field: 'sl' | 'tp') => {
    const activeVal = field === 'sl' ? effSl : effTp;
    if (activeVal > 0) { bar.setDraftField(field, 0); return; }
    let range = null;
    try { range = chart?.priceScale('right').getVisibleRange() ?? null; } catch { /* disposed */ }
    bar.setDraftField(field, computePendingSpawnPrice(order, effPrice, field, range, spec));
  };

  const handleApply = async () => {
    if (!dirty || validationErr || bar.saving) return;
    bar.setSaving(true);
    bar.setError(null);
    const res = await executeModifyPendingOrder(order.id, { price: effPrice, sl: effSl, tp: effTp });
    bar.setSaving(false);
    if (!res.ok) bar.setError(res.error ?? 'Failed to modify pending order');
    else bar.resetDraft();
  };

  const handleCancel = () => {
    if (bar.saving) return;
    if (requireConfirmation && !confirmCancel) { setConfirmCancel(true); return; }
    setConfirmCancel(false);
    bar.clear();
    executeCancelPendingOrder(order.id);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (dirty) bar.resetDraft();
        else bar.clear();
      } else if (e.key === 'Enter' && dirty && !validationErr && !bar.saving) {
        e.preventDefault();
        void handleApply();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dirty, validationErr, bar.saving, effPrice, effSl, effTp, order.id]);

  const statusLine = bar.error ?? validationErr ?? (
    dirty ? 'Drag Entry / SL / TP line on chart, then press → to apply' : null
  );
  const cancelLabel = confirmCancel
    ? `CONFIRM CANCEL ${order.lots.toFixed(2)}`
    : `${modePrefix}CANCEL ${sideWord} ${order.orderType} ${order.lots.toFixed(2)}`;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.98 }}
      transition={{ duration: 0.14 }} onPointerDown={(e) => e.stopPropagation()}
      className="pointer-events-auto absolute bottom-14 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-1.5 select-none"
    >
      {statusLine && (
        <div className={cn(
          'rounded-[4px] border bg-elevated/95 px-2.5 py-0.5 font-num text-[10px] shadow-lg whitespace-nowrap',
          bar.error || validationErr ? 'border-bear/70 text-bear-bright' : 'border-line-focus text-ink-secondary',
        )}>
          {statusLine}
        </div>
      )}

      <div className="flex items-center gap-1.5 rounded-full border border-line bg-elevated/96 px-2.5 py-1.5 shadow-[0_14px_38px_rgba(0,0,0,0.9)] backdrop-blur-md">
        <button
          type="button" disabled={bar.saving} onClick={handleCancel}
          className={cn(
            'inline-flex h-[32px] items-center gap-1.5 rounded-full border px-3.5 font-num text-[11px] font-semibold tracking-[0.03em] transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer',
            confirmCancel
              ? 'border-bear bg-bear text-white'
              : 'border-[#c9973b]/70 bg-[#c9973b]/12 text-[#f0c56d] hover:bg-[#c9973b]/22',
          )}
        >
          <span>{cancelLabel}</span>
        </button>

        <span className={cn(
          'font-num text-[10.5px] whitespace-nowrap px-1',
          priceDirty ? 'font-semibold text-[#f0c56d]' : 'text-ink-muted',
        )}>
          @ {formatPrice(effPrice, spec.precision)}
        </span>

        {rr !== null && (
          <span className="hidden sm:inline rounded-full border border-line bg-surface-deep px-2 py-0.5 font-num text-[9.5px] font-medium text-ink-secondary whitespace-nowrap">
            1:{rr.toFixed(1)}R
          </span>
        )}

        <span className="h-4 w-px bg-line" />

        <button
          type="button" title={effSl > 0 ? 'Remove SL from order' : 'Add draggable SL line'}
          onClick={() => toggleLine('sl')}
          className={cn(
            'flex h-[32px] w-[32px] items-center justify-center rounded-full border font-num text-[10.5px] font-semibold transition-colors cursor-pointer',
            effSl > 0
              ? 'border-bear bg-bear/22 text-bear-bright'
              : 'border-bear/45 bg-transparent text-bear-bright/75 hover:border-bear hover:bg-bear/12',
          )}
        >
          SL
        </button>
        <button
          type="button" title={effTp > 0 ? 'Remove TP from order' : 'Add draggable TP line'}
          onClick={() => toggleLine('tp')}
          className={cn(
            'flex h-[32px] w-[32px] items-center justify-center rounded-full border font-num text-[10.5px] font-semibold transition-colors cursor-pointer',
            effTp > 0
              ? 'border-bull bg-bull/22 text-bull-bright'
              : 'border-bull/45 bg-transparent text-bull-bright/75 hover:border-bull hover:bg-bull/12',
          )}
        >
          TP
        </button>

        <button
          type="button" aria-label="Apply pending order changes"
          disabled={!dirty || Boolean(validationErr) || bar.saving}
          onClick={() => void handleApply()}
          className={cn(
            'flex h-[32px] w-[32px] items-center justify-center rounded-full transition-colors',
            dirty && !validationErr ? 'bg-buy text-white hover:bg-buy-hover cursor-pointer' : 'bg-elevated text-ink-muted opacity-40 cursor-default',
          )}
        >
          {bar.saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
        </button>

        <button
          type="button" aria-label="Close pending order toolbar" onClick={bar.clear}
          className="flex h-[28px] w-[28px] items-center justify-center rounded-full text-ink-muted hover:bg-hover hover:text-ink cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </motion.div>
  );
}
