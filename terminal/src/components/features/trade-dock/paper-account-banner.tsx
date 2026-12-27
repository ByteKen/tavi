import { useEffect, useRef, useState } from 'react';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { getSymbolSpec } from '@/constants/symbols';
import { tickBus } from '@/lib/market/tick-bus';
import { computePaperFloatingPnl, PAPER_CAPITAL_PRESETS } from '@/lib/paper/live-paper-broker';
import { formatMoney } from '@/lib/risk/risk-utils';
import { cn } from '@/lib/utils';
import { useIsPaperMode, usePaperTradingStore } from '@/stores/paper-trading-state';
import { useWorkspaceStore } from '@/stores/workspace-state';

function formatPresetChip(amount: number): string {
  return `$${amount / 1_000}k`;
}

export function PaperAccountBanner() {
  const paperMode = useIsPaperMode();
  const account = usePaperTradingStore((s) => s.account);
  const resetAccount = usePaperTradingStore((s) => s.resetAccount);
  const setConnectModalOpen = useWorkspaceStore((s) => s.setConnectModalOpen);

  const [editing, setEditing] = useState(false);
  const [customInput, setCustomInput] = useState(() => String(account.initialCapital));
  const [confirmReset, setConfirmReset] = useState(false);
  const equityRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!paperMode) return;
    const sync = () => {
      const floating = computePaperFloatingPnl(account.positions, (sym) => tickBus.getLatest(sym), getSymbolSpec);
      if (equityRef.current) equityRef.current.textContent = formatMoney(account.balance + floating);
    };
    sync();
    if (account.positions.length === 0) return;
    return tickBus.subscribeAll(sync);
  }, [paperMode, account.balance, account.positions]);

  useEffect(() => {
    if (!confirmReset) return;
    const id = window.setTimeout(() => setConfirmReset(false), 3500);
    return () => window.clearTimeout(id);
  }, [confirmReset]);

  if (!paperMode) return null;

  const hasActivity = account.positions.length > 0 || account.pendingOrders.length > 0 || account.history.length > 0;

  const applyCapital = (amount: number) => {
    const clean = Math.round(amount);
    if (!Number.isFinite(clean) || clean < 100) return;
    resetAccount(clean);
    setCustomInput(String(clean));
    setConfirmReset(false);
    setEditing(false);
  };

  const handleResetClick = () => {
    if (hasActivity && !confirmReset) {
      setConfirmReset(true);
      return;
    }
    const parsed = Number(customInput);
    applyCapital(Number.isFinite(parsed) && parsed >= 100 ? parsed : account.initialCapital);
  };

  return (
    <div className="mx-3 mt-2.5 rounded-[6px] border border-line bg-surface-deep/90 px-2.5 py-2 select-none">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 rounded-[3px] border border-line-focus bg-elevated px-1.5 py-0.5 font-num text-[9px] font-semibold tracking-[0.06em] text-ink">
            PAPER
          </span>
          <span ref={equityRef} className="truncate font-num text-[11.5px] font-semibold text-ink">
            {formatMoney(account.balance)}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setEditing((v) => !v);
              setCustomInput(String(account.initialCapital));
              setConfirmReset(false);
            }}
            aria-label="Configure paper account balance"
            className={cn(
              'inline-flex h-[22px] items-center gap-1 rounded-[4px] border px-1.5 text-[10px] font-medium transition-colors cursor-pointer',
              editing
                ? 'border-line-focus bg-elevated text-ink'
                : 'border-line bg-surface text-ink-muted hover:border-line-focus hover:text-ink',
            )}
          >
            {editing ? <X className="h-2.5 w-2.5" /> : <SlidersHorizontal className="h-2.5 w-2.5" />}
            <span>{editing ? 'Close' : 'Reset'}</span>
          </button>
          <button
            type="button"
            onClick={() => setConnectModalOpen(true)}
            className="inline-flex h-[22px] items-center rounded-[4px] px-1.5 text-[10px] font-medium text-ink-muted transition-colors hover:bg-hover hover:text-ink cursor-pointer"
          >
            MT5
          </button>
        </div>
      </div>

      {editing && (
        <div className="mt-2 space-y-2 border-t border-line/70 pt-2">
          <div className="flex flex-wrap items-center gap-1">
            {PAPER_CAPITAL_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => { setCustomInput(String(preset)); setConfirmReset(false); }}
                className={cn(
                  'h-[22px] rounded-[4px] border px-1.5 font-num text-[10px] font-medium transition-colors cursor-pointer',
                  Number(customInput) === preset
                    ? 'border-line-focus bg-elevated text-ink'
                    : 'border-line bg-surface text-ink-muted hover:text-ink',
                )}
              >
                {formatPresetChip(preset)}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              min={100}
              step={1000}
              value={customInput}
              onChange={(e) => { setCustomInput(e.target.value); setConfirmReset(false); }}
              aria-label="Paper starting balance"
              className="h-[26px] min-w-0 flex-1 rounded-[4px] border border-line bg-elevated px-2 font-num text-[11px] text-ink outline-none focus:border-line-focus"
            />
            <button
              type="button"
              onClick={handleResetClick}
              className={cn(
                'inline-flex h-[26px] shrink-0 items-center gap-1 rounded-[4px] px-2.5 text-[10.5px] font-semibold transition-colors cursor-pointer',
                confirmReset
                  ? 'bg-bear text-white hover:bg-bear/90'
                  : 'bg-white text-black hover:bg-neutral-200',
              )}
            >
              <RotateCcw className="h-2.5 w-2.5" />
              <span>{confirmReset ? 'Confirm Reset' : 'Reset'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
