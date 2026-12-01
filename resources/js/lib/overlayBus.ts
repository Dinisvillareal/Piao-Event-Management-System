import { useEffect, useRef } from "react";

/**
 * One rule for stacked layers, so nothing floats on top of something it should not:
 *  - when a dialog (confirm / status box) opens, every open dropdown, picker and menu closes;
 *  - when a dropdown, picker or menu opens, every OTHER one closes (only one list is open at a time).
 */
const OVERLAY_OPEN = "piao:overlay-open";

type Detail = { source?: object };

/** Called by dialogs the moment they open (no source: every floating list closes). */
export function announceOverlayOpen(source?: object) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent<Detail>(OVERLAY_OPEN, { detail: { source } }));
}

/**
 * Called by floating lists. While `open`, `close` runs when a dialog opens or another list opens;
 * opening this list announces itself so the others close.
 */
export function useCloseOnOverlay(open: boolean, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  const self = useRef<object>({});
  useEffect(() => {
    if (!open) return;
    const handler = (e: Event) => {
      const source = (e as CustomEvent<Detail>).detail?.source;
      if (source !== self.current) closeRef.current();
    };
    window.addEventListener(OVERLAY_OPEN, handler);
    announceOverlayOpen(self.current);
    return () => window.removeEventListener(OVERLAY_OPEN, handler);
  }, [open]);
}
