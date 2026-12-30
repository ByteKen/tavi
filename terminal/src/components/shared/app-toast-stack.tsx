import { useEffect } from 'react';
import { Bell, Copy, Lock, Maximize2, Trash2, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { cn } from '@/lib/utils';
import { useToastStore } from '@/stores/toast-state';
import type { AppToast, ToastIconKind, ToastTone } from '@/stores/toast-state';

const DECK_SPRING = { type: 'spring' as const, stiffness: 540, damping: 36, mass: 0.65 };
const LAYOUT_SPRING = { type: 'spring' as const, stiffness: 560, damping: 38, mass: 0.65 };
const DETENT_SPRING = { type: 'spring' as const, stiffness: 640, damping: 28, mass: 0.5 };

const DOT_TONE: Record<ToastTone, string> = {
  success: 'bg-bull-bright',
  error: 'bg-bear-bright',
  warning: 'bg-[#e2c48c]',
  sim: 'bg-[#e2c48c]',
  info: 'bg-ink-secondary',
};

const GLYPH_TONE: Record<ToastTone, string> = {
  success: 'text-bull-bright',
  error: 'text-bear-bright',
  warning: 'text-[#e2c48c]',
  sim: 'text-[#e2c48c]',
  info: 'text-ink-secondary',
};

function ToastLeadSignal({ tone, icon }: { tone: ToastTone; icon: ToastIconKind }) {
  const cls = cn('h-[13px] w-[13px] shrink-0 stroke-[1.75]', GLYPH_TONE[tone]);
  switch (icon) {
    case 'copy': return <Copy className={cls} aria-hidden="true" />;
    case 'lock': return <Lock className={cls} aria-hidden="true" />;
    case 'trash': return <Trash2 className={cls} aria-hidden="true" />;
    case 'alert': return <Bell className={cls} aria-hidden="true" />;
    case 'scale': return <Maximize2 className={cls} aria-hidden="true" />;
    default:
      return <span aria-hidden="true" className={cn('h-[6px] w-[6px] shrink-0 rounded-full', DOT_TONE[tone])} />;
  }
}

function ToastStrip({ item, paused, reduced, onDismiss }: {
  item: AppToast; paused: boolean; reduced: boolean; onDismiss: (id: string) => void;
}) {
  useEffect(() => {
    if (paused) return;
    const elapsed = Date.now() - item.createdAtMs;
    const remaining = Math.max(250, item.durationMs - elapsed);
    const id = window.setTimeout(() => onDismiss(item.id), remaining);
    return () => window.clearTimeout(id);
  }, [item.id, item.createdAtMs, item.durationMs, item.pulse, paused, onDismiss]);

  const isError = item.tone === 'error';
  const multiline = isError || (item.title.length + (item.detail?.length ?? 0)) > 52;

  return (
    <motion.button
      type="button"
      layout={reduced ? false : 'position'}
      role={isError ? 'alert' : 'status'}
      aria-label={`Dismiss: ${item.title}${item.detail ? ` ${item.detail}` : ''}`}
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.98, transition: { duration: 0.12, ease: [0.22, 1, 0.36, 1] } }}
      whileTap={reduced ? undefined : { scale: 0.985 }}
      transition={reduced ? { duration: 0.1 } : { ...DECK_SPRING, layout: LAYOUT_SPRING }}
      onClick={() => onDismiss(item.id)}
      className={cn(
        'pointer-events-auto flex max-w-[380px] cursor-pointer items-center gap-2 rounded-[6px] border border-line bg-elevated text-left text-ink shadow-[0_2px_8px_rgba(0,0,0,0.28)] transition-colors hover:border-line-focus focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus select-none',
        isError ? 'items-start py-2 pl-3 pr-2.5' : multiline ? 'items-start px-3 py-2' : 'px-3 py-[7px]',
      )}
    >
      <motion.span
        key={item.pulse}
        initial={reduced || item.pulse === 0 ? false : { scale: 0.8 }}
        animate={{ scale: 1 }}
        transition={reduced ? { duration: 0 } : DETENT_SPRING}
        className={cn('flex shrink-0 items-center justify-center', multiline ? 'mt-[3px]' : 'mt-0')}
      >
        <ToastLeadSignal tone={item.tone} icon={item.icon} />
      </motion.span>

      <span className={cn('min-w-0 flex-1', multiline ? 'flex flex-col gap-0.5' : 'flex items-baseline gap-1.5')}>
        <span
          className={cn(
            'font-sans text-[11.5px] font-medium leading-[1.35] tracking-[-0.01em] text-ink',
            !multiline && 'whitespace-nowrap',
            isError && 'text-bear-bright',
          )}
        >
          {item.title}
        </span>
        {item.detail && (
          <span
            className={cn(
              'font-num text-[11px] leading-[1.35] text-ink-secondary',
              multiline ? 'break-words' : 'truncate',
            )}
          >
            {!multiline && <span className="mr-1.5 text-ink-muted" aria-hidden="true">·</span>}
            {item.detail}
          </span>
        )}
      </span>

      {isError && <X className="mt-[2px] h-3 w-3 shrink-0 text-ink-muted" aria-hidden="true" />}
    </motion.button>
  );
}

/** Restrained, spring-animated workstation notification deck anchored bottom-right. */
export function AppToastStack() {
  const toasts = useToastStore((s) => s.toasts);
  const paused = useToastStore((s) => s.paused);
  const dismiss = useToastStore((s) => s.dismiss);
  const setPaused = useToastStore((s) => s.setPaused);
  const reduced = Boolean(useReducedMotion());

  return (
    <div
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="pointer-events-none fixed bottom-4 right-4 z-[95] flex flex-col items-end gap-1.5"
    >
      <AnimatePresence initial={false} mode="popLayout">
        {toasts.map((item) => (
          <ToastStrip key={item.id} item={item} paused={paused} reduced={reduced} onDismiss={dismiss} />
        ))}
      </AnimatePresence>
    </div>
  );
}
