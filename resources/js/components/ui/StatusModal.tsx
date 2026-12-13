import React, { useEffect, useRef } from "react";
import { CheckCircle, AlertTriangle, XCircle } from "lucide-react";
import { useLanguage } from "../../i18n/LanguageContext";
import Portal from "./Portal";
import { announceOverlayOpen } from "../../lib/overlayBus";

type StatusType = "success" | "warning" | "error";

// How long a result pop-up stays before it closes by itself (no OK button). A failure stays a little longer so its
// reason can be read. A warning is a question for the person, so it keeps its button.
const AUTO_CLOSE_MS: Partial<Record<StatusType, number>> = { success: 1000, error: 2500 };

const TYPE_STYLES: Record<
  StatusType,
  { Icon: React.ComponentType<{ size?: number; className?: string }>; accent: string; button: string }
> = {
  success: { Icon: CheckCircle, accent: "text-sage-400", button: "bg-[#3B5B8F] hover:bg-[#324F7E] text-white" },
  warning: { Icon: AlertTriangle, accent: "text-gold-300", button: "bg-gold-400 hover:bg-gold-300 text-black font-semibold" },
  error: { Icon: XCircle, accent: "text-red-400", button: "bg-red-500 hover:bg-red-600 text-white" },
};

interface StatusModalProps {
  open: boolean;
  type: StatusType;
  title: string;
  message: string;
  /** Defaults to the translated "OK" when omitted. */
  okLabel?: string;
  onClose: () => void;
  /** z-index bump for a status popup opened on top of an already-open form/confirm modal (e.g. an inline validation error shown above an Add/Edit form). */
  z?: number;
  /** Override the default per-type icon -- rare, only for a call site whose message needs a more specific icon than the generic success/warning/error glyph. */
  icon?: React.ReactNode;
  /** Optional second button (e.g. "View in Recently Released") shown beside OK -- both buttons close the popup; this one also runs onSecondary. */
  secondaryLabel?: string;
  onSecondary?: () => void;
}

/**
 * Shared single-action "here's what happened" popup -- success, warning, or
 * error/validation -- used after a save, delete, download, or any other
 * action across both portals, so every module reports outcomes the same
 * way instead of each screen growing its own bespoke result popup.
 */
export default function StatusModal({ open, type, title, message, okLabel, onClose, z = 50, icon, secondaryLabel, onSecondary }: StatusModalProps) {
  const { t } = useLanguage();
  useEffect(() => { if (open) announceOverlayOpen(); }, [open]);
  // A plain success or failure notice has nothing to decide: no OK button, it closes itself after a moment.
  // (A notice that offers a second action, like "View in ...", keeps its buttons.)
  const autoCloseMs = AUTO_CLOSE_MS[type];
  const autoClose = autoCloseMs !== undefined && !(secondaryLabel && onSecondary);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open || !autoClose) return;
    const timer = window.setTimeout(() => onCloseRef.current(), autoCloseMs);
    return () => window.clearTimeout(timer);
  }, [open, autoClose, autoCloseMs]);
  if (!open) return null;
  const { Icon, accent, button } = TYPE_STYLES[type];
  return (
    <Portal>
    <div
      className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center px-4"
      style={{ zIndex: z }}
     
    >
      <div
        className="bg-[#0A0E1A] border border-white/10 rounded-[30px] w-full max-w-md p-6 shadow-2xl text-center max-h-[85vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`mb-3 flex justify-center ${accent}`}>{icon ?? <Icon size={44} />}</div>
        <h3 className={`text-xl font-bold mb-2 ${type === "error" ? accent : "text-white"}`}>{title}</h3>
        <p className={`text-[15px] text-white/50 ${autoClose ? "mb-2" : "mb-6"}`}>{message}</p>
        {!autoClose && (
        <div className="flex flex-wrap items-center justify-center gap-3">
          {secondaryLabel && onSecondary && (
            <button
              onClick={() => {
                onClose();
                onSecondary();
              }}
              className="px-6 py-2.5 rounded-full border border-white/15 text-white hover:bg-white/10 transition"
            >
              {secondaryLabel}
            </button>
          )}
          <button onClick={onClose} className={`px-6 py-2.5 rounded-full transition ${button}`}>
            {okLabel ?? t("okLabel")}
          </button>
        </div>
        )}
      </div>
    </div>
    </Portal>
  );
}
