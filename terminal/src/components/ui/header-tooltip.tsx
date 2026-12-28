import { cn } from '@/lib/utils';

interface HeaderTooltipProps {
  text: string;
  align?: 'left' | 'center' | 'right';
  placement?: 'top' | 'bottom';
  tone?: 'default' | 'bear';
  multiline?: boolean;
}

/** Custom styled hover tooltip replacing native OS `title` popups. */
export function HeaderTooltip({
  text,
  align = 'right',
  placement = 'bottom',
  tone = 'default',
  multiline = false,
}: HeaderTooltipProps) {
  return (
    <span
      role="tooltip"
      className={cn(
        'pointer-events-none absolute z-50 hidden rounded-[6px] border bg-elevated/98 px-2.5 py-1.5 text-[11px] leading-snug shadow-[0_12px_30px_rgba(0,0,0,0.72)] group-hover/tip:block group-focus-within/tip:block',
        placement === 'top' ? 'bottom-[calc(100%+8px)]' : 'top-[36px]',
        align === 'left' ? 'left-0' : align === 'center' ? 'left-1/2 -translate-x-1/2' : 'right-0',
        tone === 'bear' ? 'border-bear/60 text-bear-bright' : 'border-line/90 text-ink',
        multiline ? 'w-max max-w-[300px] whitespace-normal' : 'whitespace-nowrap',
      )}
    >
      {text}
    </span>
  );
}
