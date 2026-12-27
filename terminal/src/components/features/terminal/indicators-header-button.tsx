import { Activity } from 'lucide-react';
import { HeaderTooltip } from '@/components/ui/header-tooltip';
import { cn } from '@/lib/utils';
import { useIndicatorSettingsStore } from '@/stores/indicator-settings-state';
import { useScriptStore } from '@/stores/script-state';
import { useWorkspaceStore } from '@/stores/workspace-state';

/** Topbar trigger button that opens the centered Indicators & Scripts modal. */
export function IndicatorsHeaderButton() {
  const showEma = useWorkspaceStore((s) => s.showEma);
  const showVwap = useWorkspaceStore((s) => s.showVwap);
  const showVolume = useWorkspaceStore((s) => s.showVolume);
  const enabledScripts = useScriptStore((s) => s.scripts.filter((x) => x.enabled).length);
  const open = useIndicatorSettingsStore((s) => s.libraryModalOpen);
  const setOpen = useIndicatorSettingsStore((s) => s.setLibraryModalOpen);

  const activeCount = (showEma ? 1 : 0) + (showVwap ? 1 : 0) + (showVolume ? 1 : 0) + enabledScripts;

  return (
    <div className="group/tip relative shrink-0" onMouseDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Indicators and Scripts"
        className={cn(
          'flex h-[30px] shrink-0 items-center gap-1.5 rounded-[6px] border px-2.5 text-[11.5px] font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus cursor-pointer',
          open
            ? 'border-line-focus bg-active text-ink ring-1 ring-inset ring-white/[0.06]'
            : 'border-transparent text-ink-secondary hover:bg-hover/80 hover:text-ink',
        )}
      >
        <Activity className={cn('h-3.5 w-3.5', activeCount > 0 ? 'text-accent-bright' : 'text-ink-muted')} />
        <span className="hidden sm:inline">Indicators</span>
        {activeCount > 0 && (
          <span className="inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-[4px] border border-accent/35 bg-accent/14 px-1 font-num text-[9.5px] font-semibold text-accent-bright">
            {activeCount}
          </span>
        )}
      </button>
      {!open && <HeaderTooltip text="Indicators & Scripts" align="left" />}
    </div>
  );
}
