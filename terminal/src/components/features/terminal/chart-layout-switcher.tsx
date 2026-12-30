import { useEffect, useRef, useState } from 'react';
import { Check, Crosshair, ExternalLink, Link2 } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { HeaderTooltip } from '@/components/ui/header-tooltip';
import { openChartPopoutWindow } from '@/lib/bridge/popout-window-client';
import { cn } from '@/lib/utils';
import { pickCompanionTimeframes, useChartLayoutStore } from '@/stores/chart-layout-state';
import { toast } from '@/stores/toast-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { ChartLayoutMode } from '@/stores/chart-layout-state';

const LAYOUT_OPTIONS: ReadonlyArray<{ id: ChartLayoutMode; label: string; hint: string }> = [
  { id: '1', label: 'Single Pane', hint: 'Full-width chart' },
  { id: '2v', label: '2 Panes · Vertical', hint: 'Side-by-side MTF' },
  { id: '2h', label: '2 Panes · Stacked', hint: 'Top & bottom MTF' },
  { id: '3', label: '3 Panes · Top-Down', hint: 'HTF left + 2 LTF right' },
];

function LayoutGlyph({ mode, className }: { mode: ChartLayoutMode; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={cn('h-3.5 w-3.5', className)}>
      <rect x="1.5" y="2" width="13" height="12" rx="1.6" stroke="currentColor" strokeWidth="1.35" />
      {mode === '2v' && <line x1="8" y1="2.5" x2="8" y2="13.5" stroke="currentColor" strokeWidth="1.25" />}
      {mode === '2h' && <line x1="2" y1="8" x2="14" y2="8" stroke="currentColor" strokeWidth="1.25" />}
      {mode === '3' && (
        <>
          <line x1="7.5" y1="2.5" x2="7.5" y2="13.5" stroke="currentColor" strokeWidth="1.25" />
          <line x1="7.5" y1="8" x2="14" y2="8" stroke="currentColor" strokeWidth="1.25" />
        </>
      )}
    </svg>
  );
}

/** Compact header layout switcher (`1 / 2v / 2h / 3`) + Symbol/Crosshair sync toggles. */
export function ChartLayoutSwitcher() {
  const mode = useChartLayoutStore((s) => s.mode);
  const syncSymbol = useChartLayoutStore((s) => s.syncSymbol);
  const syncCrosshair = useChartLayoutStore((s) => s.syncCrosshair);
  const setMode = useChartLayoutStore((s) => s.setMode);
  const toggleSyncSymbol = useChartLayoutStore((s) => s.toggleSyncSymbol);
  const toggleSyncCrosshair = useChartLayoutStore((s) => s.toggleSyncCrosshair);

  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pickMode = (next: ChartLayoutMode, label: string) => {
    setMode(next);
    setOpen(false);
    toast.info(`Layout · ${label}`, next === '1' ? undefined : 'Synced MTF split chart', { dedupeKey: 'chart-layout' });
  };

  const launchPopout = (linked: boolean) => {
    const ws = useWorkspaceStore.getState();
    const tf = linked ? pickCompanionTimeframes(ws.timeframe)[0] : ws.timeframe;
    setOpen(false);
    void openChartPopoutWindow({
      symbol: ws.symbol, timeframe: tf, syncSymbol: linked, syncCrosshair,
    }).then(() => {
      toast.info('Popped out chart window', `${ws.symbol} · ${tf}${linked ? ' (linked)' : ' (independent)'}`, { dedupeKey: 'chart-popout' });
    }).catch(() => toast.error('Could not open pop-out window'));
  };

  return (
    <div ref={rootRef} className="group/tip relative shrink-0" onMouseDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Split chart layout"
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'inline-flex h-[30px] items-center gap-1.5 rounded-[6px] border px-2 text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus cursor-pointer whitespace-nowrap',
          mode !== '1'
            ? 'border-line-focus bg-elevated text-ink'
            : 'border-transparent text-ink-secondary hover:bg-hover/80 hover:text-ink',
        )}
      >
        <LayoutGlyph mode={mode} className={mode !== '1' ? 'text-ink' : 'text-ink-muted'} />
        {mode !== '1' && <span className="font-num text-[10px] uppercase">{mode}</span>}
      </button>
      {!open && <HeaderTooltip text="Multi-timeframe split layout" />}

      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            aria-label="Chart layout options"
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -3, scale: 0.98 }}
            transition={{ duration: 0.12 }}
            className="absolute top-[36px] left-0 z-50 w-[232px] overflow-hidden rounded-[7px] border border-line bg-elevated py-1.5 shadow-[0_14px_38px_rgba(0,0,0,0.65)]"
          >
            <div className="px-2.5 pb-1 text-[9.5px] font-semibold uppercase tracking-[0.07em] text-ink-muted">
              Chart Layout
            </div>
            {LAYOUT_OPTIONS.map((opt) => {
              const active = mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => pickMode(opt.id, opt.label)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left transition-colors cursor-pointer',
                    active ? 'bg-hover/80 text-ink' : 'text-ink-secondary hover:bg-hover/50 hover:text-ink',
                  )}
                >
                  <span className="flex items-center gap-2">
                    <LayoutGlyph mode={opt.id} className={active ? 'text-ink' : 'text-ink-muted'} />
                    <span>
                      <span className="block text-[11px] font-medium leading-tight">{opt.label}</span>
                      <span className="block text-[9.5px] text-ink-muted">{opt.hint}</span>
                    </span>
                  </span>
                  {active && <Check className="h-3.5 w-3.5 text-ink" />}
                </button>
              );
            })}

            <div role="separator" className="my-1.5 h-px bg-line-muted" />
            <div className="px-2.5 pb-1 text-[9.5px] font-semibold uppercase tracking-[0.07em] text-ink-muted">
              Pane Sync
            </div>
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={syncSymbol}
              onClick={toggleSyncSymbol}
              className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] text-ink-secondary transition-colors hover:bg-hover/50 hover:text-ink cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Link2 className="h-3.5 w-3.5 text-ink-muted" />
                <span>Sync Symbol</span>
              </span>
              <Check className={cn('h-3.5 w-3.5', syncSymbol ? 'text-ink opacity-100' : 'opacity-0')} />
            </button>
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={syncCrosshair}
              onClick={toggleSyncCrosshair}
              className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] text-ink-secondary transition-colors hover:bg-hover/50 hover:text-ink cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Crosshair className="h-3.5 w-3.5 text-ink-muted" />
                <span>Sync Crosshair</span>
              </span>
              <Check className={cn('h-3.5 w-3.5', syncCrosshair ? 'text-ink opacity-100' : 'opacity-0')} />
            </button>

            <div role="separator" className="my-1.5 h-px bg-line-muted" />
            <div className="px-2.5 pb-1 text-[9.5px] font-semibold uppercase tracking-[0.07em] text-ink-muted">
              Multi-Monitor Window
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => launchPopout(true)}
              className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11px] text-ink-secondary transition-colors hover:bg-hover/50 hover:text-ink cursor-pointer"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
              <span>
                <span className="block font-medium leading-tight text-ink">Pop Out Linked HTF</span>
                <span className="block text-[9.5px] text-ink-muted">Tracks main symbol on 2nd monitor</span>
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => launchPopout(false)}
              className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11px] text-ink-secondary transition-colors hover:bg-hover/50 hover:text-ink cursor-pointer"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
              <span>
                <span className="block font-medium leading-tight text-ink">Pop Out Independent Chart</span>
                <span className="block text-[9.5px] text-ink-muted">Pin another symbol (e.g. BTCUSD)</span>
              </span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
