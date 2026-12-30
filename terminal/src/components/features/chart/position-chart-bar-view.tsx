import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronUp, Layers, Loader2, ShieldCheck, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { getCurrentReplayBar } from '@/lib/backtest/replay-timeframe-utils';
import { tickBus } from '@/lib/market/tick-bus';
import { summarizePositionSet } from '@/lib/risk/position-group-utils';
import { calculatePositionPnl, formatPrice, formatSignedMoney } from '@/lib/risk/risk-utils';
import { countActiveRuleLegs } from '@/lib/risk/trade-rule-utils';
import { cn } from '@/lib/utils';
import { useIsPaperMode } from '@/stores/paper-trading-state';
import { useReplayStore } from '@/stores/replay-state';
import { useTradeRulesStore } from '@/stores/trade-rules-state';
import { executeClusterClose, executeClusterModifyProtection } from '@/stores/workspace-cluster-actions';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { computeSpawnPrice, usePositionBarStore, validateDraftProtection } from './position-bar-state';
import { PositionLayersPopover } from './position-layers-popover';
import { PositionRulesPopover } from './position-rules-popover';
import type { IChartApi } from 'lightweight-charts';
import type { Position, SymbolSpec } from '@/lib/market/market.types';
import type { LiveBidAsk } from './position-bar-state';

interface PositionChartBarViewProps {
  positions: Position[];
  allSymbolPositions: Position[];
  spec: SymbolSpec;
  chart: IChartApi | null;
}

