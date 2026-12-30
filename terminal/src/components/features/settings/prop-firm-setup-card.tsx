import { useEffect, useId, useRef, useState } from 'react';
import { Building2, Check, Pencil } from 'lucide-react';
import { NumberInput } from '@/components/ui/number-input';
import { StatusDot } from '@/components/ui/status-dot';
import { PROP_ACCOUNT_SIZES } from '@/lib/risk/prop-shield-utils';
import { cn } from '@/lib/utils';
import { useIsPaperMode, usePaperTradingStore } from '@/stores/paper-trading-state';
import { usePropShieldStore } from '@/stores/prop-shield-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import {
  SETTINGS_FOCUS_RING,
  SETTINGS_INPUT_CLASS,
  SettingsSection,
  SettingsSegmentedControl,
} from './settings-primitives';
import type { PropDrawdownType } from '@/lib/risk/prop-shield.types';

interface PropFirmSetupCardProps {
  onFlash: (msg: string) => void;
}

/**
 * Unbranded guided Prop Firm profile card inside Settings -> Prop & Risk.
 * Prompts for the trader's own firm/account name, balance, and drawdown rules before enabling the HUD.
 */
export function PropFirmSetupCard({ onFlash }: PropFirmSetupCardProps) {
  const ch = usePropShieldStore((s) => s.config.challenge);
  const updateChallenge = usePropShieldStore((s) => s.updateChallenge);
  const activateFirmChallenge = usePropShieldStore((s) => s.activateFirmChallenge);
  const paperMode = useIsPaperMode();
  const paperInitialCapital = usePaperTradingStore((s) => s.account.initialCapital);
  const wsBalance = useWorkspaceStore((s) => s.balance);
  const suggestedSize = paperMode ? paperInitialCapital : (wsBalance >= 100 ? Math.round(wsBalance) : ch.accountSize);

  const firmInputId = useId();
  const hasSavedFirm = ch.firmName.trim().length > 0;
  const [configuring, setConfiguring] = useState(!hasSavedFirm);
  const [firmDraft, setFirmDraft] = useState(ch.firmName);
  const [sizeDraft, setSizeDraft] = useState(() => (hasSavedFirm ? ch.accountSize : suggestedSize));
  const [ddTypeDraft, setDdTypeDraft] = useState<PropDrawdownType>(ch.maxDdType);
  const [dailyDraft, setDailyDraft] = useState(ch.dailyDdPct);
  const [maxDraft, setMaxDraft] = useState(ch.maxDdPct);
  const [targetDraft, setTargetDraft] = useState(ch.profitTargetPct);
  const inputRef = useRef<HTMLInputElement>(null);

  const syncDraftsFromChallenge = (nextFirm: string, nextSize: number) => {
    setFirmDraft(nextFirm); setSizeDraft(nextSize); setDdTypeDraft(ch.maxDdType);
    setDailyDraft(ch.dailyDdPct); setMaxDraft(ch.maxDdPct); setTargetDraft(ch.profitTargetPct);
  };

  useEffect(() => {
    if (!hasSavedFirm) { syncDraftsFromChallenge('', suggestedSize); setConfiguring(true); }
  }, [hasSavedFirm, suggestedSize, ch.maxDdType, ch.dailyDdPct, ch.maxDdPct, ch.profitTargetPct]);

  const startEditFirm = () => {
    syncDraftsFromChallenge(ch.firmName, ch.accountSize);
    setConfiguring(true);
    window.setTimeout(() => inputRef.current?.focus(), 20);
  };

  const trimmedDraft = firmDraft.trim();

  const handleEnable = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmedDraft) { inputRef.current?.focus(); return; }
    activateFirmChallenge({ firmName: trimmedDraft, accountSize: sizeDraft, dailyDdPct: dailyDraft, maxDdPct: maxDraft, maxDdType: ddTypeDraft, profitTargetPct: targetDraft });
    setConfiguring(false);
    onFlash(`Prop HUD active for ${trimmedDraft}`);
  };

  const chipClass = (active: boolean) => cn(
    'h-[22px] rounded-[4px] border px-1.5 font-num text-[9.5px] transition-colors cursor-pointer',
    SETTINGS_FOCUS_RING,
    active ? 'border-white/75 bg-white font-semibold text-black' : 'border-line bg-elevated text-ink-secondary hover:border-line-focus hover:text-ink',
  );

  return (
    <SettingsSection
      title="Prop Firm Profile"
      icon={<Building2 className="h-3.5 w-3.5 text-ink" />}
      trailing={
        hasSavedFirm && !configuring ? (
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-num text-[10px] text-ink-secondary">
              <StatusDot tone={ch.enabled ? 'bull' : 'muted'} />
              <span>{ch.enabled ? 'HUD active' : 'HUD paused'}</span>
            </span>
            <button
              type="button" onClick={startEditFirm}
              className={cn('inline-flex h-[22px] items-center gap-1 rounded-[4px] border border-line bg-elevated px-2 text-[9.5px] text-ink-secondary transition-colors hover:border-line-focus hover:text-ink cursor-pointer', SETTINGS_FOCUS_RING)}
            >
              <Pencil className="h-2.5 w-2.5" /> Change firm
            </button>
          </div>
        ) : (
          <span className="font-num text-[9.5px] text-ink-muted">{paperMode ? 'Paper & Live MT5' : 'Live MT5 & Paper'}</span>
        )
      }
    >
      {configuring ? (
        <form onSubmit={handleEnable} className="space-y-3">
          <div>
            <label htmlFor={firmInputId} className="text-[11.5px] font-medium text-ink">
              Which prop firm or account are you trading?
            </label>
            <p className="mt-0.5 text-[10.5px] leading-snug text-ink-muted">
              Enter your firm or challenge name and drawdown rules to track live limits above the Execution ticket. Works on Live MT5 and Paper accounts.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1fr_160px]">
            <div className="flex flex-col gap-1">
              <span className="text-[9.5px] font-medium text-ink-muted">Firm / Account Name</span>
              <input
                ref={inputRef} id={firmInputId} type="text" maxLength={40} value={firmDraft}
                onChange={(e) => setFirmDraft(e.target.value)}
                placeholder="e.g. 100K Phase 1, Funded Account…"
                className={cn(SETTINGS_INPUT_CLASS, 'w-full')}
              />
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-[9.5px] font-medium text-ink-muted">Account Size</span>
              <div className={cn(SETTINGS_INPUT_CLASS, 'flex items-center justify-between gap-1 px-2')}>
                <span className="font-num text-[10px] text-ink-muted">$</span>
                <NumberInput min={100} max={10_000_000} step={5000} aria-label="Account size" value={sizeDraft} onValueChange={setSizeDraft} className="w-full bg-transparent font-num text-[11px] font-medium text-ink outline-none" />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {PROP_ACCOUNT_SIZES.map((sz) => (
                <button key={sz} type="button" onClick={() => setSizeDraft(sz)} className={chipClass(sizeDraft === sz)}>
                  ${sz / 1000}k
                </button>
              ))}
            </div>
            <SettingsSegmentedControl<PropDrawdownType>
              ariaLabel="Max drawdown type"
              value={ddTypeDraft}
              onChange={setDdTypeDraft}
              options={[{ id: 'static', label: 'Static DD' }, { id: 'trailing', label: 'Trailing DD' }]}
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <RuleField label="Daily DD" suffix="%" min={0.5} max={50} step={0.5} value={dailyDraft} onChange={setDailyDraft} />
            <RuleField label="Max DD" suffix="%" min={1} max={80} step={0.5} value={maxDraft} onChange={setMaxDraft} />
            <RuleField label="Profit Target" suffix="%" min={1} max={100} step={1} value={targetDraft} onChange={setTargetDraft} />
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-line-muted pt-2.5">
            {hasSavedFirm && (
              <button
                type="button" onClick={() => setConfiguring(false)}
                className={cn('h-[28px] rounded-[5px] border border-line bg-elevated px-3 text-[10.5px] font-medium text-ink-secondary hover:border-line-focus hover:text-ink cursor-pointer', SETTINGS_FOCUS_RING)}
              >
                Cancel
              </button>
            )}
            <button
              type="submit" disabled={!trimmedDraft}
              className={cn('inline-flex h-[28px] items-center gap-1.5 rounded-[5px] bg-white px-3 text-[11px] font-semibold text-black transition-colors hover:bg-neutral-200 disabled:opacity-40 cursor-pointer', SETTINGS_FOCUS_RING)}
            >
              <Check className="h-3 w-3" />
              <span>{trimmedDraft ? `Enable for ${trimmedDraft}` : 'Enter Firm Name to Enable'}</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-[12.5px] font-semibold text-ink">{ch.firmName}</span>
              <span className="rounded-[3px] border border-line bg-elevated px-1.5 py-0.5 font-num text-[9.5px] text-ink-secondary">
                ${ch.accountSize.toLocaleString()}
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <SettingsSegmentedControl<PropDrawdownType>
                ariaLabel="Max drawdown type"
                value={ch.maxDdType}
                onChange={(maxDdType) => updateChallenge({ maxDdType })}
                options={[{ id: 'static', label: 'Static DD' }, { id: 'trailing', label: 'Trailing DD' }]}
              />
              <button
                type="button" role="switch" aria-checked={ch.enabled} aria-label="Show Prop Challenge HUD"
                onClick={() => {
                  const next = !ch.enabled;
                  updateChallenge({ enabled: next });
                  onFlash(next ? `Enabled ${ch.firmName} HUD` : 'Prop Challenge HUD paused');
                }}
                className={cn('inline-flex h-[28px] w-[38px] shrink-0 items-center justify-center rounded-full cursor-pointer', SETTINGS_FOCUS_RING)}
              >
                <span className={cn('relative flex h-[20px] w-[36px] items-center rounded-full border p-[2px] transition-colors', ch.enabled ? 'border-white bg-white' : 'border-line-focus bg-active')}>
                  <span className={cn('h-[14px] w-[14px] rounded-full transition-transform duration-150', ch.enabled ? 'translate-x-[16px] bg-black' : 'translate-x-0 bg-ink-secondary')} />
                </span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <RuleField label="Account Size" suffix="$" min={100} max={10_000_000} step={5000} value={ch.accountSize} onChange={(accountSize) => updateChallenge({ accountSize })} />
            <RuleField label="Daily DD" suffix="%" min={0.5} max={50} step={0.5} value={ch.dailyDdPct} onChange={(dailyDdPct) => updateChallenge({ dailyDdPct })} />
            <RuleField label="Max DD" suffix="%" min={1} max={80} step={0.5} value={ch.maxDdPct} onChange={(maxDdPct) => updateChallenge({ maxDdPct })} />
            <RuleField label="Profit Target" suffix="%" min={1} max={100} step={1} value={ch.profitTargetPct} onChange={(profitTargetPct) => updateChallenge({ profitTargetPct })} />
          </div>

          {paperMode && Math.abs(ch.accountSize - paperInitialCapital) >= 1 && (
            <div className="flex items-center justify-between gap-2 rounded-[4px] border border-line bg-surface-deep px-2.5 py-1.5 text-[10px] text-ink-muted">
              <span>Paper starting balance is <span className="font-num text-ink">${paperInitialCapital.toLocaleString()}</span>.</span>
              <button
                type="button"
                onClick={() => { updateChallenge({ accountSize: paperInitialCapital, highWaterMark: paperInitialCapital }); onFlash(`Matched Paper size ($${paperInitialCapital.toLocaleString()})`); }}
                className={cn('shrink-0 rounded-[3px] border border-line bg-elevated px-2 py-0.5 font-num text-[9.5px] font-medium text-ink hover:border-line-focus cursor-pointer', SETTINGS_FOCUS_RING)}
              >
                Match Paper
              </button>
            </div>
          )}
        </div>
      )}
    </SettingsSection>
  );
}

function RuleField({
  label, suffix, min, max, step, value, onChange,
}: {
  label: string; suffix: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[9.5px] font-medium text-ink-muted">{label}</span>
      <div className={cn(SETTINGS_INPUT_CLASS, 'flex items-center justify-between gap-1 px-2')}>
        <NumberInput min={min} max={max} step={step} value={value} onValueChange={onChange} className="w-full bg-transparent font-num text-[11px] font-medium text-ink outline-none" />
        <span className="font-num text-[9px] text-ink-muted">{suffix}</span>
      </div>
    </label>
  );
}
