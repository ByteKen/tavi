import { cn } from '@/lib/utils';

interface HeaderTooltipProps {
  text: string;
  align?: 'left' | 'right';
  tone?: 'default' | 'bear';
  multiline?: boolean;
}

/** Custom styled topbar hover tooltip replacing ugly native OS `title` popups. */
export function HeaderTooltip({
  text,
  align = 'right',
  tone = 'default',
  multiline = false,
}: HeaderTooltipProps) {
  return (
    <span
      role="tooltip"
      className={cn(
        'pointer-events-none absolute top-[36px] z-50 hidden rounded-[6px] border bg-elevated/98 px-2.5 py-1.5 text-[11px] leading-snug shadow-[0_12px_30px_rgba(0,0,0,0.72)] group-hover/tip:block group-focus-within/tip:block',
        align === 'left' ? 'left-0' : 'right-0',
        tone === 'bear' ? 'border-bear/60 text-bear-bright' : 'border-line/90 text-ink',
        multiline ? 'w-max max-w-[300px] whitespace-normal' : 'whitespace-nowrap',
      )}
    >
      {text}
    </span>
  );
}
