import { Check, Globe, Layers, Loader2, RotateCcw } from 'lucide-react';
import { DataProviderLogo } from '@/components/shared/data-provider-logo';
import { cn } from '@/lib/utils';
import { SETTINGS_FOCUS_RING, SettingsSection } from './settings-primitives';
import type { DataSourceKind } from '@/lib/bridge/data-source-client';
import type { BridgeStatus } from '@/lib/market/market.types';

interface DataSourceModeSectionProps {
  liveSource: DataSourceKind;
  selectedSource: DataSourceKind;
  bridge: BridgeStatus;
  notice: string | null;
  hasPendingChanges?: boolean;
  switching?: boolean;
  cooldownSec?: number;
  onSelectMode: (next: DataSourceKind) => void;
}

export function DataSourceModeSection({
  liveSource, selectedSource, bridge, notice, hasPendingChanges = false, switching = false, cooldownSec = 0, onSelectMode,
}: DataSourceModeSectionProps) {
  const viewingMt5 = selectedSource === 'mt5';
  const liveIsMt5 = liveSource === 'mt5';
  const apiBadge = viewingMt5
    ? (!liveIsMt5 ? (liveSource === 'auto' ? 'ACTIVE' : liveSource.toUpperCase()) : 'STANDALONE')
    : (selectedSource === 'auto' ? 'COMBINED' : selectedSource.toUpperCase());

  const trailing = switching ? (
    <span className="inline-flex items-center gap-1 font-num text-[10px] text-sky-400">
      <Loader2 className="h-3 w-3 animate-spin" />
      <span>Applying...</span>
    </span>
  ) : hasPendingChanges ? (
    <span className="font-num text-[10px] text-amber-300">Unsaved changes</span>
  ) : cooldownSec > 0 ? (
    <span className="font-num text-[10px] text-amber-300">
      {notice ? `${notice} · ` : ''}Wait {cooldownSec}s
    </span>
  ) : notice ? (
    <span className="font-num text-[10px] text-bull-bright">{notice}</span>
  ) : null;

  return (
    <SettingsSection title="Workspace Feed Architecture" icon={<Layers className="h-3.5 w-3.5 text-ink" />} trailing={trailing}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => onSelectMode('mt5')}
          className={cn(
            'flex flex-col items-start rounded-[6px] border p-3 text-left transition-colors cursor-pointer',
            SETTINGS_FOCUS_RING,
            viewingMt5 ? 'border-accent bg-active/55 ring-1 ring-accent/35' : 'border-line bg-surface hover:border-line-focus',
          )}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[11.5px] font-semibold text-ink">
              <DataProviderLogo provider="mt5" size="md" />
              <span>MetaTrader 5 (Broker)</span>
            </span>
            <span className="flex shrink-0 items-center gap-1">
              {liveIsMt5 && <span className="rounded-[3px] bg-bull/15 px-1.5 py-0.5 font-num text-[8.5px] font-semibold text-bull-bright">ACTIVE</span>}
              <span className="rounded-[3px] border border-line bg-elevated px-1.5 py-0.5 font-num text-[8.5px] text-ink-secondary">
                {bridge.connected ? 'CONNECTED' : 'EXECUTION'}
              </span>
            </span>
          </div>
          <p className="mt-1.5 text-[10.5px] leading-snug text-ink-muted">
            Dedicated local broker symbol catalog, exact broker spreads, and live order execution. Isolated from external APIs.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onSelectMode(liveIsMt5 ? 'auto' : liveSource)}
          className={cn(
            'flex flex-col items-start rounded-[6px] border p-3 text-left transition-colors cursor-pointer',
            SETTINGS_FOCUS_RING,
            !viewingMt5 ? 'border-accent bg-active/55 ring-1 ring-accent/35' : 'border-line bg-surface hover:border-line-focus',
          )}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[11.5px] font-semibold text-ink">
              <span className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[5px] border border-line-focus bg-elevated">
                <Globe className="h-3.5 w-3.5 text-ink" />
              </span>
              <span>Market Data APIs</span>
            </span>
            <span className="flex shrink-0 items-center gap-1">
              {!liveIsMt5 && <span className="rounded-[3px] bg-bull/15 px-1.5 py-0.5 font-num text-[8.5px] font-semibold text-bull-bright">ACTIVE</span>}
              <span className="rounded-[3px] border border-line bg-elevated px-1.5 py-0.5 font-num text-[8.5px] text-ink-secondary">
                {apiBadge}
              </span>
            </span>
          </div>
          <p className="mt-1.5 text-[10.5px] leading-snug text-ink-muted">
            Standalone charting &amp; backtesting with zero MT5 dependency. Combines free crypto venues + optional FX/Gold/Stock API keys.
          </p>
        </button>
      </div>
    </SettingsSection>
  );
}

interface DataSourceApplyBarProps {
  summary: string;
  switching: boolean;
  cooldownSec: number;
  onReset: () => void;
  onApply: () => void;
}

export function DataSourceApplyBar({ summary, switching, cooldownSec, onReset, onApply }: DataSourceApplyBarProps) {
  const disabled = switching || cooldownSec > 0;
  return (
    <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-[7px] border border-accent/55 bg-surface/96 px-3 py-2 shadow-xl backdrop-blur-sm">
      <div className="min-w-0 flex-1 text-[10.5px] text-ink-secondary">
        <span className="font-semibold text-ink">Pending feed change: </span>
        <span className="font-num text-amber-300">{summary}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          disabled={switching}
          onClick={onReset}
          className={cn('inline-flex h-[28px] items-center gap-1 rounded-[5px] border border-line bg-elevated px-2.5 text-[10.5px] font-medium text-ink-secondary hover:border-line-focus hover:text-ink disabled:opacity-45 cursor-pointer', SETTINGS_FOCUS_RING)}
        >
          <RotateCcw className="h-3 w-3" />
          <span>Reset</span>
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={onApply}
          className={cn('inline-flex h-[28px] items-center gap-1.5 rounded-[5px] bg-white px-3 text-[11px] font-semibold text-black hover:bg-neutral-200 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer', SETTINGS_FOCUS_RING)}
        >
          {switching ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
          <span>{switching ? 'Applying...' : cooldownSec > 0 ? `Wait ${cooldownSec}s` : 'Apply Changes'}</span>
        </button>
      </div>
    </div>
  );
}
