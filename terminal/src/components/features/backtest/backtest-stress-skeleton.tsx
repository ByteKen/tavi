import { Loader2, RefreshCw } from 'lucide-react';

export function BacktestStressMatcherSkeleton() {
  return (
    <div aria-label="Matching prop-firm rules" className="flex flex-col gap-1.5">
      {[0, 70, 140, 210, 280].map((delay) => (
        <div
          key={delay}
          className="flex items-center justify-between gap-2 rounded-[6px] border border-line bg-surface px-2.5 py-2"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <span className="chat-skeleton-bar h-[10px] w-16 rounded-[3px]" style={{ animationDelay: `${delay}ms` }} />
              <span className="chat-skeleton-bar h-[9px] w-20 rounded-[3px]" style={{ animationDelay: `${delay + 50}ms` }} />
            </div>
            <span className="chat-skeleton-bar h-[8px] w-36 rounded-full" style={{ animationDelay: `${delay + 90}ms` }} />
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span className="chat-skeleton-bar h-[18px] w-10 rounded-[4px]" style={{ animationDelay: `${delay + 40}ms` }} />
            <span className="chat-skeleton-bar h-[7px] w-14 rounded-full" style={{ animationDelay: `${delay + 110}ms` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

interface BacktestStressDetailSkeletonProps {
  simulations: number;
  loading: boolean;
  onRetry: () => void;
}

export function BacktestStressDetailSkeleton({
  simulations,
  loading,
  onRetry,
}: BacktestStressDetailSkeletonProps) {
  if (!loading) {
    return (
      <div className="flex min-h-[220px] flex-1 flex-col items-center justify-center gap-2.5 rounded-[6px] border border-line bg-surface p-4 text-center">
        <p className="text-[11.5px] font-medium text-ink">Monte Carlo stress test not loaded yet</p>
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex h-[28px] items-center gap-1.5 rounded-[5px] border border-line bg-elevated px-3 text-[11px] font-medium text-ink hover:border-line-focus cursor-pointer"
        >
          <RefreshCw className="h-3 w-3" />
          <span>Run Stress Test</span>
        </button>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={`Running ${simulations.toLocaleString()} Monte Carlo simulations`}
      className="relative flex min-h-[220px] flex-1 flex-col gap-2.5 overflow-hidden rounded-[6px] border border-line bg-surface p-3"
    >
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] overflow-hidden bg-surface-deep">
        <div className="chat-progress-indeterminate h-full w-[38%]" />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2 rounded-full border border-line bg-elevated/80 px-2.5 py-1 text-[10.5px] text-ink-secondary">
          <Loader2 className="h-3 w-3 animate-spin text-bull-bright" />
          <span className="chat-shimmer-text font-medium">
            Running {simulations.toLocaleString()} Monte Carlo paths...
          </span>
        </div>
        <span className="chat-skeleton-bar h-5 w-28 rounded-[4px]" />
      </div>

      <div className="flex h-[136px] flex-col justify-end gap-2 rounded-[5px] border border-line-muted bg-surface-deep/55 p-3">
        <div className="flex items-end gap-1.5">
          {[32, 44, 38, 56, 48, 62, 54, 70, 64, 78, 72, 84].map((h, i) => (
            <span
              key={i}
              className="chat-skeleton-bar flex-1 rounded-t-[2px]"
              style={{ height: `${Math.round(h * 0.85)}px`, animationDelay: `${(i % 5) * 95}ms` }}
            />
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {[0, 80, 160, 240].map((delay) => (
          <div key={delay} className="flex flex-col gap-1.5 rounded-[6px] border border-line bg-surface-deep/55 px-2.5 py-2">
            <span className="chat-skeleton-bar h-[8px] w-16 rounded-full" style={{ animationDelay: `${delay}ms` }} />
            <span className="chat-skeleton-bar h-[14px] w-14 rounded-[4px]" style={{ animationDelay: `${delay + 70}ms` }} />
            <span className="chat-skeleton-bar h-[7px] w-24 rounded-full" style={{ animationDelay: `${delay + 120}ms` }} />
          </div>
        ))}
      </div>
    </div>
  );
}
