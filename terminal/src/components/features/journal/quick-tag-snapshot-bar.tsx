import { useState } from 'react';
import { Camera, Loader2, Maximize2, RefreshCw, Trash2 } from 'lucide-react';
import { ImageLightboxModal } from '@/components/shared/image-lightbox-modal';
import { captureActiveChartPng } from '@/lib/bridge/chart-snapshot-utils';

interface QuickTagSnapshotBarProps {
  symbol: string;
  screenshotDataUrl?: string;
  capturing: boolean;
  onCaptureTradePlot: () => void;
  onUseCurrentChart: (dataUrl: string) => void;
  onRemove: () => void;
}

/** Compact inline PNG preview + verify/recapture/remove strip for PostTradeQuickTagCard. */
export function QuickTagSnapshotBar({
  symbol,
  screenshotDataUrl,
  capturing,
  onCaptureTradePlot,
  onUseCurrentChart,
  onRemove,
}: QuickTagSnapshotBarProps) {
  const [zoomOpen, setZoomOpen] = useState(false);

  const handleCurrentView = () => {
    const shot = captureActiveChartPng();
    if (shot?.dataUrl) onUseCurrentChart(shot.dataUrl);
  };

  return (
    <>
      {screenshotDataUrl ? (
        <div className="flex items-center gap-2 rounded-[5px] border border-line bg-surface-deep p-1.5">
          <button
            type="button"
            title="Preview trade plot PNG"
            onClick={() => setZoomOpen(true)}
            className="group relative h-[42px] w-[74px] shrink-0 overflow-hidden rounded-[3px] border border-line bg-void cursor-zoom-in focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus"
          >
            <img
              src={screenshotDataUrl}
              alt={`${symbol} trade plot preview`}
              className="h-full w-full object-cover"
            />
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
              <Maximize2 className="h-3 w-3 text-white" />
            </span>
          </button>

          <div className="min-w-0 flex-1">
            <div className="truncate text-[10px] font-medium text-ink">Trade Plot Attached</div>
            <div className="truncate text-[9px] text-ink-muted">Click thumbnail to verify Entry → Exit</div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={capturing}
              title="Re-frame & recapture trade plot"
              onClick={onCaptureTradePlot}
              className="flex h-6 w-6 items-center justify-center rounded-[4px] border border-line bg-surface text-ink-secondary transition-colors hover:border-line-focus hover:text-ink disabled:opacity-45 cursor-pointer"
            >
              {capturing ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
            </button>
            <button
              type="button"
              title="Remove PNG"
              onClick={() => { setZoomOpen(false); onRemove(); }}
              className="flex h-6 w-6 items-center justify-center rounded-[4px] border border-line bg-surface text-ink-muted transition-colors hover:border-bear/50 hover:text-bear-bright cursor-pointer"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 rounded-[5px] border border-dashed border-line bg-surface-deep/70 px-2.5 py-1.5 text-[9.5px]">
          <span className="truncate text-ink-muted">No PNG (outside chart range)</span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={capturing}
              onClick={onCaptureTradePlot}
              className="inline-flex h-[22px] items-center gap-1 rounded-[3px] border border-line bg-elevated px-1.5 font-medium text-ink transition-colors hover:border-line-focus disabled:opacity-45 cursor-pointer"
            >
              {capturing ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <Camera className="h-2.5 w-2.5" />}
              <span>Plot Trade</span>
            </button>
            <button
              type="button"
              title="Attach current chart view as-is"
              onClick={handleCurrentView}
              className="inline-flex h-[22px] items-center rounded-[3px] border border-line bg-surface px-1.5 text-ink-muted transition-colors hover:border-line-focus hover:text-ink cursor-pointer"
            >
              Current
            </button>
          </div>
        </div>
      )}

      <ImageLightboxModal
        image={zoomOpen && screenshotDataUrl ? {
          src: screenshotDataUrl,
          title: `${symbol} · Trade Plot Preview`,
        } : null}
        onClose={() => setZoomOpen(false)}
      />
    </>
  );
}
