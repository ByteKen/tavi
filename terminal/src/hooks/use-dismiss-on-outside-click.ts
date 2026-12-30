import { useEffect } from 'react';
import type { RefObject } from 'react';

/** Dismisses an open popover or floating menu on outside click or Escape key. */
export function useDismissOnOutsideClick(
  active: boolean,
  ref: RefObject<HTMLElement | null>,
  onDismiss: () => void,
  eventType: 'pointerdown' | 'mousedown' = 'pointerdown',
): void {
  useEffect(() => {
    if (!active) return;
    const onDown = (e: Event) => {
      if (ref.current?.contains(e.target as Node)) return;
      onDismiss();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    window.addEventListener(eventType, onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener(eventType, onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [active, ref, onDismiss, eventType]);
}
