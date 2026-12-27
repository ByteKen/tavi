import { ExternalLink, Eye, EyeOff, Globe, Loader2, ShieldCheck, Wifi } from 'lucide-react';
import { DataProviderLogo } from '@/components/shared/data-provider-logo';
import { openExternalReleaseUrl } from '@/lib/updates/updater-client';
import { cn } from '@/lib/utils';
import type {
  DataProviderPreset, DataSourceKind, DataSourceTestResult, OandaEnvironment,
} from '@/lib/bridge/data-source-client';

export type OnboardingSourceChoice = DataSourceKind;

interface DataSourceStepProps {
  presets: DataProviderPreset[];
  selected: OnboardingSourceChoice;
  oandaEnv: OandaEnvironment;
  autoBootMt5: boolean;
  apiKey: string;
  showKey: boolean;
  testing: boolean;
  testResult: DataSourceTestResult | null;
  error: string | null;
  onSelect: (next: OnboardingSourceChoice) => void;
  onOandaEnvChange: (env: OandaEnvironment) => void;
  onToggleAutoBootMt5: () => void;
  onApiKeyChange: (val: string) => void;
  onToggleShowKey: () => void;
  onTest: () => void;
}

const OPTIONAL_API_KEYS: readonly DataSourceKind[] = ['twelvedata', 'alpaca', 'oanda'];

