import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { computeTooltipPosition, findTooltipAnchor } from './app-tooltip-utils';
import type { TooltipCoords } from './app-tooltip-utils';

interface ActiveAnchorState {
  el: HTMLElement;
  savedTitle: string | null;
  observer: MutationObserver;
}

interface VisibleTip {
  text: string;
  el: HTMLElement;
  key: number;
}

const COLD_DELAY_MS = 320;
const WARM_WINDOW_MS = 420;

/**
 * Global viewport-clamped Tavi tooltip layer that transparently upgrades all native HTML `title`
 * attributes across the main window and detached pop-outs into styled monochrome tooltips,
 * eliminating OS native white/yellow popups while keeping React attribute reconciliation clean.
 */
export function AppTooltipLayer() {
  const reduced = Boolean(useReducedMotion());
  const [visible, setVisible] = useState<VisibleTip | null>(null);
  const [coords, setCoords] = useState<TooltipCoords>({ x: -9999, y: -9999, placement: 'top' });

  const tipRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<ActiveAnchorState | null>(null);
  const showTimerRef = useRef<number | null>(null);
  const lastVisibleAtRef = useRef<number>(0);
  const seqRef = useRef<number>(0);

  useEffect(() => {
    const cancelTimer = () => {
      if (showTimerRef.current !== null) {
        window.clearTimeout(showTimerRef.current);
        showTimerRef.current = null;
      }
    };

    const hideVisual = () => {
      cancelTimer();
      setVisible((cur) => {
        if (cur) lastVisibleAtRef.current = Date.now();
        return null;
      });
    };

    const releaseAnchor = () => {
      hideVisual();
      const cur = activeRef.current;
      if (!cur) return;
      activeRef.current = null;
      cur.observer.disconnect();
      if (cur.el.isConnected && cur.savedTitle !== null && !cur.el.hasAttribute('title')) {
        cur.el.setAttribute('title', cur.savedTitle);
      }
    };

    const attachAnchor = (el: HTMLElement, immediate = false) => {
      if (activeRef.current?.el === el) return;
      releaseAnchor();

      const rawAttr = el.getAttribute('title');
      const rawData = el.dataset.taviTip ?? null;
      const text = (rawAttr ?? rawData ?? '').trim();
      if (!text) return;

      const savedTitle = rawAttr !== null ? rawAttr : null;
      if (rawAttr !== null) el.removeAttribute('title');

      const observer = new MutationObserver(() => {
        const active = activeRef.current;
        if (!active || active.el !== el) return;
        const nextAttr = el.getAttribute('title');
        if (nextAttr === null) return;
        active.savedTitle = nextAttr;
        el.removeAttribute('title');
        const trimmed = nextAttr.trim();
        if (!trimmed) {
          hideVisual();
          return;
        }
        setVisible((prev) => (prev && prev.el === el ? { ...prev, text: trimmed } : prev));
      });
      observer.observe(el, { attributes: true, attributeFilter: ['title'] });

      activeRef.current = { el, savedTitle, observer };

      const showNow = () => {
        showTimerRef.current = null;
        const active = activeRef.current;
        if (!active || active.el !== el || !el.isConnected) return;
        const liveText = (active.savedTitle ?? el.dataset.taviTip ?? '').trim();
        if (!liveText) return;
        seqRef.current += 1;
        setVisible({ text: liveText, el, key: seqRef.current });
      };

      const isWarm = Date.now() - lastVisibleAtRef.current <= WARM_WINDOW_MS;
      if (immediate || isWarm) {
        showNow();
      } else {
        showTimerRef.current = window.setTimeout(showNow, COLD_DELAY_MS);
      }
    };

    const onPointerOver = (e: PointerEvent) => {
      if (e.buttons !== 0) {
        releaseAnchor();
        return;
      }
      const found = findTooltipAnchor(e.target, activeRef.current?.el ?? null);
      if (!found) {
        if (activeRef.current) releaseAnchor();
        return;
      }
      attachAnchor(found, false);
    };

    const onPointerOut = (e: PointerEvent) => {
      const cur = activeRef.current;
      if (!cur) return;
      const next = e.relatedTarget instanceof Node ? e.relatedTarget : null;
      if (next && cur.el.contains(next)) return;
      releaseAnchor();
    };

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      // Only show keyboard-focus tooltips when user navigates via keyboard (:focus-visible)
      let focusVisible = false;
      try { focusVisible = target.matches(':focus-visible'); } catch { focusVisible = false; }
      if (!focusVisible) return;
      const found = findTooltipAnchor(target, activeRef.current?.el ?? null);
      if (found) attachAnchor(found, true);
    };

    const onPointerDown = () => { hideVisual(); };
    const onScrollOrWheel = () => { releaseAnchor(); };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') releaseAnchor();
      else hideVisual();
    };

    document.addEventListener('pointerover', onPointerOver, true);
    document.addEventListener('pointerout', onPointerOut, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('scroll', onScrollOrWheel, true);
    window.addEventListener('wheel', onScrollOrWheel, { passive: true });
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', releaseAnchor);
    return () => {
      releaseAnchor();
      document.removeEventListener('pointerover', onPointerOver, true);
      document.removeEventListener('pointerout', onPointerOut, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('scroll', onScrollOrWheel, true);
      window.removeEventListener('wheel', onScrollOrWheel);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', releaseAnchor);
    };
  }, []);

  useLayoutEffect(() => {
    if (!visible || !tipRef.current || !visible.el.isConnected) return;
    const anchorRect = visible.el.getBoundingClientRect();
    const tipRect = tipRef.current.getBoundingClientRect();
    setCoords(
      computeTooltipPosition(
        anchorRect,
        { width: tipRect.width, height: tipRect.height },
        { width: window.innerWidth, height: window.innerHeight },
      ),
    );
  }, [visible]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {visible && (
        <motion.div
          key={visible.key}
          ref={tipRef}
          role="tooltip"
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: coords.placement === 'top' ? 3 : -3, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.08 } }}
          transition={{ duration: reduced ? 0.06 : 0.11, ease: [0.16, 1, 0.3, 1] }}
          style={{ left: coords.x, top: coords.y }}
          className="pointer-events-none fixed z-[9999] max-w-[280px] rounded-[6px] border border-line/90 bg-elevated/98 px-2.5 py-1.5 font-sans text-[11px] font-medium leading-snug text-ink shadow-[0_12px_30px_rgba(0,0,0,0.72)] backdrop-blur-md"
        >
          {visible.text}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
