import { SlidersHorizontal } from 'lucide-react';
import { usePropShield } from '@/hooks/use-prop-shield';
import { cn } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspace-state';

function formatCompactUsd(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(abs >= 10_000 ? 1 : 2)}k`;
  return `${sign}$${abs.toFixed(0)}`;
}

/**
 * Compact Prop Challenge telemetry strip above the Execution ticket.
 * Active on Live MT5 and Paper accounts when enabled; hidden in Bar Replay (SIM).
 */
export function PropChallengeHud() {
  const shield = usePropShield();
  const openSettingsModal = useWorkspaceStore((s) => s.openSettingsModal);

  if (
    shield.replayActive ||
    !shield.config.challenge.enabled ||
    !shield.config.challenge.firmName.trim() ||
    !shield.challengeProgress
  ) {
    return null;
  }

  const ch = shield.config.challenge;
  const p = shield.challengeProgress;
  const displayFirm = ch.firmName.trim();

  return (
    <div className="mx-3 mt-2.5 rounded-[5px] border border-line bg-surface-deep/90 px-2.5 py-2 select-none">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[9px] font-semibold uppercase tracking-[0.08em] text-ink">
            {displayFirm}
          </span>
          <span className="shrink-0 font-num text-[9.5px] text-ink-secondary">
            {formatCompactUsd(ch.accountSize)}
          </span>
          <span className="shrink-0 rounded-[3px] border border-line bg-elevated px-1 py-0.2 font-num text-[8.5px] uppercase text-ink-muted">
            {ch.maxDdType}
          </span>
          {shield.paperMode && (
            <span className="shrink-0 rounded-[3px] border border-line bg-elevated px-1 py-0.2 font-num text-[8px] uppercase text-ink-muted">
              Paper
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => openSettingsModal('prop-risk')}
          aria-label="Configure Prop & Risk rules"
          title="Configure Prop & Risk in Settings"
          className="flex h-5 w-5 items-center justify-center rounded-[4px] text-ink-muted transition-colors hover:bg-hover hover:text-ink cursor-pointer"
        >
          <SlidersHorizontal className="h-3 w-3" />
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2 font-num">
        <MetricBar
          label="Daily DD"
          value={`${formatCompactUsd(p.dailyDdRemainingUsd)} left`}
          sub={`${p.dailyDdUsedPct.toFixed(1)}/${ch.dailyDdPct}%`}
          ratio={p.dailyDdRatio}
          tone={p.dailyDdRatio >= 0.8 ? 'bear' : p.dailyDdRatio >= 0.5 ? 'amber' : 'neutral'}
        />
        <MetricBar
          label="Max DD"
          value={`${formatCompactUsd(p.maxDdRemainingUsd)} left`}
          sub={`${p.maxDdUsedPct.toFixed(1)}/${ch.maxDdPct}%`}
          ratio={p.maxDdRatio}
          tone={p.maxDdRatio >= 0.8 ? 'bear' : p.maxDdRatio >= 0.5 ? 'amber' : 'neutral'}
        />
        <MetricBar
          label="Target"
          value={`${p.profitPct >= 0 ? '+' : ''}${p.profitPct.toFixed(1)}%`}
          sub={`/${ch.profitTargetPct}%`}
          ratio={p.targetRatio}
          tone={p.profitPct >= ch.profitTargetPct ? 'bull' : p.profitPct > 0 ? 'bull' : 'neutral'}
        />
      </div>
    </div>
  );
}

function MetricBar({
  label, value, sub, ratio, tone,
}: {
  label: string;
  value: string;
  sub: string;
  ratio: number;
  tone: 'bull' | 'bear' | 'amber' | 'neutral';
}) {
  const pct = Math.max(0, Math.min(100, ratio * 100));
  const fill =
    tone === 'bear' ? 'bg-bear-bright'
      : tone === 'amber' ? 'bg-amber-400'
      : tone === 'bull' ? 'bg-bull-bright'
      : 'bg-ink-secondary';
  const textTone =
    tone === 'bear' ? 'text-bear-bright'
      : tone === 'amber' ? 'text-amber-300'
      : tone === 'bull' ? 'text-bull-bright'
      : 'text-ink';

  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <div className="flex items-baseline justify-between gap-1">
        <span className="truncate font-sans text-[8.5px] font-semibold uppercase tracking-[0.05em] text-ink-muted">
          {label}
        </span>
        <span className="shrink-0 text-[8.5px] text-ink-muted">{sub}</span>
      </div>
      <span className={cn('truncate text-[10px] font-semibold', textTone)}>{value}</span>
      <div className="mt-0.5 h-[2px] w-full overflow-hidden rounded-full bg-line">
        <div className={cn('h-full transition-[width] duration-200', fill)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
