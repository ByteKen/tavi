import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Gauge, Lock, Move, RotateCcw, SlidersHorizontal, Tag, User, Volume2, VolumeX } from 'lucide-react';
import { playAlertChime } from '@/lib/alerts/alert-utils';
import { clearAllSavedViewports } from '@/lib/persistence/chart-state-storage';
import { cn } from '@/lib/utils';
import { useDrawingPrefsStore } from '@/stores/drawing-prefs-state';
import { useUiPrefsStore } from '@/stores/ui-prefs-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { DesktopShellSettingsSection } from './desktop-shell-settings-section';
import {
  SETTINGS_FOCUS_RING, SETTINGS_INPUT_CLASS, SettingsSection, SettingsSegmentedControl, SettingsSwitch,
} from './settings-primitives';
import type { MotionPreset, ZoomSpeed } from '@/stores/ui-prefs-state';

interface WorkspaceTabViewProps {
  shellRevision?: number;
  onShellPrefChange?: (nextAutostart?: boolean) => void;
}

const MOTION_HINTS: Record<MotionPreset, string> = {
  relaxed: 'Long smooth chart inertia, softer autoscale glide, and relaxed UI motion.',
  snappy: 'Tight chart inertia brake, fast zoom response, and crisp UI transitions.',
  reduced: 'Instant chart snaps with zero inertia, shimmers, or ambient motion.',
};

