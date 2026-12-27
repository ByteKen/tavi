import { Check } from 'lucide-react';
import { ColorPickerSwatch } from '@/components/shared/color-picker-swatch';
import { APP_THEMES } from '@/constants/app-themes';
import { cn } from '@/lib/utils';
import { SETTINGS_FOCUS_RING, SettingsSegmentedControl } from './settings-primitives';
import type { AppThemeId } from '@/constants/app-themes';

export function ColorSwatch({
  value,
  label,
  disabled,
  onChange,
}: {
  value: string;
  label: string;
  disabled?: boolean;
  onChange: (hex: string) => void;
}) {
  return <ColorPickerSwatch value={value} label={label} disabled={disabled} size="md" onChange={onChange} />;
}

export function CheckOption({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        'inline-flex min-h-[26px] items-center gap-2 rounded-[4px] pr-1 text-left text-[11.5px] text-ink transition-colors hover:text-white cursor-pointer',
        SETTINGS_FOCUS_RING,
      )}
    >
      <span
        className={cn(
          'flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-[3px] border transition-colors',
          checked ? 'border-white bg-white text-black' : 'border-line-focus bg-surface text-transparent',
        )}
      >
        <Check className="h-3 w-3 stroke-[2.75]" />
      </span>
      <span>{label}</span>
    </button>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink-secondary">
      {children}
    </div>
  );
}

export function AppThemePicker({
  value,
  onChange,
}: {
  value: AppThemeId;
  onChange: (id: AppThemeId) => void;
}) {
  return (
    <div role="radiogroup" aria-label="Application theme" className="grid grid-cols-2 sm:grid-cols-4 gap-2">
      {APP_THEMES.map((theme) => {
        const active = value === theme.id;
        const p = theme.preview;
        return (
          <button
            key={theme.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(theme.id)}
            className={cn(
              'group flex flex-col overflow-hidden rounded-[6px] border text-left transition-all duration-150 cursor-pointer',
              SETTINGS_FOCUS_RING,
              active
                ? 'border-accent bg-active/50 ring-1 ring-accent/35'
                : 'border-line bg-surface hover:border-line-focus',
            )}
          >
            {/* Mini workstation preview */}
            <div
              className="relative flex h-[46px] w-full flex-col overflow-hidden border-b"
              style={{ backgroundColor: p.surface, borderColor: p.border }}
            >
              <div
                className="flex h-[10px] items-center gap-1 border-b px-1.5"
                style={{ backgroundColor: p.shell, borderColor: p.border }}
              >
                <span className="h-1 w-3 rounded-full opacity-75" style={{ backgroundColor: p.ink }} />
                <span className="ml-auto h-1 w-2 rounded-full opacity-40" style={{ backgroundColor: p.ink }} />
              </div>
              <div className="flex flex-1 items-end gap-1 px-2 pb-1.5">
                <span className="h-3 w-1 rounded-[1px]" style={{ backgroundColor: p.bull }} />
                <span className="h-4.5 w-1 rounded-[1px]" style={{ backgroundColor: p.bull }} />
                <span className="h-2.5 w-1 rounded-[1px]" style={{ backgroundColor: p.bear }} />
                <span className="h-5 w-1 rounded-[1px]" style={{ backgroundColor: p.bull }} />
                <span className="h-3.5 w-1 rounded-[1px]" style={{ backgroundColor: p.bear }} />
                <span className="h-6 w-1 rounded-[1px]" style={{ backgroundColor: p.bull }} />
                <div
                  className="ml-auto h-full w-[22px] border-l"
                  style={{ backgroundColor: p.shell, borderColor: p.border }}
                />
              </div>
              {active && (
                <span className="absolute top-1 right-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-white text-black shadow-xs">
                  <Check className="h-2.5 w-2.5 stroke-[3]" />
                </span>
              )}
            </div>
            <div className="px-2 py-1.5">
              <div className="text-[11px] font-semibold leading-tight text-ink">{theme.label}</div>
              <div className="mt-0.5 truncate text-[9.5px] text-ink-muted">{theme.subtitle}</div>
            </div>
          </button>
        );
      })}
    </div>
  );
}

export function SegmentedPills<T extends string>({
  value,
  options,
  ariaLabel,
  onChange,
}: {
  value: T;
  options: { id: T; label: string }[];
  ariaLabel: string;
  onChange: (next: T) => void;
}) {
  return (
    <SettingsSegmentedControl
      value={value}
      options={options}
      ariaLabel={ariaLabel}
      onChange={onChange}
    />
  );
}
