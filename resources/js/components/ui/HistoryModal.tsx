import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";
import Portal from "./Portal";
import { useLanguage } from "../../i18n/LanguageContext";

/**
 * The shared pop-up every "View history" link opens (budget, inventory, returns,
 * expenses). One look everywhere: a title, a scrolling list of plain text rows
 * separated by thin lines, and a Close button. History is never dumped on the
 * page itself; it sits one click away.
 */
export default function HistoryModal({
  title,
  subtitle,
  onClose,
  z = 10000,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  /** Must sit above the drawer that opened it and below any photo viewer it opens. */
  z?: number;
  children: ReactNode;
}) {
  const { t } = useLanguage() as any;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <Portal>
      <div
        className="fixed inset-0 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        style={{ zIndex: z }}
        onClick={onClose}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className="flex max-h-[85dvh] w-full max-w-xl flex-col rounded-[32px] border border-white/15 bg-[#0A0E1A] p-6 sm:p-8"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-lg font-normal text-white">{title}</h3>
              {subtitle && <p className="mt-0.5 text-sm text-white/55">{subtitle}</p>}
            </div>
            <button type="button" onClick={onClose} aria-label={t("closeLabel")} className="p-1 text-white/70 hover:text-white">
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
          <button type="button" onClick={onClose} className="file-btn mt-5 w-full rounded-full px-6 py-3 text-[15px] font-semibold">
            {t("closeLabel")}
          </button>
        </div>
      </div>
    </Portal>
  );
}
