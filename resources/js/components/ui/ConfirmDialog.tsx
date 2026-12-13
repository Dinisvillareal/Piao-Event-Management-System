import React, { useEffect } from "react";
import { X } from "lucide-react";
import { useLanguage } from "../../i18n/LanguageContext";
import Portal from "./Portal";
import { announceOverlayOpen } from "../../lib/overlayBus";

type Tone = "brand" | "danger" | "warning";

const TONE_STYLES: Record<Tone, { icon: string; title: string; button: string }> = {
  brand: { icon: "text-sage-800", title: "text-sage-800", button: "bg-[#3B5B8F] hover:bg-[#324F7E] text-white" },
  danger: { icon: "text-red-500", title: "text-red-600", button: "bg-red-600 hover:bg-red-700" },
  warning: { icon: "text-amber-500", title: "text-amber-600", button: "bg-gold-400 hover:bg-gold-300 text-black font-semibold" },
};

const TONE_STYLES_DARK: Record<Tone, { icon: string; title: string; button: string }> = {
  brand: { icon: "text-[#A3C0BC]", title: "text-white", button: "bg-[#3B5B8F] hover:bg-[#324F7E] text-white font-semibold" },
  danger: { icon: "text-red-400", title: "text-red-400", button: "bg-red-500 hover:bg-red-600 text-white" },
  warning: { icon: "text-gold-300", title: "text-gold-300", button: "bg-gold-400 hover:bg-gold-300 text-black font-semibold shadow-sm" },
};

interface ConfirmDialogProps {
  open: boolean;
  icon: React.ReactNode;
  title: string;
  body: React.ReactNode;
  /** Defaults to the translated "Cancel" / "Confirm" when omitted. */
  cancelLabel?: string;
  confirmLabel?: string;
  onCancel: () => void;
  onConfirm: () => void;
  tone?: Tone;
  /** z-index bump for confirm dialogs opened on top of an already-open form modal. */
  z?: number;
  /** Dark navy styling matching the app's dark page background. Both
      portals are dark-themed now, so this defaults to true; pass
      dark={false} only for a caller still on a light surface. */
  dark?: boolean;
  /** Optional override for the confirm button's color classes, e.g. to match
      a page's primary action color (sage "Camera Scan" / "Sign In" buttons). */
  confirmClassName?: string;
  /** Greys out the confirm button (e.g. while a required reason is still empty). */
  confirmDisabled?: boolean;
  /** "lg" is a bigger dialog (wider card, larger text) for pop-ups that hold a form. */
  /** "xl" is a wide pop-up (two columns of content) that stays one screen tall. */
  size?: "md" | "lg" | "xl";
  /** Shows an X in the corner instead of a Cancel button. */
  closeWithX?: boolean;
}

/**
 * Shared "are you sure?" step used in front of add/edit/delete actions
 * across the staff views, so every module asks the same way instead of
 * each screen growing its own bespoke confirm popup.
 */
export default function ConfirmDialog({
  open,
  icon,
  title,
  body,
  cancelLabel,
  confirmLabel,
  onCancel,
  onConfirm,
  tone = "brand",
  z = 70,
  dark = true,
  confirmClassName,
  confirmDisabled = false,
  size = "md",
  closeWithX = false,
}: ConfirmDialogProps) {
  const { t } = useLanguage();
  useEffect(() => { if (open) announceOverlayOpen(); }, [open]);
  if (!open) return null;
  const styles = dark ? TONE_STYLES_DARK[tone] : TONE_STYLES[tone];
  return (
    <Portal>
    <div className={`fixed inset-0 flex items-center justify-center ${size === "xl" ? "px-2 sm:px-4" : size === "md" ? "px-10 sm:px-4" : "px-4"} bg-black/80 backdrop-blur-sm`} style={{ zIndex: z }}>
      <div className={`relative rounded-[30px] w-full ${size === "xl" ? "max-w-5xl p-4 sm:p-8" : size === "lg" ? "max-w-lg p-8" : "max-w-md p-6 max-sm:rounded-[24px] max-sm:p-5"} shadow-2xl text-center max-h-[90vh] overflow-y-auto ${dark ? "bg-[#0A0E1A] border border-white/10" : "bg-white"}`}>
        {closeWithX && (
          <button type="button" onClick={onCancel} aria-label={t("closeLabel")} className="absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-full text-white/70 transition hover:bg-white/10">
            <X className="h-5 w-5" />
          </button>
        )}
        <div className={`mb-3 flex justify-center ${styles.icon} ${size === "md" ? "max-sm:mb-2 max-sm:[&_svg]:h-7 max-sm:[&_svg]:w-7" : ""}`}>{icon}</div>
        <h3 className={`${size !== "md" ? "text-xl mb-2" : "text-lg mb-2 max-sm:text-base"} font-bold ${styles.title}`}>{title}</h3>
        <div className={`${size !== "md" ? "text-base mb-6" : "text-sm mb-6 max-sm:mb-4 max-sm:text-[13px]"} ${dark ? "text-white/50" : "text-[#6B7280]"}`}>{body}</div>
        <div className="flex justify-center gap-3">
          {!closeWithX && (
          <button
            onClick={onCancel}
            className={`${size !== "md" ? "px-6 py-3 text-base" : "px-5 py-2 max-sm:min-h-11 max-sm:px-6 max-sm:text-[14px]"} rounded-full border ${dark ? "border-white/15 text-white hover:bg-white/10" : "border-[#E6E0D3] text-[#1A1A1A] hover:bg-sage-50"}`}
          >
            {cancelLabel ?? t("cancelLabel")}
          </button>
          )}
          <button onClick={onConfirm} disabled={confirmDisabled} className={`${closeWithX ? "w-full " : ""}${size !== "md" ? "px-6 py-3 text-base" : "px-5 py-2 max-sm:min-h-11 max-sm:px-6 max-sm:text-[14px]"} rounded-full transition disabled:cursor-not-allowed disabled:opacity-40 ${confirmClassName ?? (dark ? styles.button : `text-white ${styles.button}`)}`}>
            {confirmLabel ?? t("confirmButtonPrefix")}
          </button>
        </div>
      </div>
    </div>
    </Portal>
  );
}
