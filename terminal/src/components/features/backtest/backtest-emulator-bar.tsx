import { ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { BacktestConfig } from '@/lib/backtest/backtest.types';

interface BacktestEmulatorBarProps {
  config: BacktestConfig;
  onChange: (patch: Partial<BacktestConfig>) => void;
}

export function BacktestEmulatorBar({ config, onChange }: BacktestEmulatorBarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-line-muted bg-surface/65 px-2.5 py-1.5 text-[10px] text-ink-muted">
      <div className="flex min-w-0 items-center gap-2">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-bull-bright/80" />
        <span className="truncate">
          Broker Emulator: gap-aware fills, partial exits, OCA &amp; risk guards. Zero live MT5 orders.
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <MiniToggle
          label="Fill"
          value={config.fillTiming}
          options={[['next_open', 'Next Open (TV)'], ['on_close', 'Signal Close']]}
          onChange={(v) => onChange({ fillTiming: v })}
        />
        <MiniToggle
          label="Intrabar"
          value={config.intrabarMode}
          options={[['ohlc_4tick', '4-Tick OHLC'], ['sl_first', 'SL-First']]}
          onChange={(v) => onChange({ intrabarMode: v })}
        />
        <MiniToggle
          label="Magnifier"
          value={config.useBarMagnifier ? 'on' : 'off'}
          options={[['off', 'Off'], ['on', 'LTF']]}
          onChange={(v) => onChange({ useBarMagnifier: v === 'on' })}
        />
      </div>
    </div>
  );
}

function MiniToggle<T extends string>({
  label, value, options, onChange,
}: {
  label: string; value: T; options: ReadonlyArray<readonly [T, string]>; onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex items-center gap-1.5">
      <span className="text-[9px] font-semibold uppercase tracking-[0.06em] text-ink-muted">{label}</span>
      <div className="inline-flex h-[22px] rounded-[4px] border border-line bg-surface-deep p-0.5 font-num text-[9px]">
        {options.map(([opt, text]) => (
          <button
            key={opt}
            type="button"
            onClick={() => onChange(opt)}
            className={cn(
              'rounded-[3px] px-1.5 font-medium transition-colors cursor-pointer',
              value === opt ? 'bg-elevated text-ink ring-1 ring-inset ring-line-focus/60' : 'text-ink-muted hover:text-ink-secondary',
            )}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}
