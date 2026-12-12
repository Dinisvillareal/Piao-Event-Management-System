import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import Portal from "./Portal";

export interface ActionMenuItem {
  key: string;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  /** Red text (e.g. Archive / Delete). */
  danger?: boolean;
  /** Greyed out and not clickable (e.g. an action that is locked right now). */
  disabled?: boolean;
  /** Hover hint, e.g. why it is disabled. */
  title?: string;
}

/**
 * A round "three dots" (horizontal) button that opens a small menu of actions.
 * The menu is drawn in <body> at the button's position, so no card or
 * container can clip it. Used on the resident profile (phone and computer).
 */
export default function ActionMenu({
  items,
  ariaLabel,
  className = "",
}: {
  items: ActionMenuItem[];
  ariaLabel: string;
  /** Size / shape of the dots button. */
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  const place = () => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right) });
  };

  useLayoutEffect(() => {
    if (open) place();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`mono-phone flex shrink-0 items-center justify-center rounded-full border ${className || "h-10 w-10"}`}
      >
        <MoreHorizontal className="h-5 w-5" />
      </button>
      {open && (
        <Portal>
          <div className="fixed inset-0 z-[10200]" onClick={() => setOpen(false)}>
            {pos && (
              <div
                role="menu"
                onClick={(e) => e.stopPropagation()}
                style={{ top: pos.top, right: pos.right }}
                className="action-menu absolute w-60 max-w-[calc(100vw-16px)] rounded-2xl border border-white/15 bg-[#0A0E1A] p-1.5"
              >
                {items.map((it) => (
                  <button
                    key={it.key}
                    type="button"
                    role="menuitem"
                    disabled={it.disabled}
                    title={it.title}
                    onClick={() => {
                      setOpen(false);
                      it.onClick();
                    }}
                    className={`flex w-full items-center rounded-xl px-4 py-2.5 text-left text-[15px] font-normal transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent ${
                      it.danger ? "am-danger text-red-400" : "text-white"
                    }`}
                  >
                    <span className="min-w-0 truncate">{it.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </Portal>
      )}
    </>
  );
}
