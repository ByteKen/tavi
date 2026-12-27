import { Check, Database, Pin } from 'lucide-react';
import { DataProviderLogo } from '@/components/shared/data-provider-logo';
import { cn } from '@/lib/utils';
import { SETTINGS_FOCUS_RING, SettingsSection } from './settings-primitives';
import type {
  DataProviderPreset,
  DataSourceConfig,
  DataSourceKeyStatus,
  DataSourceKind,
} from '@/lib/bridge/data-source-client';

const ZERO_KEY_VENUES: readonly DataSourceKind[] = ['binance', 'coinbase', 'okx'];

interface DataSourceProvidersSectionProps {
  draft: DataSourceConfig;
  apiPresets: readonly DataProviderPreset[];
  keyStatuses: readonly DataSourceKeyStatus[];
  inspectedId?: DataSourceKind;
  onRestoreAuto: () => void;
  onToggleFeed: (provider: DataSourceKind, requiresKey: boolean) => void;
  onInspect: (provider: DataSourceKind) => void;
  onPin: (provider: DataSourceKind) => void;
}

export function DataSourceProvidersSection({
  draft, apiPresets, keyStatuses, inspectedId, onRestoreAuto, onToggleFeed, onInspect, onPin,
}: DataSourceProvidersSectionProps) {
  const viewingAutoApi = draft.activeSource === 'auto';
  const disabledSet = new Set(draft.disabledSources ?? []);
  const combinedFeeds = apiPresets.filter((p) => {
    if (!p.requiresKey) return ZERO_KEY_VENUES.includes(p.id);
    return Boolean(keyStatuses.find((k) => k.provider === p.id)?.configured);
  });

  return (
    <SettingsSection
      title="Market Data API Providers"
      icon={<Database className="h-3.5 w-3.5 text-ink" />}
      trailing={
        !viewingAutoApi ? (
          <button type="button" onClick={onRestoreAuto} className="text-[10.5px] font-medium text-sky-400 hover:text-sky-300 cursor-pointer">
            Restore Combined Auto
          </button>
        ) : null
      }
    >
      {viewingAutoApi && (
        <div className="mb-2.5 flex flex-wrap items-center gap-1.5 border-b border-line-muted pb-2.5">
          <span className="mr-1 text-[10px] font-medium text-ink-muted">Active Combined Feeds:</span>
          {combinedFeeds.map((preset) => {
            const on = preset.requiresKey
              ? !disabledSet.has(preset.id)
              : draft.enabledSources.includes(preset.id);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onToggleFeed(preset.id, preset.requiresKey)}
                className={cn(
                  'inline-flex h-[24px] items-center gap-1.5 rounded-[4px] border px-2 font-num text-[10px] font-medium transition-colors cursor-pointer',
                  SETTINGS_FOCUS_RING,
                  on ? 'border-bull/45 bg-bull/12 text-bull-bright' : 'border-line bg-surface text-ink-muted hover:text-ink',
                )}
              >
                <DataProviderLogo provider={preset.id} size="xs" />
                <span>{preset.shortLabel}</span>
                {on && <Check className="h-2.5 w-2.5" />}
              </button>
            );
          })}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {apiPresets.map((preset) => {
          const pinned = draft.activeSource === preset.id;
          const selected = inspectedId === preset.id;
          const ks = keyStatuses.find((k) => k.provider === preset.id);
          const ready = !preset.requiresKey || Boolean(ks?.configured);
          const isOn = preset.requiresKey ? (Boolean(ks?.configured) && !disabledSet.has(preset.id)) : draft.enabledSources.includes(preset.id);
          const activeInAuto = viewingAutoApi && isOn;
          const pausedInAuto = viewingAutoApi && ready && !isOn;
          const badge = !preset.requiresKey ? 'NO KEY · RT' : ks?.configured ? 'KEY SAVED' : preset.id === 'oanda' ? 'FXTRADE KEY' : 'FREE KEY';
          return (
            <div
              key={preset.id}
              onClick={() => onInspect(preset.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onInspect(preset.id); } }}
              className={cn(
                'flex flex-col items-start rounded-[6px] border p-2.5 text-left transition-colors cursor-pointer',
                SETTINGS_FOCUS_RING,
                selected ? 'border-accent bg-active/55 ring-1 ring-accent/35' : 'border-line bg-surface hover:border-line-focus',
              )}
            >
              <div className="flex w-full items-center justify-between gap-1.5">
                <span className="flex min-w-0 items-center gap-2">
                  <DataProviderLogo provider={preset.id} size="md" />
                  <span className="truncate text-[11.5px] font-semibold text-ink">{preset.name}</span>
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  {activeInAuto && <span className="rounded-[3px] bg-bull/15 px-1.5 py-0.5 font-num text-[8.5px] font-semibold text-bull-bright">ACTIVE</span>}
                  {pausedInAuto && <span className="rounded-[3px] border border-line bg-elevated px-1.5 py-0.5 font-num text-[8.5px] font-semibold text-ink-muted">PAUSED</span>}
                  {pinned && <span className="rounded-[3px] bg-sky-500/20 px-1.5 py-0.5 font-num text-[8.5px] font-semibold text-sky-300">PINNED</span>}
                  <span className="rounded-[3px] border border-line bg-elevated px-1.5 py-0.5 font-num text-[8.5px] text-ink-secondary">{badge}</span>
                </div>
              </div>
              <p className="mt-1 text-[10px] leading-snug text-ink-secondary">{preset.tagline}</p>
              <div className="mt-1.5 flex w-full items-center justify-between gap-2">
                <span className="truncate font-num text-[9px] text-ink-muted">{preset.markets}</span>
                {!pinned && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); onPin(preset.id); }}
                    title={`Pin exclusively to ${preset.name}`}
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-[4px] border border-line bg-elevated px-1.5 py-0.5 text-[9.5px] text-ink-secondary hover:border-line-focus hover:text-ink cursor-pointer"
                  >
                    <Pin className="h-2.5 w-2.5" />
                    <span>Pin</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </SettingsSection>
  );
}
