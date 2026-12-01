import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import Portal from "./Portal";
import { useCloseOnOverlay } from "../../lib/overlayBus";

/**
 * A dropdown panel drawn on top of the whole page (in <body>, position: fixed) right under its button, so no
 * header, card, drawer or scrolling area can clip or cover it. It opens upward when there is no room below,
 * never grows taller than the screen (it scrolls instead), follows the button on scroll / resize, and closes on
 * Escape or when its button is pressed again (a click elsewhere on the page does not close it). Use it for every popup menu instead of an `absolute` panel next to the button.
 */
export default function AnchoredMenu({
  open,
  anchorRef,
  onClose,
  align = "right",
  className = "",
  role = "menu",
  matchWidth = false,
  children,
}: {
  open: boolean;
  /** The button (or the wrapper around it) the menu hangs from. */
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  align?: "left" | "right";
  /** Extra classes for the panel (width, colors, padding). */
  className?: string;
  role?: string;
  /** Make the panel exactly as wide as the button. */
  matchWidth?: boolean;
  children: ReactNode;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties | null>(null);

  useLayoutEffect(() => {
    if (!open) { setStyle(null); return; }
    const place = () => {
      const a = anchorRef.current?.getBoundingClientRect();
      if (!a) return;
      const gap = 8;
      const margin = 12;
      const below = window.innerHeight - a.bottom - gap - margin;
      const above = a.top - gap - margin;
      const need = menuRef.current?.scrollHeight ?? 0;
      const up = need > below && above > below;
      const next: CSSProperties = {
        position: "fixed",
        zIndex: 10040,
        maxHeight: Math.max(160, up ? above : below),
        overflowY: "auto",
      };
      if (up) next.bottom = Math.round(window.innerHeight - a.top + gap);
      else next.top = Math.round(a.bottom + gap);
      // Keep the whole panel inside the window sideways too (a narrow window or a button near the edge
      // used to push the right side of a wide panel off screen).
      const edge = 8;
      const panelW = Math.min(menuRef.current?.offsetWidth ?? 0, window.innerWidth - 2 * edge);
      if (align === "right") {
        const right = Math.round(window.innerWidth - a.right);
        next.right = Math.max(edge, Math.min(right, window.innerWidth - panelW - edge));
      } else {
        next.left = Math.max(edge, Math.min(Math.round(a.left), window.innerWidth - panelW - edge));
      }
      if (matchWidth) next.width = Math.round(a.width);
      setStyle(next);
    };
    place();
    // Second pass once the panel is in the page, so its real height decides whether it opens up or down.
    const raf = window.requestAnimationFrame(place);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.cancelAnimationFrame(raf); window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, align, matchWidth, anchorRef]);

  useEffect(() => {
    if (!open) return;
    // Escape closes only the menu, not the drawer or dialog it was opened from.
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    document.addEventListener("keydown", onKey, true);
    // A menu never goes onto paper: it closes as soon as printing starts.
    const onPrint = () => onClose();
    window.addEventListener("beforeprint", onPrint);
    return () => { document.removeEventListener("keydown", onKey, true); window.removeEventListener("beforeprint", onPrint); };
  }, [open, anchorRef, onClose]);

  useCloseOnOverlay(open, onClose);
  if (!open || !style) return null;
  return (
    <Portal>
      <div ref={menuRef} role={role} style={style} className={`max-w-[calc(100vw-1rem)] print:hidden ${className}`}>
        {children}
      </div>
    </Portal>
  );
}
