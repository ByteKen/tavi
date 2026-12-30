import { Search, Share2 } from 'lucide-react';
import { AlertsHeaderButton } from '@/components/features/alerts/alerts-header-button';
import { ReplayHeaderButton } from '@/components/features/replay/replay-header-button';
import { handleTitlebarMouseDown, MacTrafficLights, WindowControls } from '@/components/shared/window-controls';
import { HeaderTooltip } from '@/components/ui/header-tooltip';
import { StatusDot } from '@/components/ui/status-dot';
import { TaviMark } from '@/components/ui/tavi-mark';
import { formatShortcut } from '@/lib/platform';
import { cn } from '@/lib/utils';
import { useDataSourceStore, resolveHeaderSourceBadge } from '@/stores/data-source-state';
import { useShareStore } from '@/stores/share-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { ChartLayoutSwitcher } from './chart-layout-switcher';
import { IndicatorsHeaderButton } from './indicators-header-button';
import { HeaderClockView } from './header-clock-view';
import { TimeframePickerView } from './timeframe-picker-view';

export function TerminalHeader() {
  const timeframe = useWorkspaceStore((s) => s.timeframe);
  const bridge = useWorkspaceStore((s) => s.bridge);
  const setTimeframe = useWorkspaceStore((s) => s.setTimeframe);
  const setConnectModalOpen = useWorkspaceStore((s) => s.setConnectModalOpen);
  const openSettingsModal = useWorkspaceStore((s) => s.openSettingsModal);
  const setCommandPaletteOpen = useWorkspaceStore((s) => s.setCommandPaletteOpen);
  const dataConfig = useDataSourceStore((s) => s.config);
  const dataStatus = useDataSourceStore((s) => s.status);
  const sourceBadge = resolveHeaderSourceBadge(dataConfig, dataStatus, bridge);

  return (
    <header
      onMouseDown={handleTitlebarMouseDown}
      className="flex h-[44px] w-full shrink-0 select-none items-center justify-between gap-2 border-b border-line bg-surface pl-3 pr-0 text-[12px]"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <MacTrafficLights />
        <div className="flex shrink-0 items-center gap-1.5 pr-1">
          <TaviMark className="h-[17px] w-[17px]" />
          <span className="text-[13px] font-semibold tracking-[0.14em] text-ink whitespace-nowrap">
            TAVI
          </span>
        </div>

        <Divider />

        <TimeframePickerView timeframe={timeframe} onSelect={setTimeframe} />
        <ChartLayoutSwitcher />

        <Divider />

        <IndicatorsHeaderButton />
        <ReplayHeaderButton />
      </div>

      <div className="flex h-full shrink-0 items-center gap-1">
        <div className="group/tip relative shrink-0" onMouseDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => useShareStore.getState().openShare({ tab: 'chart' })}
            aria-label="Share Studio: Chart snapshots, portable drawings and performance card"
            className="inline-flex h-[30px] items-center gap-1.5 rounded-[6px] border border-transparent px-2.5 text-[11.5px] font-medium text-ink-secondary transition-colors duration-150 hover:bg-hover/80 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus cursor-pointer whitespace-nowrap"
          >
            <Share2 className="h-3.5 w-3.5 text-ink-muted" />
            <span className="hidden 2xl:inline">Share</span>
          </button>
          <HeaderTooltip text="Share Studio: snapshots & drawings" />
        </div>
        <AlertsHeaderButton />

        <Divider />

        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          aria-label={`Search symbols and actions (${formatShortcut('Ctrl+K')})`}
          className="flex h-[30px] items-center gap-2 rounded-[6px] border border-line/85 bg-surface-deep/90 px-2.5 text-ink-muted transition-colors duration-150 hover:border-line-focus hover:bg-elevated/70 hover:text-ink-secondary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus whitespace-nowrap cursor-pointer"
        >
          <Search className="h-3.5 w-3.5" />
          <span className="hidden xl:inline text-[11.5px]">Search symbols, actions…</span>
          <span className="flex items-center gap-0.5 rounded-[4px] border border-line bg-elevated px-1.5 py-[1px] font-num text-[10px] text-ink-secondary">
            {formatShortcut('Ctrl+K')}
          </span>
        </button>

        <HeaderClockView />

        <div className="group/tip relative shrink-0" onMouseDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => (dataConfig.activeSource === 'mt5' ? setConnectModalOpen(true) : openSettingsModal('data-sources'))}
            aria-label={sourceBadge.title}
            className={cn(
              'flex h-[30px] items-center gap-1.5 rounded-[6px] border px-2.5 font-num text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus whitespace-nowrap cursor-pointer',
              sourceBadge.tone === 'bear'
                ? 'border-bear/70 bg-bear/14 text-bear-bright'
                : sourceBadge.tone === 'warn' && dataConfig.activeSource === 'mt5' && bridge.connected
                  ? 'border-amber-500/60 bg-amber-500/12 text-amber-300'
                  : 'border-line/90 bg-elevated text-ink ring-1 ring-inset ring-white/[0.05] hover:border-line-focus hover:bg-hover',
            )}
          >
            <StatusDot tone={sourceBadge.tone} pulse={sourceBadge.pulse} />
            <span>{sourceBadge.label}</span>
            {sourceBadge.suffix && (
              <>
                <span className="text-ink-muted">·</span>
                <span className="text-ink-secondary">{sourceBadge.suffix}</span>
              </>
            )}
          </button>
          <HeaderTooltip
            text={sourceBadge.title}
            tone={sourceBadge.tone === 'bear' ? 'bear' : 'default'}
            multiline
          />
        </div>

        <WindowControls />
      </div>
    </header>
  );
}

function Divider() {
  return <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-line" />;
}
