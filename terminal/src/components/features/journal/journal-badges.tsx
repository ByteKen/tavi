import {
  CLEAN_EXECUTION_TAG,
  MISTAKE_TAG_PRESETS,
  toggleExecutionTag,
} from '@/lib/history/journal-edge-utils';
import { cn } from '@/lib/utils';
import type { JournalEntry, JournalOutcome } from '@/lib/drawings/drawing.types';

export function outcomeToneClass(outcome: JournalOutcome): string {
  if (outcome === 'WIN') return 'border-bull/40 bg-bull/16 text-bull-bright';
  if (outcome === 'LOSS') return 'border-bear/40 bg-bear/16 text-bear-bright';
  if (outcome === 'BE') return 'border-line-focus bg-elevated text-ink-secondary';
  if (outcome === 'MISSED') return 'border-amber-500/35 bg-amber-500/12 text-amber-300';
  return 'border-line bg-surface text-ink-muted';
}

export function biasToneClass(bias: JournalEntry['bias']): string {
  if (bias === 'BULLISH') return 'border-bull/35 bg-bull/12 text-bull-bright';
  if (bias === 'BEARISH') return 'border-bear/35 bg-bear/12 text-bear-bright';
  return 'border-line bg-elevated text-ink-secondary';
}

export function JournalOutcomeBadge({ outcome = 'OPEN', className }: { outcome?: JournalOutcome; className?: string }) {
  return (
    <span className={cn('inline-flex items-center rounded-[2px] border px-1.5 py-0.2 font-num text-[8.5px] font-semibold uppercase tracking-[0.04em]', outcomeToneClass(outcome), className)}>
      {outcome}
    </span>
  );
}

export function JournalBiasBadge({ bias, className }: { bias: JournalEntry['bias']; className?: string }) {
  const label = bias === 'BULLISH' ? 'Bull' : bias === 'BEARISH' ? 'Bear' : 'Neutral';
  return (
    <span className={cn('inline-flex items-center rounded-[2px] border px-1.5 py-0.2 font-num text-[8.5px] font-medium uppercase tracking-[0.04em]', biasToneClass(bias), className)}>
      {label}
    </span>
  );
}

export function JournalExecutionTagBadges({ tags }: { tags?: readonly string[] }) {
  if (!tags || tags.length === 0) return null;
  return (
    <>
      {tags.map((tag) => {
        const isClean = tag === CLEAN_EXECUTION_TAG;
        return (
          <span
            key={tag}
            className={cn(
              'inline-flex items-center rounded-[2px] border px-1.5 py-0.2 text-[9px] font-medium',
              isClean
                ? 'border-bull/45 bg-bull/14 text-bull-bright'
                : 'border-[#e2c48c]/45 bg-[#e2c48c]/12 text-[#e2c48c]',
            )}
          >
            {tag}
          </span>
        );
      })}
    </>
  );
}

export function JournalExecutionTagPicker({
  value,
  onChange,
}: {
  value: readonly string[];
  onChange: (next: string[]) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[10px] font-medium uppercase tracking-[0.05em] text-ink-muted">
        Execution &amp; Mistakes
      </span>
      <div className="flex flex-wrap gap-1.5">
        {MISTAKE_TAG_PRESETS.map((tag) => {
          const active = value.includes(tag);
          const isClean = tag === CLEAN_EXECUTION_TAG;
          return (
            <button
              key={tag}
              type="button"
              onClick={() => onChange(toggleExecutionTag(value, tag))}
              className={cn(
                'rounded-[4px] border px-2 py-0.5 text-[10px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus cursor-pointer',
                active
                  ? isClean
                    ? 'border-bull/60 bg-bull/18 font-semibold text-bull-bright'
                    : 'border-[#e2c48c]/65 bg-[#e2c48c]/14 font-semibold text-[#e2c48c]'
                  : 'border-line bg-surface-deep text-ink-secondary hover:border-line-focus hover:text-ink',
              )}
            >
              {tag}
            </button>
          );
        })}
      </div>
    </div>
  );
}
