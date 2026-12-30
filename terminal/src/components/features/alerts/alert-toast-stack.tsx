import { BellRing, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { conditionLabel } from '@/lib/alerts/alert-utils';
import { formatPrice } from '@/lib/risk/risk-utils';
import { useAlertStore } from '@/stores/alert-state';
import { useWorkspaceStore } from '@/stores/workspace-state';

const ALERT_SPRING = { type: 'spring' as const, stiffness: 540, damping: 36, mass: 0.65 };

export function AlertToastStack() {
  const toasts = useAlertStore((s) => s.toasts);
  const dismissToast = useAlertStore((s) => s.dismissToast);
  const setSymbol = useWorkspaceStore((s) => s.setSymbol);
  const reduced = Boolean(useReducedMotion());

  return (
    <div className="pointer-events-none fixed right-4 top-[54px] z-[90] flex w-[316px] flex-col gap-1.5">
      <AnimatePresence initial={false} mode="popLayout">
        {toasts.map(({ id, log }) => (
          <motion.div
            key={id}
            layout={reduced ? false : 'position'}
            role="status"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.98, transition: { duration: 0.12 } }}
            transition={reduced ? { duration: 0.1 } : ALERT_SPRING}
            className="pointer-events-auto flex items-start gap-2.5 rounded-[6px] border border-line bg-elevated px-3 py-2 text-ink shadow-[0_2px_8px_rgba(0,0,0,0.28)]"
          >
            <BellRing className="mt-[2px] h-3.5 w-3.5 shrink-0 text-[#e2c48c]" aria-hidden="true" />
            <button
              type="button"
              onClick={() => { setSymbol(log.symbol); dismissToast(id); }}
              className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus cursor-pointer"
            >
              <div className="truncate font-sans text-[11.5px] font-medium leading-tight tracking-[-0.01em] text-ink">
                {log.name || `${log.symbol} Alert`}
              </div>
              <p className="mt-0.5 font-num text-[10.5px] leading-snug text-ink-secondary">
                {conditionLabel(log.condition)} {formatPrice(log.targetPrice, log.precision)}{' '}
                <span className="text-ink-muted">·</span>{' '}
                <span className="text-[#e2c48c]">{formatPrice(log.triggeredPrice, log.precision)}</span>
              </p>
              {log.message && (
                <p className="mt-0.5 truncate text-[10.5px] text-ink-muted">{log.message}</p>
              )}
            </button>
            <button
              type="button"
              aria-label="Dismiss alert"
              onClick={() => dismissToast(id)}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
