import { Database, Loader2 } from 'lucide-react';
import { formatActiveFeedLabel, isApiDataSourceReady, useDataSourceStore } from '@/stores/data-source-state';
import { useWorkspaceStore } from '@/stores/workspace-state';

interface ChartEmptyOverlayProps {
  symbol: string;
  timeframe: string;
}

export function ChartEmptyOverlay({ symbol, timeframe }: ChartEmptyOverlayProps) {
  const bridge = useWorkspaceStore((s) => s.bridge);
  const setConnectModalOpen = useWorkspaceStore((s) => s.setConnectModalOpen);
  const openSettingsModal = useWorkspaceStore((s) => s.openSettingsModal);
  const dataConfig = useDataSourceStore((s) => s.config);
  const dataKeys = useDataSourceStore((s) => s.keyStatuses);
  const dataStatus = useDataSourceStore((s) => s.status);
  const feedLabel = formatActiveFeedLabel(dataConfig, dataStatus, bridge.connected);

  if (dataConfig.activeSource !== 'mt5') {
    const ready = isApiDataSourceReady(dataConfig, dataKeys);
    const hasError = Boolean(dataStatus.lastError);
    return (
      <div className="pointer-events-none absolute inset-0 z-15 flex flex-col items-center justify-center gap-2.5 pt-24">
        {!hasError && ready ? (
          <span className="glass-pill inline-flex items-center gap-2 rounded-[6px] border border-line px-3.5 py-1.5 font-num text-[11px] text-ink-secondary">
            <Loader2 className="h-3 w-3 animate-spin text-ink" />
            <span>Loading {symbol} {timeframe} from {feedLabel}…</span>
          </span>
        ) : (
          <div className="pointer-events-auto flex max-w-[360px] flex-col items-center gap-2.5 rounded-[8px] border border-line bg-elevated/94 px-4 py-3.5 text-center backdrop-blur-sm">
            <span className="text-[11.5px] font-medium text-ink">
              {dataStatus.lastError ?? `${feedLabel} requires an API key for ${symbol}`}
            </span>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => openSettingsModal('data-sources')}
                className="inline-flex h-[28px] items-center gap-1.5 rounded-[5px] bg-white px-3 text-[11px] font-semibold text-black transition-colors hover:bg-neutral-200 cursor-pointer"
              >
                <Database className="h-3 w-3" />
                <span>Data Sources</span>
              </button>
              <button
                type="button"
                onClick={() => setConnectModalOpen(true)}
                className="h-[28px] rounded-[5px] border border-line bg-surface px-3 text-[11px] font-medium text-ink-secondary transition-colors hover:border-line-focus hover:text-ink cursor-pointer"
              >
                Connect MT5
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="pointer-events-none absolute inset-0 z-15 flex flex-col items-center justify-center gap-2.5 pt-24">
      {bridge.connected ? (
        <span className="glass-pill rounded-[4px] border border-line px-3 py-1.5 font-num text-[11px] text-ink-secondary">
          Loading {symbol} {timeframe} history from MT5…
        </span>
      ) : bridge.supervisorState === 'WAITING_HANDSHAKE' || bridge.supervisorState === 'UPDATING' ? (
        <span className="glass-pill rounded-[4px] border border-line px-3 py-1.5 font-num text-[11px] text-ink-secondary">
          {bridge.supervisorState === 'UPDATING'
            ? 'MT5 is installing LiveUpdate and restarting…'
            : 'Booting MetaTrader 5 & waiting for TaviBridge EA…'}
        </span>
      ) : (
        <div className="pointer-events-auto flex flex-col items-center gap-2.5 rounded-[8px] border border-line bg-elevated/92 px-4 py-3.5 text-center backdrop-blur-sm">
          <span className="text-[11.5px] font-medium text-ink">
            {bridge.supervisorError ?? 'No active market data feed connected'}
          </span>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setConnectModalOpen(true)}
              className="h-[28px] rounded-[5px] bg-white px-3 text-[11px] font-semibold text-black transition-colors hover:bg-neutral-200 cursor-pointer"
            >
              Connect MT5
            </button>
            <button
              type="button"
              onClick={() => openSettingsModal('data-sources')}
              className="h-[28px] rounded-[5px] border border-line bg-surface px-3 text-[11px] font-medium text-ink-secondary transition-colors hover:border-line-focus hover:text-ink cursor-pointer"
            >
              Use Free Data APIs
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
