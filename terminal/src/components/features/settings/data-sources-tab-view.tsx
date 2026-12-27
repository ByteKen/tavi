import { useEffect, useState } from 'react';
import { Plug, ShieldCheck } from 'lucide-react';
import { clearMarketDatasets } from '@/hooks/use-market-stream';
import { extractErrorMessage } from '@/lib/bridge/mt5-client';
import { cn } from '@/lib/utils';
import { useDataSourceStore } from '@/stores/data-source-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { DataSourceKeyEditor } from './data-source-key-editor';
import { DataSourceApplyBar, DataSourceModeSection } from './data-source-mode-section';
import { DataSourceProvidersSection } from './data-source-providers-section';
import { SETTINGS_FOCUS_RING, SettingsSection } from './settings-primitives';
import type { DataSourceConfig, DataSourceKind, DataSourceTestResult, OandaEnvironment } from '@/lib/bridge/data-source-client';

function describeMode(src: DataSourceKind): string {
  if (src === 'mt5') return 'MetaTrader 5';
  if (src === 'auto') return 'Market Data APIs (Combined)';
  if (src === 'twelvedata') return 'Twelve Data';
  return src.toUpperCase();
}

export function DataSourcesTabView() {
  const {
    config, presets, keyStatuses, status, switching, switchCooldownUntil, hydrate,
    applyDataSourceConfig, saveApiKey, deleteApiKey, testConnection,
  } = useDataSourceStore();
  const bridge = useWorkspaceStore((s) => s.bridge);
  const symbol = useWorkspaceStore((s) => s.symbol);
  const setSymbol = useWorkspaceStore((s) => s.setSymbol);
  const setConnectModalOpen = useWorkspaceStore((s) => s.setConnectModalOpen);
  const closeSettingsModal = useWorkspaceStore((s) => s.closeSettingsModal);

  const [draft, setDraft] = useState<DataSourceConfig>(() => ({
    ...config, enabledSources: [...config.enabledSources], disabledSources: [...(config.disabledSources ?? [])],
  }));
  const [inspected, setInspected] = useState<DataSourceKind>(() => (
    config.activeSource !== 'mt5' && config.activeSource !== 'auto' ? config.activeSource : 'twelvedata'
  ));
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState<'save' | 'test' | 'delete' | null>(null);
  const [testResult, setTestResult] = useState<DataSourceTestResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const configSig = `${config.activeSource}|${config.oandaEnv}|${config.enabledSources.join(',')}|${(config.disabledSources ?? []).join(',')}`;
  const draftSig = `${draft.activeSource}|${draft.oandaEnv}|${draft.enabledSources.join(',')}|${(draft.disabledSources ?? []).join(',')}`;
  const hasPendingChanges = draftSig !== configSig;

  useEffect(() => { void hydrate(); }, [hydrate]);
  useEffect(() => {
    setDraft({ ...config, enabledSources: [...config.enabledSources], disabledSources: [...(config.disabledSources ?? [])] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configSig]);

  useEffect(() => {
    if (switchCooldownUntil <= Date.now()) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      const cur = Date.now();
      setNowMs(cur);
      if (cur >= switchCooldownUntil) window.clearInterval(id);
    }, 250);
    return () => window.clearInterval(id);
  }, [switchCooldownUntil]);

  const cooldownSec = Math.max(0, Math.ceil((switchCooldownUntil - nowMs) / 1000));
  const viewingMt5 = draft.activeSource === 'mt5';
  const apiPresets = presets.filter((p) => p.id !== 'auto' && p.id !== 'mt5');
  const inspectedPreset = apiPresets.find((p) => p.id === inspected) ?? apiPresets[0];
  const inspectedKeyStatus = keyStatuses.find((k) => k.provider === inspectedPreset?.id);

  const stageMode = (next: DataSourceKind) => {
    setError(null); setNotice(null);
    setDraft((d) => ({ ...d, activeSource: next }));
    if (next !== 'mt5' && next !== 'auto') setInspected(next);
  };

  const toggleDraftFeed = (provider: DataSourceKind, requiresKey: boolean) => {
    setError(null); setNotice(null);
    setDraft((d) => {
      const curDisabled = d.disabledSources ?? [];
      if (requiresKey) {
        const paused = curDisabled.includes(provider);
        const nextDisabled = paused ? curDisabled.filter((p) => p !== provider) : [...curDisabled, provider];
        return { ...d, disabledSources: nextDisabled };
      }
      const has = d.enabledSources.includes(provider);
      const next = has ? d.enabledSources.filter((s) => s !== provider) : [...d.enabledSources, provider];
      return next.length > 0 ? { ...d, enabledSources: next } : d;
    });
  };

  const handleApplyChanges = async () => {
    if (!hasPendingChanges) return;
    setError(null); setTestResult(null);
    try {
      const outcome = await applyDataSourceConfig(draft);
      if (!outcome.switched) {
        if (outcome.cooldownRemainingMs && outcome.cooldownRemainingMs > 0) {
          setNotice(`Wait ${Math.ceil(outcome.cooldownRemainingMs / 1000)}s before switching again`);
        }
        return;
      }
      clearMarketDatasets();
      const next = draft.activeSource;
      const nextDisabled = new Set(draft.disabledSources ?? []);
      if (next !== 'mt5' && /^(XAU|GOLD|EUR|GBP|USDJPY|US30|NAS100)/i.test(symbol)) {
        const hasFxKey = Boolean(keyStatuses.find((k) => (k.provider === 'oanda' || k.provider === 'twelvedata') && k.configured && !nextDisabled.has(k.provider)));
        if (!hasFxKey && (next === 'auto' || next === 'binance' || next === 'coinbase' || next === 'okx')) {
          setSymbol(next === 'coinbase' ? 'BTC-USD' : next === 'okx' ? 'BTC-USDT' : 'BTCUSD');
        }
      }
      setNotice(`Applied: ${describeMode(next)}`);
    } catch (err) { setError(extractErrorMessage(err)); }
  };

  const handleResetDraft = () => {
    setDraft({ ...config, enabledSources: [...config.enabledSources], disabledSources: [...(config.disabledSources ?? [])] });
    setError(null); setNotice(null);
  };

  const handleSaveKey = async () => {
    if (!inspectedPreset || !apiKeyDraft.trim()) return;
    setBusy('save'); setError(null); setNotice(null);
    try { await saveApiKey(inspectedPreset.id, apiKeyDraft); setApiKeyDraft(''); setNotice(`Saved ${inspectedPreset.name} key to OS Credential Vault`); }
    catch (err) { setError(extractErrorMessage(err)); }
    finally { setBusy(null); }
  };

  const handleDeleteKey = async () => {
    if (!inspectedPreset) return;
    setBusy('delete'); setError(null); setNotice(null); setTestResult(null);
    try { await deleteApiKey(inspectedPreset.id); setNotice(`Removed ${inspectedPreset.name} key`); }
    catch (err) { setError(extractErrorMessage(err)); }
    finally { setBusy(null); }
  };

  const handleTest = async () => {
    if (!inspectedPreset) return;
    setBusy('test'); setError(null); setNotice(null);
    try { setTestResult(await testConnection(inspectedPreset.id, { apiKeyOverride: apiKeyDraft.trim() || undefined, oandaEnv: draft.oandaEnv })); }
    catch (err) { setError(extractErrorMessage(err)); }
    finally { setBusy(null); }
  };

  const pendingSummary = draft.activeSource !== config.activeSource
    ? `${describeMode(config.activeSource)} -> ${describeMode(draft.activeSource)}`
    : draft.oandaEnv !== config.oandaEnv
      ? `OANDA ${draft.oandaEnv === 'live' ? 'Live' : 'Practice'}`
      : 'Active combined feeds updated';

  return (
    <div className="flex flex-col gap-3.5">
      <DataSourceModeSection
        liveSource={config.activeSource} selectedSource={draft.activeSource} bridge={bridge}
        notice={notice} hasPendingChanges={hasPendingChanges} switching={switching} cooldownSec={cooldownSec}
        onSelectMode={stageMode}
      />

      {viewingMt5 ? (
        <SettingsSection title="MetaTrader 5 Broker Connection" icon={<ShieldCheck className="h-3.5 w-3.5 text-bull-bright" />}>
          <div className="flex flex-col gap-3">
            <p className="text-[10.5px] leading-relaxed text-ink-muted">
              MT5 runs exclusively against your connected broker terminal so ticks, candles, backtest history, and order fills never collide with external API feeds.
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-line bg-surface px-3 py-2.5">
              <span className="text-[11px] text-ink-secondary">
                {bridge.connected ? `Connected to ${bridge.accountLabel} (${bridge.serverName})` : 'MetaTrader 5 is currently disconnected.'}
              </span>
              <button
                type="button"
                onClick={() => { closeSettingsModal(); setConnectModalOpen(true); }}
                className={cn('inline-flex h-[28px] items-center gap-1.5 rounded-[5px] bg-white px-3 text-[11px] font-semibold text-black hover:bg-neutral-200 cursor-pointer', SETTINGS_FOCUS_RING)}
              >
                <Plug className="h-3 w-3" />
                <span>Open MT5 Account Manager</span>
              </button>
            </div>
          </div>
        </SettingsSection>
      ) : (
        <>
          <DataSourceProvidersSection
            draft={draft} apiPresets={apiPresets} keyStatuses={keyStatuses} inspectedId={inspectedPreset?.id}
            onRestoreAuto={() => stageMode('auto')} onToggleFeed={toggleDraftFeed}
            onInspect={(id) => { setInspected(id); setTestResult(null); setError(null); setApiKeyDraft(''); }}
            onPin={stageMode}
          />

          {inspectedPreset && (
            <DataSourceKeyEditor
              preset={inspectedPreset} keyStatus={inspectedKeyStatus} bridge={bridge} oandaEnv={draft.oandaEnv}
              statusDetail={status.detail} apiKeyDraft={apiKeyDraft} showKey={showKey} busy={busy}
              testResult={testResult} error={error} onDraftChange={setApiKeyDraft} onToggleShow={() => setShowKey((v) => !v)}
              onOandaEnvChange={(env: OandaEnvironment) => { setError(null); setDraft((d) => ({ ...d, oandaEnv: env })); }}
              onSaveKey={() => void handleSaveKey()} onDeleteKey={() => void handleDeleteKey()}
              onTest={() => void handleTest()} onOpenMt5={() => { closeSettingsModal(); setConnectModalOpen(true); }}
            />
          )}
        </>
      )}

      {hasPendingChanges && (
        <DataSourceApplyBar
          summary={pendingSummary} switching={switching} cooldownSec={cooldownSec}
          onReset={handleResetDraft} onApply={() => void handleApplyChanges()}
        />
      )}
    </div>
  );
}