export function PositionChartBarView({ positions, allSymbolPositions, spec, chart }: PositionChartBarViewProps) {
  const requireConfirmation = useWorkspaceStore((s) => s.riskGuards.requireConfirmation);
  const closingIds = useWorkspaceStore((s) => s.closingPositionIds);
  const replayActive = useReplayStore((s) => s.status === 'active');
  const paperMode = useIsPaperMode();
  const replayCursor = useReplayStore((s) => s.cursorIndex);
  const replaySourceBars = useReplayStore((s) => s.sourceBars);
  const replayFormingBar = useReplayStore((s) => s.formingBar);
  const replaySpread = useReplayStore((s) => s.config.spreadPips);

  const bar = usePositionBarStore();
  const singlePos = positions.length === 1 ? positions[0] : null;
  const armedRule = useTradeRulesStore((s) => (singlePos ? s.rulesByTicket[singlePos.id] : undefined));
  const [confirmClose, setConfirmClose] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [quote, setQuote] = useState<LiveBidAsk | null>(() => {
    const q = tickBus.getLatest(positions[0]?.symbol ?? spec.code);
    return q ? { bid: q.bid, ask: q.ask } : null;
  });

  const symbol = positions[0]?.symbol ?? spec.code;
  const keySig = positions.map((p) => p.id).join(',');

  useEffect(() => {
    setConfirmClose(false);
    setRulesOpen(false);
    if (replayActive) {
      const b = getCurrentReplayBar(replaySourceBars, replayCursor, replayFormingBar);
      if (b) { const half = (replaySpread * spec.pipSize) / 2; setQuote({ bid: b.close - half, ask: b.close + half }); }
      return;
    }
    let rafId: number | null = null;
    const unsub = tickBus.subscribe(symbol, (q) => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => { rafId = null; setQuote({ bid: q.bid, ask: q.ask }); });
    });
    return () => { unsub(); if (rafId !== null) window.cancelAnimationFrame(rafId); };
  }, [keySig, symbol, replayActive, replayCursor, replaySourceBars, replayFormingBar, replaySpread, spec.pipSize]);

  useEffect(() => {
    if (!confirmClose) return;
    const id = window.setTimeout(() => setConfirmClose(false), 3500);
    return () => window.clearTimeout(id);
  }, [confirmClose]);

  const eps = Math.pow(10, -(spec.precision + 1));
  const summary = summarizePositionSet(positions, eps);
  if (!summary) return null;

  const isCluster = summary.count > 1;
  const ids = positions.map((p) => p.id);
  const closing = ids.some((id) => closingIds.includes(id));
  const effSl = bar.draftSl !== null ? bar.draftSl : summary.sharedSl;
  const effTp = bar.draftTp !== null ? bar.draftTp : summary.sharedTp;
  const slDirty = bar.draftSl !== null
    && (bar.draftSl > 0 ? Math.abs(bar.draftSl - summary.sharedSl) > eps || summary.slCount < summary.count : summary.slCount > 0);
  const tpDirty = bar.draftTp !== null
    && (bar.draftTp > 0 ? Math.abs(bar.draftTp - summary.sharedTp) > eps || summary.tpCount < summary.count : summary.tpCount > 0);
  const dirty = slDirty || tpDirty;

  const synth = { side: summary.side, entry: summary.avgEntry, lots: summary.totalLots };
  const mark = quote ? (summary.side === 'LONG' ? quote.bid : quote.ask) : summary.avgEntry;
  const livePnl = calculatePositionPnl(synth, mark, spec);
  const inProfit = summary.side === 'LONG' ? mark > summary.avgEntry + spec.pipSize : mark < summary.avgEntry - spec.pipSize;
  const validationErr = dirty ? validateDraftProtection(synth, slDirty ? effSl : 0, tpDirty ? effTp : 0, quote) : null;
  const sideWord = summary.side === 'LONG' ? 'BUY' : 'SELL';
  const modePrefix = replayActive ? 'SIM ' : paperMode ? 'PAPER ' : '';
  const canPartial = !isCluster && summary.totalLots >= 0.02;
  const showLiveRulesBtn = Boolean(singlePos && !paperMode && !replayActive);
  const armedLegs = countActiveRuleLegs(armedRule);

  const toggleLine = (field: 'sl' | 'tp') => {
    const activeVal = field === 'sl' ? effSl : effTp;
    if (activeVal > 0) { bar.setDraftField(field, 0); return; }
    let range = null;
    try { range = chart?.priceScale('right').getVisibleRange() ?? null; } catch { /* disposed */ }
    bar.setDraftField(field, computeSpawnPrice(synth, field, range, quote, spec));
  };

  const handleApply = async () => {
    if (!dirty || validationErr || bar.saving) return;
    bar.setSaving(true); bar.setError(null);
    const res = await executeClusterModifyProtection(ids, { sl: slDirty ? effSl : undefined, tp: tpDirty ? effTp : undefined });
    bar.setSaving(false);
    if (res.failed > 0) bar.setError(res.firstError ?? `Failed on ${res.failed}/${res.attempted} layers`);
    else bar.resetDraft();
  };

  const handleClose = async (fraction = 1) => {
    if (closing || bar.saving) return;
    if (fraction >= 1 && (requireConfirmation || isCluster) && !confirmClose) { setConfirmClose(true); return; }
    setConfirmClose(false); bar.setSaving(true);
    const res = await executeClusterClose(ids, { fraction });
    bar.setSaving(false);
    if (res.failed > 0) bar.setError(res.firstError ?? `Failed to close ${res.failed} layer(s)`);
    else if (fraction >= 1) bar.clear();
  };

  const sameSideAll = allSymbolPositions.filter((p) => p.side === summary.side);
  const popoverPositions = isCluster ? positions : sameSideAll;
  const popoverSummary = isCluster ? summary : (summarizePositionSet(sameSideAll, eps) ?? summary);
  const statusLine = bar.error ?? validationErr ?? (
    dirty ? (isCluster ? `Drag unified SL / TP line for all ${summary.count} layers, then press → to apply` : 'Drag SL / TP line on chart, then press → to apply') : null
  );
  const closeLabel = closing ? 'CLOSING…'
    : confirmClose ? (isCluster ? `CONFIRM CLOSE ${summary.count} (${summary.totalLots.toFixed(2)})` : `CONFIRM CLOSE ${summary.totalLots.toFixed(2)}`)
    : isCluster ? `${modePrefix}CLOSE ${summary.count} ${sideWord} (${summary.totalLots.toFixed(2)})`
    : `${modePrefix}CLOSE ${sideWord} ${summary.totalLots.toFixed(2)}`;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.98 }}
      transition={{ duration: 0.14 }} onPointerDown={(e) => e.stopPropagation()}
      className="pointer-events-auto absolute bottom-14 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-1.5 select-none"
    >
      <AnimatePresence>
        {rulesOpen && singlePos && showLiveRulesBtn && (
          <PositionRulesPopover position={singlePos} spec={spec} quote={quote} onClose={() => setRulesOpen(false)} />
        )}
        {!rulesOpen && bar.layersPopoverOpen && popoverPositions.length >= 2 && (
          <PositionLayersPopover
            positions={popoverPositions} avgEntry={popoverSummary.avgEntry} totalLots={popoverSummary.totalLots}
            spec={spec} replayQuote={replayActive ? quote : null} busy={closing || bar.saving}
            onClosePopover={() => bar.setLayersPopoverOpen(false)}
          />
        )}
      </AnimatePresence>

      {statusLine && (
        <div className={cn('rounded-[4px] border bg-elevated/95 px-2.5 py-0.5 font-num text-[10px] shadow-lg whitespace-nowrap', bar.error || validationErr ? 'border-bear/70 text-bear-bright' : 'border-line-focus text-ink-secondary')}>
          {statusLine}
        </div>
      )}

      <div className="flex items-center gap-1.5 rounded-full border border-line bg-elevated/96 px-2.5 py-1.5 shadow-[0_14px_38px_rgba(0,0,0,0.9)] backdrop-blur-md">
        {!isCluster && bar.parentClusterIds && bar.parentClusterIds.length > 1 && (
          <button type="button" onClick={bar.returnToCluster} className="inline-flex h-[28px] items-center gap-1 rounded-full border border-line bg-surface-deep px-2 font-num text-[10px] font-medium text-ink-secondary hover:border-line-focus hover:text-ink cursor-pointer">
            <ArrowLeft className="h-3 w-3" /><span>Stack ({bar.parentClusterIds.length})</span>
          </button>
        )}

        <button
          type="button" disabled={closing || bar.saving} onClick={() => void handleClose(1)}
          className={cn(
            'inline-flex h-[32px] items-center gap-1.5 rounded-full border px-3.5 font-num text-[11px] font-semibold tracking-[0.03em] transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer',
            confirmClose ? 'border-bear bg-bear text-white' : 'border-[#c9973b]/70 bg-[#c9973b]/12 text-[#f0c56d] hover:bg-[#c9973b]/22',
          )}
        >
          <span>{closeLabel}</span>
          <span className={cn('text-[10.5px]', confirmClose ? 'text-white/90' : livePnl >= 0 ? 'text-bull-bright' : 'text-bear-bright')}>{formatSignedMoney(livePnl)}</span>
        </button>

        {canPartial && (
          <div className="flex items-center gap-1">
            {([0.25, 0.5] as const).map((frac) => (
              <button
                key={frac} type="button" disabled={closing || bar.saving}
                title={`Close ${Math.round(frac * 100)}% of this position`}
                onClick={() => void handleClose(frac)}
                className="h-[28px] rounded-full border border-line bg-surface-deep px-2 font-num text-[10px] font-medium text-ink-secondary transition-colors hover:border-line-focus hover:text-ink disabled:opacity-40 cursor-pointer"
              >
                {Math.round(frac * 100)}%
              </button>
            ))}
          </div>
        )}

        <span className="hidden md:inline font-num text-[10px] text-ink-muted whitespace-nowrap">
          {isCluster ? 'AVG ' : '@ '}{formatPrice(summary.avgEntry, spec.precision)}
        </span>

        {inProfit && (
          <button type="button" onClick={() => bar.setDraftField('sl', Number(summary.avgEntry.toFixed(spec.precision)))} className="h-[28px] rounded-full border border-line bg-elevated px-2 font-num text-[10px] font-medium text-ink-secondary hover:border-line-focus hover:text-ink cursor-pointer">
            {isCluster ? 'AVG BE' : 'BE'}
          </button>
        )}

        {showLiveRulesBtn && (
          <button
            type="button"
            title="Trader-armed Auto-BE & Partial TP1/TP2 rules on MT5 EA"
            onClick={() => { bar.setLayersPopoverOpen(false); setRulesOpen((v) => !v); }}
            className={cn(
              'inline-flex h-[28px] items-center gap-1 rounded-full border px-2 font-num text-[10px] font-medium transition-colors cursor-pointer',
              rulesOpen || armedLegs > 0 ? 'border-[#e2c48c]/70 bg-[#e2c48c]/15 text-[#e2c48c]' : 'border-line bg-surface-deep text-ink-secondary hover:border-line-focus hover:text-ink',
            )}
          >
            <ShieldCheck className="h-3 w-3" />
            <span>{armedLegs > 0 ? `Auto · ${armedLegs}` : 'Auto'}</span>
          </button>
        )}

        <span className="h-4 w-px bg-line" />

        <button type="button" onClick={() => toggleLine('sl')} className={cn('flex h-[32px] w-[32px] items-center justify-center rounded-full border font-num text-[10.5px] font-semibold transition-colors cursor-pointer', effSl > 0 ? 'border-bear bg-bear/22 text-bear-bright' : summary.slCount > 0 ? 'border-bear/65 border-dashed bg-bear/10 text-bear-bright' : 'border-bear/45 bg-transparent text-bear-bright/75 hover:border-bear hover:bg-bear/12')}>SL</button>
        <button type="button" onClick={() => toggleLine('tp')} className={cn('flex h-[32px] w-[32px] items-center justify-center rounded-full border font-num text-[10.5px] font-semibold transition-colors cursor-pointer', effTp > 0 ? 'border-bull bg-bull/22 text-bull-bright' : summary.tpCount > 0 ? 'border-bull/65 border-dashed bg-bull/10 text-bull-bright' : 'border-bull/45 bg-transparent text-bull-bright/75 hover:border-bull hover:bg-bull/12')}>TP</button>

        <button type="button" aria-label="Apply SL/TP changes" disabled={!dirty || Boolean(validationErr) || bar.saving} onClick={() => void handleApply()} className={cn('flex h-[32px] w-[32px] items-center justify-center rounded-full transition-colors', dirty && !validationErr ? 'bg-buy text-white hover:bg-buy-hover cursor-pointer' : 'bg-elevated text-ink-muted opacity-40 cursor-default')}>
          {bar.saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
        </button>

        {popoverPositions.length >= 2 && (
          <button type="button" onClick={() => { setRulesOpen(false); bar.setLayersPopoverOpen(!bar.layersPopoverOpen); }} className={cn('inline-flex h-[28px] items-center gap-1 rounded-full border px-2 font-num text-[10px] font-medium transition-colors cursor-pointer', bar.layersPopoverOpen ? 'border-line-focus bg-hover text-ink' : 'border-line bg-surface-deep text-ink-secondary hover:border-line-focus hover:text-ink')}>
            <Layers className="h-3 w-3" /><span>{popoverPositions.length}</span>
            <ChevronUp className={cn('h-3 w-3 transition-transform', bar.layersPopoverOpen && 'rotate-180')} />
          </button>
        )}

        <button type="button" aria-label="Close position toolbar" onClick={bar.clear} className="flex h-[28px] w-[28px] items-center justify-center rounded-full text-ink-muted hover:bg-hover hover:text-ink cursor-pointer">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </motion.div>
  );
}