export function OnboardingDataSourceStep({
  presets, selected, oandaEnv, autoBootMt5, apiKey, showKey, testing, testResult, error,
  onSelect, onOandaEnvChange, onToggleAutoBootMt5, onApiKeyChange, onToggleShowKey, onTest,
}: DataSourceStepProps) {
  const isApiPath = selected !== 'mt5';
  const activeKeyPreset = presets.find((p) => p.id === selected && p.requiresKey);
  const keyCards = OPTIONAL_API_KEYS.map((id) => presets.find((p) => p.id === id)).filter((p): p is DataProviderPreset => Boolean(p));

  return (
    <div className="space-y-2.5 text-left">
      {/* Clean 2-world mode choice: Standalone Market Data APIs vs Dedicated MetaTrader 5 */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => onSelect('auto')}
          className={cn(
            'flex flex-col items-start rounded-[8px] border p-2.5 text-left transition-all cursor-pointer',
            isApiPath
              ? 'border-sky-400/80 bg-sky-400/14 ring-1 ring-sky-400/35'
              : 'border-white/12 bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.06]',
          )}
        >
          <div className="flex w-full items-center justify-between gap-1">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-white">
              <Globe className="h-3.5 w-3.5 text-white/85" />
              <span>Market Data APIs</span>
            </span>
            <span className="rounded-[3px] bg-bull/20 px-1.5 py-0.5 font-num text-[8px] font-semibold text-bull-bright">NO KEY</span>
          </div>
          <p className="mt-1 text-[9.5px] leading-snug text-white/70">
            Instant real-time Crypto (Binance, Coinbase, OKX) + optional FX, Gold &amp; Stock keys. No MT5 required.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onSelect('mt5')}
          className={cn(
            'flex flex-col items-start rounded-[8px] border p-2.5 text-left transition-all cursor-pointer',
            selected === 'mt5'
              ? 'border-sky-400/80 bg-sky-400/14 ring-1 ring-sky-400/35'
              : 'border-white/12 bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.06]',
          )}
        >
          <div className="flex w-full items-center justify-between gap-1">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-white">
              <DataProviderLogo provider="mt5" size="sm" />
              <span>MetaTrader 5</span>
            </span>
            <span className="rounded-[3px] border border-white/15 bg-black/40 px-1.5 py-0.5 font-num text-[8px] text-white/75">BROKER</span>
          </div>
          <p className="mt-1 text-[9.5px] leading-snug text-white/70">
            Dedicated local broker terminal with full broker symbol catalog &amp; live execution. Isolated from API feeds.
          </p>
        </button>
      </div>

      {isApiPath && (
        <div className="space-y-2 rounded-[8px] border border-white/12 bg-black/40 p-2.5">
          <div className="flex items-center justify-between gap-2 text-[10px]">
            <span className="text-white/75">Optional: add a free key to unlock Forex, Gold or US Stocks</span>
            <span className="font-num text-[9px] text-bull-bright">Crypto active</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {keyCards.map((p) => {
              const chosen = selected === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelect(chosen ? 'auto' : p.id)}
                  className={cn(
                    'rounded-[6px] border px-2 py-1.5 text-left transition-colors cursor-pointer',
                    chosen ? 'border-sky-400/75 bg-sky-400/15 text-white' : 'border-white/12 bg-white/[0.03] text-white/75 hover:border-white/25 hover:text-white',
                  )}
                >
                  <div className="flex items-center gap-1.5">
                    <DataProviderLogo provider={p.id} size="xs" />
                    <span className="truncate text-[10.5px] font-semibold">{p.shortLabel}</span>
                  </div>
                  <div className="truncate text-[9px] text-white/55">
                    {p.id === 'oanda' ? 'FX & Gold' : p.id === 'alpaca' ? 'US Stocks' : 'Multi-Asset'}
                  </div>
                </button>
              );
            })}
          </div>

          {activeKeyPreset && (
            <div className="space-y-2 border-t border-white/10 pt-2">
              <div className="flex items-center justify-between gap-2 text-[10px]">
                <span className="inline-flex items-center gap-1 text-white/80">
                  <ShieldCheck className="h-3 w-3 text-bull-bright" />
                  <span>Saved in OS Credential Vault</span>
                </span>
                {activeKeyPreset.signupUrl && (
                  <button
                    type="button"
                    onClick={() => void openExternalReleaseUrl(activeKeyPreset.signupUrl!)}
                    className="inline-flex items-center gap-1 text-sky-300 hover:text-white cursor-pointer"
                  >
                    <span>{activeKeyPreset.id === 'oanda' ? 'v20 API Docs' : 'Get Free Key'}</span>
                    <ExternalLink className="h-2.5 w-2.5" />
                  </button>
                )}
              </div>
              {activeKeyPreset.id === 'oanda' && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    {(['practice', 'live'] as const).map((env) => (
                      <button
                        key={env}
                        type="button"
                        onClick={() => onOandaEnvChange(env)}
                        className={cn(
                          'rounded-[5px] border px-2 py-0.5 text-[10px] font-medium transition-colors cursor-pointer',
                          oandaEnv === env ? 'border-white bg-white text-black' : 'border-white/15 bg-black/35 text-white/70 hover:text-white',
                        )}
                      >
                        {env === 'practice' ? 'Practice' : 'Live'}
                      </button>
                    ))}
                  </div>
                  <p className="text-[9.5px] leading-snug text-white/55">
                    Requires an eligible US/UK/EU/AU/SG/CA fxTrade account (API tokens are unavailable on OGM demos).
                  </p>
                </div>
              )}
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => onApiKeyChange(e.target.value)}
                    placeholder={activeKeyPreset.keyPlaceholder ?? `Paste ${activeKeyPreset.name} API key...`}
                    className="h-[28px] w-full rounded-[6px] border border-white/15 bg-black/55 pl-2.5 pr-7 font-num text-[10.5px] text-white placeholder:text-white/35 outline-none focus:border-sky-400/70"
                  />
                  <button
                    type="button"
                    aria-label={showKey ? 'Hide key' : 'Show key'}
                    onClick={onToggleShowKey}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-white/45 hover:text-white cursor-pointer"
                  >
                    {showKey ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                  </button>
                </div>
                <button
                  type="button"
                  disabled={!apiKey.trim() || testing}
                  onClick={onTest}
                  className="inline-flex h-[28px] items-center gap-1 rounded-[6px] border border-white/15 bg-white/10 px-2.5 text-[10.5px] font-medium text-white hover:bg-white/15 disabled:opacity-40 cursor-pointer"
                >
                  {testing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wifi className="h-3 w-3" />}
                  <span>Test</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {selected === 'mt5' && (
        <div className="flex items-center justify-between gap-3 rounded-[8px] border border-white/12 bg-black/40 px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-medium text-white">Auto-start MT5 when Tavi opens</div>
            <p className="mt-0.5 text-[9.5px] leading-snug text-white/60">
              Silently boots your saved MetaTrader 5 account hidden in the background on launch.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoBootMt5}
            aria-label="Auto-start MT5 when Tavi opens"
            onClick={onToggleAutoBootMt5}
            className="inline-flex h-[26px] w-[38px] shrink-0 items-center justify-center rounded-full cursor-pointer"
          >
            <span className={cn('relative flex h-[20px] w-[36px] items-center rounded-full border p-[2px] transition-colors', autoBootMt5 ? 'border-white bg-white' : 'border-white/25 bg-white/10')}>
              <span className={cn('h-[14px] w-[14px] rounded-full transition-transform duration-150', autoBootMt5 ? 'translate-x-[16px] bg-black' : 'translate-x-0 bg-white/70')} />
            </span>
          </button>
        </div>
      )}

      {testResult && (
        <div className={cn('rounded-[6px] border px-2.5 py-1.5 font-num text-[10px]', testResult.ok ? 'border-bull/45 bg-bull/12 text-bull-bright' : 'border-bear/45 bg-bear/12 text-bear-bright')}>
          {testResult.detail} ({testResult.latencyMs}ms)
        </div>
      )}
      {error && <div className="rounded-[6px] border border-bear/45 bg-bear/12 px-2.5 py-1.5 text-[10px] text-bear-bright">{error}</div>}
    </div>
  );
}