export function WorkspaceTabView({
  shellRevision = 0,
  onShellPrefChange,
}: WorkspaceTabViewProps) {
  const chartPanMode = useWorkspaceStore((s) => s.chartPanMode);
  const setChartPanMode = useWorkspaceStore((s) => s.setChartPanMode);
  const requestChartViewReset = useWorkspaceStore((s) => s.requestChartViewReset);
  const setBarPos = useDrawingPrefsStore((s) => s.setBarPos);
  const uiPrefs = useUiPrefsStore((s) => s.prefs);
  const updateUiPrefs = useUiPrefsStore((s) => s.updatePrefs);
  const [notice, setNotice] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const soundLabelId = useId();
  const soundDetailId = useId();

  const flash = useCallback((msg: string) => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    setNotice(msg);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setNotice(null);
    }, 2000);
  }, []);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  const actionBtn = cn(
    'inline-flex h-[28px] items-center gap-1.5 rounded-[5px] border border-line bg-elevated px-2.5 text-[10.5px] text-ink-secondary transition-colors hover:border-line-focus hover:text-ink cursor-pointer',
    SETTINGS_FOCUS_RING,
  );

  return (
    <div className="flex flex-col gap-3.5">
      <SettingsSection title="Profile" icon={<User className="h-3.5 w-3.5 text-ink" />}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <label htmlFor="settings-trader-name" className="text-[11.5px] font-medium text-ink">
              What should we call you?
            </label>
            <div className="mt-0.5 text-[10.5px] leading-snug text-ink-muted">
              Optional local name for AI Chat greetings &amp; Monthly Performance cards. Leave blank to hide.
            </div>
          </div>
          <input
            id="settings-trader-name"
            type="text"
            maxLength={32}
            value={uiPrefs.traderName}
            onChange={(e) => updateUiPrefs({ traderName: e.target.value })}
            placeholder="Your name or handle"
            className={cn(SETTINGS_INPUT_CLASS, 'w-[180px]')}
          />
        </div>
      </SettingsSection>

      <SettingsSection
        title="Feel & Responsiveness"
        icon={<Gauge className="h-3.5 w-3.5 text-ink" />}
        padded={false}
        trailing={
          notice ? (
            <span role="status" aria-live="polite" className="font-num text-[10px] text-bull-bright">
              {notice}
            </span>
          ) : null
        }
      >
        <div className="divide-y divide-line-muted">
          <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-[11.5px] font-medium text-ink">Motion &amp; Feel</div>
              <div className="mt-0.5 text-[10.5px] leading-snug text-ink-muted">
                {MOTION_HINTS[uiPrefs.motionPreset]}
              </div>
            </div>
            <SettingsSegmentedControl<MotionPreset>
              ariaLabel="Motion and feel preset"
              value={uiPrefs.motionPreset}
              onChange={(motionPreset) => {
                updateUiPrefs({ motionPreset });
                flash(`Motion set to ${motionPreset}`);
              }}
              options={[
                { id: 'relaxed', label: 'Relaxed' },
                { id: 'snappy', label: 'Snappy' },
                { id: 'reduced', label: 'Reduced' },
              ]}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-[11.5px] font-medium text-ink">Chart Zoom Speed</div>
              <div className="mt-0.5 text-[10.5px] leading-snug text-ink-muted">
                Adjust mouse-wheel and trackpad zoom sensitivity on the chart canvas.
              </div>
            </div>
            <SettingsSegmentedControl<ZoomSpeed>
              ariaLabel="Chart zoom speed"
              value={uiPrefs.zoomSpeed}
              onChange={(zoomSpeed) => {
                updateUiPrefs({ zoomSpeed });
                flash(`Zoom speed set to ${zoomSpeed}`);
              }}
              options={[
                { id: 'gentle', label: 'Gentle' },
                { id: 'normal', label: 'Normal' },
                { id: 'fast', label: 'Fast' },
              ]}
            />
          </div>

          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
            <div className="min-w-0 flex-1">
              <div id={soundLabelId} className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-ink">
                {uiPrefs.alertSounds ? <Volume2 className="h-3.5 w-3.5 text-ink-secondary" /> : <VolumeX className="h-3.5 w-3.5 text-ink-muted" />}
                <span>Alert Chime Sounds</span>
              </div>
              <div id={soundDetailId} className="mt-0.5 text-[10.5px] leading-snug text-ink-muted">
                Play an audio chime when price alerts or AI watches trigger.
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  playAlertChime(true);
                  flash('Played alert chime preview');
                }}
                className={cn(
                  'inline-flex h-[26px] items-center gap-1 rounded-[5px] border border-line bg-elevated px-2 text-[10.5px] font-medium text-ink-secondary transition-colors hover:border-line-focus hover:text-ink cursor-pointer',
                  SETTINGS_FOCUS_RING,
                )}
              >
                <Volume2 className="h-3 w-3" />
                <span>Preview</span>
              </button>
              <SettingsSwitch
                checked={uiPrefs.alertSounds}
                ariaLabelledBy={soundLabelId}
                ariaDescribedBy={soundDetailId}
                onToggle={() => {
                  const next = !uiPrefs.alertSounds;
                  updateUiPrefs({ alertSounds: next });
                  flash(next ? 'Alert chimes enabled' : 'Alert chimes muted');
                }}
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-ink">
                <Tag className="h-3.5 w-3.5 text-ink-secondary" />
                <span>Post-Trade Quick-Tag Prompt</span>
              </div>
              <div className="mt-0.5 text-[10.5px] leading-snug text-ink-muted">
                Show a dismissible 1-click Setup &amp; Mistake tag card after live MT5 positions close (skipped in Paper &amp; Replay).
              </div>
            </div>
            <SettingsSwitch
              checked={uiPrefs.postTradeQuickTag}
              ariaLabel="Toggle post-trade quick-tag prompt"
              onToggle={() => {
                const next = !uiPrefs.postTradeQuickTag;
                updateUiPrefs({ postTradeQuickTag: next });
                flash(next ? 'Post-trade quick-tag enabled' : 'Post-trade quick-tag muted');
              }}
            />
          </div>
        </div>
      </SettingsSection>

      <SettingsSection
        title="Chart Navigation & Layout"
        icon={<SlidersHorizontal className="h-3.5 w-3.5 text-ink" />}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[11.5px] font-medium text-ink">Default Pan Mode</div>
            <div className="mt-0.5 text-[10.5px] leading-snug text-ink-muted">
              Saved across restarts with per-symbol/timeframe zoom &amp; scroll position.
            </div>
          </div>
          <SettingsSegmentedControl
            ariaLabel="Default chart pan mode"
            value={chartPanMode}
            onChange={setChartPanMode}
            options={[
              { id: 'fixed', label: 'Fixed (Auto Y)', icon: <Lock className="h-3 w-3" /> },
              { id: 'free', label: 'Free Pan (2D)', icon: <Move className="h-3 w-3" /> },
            ]}
          />
        </div>

        <div className="mt-3 flex flex-wrap gap-2 border-t border-line-muted pt-3">
          <button
            type="button"
            onClick={() => { clearAllSavedViewports(); requestChartViewReset(); flash('Cleared saved viewports'); }}
            className={actionBtn}
          >
            <RotateCcw className="h-3 w-3" /> Reset Saved Viewports
          </button>
          <button
            type="button"
            onClick={() => { setBarPos(null); flash('Reset favorites bar position'); }}
            className={actionBtn}
          >
            <RotateCcw className="h-3 w-3" /> Reset Favorites Bar
          </button>
        </div>
      </SettingsSection>

      <DesktopShellSettingsSection onFlash={flash} revision={shellRevision} onPrefChange={onShellPrefChange} />
    </div>
  );
}
