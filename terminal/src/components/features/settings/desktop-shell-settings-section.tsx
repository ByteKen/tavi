import { useEffect, useId, useState } from 'react';
import { Monitor, RotateCcw } from 'lucide-react';
import { extractErrorMessage, isTauriRuntime, mt5Client } from '@/lib/bridge/mt5-client';
import {
  loadAutoBootMt5,
  loadCloseToTray,
  saveAutoBootMt5,
  saveCloseToTray,
} from '@/lib/persistence/mt5-accounts-storage';
import {
  applyUiScale,
  formatUiScalePct,
  loadUiScale,
  subscribeUiScale,
  UI_SCALE_DEFAULT,
  UI_SCALE_MAX,
  UI_SCALE_MIN,
  UI_SCALE_STEP,
} from '@/lib/persistence/ui-scale-storage';
import { detectDesktopOs } from '@/lib/platform';
import { cn } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { SETTINGS_FOCUS_RING, SettingsSection } from './settings-primitives';

interface DesktopShellSettingsSectionProps {
  onFlash: (msg: string) => void;
  revision?: number;
  onPrefChange?: (nextAutostart?: boolean) => void;
}

const MIN_SCALE_PCT = Math.round(UI_SCALE_MIN * 100);
const MAX_SCALE_PCT = Math.round(UI_SCALE_MAX * 100);
const STEP_SCALE_PCT = Math.round(UI_SCALE_STEP * 100);

