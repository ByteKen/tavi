import { useEffect, useState } from 'react';
import { Check, Download, Loader2, Mic, X } from 'lucide-react';
import { AppThemePicker } from '@/components/features/settings/appearance-controls';
import { getAppTheme } from '@/constants/app-themes';
import { extractErrorMessage, mt5Client } from '@/lib/bridge/mt5-client';
import { formatBytesMb } from '@/lib/chat/chat-audio-utils';
import { detectDesktopOs } from '@/lib/platform';
import { cn } from '@/lib/utils';
import { useChartAppearanceStore } from '@/stores/chart-appearance-state';
import { useUiPrefsStore } from '@/stores/ui-prefs-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import type { AppThemeId } from '@/constants/app-themes';
import type { WhisperModelStatus } from '@/lib/chat/whisper-model-client';
import type { MotionPreset } from '@/stores/ui-prefs-state';

export function OnboardingPersonalizeStep() {
  const prefs = useUiPrefsStore((s) => s.prefs);
  const updatePrefs = useUiPrefsStore((s) => s.updatePrefs);
  const updateAppearance = useChartAppearanceStore((s) => s.updateAppearance);
  const [autostart, setAutostart] = useState(false);
  const [autostartNote, setAutostartNote] = useState<string | null>(null);

  useEffect(() => {
    if (!mt5Client.isNative()) return;
    let active = true;
    void mt5Client.getAutostart().then((on) => { if (active) setAutostart(on); }).catch(() => {});
    return () => { active = false; };
  }, []);

  const handleTheme = (id: AppThemeId) => {
    updatePrefs({ appTheme: id });
    updateAppearance(getAppTheme(id).chartPatch);
  };

  const handleToggleAutostart = async () => {
    const next = !autostart;
    setAutostart(next);
    setAutostartNote(null);
    if (!mt5Client.isNative()) {
      setAutostart(false);
      setAutostartNote('Available in the installed desktop app.');
      return;
    }
    try {
      await mt5Client.setAutostart(next);
      const cur = useWorkspaceStore.getState().mt5Profile;
      useWorkspaceStore.getState().saveMt5Profile({ ...cur, autoStartOnBoot: next });
    } catch (err) {
      setAutostart(!next);
      setAutostartNote(extractErrorMessage(err));
    }
  };

  const os = detectDesktopOs();
  const startupLabel =
    os === 'macos' ? 'Launch Tavi on macOS sign-in' : os === 'linux' ? 'Launch Tavi on Linux login' : 'Launch Tavi on Windows startup';

  return (
    <div className="space-y-3 text-left">
      <div className="flex items-center justify-between gap-3">
        <div>
          <label htmlFor="onboarding-trader-name" className="text-[11.5px] font-medium text-white">
            What should we call you?
          </label>
          <p className="text-[10px] text-white/55">Optional local name for AI Chat &amp; Monthly Performance cards. Never leaves your device.</p>
        </div>
        <input
          id="onboarding-trader-name"
          type="text"
          maxLength={32}
          value={prefs.traderName}
          onChange={(e) => updatePrefs({ traderName: e.target.value })}
          placeholder="Your name or handle"
          className="h-[30px] w-[176px] rounded-[6px] border border-white/15 bg-black/55 px-2.5 text-[11.5px] text-white placeholder:text-white/35 outline-none focus:border-sky-400/70"
        />
      </div>

      <div>
        <div className="mb-1.5 text-[11px] font-medium text-white/85">App Theme</div>
        <AppThemePicker value={prefs.appTheme} onChange={handleTheme} />
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
        <span className="text-[11px] font-medium text-white/85">Motion &amp; Chart Feel</span>
        <div className="inline-flex rounded-[6px] border border-white/12 bg-black/45 p-0.5">
          {(['relaxed', 'snappy', 'reduced'] as MotionPreset[]).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => updatePrefs({ motionPreset: preset })}
              className={cn(
                'rounded-[4px] px-2.5 py-1 text-[10.5px] font-medium capitalize transition-colors cursor-pointer',
                prefs.motionPreset === preset ? 'bg-white text-black' : 'text-white/65 hover:text-white',
              )}
            >
              {preset}
            </button>
          ))}
        </div>
      </div>

      <div className="border-t border-white/10 pt-2.5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-medium text-white/85">{startupLabel}</div>
            <p className="text-[9.5px] text-white/50">
              Optional. Opens Tavi automatically when you sign in (changeable anytime in Settings).
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autostart}
            aria-label={startupLabel}
            onClick={() => void handleToggleAutostart()}
            className="inline-flex h-[26px] w-[38px] shrink-0 items-center justify-center rounded-full cursor-pointer"
          >
            <span className={cn('relative flex h-[20px] w-[36px] items-center rounded-full border p-[2px] transition-colors', autostart ? 'border-white bg-white' : 'border-white/25 bg-white/10')}>
              <span className={cn('h-[14px] w-[14px] rounded-full transition-transform duration-150', autostart ? 'translate-x-[16px] bg-black' : 'translate-x-0 bg-white/70')} />
            </span>
          </button>
        </div>
        {autostartNote && <p className="mt-1 text-[9.5px] text-amber-300/90">{autostartNote}</p>}
      </div>
    </div>
  );
}

