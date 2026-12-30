import { useEffect } from 'react';
import { X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

export interface ImageLightboxData {
  src: string;
  title: string;
  subtitle?: string;
}

interface ImageLightboxModalProps {
  image: ImageLightboxData | null;
  onClose: () => void;
}

const EASE_OUT = [0.16, 1, 0.3, 1] as const;

/**
 * Shared animated full-size image preview holder used by AI Chat, Trade Journal,
 * and Post-Trade Quick-Tag so every image expand shares identical chrome and motion.
 */
export function ImageLightboxModal({ image, onClose }: ImageLightboxModalProps) {
  const reduced = Boolean(useReducedMotion());

  useEffect(() => {
    if (!image) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [image, onClose]);

  return (
    <AnimatePresence>
      {image && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={`Image preview: ${image.title}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0.08 : 0.16, ease: EASE_OUT }}
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          className="fixed inset-0 z-[105] flex items-center justify-center bg-black/82 p-5 backdrop-blur-xs cursor-zoom-out"
        >
          <motion.div
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 4, transition: { duration: 0.11, ease: EASE_OUT } }}
            transition={{ duration: reduced ? 0.08 : 0.18, ease: EASE_OUT }}
            onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-[88vh] max-w-[90vw] flex-col overflow-hidden rounded-[8px] border border-line bg-surface-deep shadow-[0_24px_64px_rgba(0,0,0,0.65)] cursor-default"
          >
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-line bg-surface-deep px-3.5 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-sans text-[11.5px] font-medium text-ink">
                  {image.title}
                </span>
                {image.subtitle && (
                  <span className="shrink-0 font-num text-[10px] text-ink-muted">
                    {image.subtitle}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <kbd className="hidden sm:inline rounded-[3px] border border-line bg-elevated px-1.5 py-0.5 font-num text-[9px] text-ink-muted">
                  Esc
                </kbd>
                <button
                  type="button"
                  aria-label="Close image preview"
                  onClick={onClose}
                  className="flex h-6 w-6 items-center justify-center rounded-[4px] text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center bg-void/90 p-2">
              <img
                src={image.src}
                alt={image.title}
                className="max-h-[78vh] w-auto max-w-full rounded-[4px] object-contain"
              />
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
