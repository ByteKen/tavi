import { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCcw, Shield } from 'lucide-react';
import { NumberInput } from '@/components/ui/number-input';
import { NEWS_WINDOW_OPTIONS } from '@/lib/risk/prop-shield.types';
import { cn } from '@/lib/utils';
import { useIsPaperMode } from '@/stores/paper-trading-state';
import { usePropShieldStore } from '@/stores/prop-shield-state';
import { PropFirmSetupCard } from './prop-firm-setup-card';
import {
  SETTINGS_FOCUS_RING,
  SETTINGS_INPUT_CLASS,
  SettingsSection,
  SettingsSegmentedControl,
} from './settings-primitives';
import type { NewsBlockMode } from '@/lib/risk/prop-shield.types';

/** Dedicated Settings -> Prop & Risk tab: Prop Firm onboarding + independent execution discipline guards. */
export function PropRiskTabView() {
  const config = usePropShieldStore((s) => s.config);
  const updateConfig = usePropShieldStore((s) => s.updateConfig);
  const resetAll = usePropShieldStore((s) => s.resetAll);
  const paperMode = useIsPaperMode();

  const [notice, setNotice] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  const flash = useCallback((msg: string) => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    setNotice(msg);
    timerRef.current = window.setTimeout(() => { timerRef.current = null; setNotice(null); }, 2200);
  }, []);

  useEffect(() => () => { if (timerRef.current !== null) window.clearTimeout(timerRef.current); }, []);

  return (
    <div className="flex flex-col gap-3.5">
      <PropFirmSetupCard onFlash={flash} />

      <SettingsSection
        title="Execution Discipline Guards"
        icon={<Shield className="h-3.5 w-3.5 text-ink" />}
        padded={false}
        trailing={
          <div className="flex items-center gap-2">
            {notice && (
              <span role="status" aria-live="polite" className="font-num text-[10px] text-bull-bright">
                {notice}
              </span>
            )}
            <button
              type="button"
              onClick={() => { resetAll(); flash('All Prop & Risk guards reset to OFF'); }}
              className={cn(
                'inline-flex h-[22px] items-center gap-1 rounded-[4px] border border-line bg-elevated px-2 text-[9.5px] text-ink-muted transition-colors hover:border-line-focus hover:text-ink cursor-pointer',
                SETTINGS_FOCUS_RING,
              )}
            >
              <RotateCcw className="h-2.5 w-2.5" /> Reset All
            </button>
          </div>
        }
      >
        <div className="divide-y divide-line-muted">
          {!paperMode && (
            <div className="space-y-2.5 px-3.5 py-2.5">
              <SwitchRow
                label="High-Impact News Guard (Live MT5)"
                detail="Warns or pauses new entries around red-folder news for the active symbol. Every block supports 2-step override; closing trades is never blocked."
                checked={config.newsGuardEnabled}
                onToggle={() => {
                  const next = !config.newsGuardEnabled;
                  updateConfig({ newsGuardEnabled: next });
                  flash(next ? 'News guard enabled' : 'News guard disabled');
                }}
              />
              {config.newsGuardEnabled && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] text-ink-muted">Window</span>
                    {NEWS_WINDOW_OPTIONS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => updateConfig({ newsWindowMin: m })}
                        className={cn(
                          'h-[24px] rounded-[4px] border px-2 font-num text-[10px] transition-colors cursor-pointer',
                          SETTINGS_FOCUS_RING,
                          config.newsWindowMin === m
                            ? 'border-white/75 bg-white font-semibold text-black'
                            : 'border-line bg-elevated text-ink-secondary hover:text-ink',
                        )}
                      >
                        ±{m}m
                      </button>
                    ))}
                  </div>
                  <SettingsSegmentedControl<NewsBlockMode>
                    ariaLabel="News guard action mode"
                    value={config.newsBlockMode}
                    onChange={(newsBlockMode) => updateConfig({ newsBlockMode })}
                    options={[{ id: 'warn', label: 'Warn Only' }, { id: 'block', label: 'Block (Overridable)' }]}
                  />
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-[11.5px] font-medium text-ink">Max Trades Per Day</div>
              <div className="mt-0.5 text-[10.5px] leading-snug text-ink-muted">
                Pauses new entries after reaching your daily closed-trade cap (resets 00:00 UTC · 2-step override).
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {config.maxTradesEnabled && (
                <div className="flex h-[28px] w-[78px] items-center justify-between rounded-[4px] border border-line bg-elevated px-2">
                  <NumberInput
                    min={1} max={100} step={1} aria-label="Max trades per day"
                    value={config.maxTradesPerDay}
                    onValueChange={(v) => updateConfig({ maxTradesPerDay: Math.max(1, Math.round(v)) })}
                    className="w-full bg-transparent font-num text-[11px] font-medium text-ink outline-none"
                  />
                  <span className="font-num text-[9px] text-ink-muted">/d</span>
                </div>
              )}
              <SwitchPill checked={config.maxTradesEnabled} ariaLabel="Toggle max trades per day" onToggle={() => updateConfig({ maxTradesEnabled: !config.maxTradesEnabled })} />
            </div>
          </div>

          <div className="space-y-2.5 px-3.5 py-2.5">
            <SwitchRow
              label="Consecutive-Loss Cooldown"
              detail="Starts a cooling-off timer after straight losing trades to prevent revenge trading (2-step override)."
              checked={config.lossStreakEnabled}
              onToggle={() => updateConfig({ lossStreakEnabled: !config.lossStreakEnabled })}
            />
            {config.lossStreakEnabled && (
              <div className="grid grid-cols-2 gap-2.5 sm:max-w-[320px]">
                <CompactField label="Consecutive Losses" suffix="L" min={1} max={10} step={1} value={config.lossStreakLimit} onChange={(v) => updateConfig({ lossStreakLimit: Math.max(1, Math.round(v)) })} />
                <CompactField label="Cooldown Duration" suffix="MIN" min={1} max={120} step={5} value={config.cooldownMin} onChange={(v) => updateConfig({ cooldownMin: Math.max(1, Math.round(v)) })} />
              </div>
            )}
          </div>
        </div>
      </SettingsSection>
    </div>
  );
}

function SwitchRow({ label, detail, checked, onToggle }: { label: string; detail: string; checked: boolean; onToggle: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0 flex-1">
        <div className="text-[11.5px] font-medium text-ink">{label}</div>
        <div className="mt-0.5 text-[10.5px] leading-snug text-ink-muted">{detail}</div>
      </div>
      <SwitchPill checked={checked} ariaLabel={label} onToggle={onToggle} />
    </div>
  );
}

function SwitchPill({ checked, ariaLabel, onToggle }: { checked: boolean; ariaLabel: string; onToggle: () => void }) {
  return (
    <button
      type="button" role="switch" aria-checked={checked} aria-label={ariaLabel} onClick={onToggle}
      className={cn('inline-flex h-[28px] w-[38px] shrink-0 items-center justify-center rounded-full cursor-pointer', SETTINGS_FOCUS_RING)}
    >
      <span className={cn('relative flex h-[20px] w-[36px] items-center rounded-full border p-[2px] transition-colors', checked ? 'border-white bg-white' : 'border-line-focus bg-active')}>
        <span className={cn('h-[14px] w-[14px] rounded-full transition-transform duration-150', checked ? 'translate-x-[16px] bg-black' : 'translate-x-0 bg-ink-secondary')} />
      </span>
    </button>
  );
}

function CompactField({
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