interface VoiceStepProps {
  status: WhisperModelStatus | null;
  downloading: boolean;
  percent: number;
  error: string | null;
  isNative: boolean;
  onDownload: () => void;
  onCancel: () => void;
}

export function OnboardingVoiceStep({
  status, downloading, percent, error, isNative, onDownload, onCancel,
}: VoiceStepProps) {
  const sizeLabel = formatBytesMb(status?.installed ? status.installedBytes : (status?.totalBytes ?? 66_910_622));
  return (
    <div className="space-y-3 text-left">
      <div className="rounded-[9px] border border-white/12 bg-white/[0.03] p-3.5">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-white/15 bg-black/45">
            <Mic className="h-4 w-4 text-sky-300" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-white">Offline AI Voice Dictation</span>
              <span className="font-num text-[10px] text-white/55">Moonshine Base · ~{sizeLabel}</span>
            </div>
            <p className="mt-1 text-[10.5px] leading-relaxed text-white/65">
              Speak directly to Tavi AI Chat to mark levels, analyze setups, or build Pine strategies. 100% local English speech-to-text, zero cloud audio uploads.
            </p>
          </div>
        </div>

        <div className="mt-3.5 flex items-center gap-2">
          {status?.installed ? (
            <div className="inline-flex items-center gap-1.5 rounded-[6px] border border-bull/45 bg-bull/12 px-3 py-1.5 text-[11px] font-medium text-bull-bright">
              <Check className="h-3.5 w-3.5" />
              <span>Moonshine Base Installed ({sizeLabel})</span>
            </div>
          ) : downloading ? (
            <>
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-white" />
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/15">
                <div className="h-full bg-white transition-[width] duration-150" style={{ width: `${percent}%` }} />
              </div>
              <span className="font-num text-[10.5px] tabular-nums text-white">{percent}%</span>
              <button
                type="button"
                onClick={onCancel}
                className="inline-flex h-[26px] items-center gap-1 rounded-[5px] border border-white/15 bg-black/40 px-2 text-[10px] text-white/75 hover:text-white cursor-pointer"
              >
                <X className="h-3 w-3" /> Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={!isNative}
              onClick={onDownload}
              className="inline-flex h-[32px] items-center gap-1.5 rounded-[7px] border border-white/20 bg-white/10 px-3.5 text-[11.5px] font-medium text-white transition-colors hover:bg-white/18 disabled:opacity-40 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download Offline Voice (~{sizeLabel})</span>
            </button>
          )}
        </div>
        {error && <p className="mt-2 text-[10px] text-bear-bright">{error}</p>}
      </div>

      <p className="text-center text-[10.5px] text-white/50">
        Completely optional. You can download or remove the voice model anytime in Settings -&gt; AI &amp; Agent.
      </p>
    </div>
  );
}
