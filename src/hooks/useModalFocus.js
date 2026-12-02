import { useEffect, useRef } from 'react';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * For an aria-modal element: focus `initial` (or the first control) when it
 * opens, keep Tab inside it, and give focus back to where it was when it
 * closes. Runs once per open, so re-renders never move the focus.
 */
export function useModalFocus(containerRef, initialRef) {
  const initial = useRef(initialRef);
  initial.current = initialRef;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const previous = document.activeElement;
    (initial.current?.current ?? container.querySelector(FOCUSABLE) ?? container).focus?.();

    function onKey(e) {
      if (e.key !== 'Tab') return;
      const items = [...container.querySelectorAll(FOCUSABLE)];
      if (items.length === 0) return e.preventDefault();
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !container.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !container.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [containerRef]);
}