export function DesktopShellSettingsSection({
  onFlash,
  revision = 0,
  onPrefChange,
}: DesktopShellSettingsSectionProps) {
  const [autostart, setAutostart] = useState(false);
  const [autoBootMt5, setAutoBootMt5] = useState(() => loadAutoBootMt5());
  const [closeToTray, setCloseToTray] = useState(() => loadCloseToTray());
  const [uiScale, setUiScale] = useState(() => loadUiScale());
  const [draftScalePct, setDraftScalePct] = useState(() => Math.round(loadUiScale() * 100));
  const scaleId = useId();

  useEffect(() => {
    const loaded = loadUiScale();
    setAutoBootMt5(loadAutoBootMt5());
    setCloseToTray(loadCloseToTray());
    setUiScale(loaded);
    setDraftScalePct(Math.round(loaded * 100));
    if (mt5Client.isNative()) {
      void mt5Client.getAutostart().then(setAutostart).catch(() => {});
    }
    return subscribeUiScale((next) => {
      setUiScale(next);
      setDraftScalePct(Math.round(next * 100));
    });
  }, [revision]);

  const commitScalePct = (pct: number) => {
    const target = pct / 100;
    if (Math.round(uiScale * 100) === pct) return;
    const applied = applyUiScale(target, 'user');
    setUiScale(applied);
    setDraftScalePct(Math.round(applied * 100));
    onFlash(`Interface scale set to ${formatUiScalePct(applied)}`);
  };

  const handleAutostart = async () => {
    const next = !autostart;
    setAutostart(next);
    try {
      await mt5Client.setAutostart(next);
      const cur = useWorkspaceStore.getState().mt5Profile;
      useWorkspaceStore.getState().saveMt5Profile({ ...cur, autoStartOnBoot: next });
      onPrefChange?.(next);
      onFlash(next ? 'System startup enabled' : 'System startup disabled');
    } catch (err) {
      setAutostart(!next);
      onFlash(extractErrorMessage(err));
    }
  };

  const os = detectDesktopOs();
  const autostartDetail =
    os === 'macos'
      ? 'Opens Tavi with the boot splash on sign-in via LaunchAgents plist (release builds)'
      : os === 'linux'
        ? 'Opens Tavi with the boot splash on sign-in via XDG autostart entry (release builds)'
        : 'Opens Tavi with the boot splash on sign-in via HKCU Run registry (release builds)';

  const sliderProgress = ((draftScalePct - MIN_SCALE_PCT) / (MAX_SCALE_PCT - MIN_SCALE_PCT)) * 100;
  const isDefaultScale = draftScalePct === Math.round(UI_SCALE_DEFAULT * 100);

  return (
    <SettingsSection title="Desktop Shell" icon={<Monitor className="h-3.5 w-3.5 text-ink" />} padded={false}>
      <div className="divide-y divide-line-muted">
        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5">
          <div className="min-w-0 flex-1">
            <label htmlFor={scaleId} className="block text-[11.5px] font-medium text-ink">
              Interface Scale
            </label>
            <div className="mt-0.5 text-[10.5px] leading-snug text-ink-muted">
              Shortcut: <span className="font-num text-ink-secondary">Ctrl + / - / 0</span>
              {!isTauriRuntime() ? ' (browser zoom active outside desktop app)' : ''}
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-2">
              <span className="font-num text-[9.5px] text-ink-muted">{MIN_SCALE_PCT}%</span>
              <input
                id={scaleId}
                type="range"
                min={MIN_SCALE_PCT}
                max={MAX_SCALE_PCT}
                step={STEP_SCALE_PCT}
                value={draftScalePct}
                aria-label="Interface scale percentage"
                onChange={(e) => setDraftScalePct(Number(e.target.value))}
                onPointerUp={() => commitScalePct(draftScalePct)}
                onKeyUp={() => commitScalePct(draftScalePct)}
                onBlur={() => commitScalePct(draftScalePct)}
                style={{
                  background: `linear-gradient(to right, var(--accent-primary) 0%, var(--accent-primary) ${sliderProgress}%, var(--border-subtle) ${sliderProgress}%, var(--border-subtle) 100%)`,
                }}
                className={cn(
                  'h-1.5 w-[132px] appearance-none rounded-full cursor-pointer [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-line-focus [&::-webkit-slider-thumb]:bg-accent-bright [&::-webkit-slider-thumb]:shadow-sm',
                  SETTINGS_FOCUS_RING,
                )}
              />
              <span className="font-num text-[9.5px] text-ink-muted">{MAX_SCALE_PCT}%</span>
            </div>
            <span className="min-w-[40px] rounded-[4px] border border-line bg-surface-deep px-1.5 py-0.5 text-center font-num text-[10.5px] font-semibold text-ink">
              {draftScalePct}%
            </span>
            {!isDefaultScale && (
              <button
                type="button"
                title="Reset scale to 100%"
                onClick={() => commitScalePct(100)}
                className={cn(
                  'inline-flex h-[24px] w-[24px] items-center justify-center rounded-[4px] border border-line bg-elevated text-ink-secondary transition-colors hover:border-line-focus hover:text-ink cursor-pointer',
                  SETTINGS_FOCUS_RING,
                )}
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        <ShellToggleRow
          label="Auto-Boot MT5 When Tavi Opens"
          detail="Silently boots your last MT5 account hidden in the background"
          checked={autoBootMt5}
          onChange={() => {
            const next = !autoBootMt5;
            setAutoBootMt5(next);
            saveAutoBootMt5(next);
            onPrefChange?.();
            onFlash(next ? 'Auto-boot MT5 enabled' : 'Auto-boot MT5 disabled');
          }}
        />
        <ShellToggleRow
          label="Close Button Minimizes to System Tray"
          detail="Clicking X hides Tavi & keeps MT5/MCP alive (quit from tray icon)"
          checked={closeToTray}
          onChange={() => {
            const next = !closeToTray;
            setCloseToTray(next);
            saveCloseToTray(next);
            void mt5Client.setCloseToTray(next).catch(() => {});
            onPrefChange?.();
            onFlash(next ? 'Close to tray enabled' : 'Close button will quit Tavi');
          }}
        />
        <ShellToggleRow
          label="Launch Tavi on System Startup"
          detail={autostartDetail}
          checked={autostart}
          onChange={() => void handleAutostart()}
        />
      </div>
    </SettingsSection>
  );
}

function ShellToggleRow({
  label, detail, checked, onChange,
}: {
  label: string; detail: string; checked: boolean; onChange: () => void;
}) {
  const labelId = useId();
  const detailId = useId();

  return (
    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
      <div className="min-w-0 flex-1">
        <div id={labelId} className="text-[11.5px] font-medium text-ink">{label}</div>
        <div id={detailId} className="mt-0.5 text-[10.5px] leading-snug text-ink-muted">{detail}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={detailId}
        onClick={onChange}
        className={cn(
          'inline-flex h-[28px] w-[38px] shrink-0 items-center justify-center rounded-full cursor-pointer',
          SETTINGS_FOCUS_RING,
        )}
      >
        <span
          className={cn(
            'relative flex h-[20px] w-[36px] items-center rounded-full border p-[2px] transition-colors',
            checked ? 'border-white bg-white' : 'border-line-focus bg-active',
          )}
        >
          <span
            className={cn(
              'h-[14px] w-[14px] rounded-full transition-transform duration-150',
              checked ? 'translate-x-[16px] bg-black' : 'translate-x-0 bg-ink-secondary',
            )}
          />
        </span>
      </button>
    </div>
  );
}
