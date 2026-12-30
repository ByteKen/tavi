import { useEffect, useState } from 'react';
import { Check, Tag, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { SymbolIcon } from '@/components/shared/symbol-icon';
import {
  CLEAN_EXECUTION_TAG,
  MISTAKE_TAG_PRESETS,
  toggleExecutionTag,
} from '@/lib/history/journal-edge-utils';
import { JOURNAL_TAG_PRESETS } from '@/lib/history/journal-export-utils';
import { formatRMultiple, formatSignedMoney } from '@/lib/risk/risk-utils';
import { cn } from '@/lib/utils';
import { useQuickTagStore } from '@/stores/quick-tag-state';
import { toast } from '@/stores/toast-state';
import { useUiPrefsStore } from '@/stores/ui-prefs-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { QuickTagSnapshotBar } from './quick-tag-snapshot-bar';

const CARD_SPRING = { type: 'spring' as const, stiffness: 520, damping: 36, mass: 0.68 };
const AUTO_DISMISS_MS = 28_000;

/** Non-intrusive bottom-left 1-click Setup & Mistake quick-tagger after live MT5 deal closes. */
export function PostTradeQuickTagCard() {
  const queue = useQuickTagStore((s) => s.queue);
  const dismissCurrent = useQuickTagStore((s) => s.dismissCurrent);
  const saveCurrent = useQuickTagStore((s) => s.saveCurrent);
  const setCurrentScreenshot = useQuickTagStore((s) => s.setCurrentScreenshot);
  const captureTradePlotForCurrent = useQuickTagStore((s) => s.captureTradePlotForCurrent);
  const clearAll = useQuickTagStore((s) => s.clearAll);
  const reduced = Boolean(useReducedMotion());

  const current = queue[0] ?? null;
  const [setupTag, setSetupTag] = useState<string>(JOURNAL_TAG_PRESETS[0]);
  const [mistakeTags, setMistakeTags] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [paused, setPaused] = useState(false);
  const [capturing, setCapturing] = useState(false);

  useEffect(() => {
    if (!current) return;
    const existing = useWorkspaceStore.getState().journal.find((j) => j.tradeId === current.trade.id);
    setSetupTag(existing?.setupTag ?? existing?.tag ?? JOURNAL_TAG_PRESETS[0]);
    setMistakeTags(existing?.mistakeTags ?? []);
    setNote(existing?.note ?? '');
    setPaused(false);
    setCapturing(false);
  }, [current?.id]);

  useEffect(() => {
    if (!current || current.manual || paused || capturing) return;
    const id = window.setTimeout(() => dismissCurrent(), AUTO_DISMISS_MS);
    return () => window.clearTimeout(id);
  }, [current?.id, current?.manual, paused, capturing, dismissCurrent]);

  const handleSave = () => {
    if (!current) return;
    saveCurrent({ setupTag, mistakeTags, note, screenshotDataUrl: current.screenshotDataUrl ?? null });
  };

  const handleCapturePlot = async () => {
    if (capturing) return;
    setCapturing(true);
    try { await captureTradePlotForCurrent(); }
    finally { setCapturing(false); }
  };

  const handleMuteAutoPrompts = () => {
    useUiPrefsStore.getState().updatePrefs({ postTradeQuickTag: false });
    clearAll();
    toast.info('Post-trade quick-tag muted', 'Re-enable anytime in Settings → Workspace');
  };

  return (
    <div className="pointer-events-none fixed bottom-4 left-[56px] z-[88] w-[352px] max-w-[calc(100vw-72px)]">
      <AnimatePresence mode="wait">
        {current && (
          <motion.section
            key={current.id}
            role="dialog"
            aria-label="Quick-tag closed trade"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98, transition: { duration: 0.14 } }}
            transition={reduced ? { duration: 0.1 } : CARD_SPRING}
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            onFocusCapture={() => setPaused(true)}
            onBlurCapture={() => setPaused(false)}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); dismissCurrent(); } }}
            className="pointer-events-auto overflow-hidden rounded-[7px] border border-line bg-elevated text-ink shadow-[0_10px_28px_rgba(0,0,0,0.45)]"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-line-muted bg-surface-deep px-3 py-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <SymbolIcon symbol={current.trade.symbol} size="xs" />
                <span className="truncate font-sans text-[11.5px] font-semibold text-ink">{current.trade.symbol}</span>
                <span className={cn('rounded-[2px] px-1 py-0.2 font-num text-[8.5px] font-semibold', current.trade.side === 'LONG' ? 'bg-bull/18 text-bull-bright' : 'bg-bear/18 text-bear-bright')}>
                  {current.trade.side}
                </span>
                {current.layerCount > 1 && (
                  <span className="rounded-[2px] border border-line bg-elevated px-1 font-num text-[8.5px] text-ink-secondary">×{current.layerCount}</span>
                )}
                <span className="font-num text-[9.5px] text-ink-muted">{current.totalLots.toFixed(2)}</span>
              </div>

              <div className="flex shrink-0 items-center gap-1.5 font-num">
                <span className={cn('text-[11.5px] font-semibold', current.totalPnl > 0.004 ? 'text-bull-bright' : current.totalPnl < -0.004 ? 'text-bear-bright' : 'text-ink-secondary')}>
                  {formatSignedMoney(current.totalPnl)}
                </span>
                {current.avgR !== 0 && <span className="text-[9.5px] text-ink-muted">({formatRMultiple(current.avgR)})</span>}
                {queue.length > 1 && <span className="rounded-[2px] bg-hover px-1 text-[8.5px] text-ink-muted">1/{queue.length}</span>}
                <button
                  type="button" aria-label="Dismiss quick tag" onClick={dismissCurrent}
                  className="ml-0.5 flex h-5 w-5 items-center justify-center rounded-[4px] text-ink-muted transition-colors hover:bg-hover hover:text-ink cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            </div>

            {/* Body: Setup + Execution Chips + Trade Plot Thumbnail */}
            <div className="space-y-2.5 px-3 py-2.5">
              <div>
                <div className="mb-1 flex items-center gap-1 text-[9px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
                  <Tag className="h-2.5 w-2.5" /> Setup
                </div>
                <div className="flex flex-wrap gap-1">
                  {JOURNAL_TAG_PRESETS.map((tag) => (
                    <button
                      key={tag} type="button" onClick={() => setSetupTag(tag)}
                      className={cn(
                        'rounded-[4px] border px-2 py-0.5 text-[10px] font-medium transition-colors cursor-pointer',
                        setupTag === tag
                          ? 'border-white/75 bg-white font-semibold text-black'
                          : 'border-line bg-surface-deep text-ink-secondary hover:border-line-focus hover:text-ink',
                      )}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1 text-[9px] font-semibold uppercase tracking-[0.08em] text-ink-muted">Execution / Mistakes</div>
                <div className="flex flex-wrap gap-1">
                  {MISTAKE_TAG_PRESETS.map((tag) => {
                    const active = mistakeTags.includes(tag);
                    const isClean = tag === CLEAN_EXECUTION_TAG;
                    return (
                      <button
                        key={tag} type="button"
                        onClick={() => setMistakeTags((cur) => toggleExecutionTag(cur, tag))}
                        className={cn(
                          'rounded-[4px] border px-2 py-0.5 text-[10px] font-medium transition-colors cursor-pointer',
                          active
                            ? isClean
                              ? 'border-bull/65 bg-bull/18 font-semibold text-bull-bright'
                              : 'border-[#e2c48c]/65 bg-[#e2c48c]/14 font-semibold text-[#e2c48c]'
                            : 'border-line bg-surface-deep text-ink-secondary hover:border-line-focus hover:text-ink',
                        )}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>

              <QuickTagSnapshotBar
                symbol={current.trade.symbol}
                screenshotDataUrl={current.screenshotDataUrl}
                capturing={capturing}
                onCaptureTradePlot={() => void handleCapturePlot()}
                onUseCurrentChart={(url) => setCurrentScreenshot(url)}
                onRemove={() => setCurrentScreenshot(undefined)}
              />

              <input
                type="text" value={note} onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleSave(); } }}
                placeholder="One-line takeaway (optional · Enter to save)…"
                className="h-[28px] w-full rounded-[4px] border border-line bg-surface-deep px-2.5 text-[10.5px] text-ink placeholder:text-ink-muted outline-none focus:border-line-focus"
              />
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-2 border-t border-line-muted bg-surface-deep px-3 py-1.5">
              <div className="flex items-center gap-2 text-[9.5px] text-ink-muted">
                {!current.manual && (
                  <button
                    type="button" onClick={handleMuteAutoPrompts}
                    className="text-ink-muted underline-offset-2 transition-colors hover:text-ink hover:underline cursor-pointer"
                  >
                    Mute auto-prompt
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button" onClick={dismissCurrent}
                  className="h-[25px] rounded-[4px] border border-line bg-surface px-2.5 text-[10px] font-medium text-ink-secondary transition-colors hover:border-line-focus hover:text-ink cursor-pointer"
                >
                  Skip
                </button>
                <button
                  type="button" onClick={handleSave}
                  className="inline-flex h-[25px] items-center gap-1 rounded-[4px] bg-white px-2.5 text-[10px] font-semibold text-black transition-colors hover:bg-neutral-200 cursor-pointer"
                >
                  <Check className="h-3 w-3" /> Save Tag
                </button>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}
