import { Check, ExternalLink, Eye, EyeOff, Loader2, Plug, ShieldCheck, Trash2, Wifi } from 'lucide-react';
import { DataProviderLogo } from '@/components/shared/data-provider-logo';
import { openExternalReleaseUrl } from '@/lib/updates/updater-client';
import { cn } from '@/lib/utils';
import { SETTINGS_FOCUS_RING, SETTINGS_INPUT_CLASS, SettingsSection, SettingsSegmentedControl } from './settings-primitives';
import type {
  DataProviderPreset, DataSourceKeyStatus, DataSourceTestResult, OandaEnvironment,
} from '@/lib/bridge/data-source-client';
import type { BridgeStatus } from '@/lib/market/market.types';

interface DataSourceKeyEditorProps {
  preset: DataProviderPreset;
  keyStatus?: DataSourceKeyStatus;
  bridge: BridgeStatus;
  oandaEnv: OandaEnvironment;
  statusDetail: string;
  apiKeyDraft: string;
  showKey: boolean;
  busy: 'save' | 'test' | 'delete' | null;
  testResult: DataSourceTestResult | null;
  error: string | null;
  onDraftChange: (v: string) => void;
  onToggleShow: () => void;
  onOandaEnvChange: (env: OandaEnvironment) => void;
  onSaveKey: () => void;
  onDeleteKey: () => void;
  onTest: () => void;
  onOpenMt5: () => void;
}

export function DataSourceKeyEditor({
  preset, keyStatus, bridge, oandaEnv, statusDetail, apiKeyDraft, showKey, busy, testResult, error,
  onDraftChange, onToggleShow, onOandaEnvChange, onSaveKey, onDeleteKey, onTest, onOpenMt5,
}: DataSourceKeyEditorProps) {
  return (
    <SettingsSection
      title={`${preset.name} Details`}
      icon={<DataProviderLogo provider={preset.id} size="sm" />}
      trailing={
        preset.signupUrl ? (
          <button
            type="button"
            onClick={() => void openExternalReleaseUrl(preset.signupUrl!)}
            className="inline-flex items-center gap-1 text-[10.5px] text-sky-400 hover:text-sky-300 cursor-pointer"
          >
            <span>{preset.id === 'oanda' ? 'v20 API Docs' : 'Get Free Key'}</span>
            <ExternalLink className="h-3 w-3" />
          </button>
        ) : null
      }
    >
      <div className="flex flex-col gap-3">
        <div className="text-[10.5px] text-ink-muted">{preset.rateLimitNote}</div>

        {preset.id === 'mt5' ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-line bg-surface px-3 py-2.5">
            <span className="text-[11px] text-ink-secondary">
              {bridge.connected ? `Connected to ${bridge.accountLabel} (${bridge.serverName})` : 'MetaTrader 5 is currently disconnected.'}
            </span>
            <button
              type="button"
              onClick={onOpenMt5}
              className={cn('inline-flex h-[28px] items-center gap-1.5 rounded-[5px] bg-white px-3 text-[11px] font-semibold text-black hover:bg-neutral-200 cursor-pointer', SETTINGS_FOCUS_RING)}
            >
              <Plug className="h-3 w-3" />
              <span>Open MT5 Account Manager</span>
            </button>
          </div>
        ) : (
          <>
            {preset.id === 'oanda' && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-ink">OANDA Environment</span>
                <SettingsSegmentedControl<OandaEnvironment>
                  ariaLabel="OANDA account environment"
                  value={oandaEnv}
                  onChange={onOandaEnvChange}
                  options={[{ id: 'practice', label: 'Practice' }, { id: 'live', label: 'Live' }]}
                />
              </div>
            )}

            {preset.requiresKey && (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between text-[10.5px]">
                  <span className="inline-flex items-center gap-1.5 text-ink-secondary">
                    <ShieldCheck className="h-3.5 w-3.5 text-bull-bright" />
                    <span>OS Credential Vault</span>
                  </span>
                  <span className="font-num text-ink-muted">
                    {keyStatus?.configured ? `Saved (${keyStatus.keyHint ?? '••••'})` : 'Not configured'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={apiKeyDraft}
                      onChange={(e) => onDraftChange(e.target.value)}
                      placeholder={keyStatus?.configured ? 'Paste new key to replace...' : (preset.keyPlaceholder ?? `Paste ${preset.name} API key...`)}
                      className={cn(SETTINGS_INPUT_CLASS, 'w-full pr-8 font-num')}
                    />
                    <button
                      type="button"
                      aria-label={showKey ? 'Hide API key' : 'Show API key'}
                      onClick={onToggleShow}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink cursor-pointer"
                    >
                      {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={!apiKeyDraft.trim() || busy !== null}
                    onClick={onSaveKey}
                    className={cn('inline-flex h-[30px] items-center gap-1 rounded-[5px] bg-white px-3 text-[11px] font-semibold text-black hover:bg-neutral-200 disabled:opacity-40 cursor-pointer', SETTINGS_FOCUS_RING)}
                  >
                    {busy === 'save' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                    <span>Save</span>
                  </button>
                  {keyStatus?.configured && (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={onDeleteKey}
                      title="Delete saved API key"
                      className={cn('inline-flex h-[30px] w-[30px] items-center justify-center rounded-[5px] border border-line bg-surface text-ink-secondary hover:border-bear/60 hover:text-bear-bright disabled:opacity-40 cursor-pointer', SETTINGS_FOCUS_RING)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-muted pt-2.5">
              <div className="text-[10.5px] text-ink-muted">
                Read-only charting &amp; backtest feed. Active: <span className="text-ink-secondary">{statusDetail}</span>
              </div>
              <button
                type="button"
                disabled={busy !== null || (preset.requiresKey && !keyStatus?.configured && !apiKeyDraft.trim())}
                onClick={onTest}
                className={cn('inline-flex h-[28px] items-center gap-1.5 rounded-[5px] border border-line bg-elevated px-2.5 text-[10.5px] font-medium text-ink hover:border-line-focus disabled:opacity-40 cursor-pointer', SETTINGS_FOCUS_RING)}
              >
                {busy === 'test' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wifi className="h-3 w-3" />}
                <span>Test Connection</span>
              </button>
            </div>
          </>
        )}

        {testResult && (
          <div className={cn('rounded-[5px] border px-2.5 py-2 font-num text-[10.5px]', testResult.ok ? 'border-bull/40 bg-bull/10 text-bull-bright' : 'border-bear/45 bg-bear/10 text-bear-bright')}>
            {testResult.detail} ({testResult.latencyMs}ms)
          </div>
        )}
        {error && <div role="alert" className="rounded-[5px] border border-bear/45 bg-bear/10 px-2.5 py-2 text-[10.5px] text-bear-bright">{error}</div>}
      </div>
    </SettingsSection>
  );
}
