import { useEffect, useState } from 'react';
import { Columns2, CornerDownLeft } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { SymbolIcon } from '@/components/shared/symbol-icon';
import { subscribePopoutDragHover } from '@/lib/bridge/popout-window-client';
import { describeDockPreview } from '@/stores/chart-layout-state';
import type { PopoutDragHoverEvent } from '@/lib/bridge/popout-window-client';

/**
 * Live translucent drop-zone indicator shown on the main window whenever a detached
 * pop-out chart window is dragged back over Tavi to snap into a split pane or tab bar.
 */
export function PopoutDockOverlay() {
  const [hover, setHover] = useState<PopoutDragHoverEvent | null>(null);

  useEffect(() => {
    let active = true;
    let off = () => {};
    void subscribePopoutDragHover((ev) => {
      if (!active) return;
      setHover(ev.zone ? ev : null);
    }).then((fn) => {
      if (active) off = fn;
      else fn();
    });
    return () => { active = false; off(); };
  }, []);

  const preview = hover?.zone ? describeDockPreview(hover.symbol, hover.timeframe, hover.zone) : null;

  return (
    <AnimatePresence>
      {hover && preview && (
        <motion.div
          key="popout-dock-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
          className="pointer-events-none fixed inset-0 z-[120]"
        >
          {hover.zone === 'tab' || hover.zone === 'auto' ? (
            <div className="mx-3 mt-[40px] flex h-[38px] items-center justify-center gap-2 rounded-[7px] border border-dashed border-[#e2c48c]/85 bg-[#1b1915]/92 px-4 shadow-[0_12px_32px_rgba(0,0,0,0.65)] backdrop-blur-sm">
              {preview.target === 'pane' ? (
                <Columns2 className="h-3.5 w-3.5 text-[#e2c48c]" />
              ) : (
                <CornerDownLeft className="h-3.5 w-3.5 text-[#e2c48c]" />
              )}
              <SymbolIcon symbol={hover.symbol} size="xs" />
              <span className="text-[11.5px] font-semibold text-[#e2c48c]">{preview.headline}</span>
              <span className="text-[10.5px] text-ink-muted">· {preview.detail}</span>
            </div>
          ) : (
            <div className="flex h-full w-full items-center justify-center p-14">
              <div className="flex h-full w-full items-center justify-center rounded-[10px] border-2 border-dashed border-[#e2c48c]/70 bg-[#141311]/55 backdrop-blur-[2px]">
                <div className="flex flex-col items-center gap-1.5 rounded-[8px] border border-[#e2c48c]/55 bg-elevated/95 px-5 py-3.5 shadow-[0_18px_48px_rgba(0,0,0,0.72)]">
                  <div className="flex items-center gap-2 text-[#e2c48c]">
                    {preview.target === 'pane' ? <Columns2 className="h-4 w-4" /> : <CornerDownLeft className="h-4 w-4" />}
                    <SymbolIcon symbol={hover.symbol} size="sm" />
                    <span className="text-[12.5px] font-semibold tracking-tight">{preview.headline}</span>
                  </div>
                  <span className="text-[11px] text-ink-secondary">{preview.detail}</span>
                </div>
              </div>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
