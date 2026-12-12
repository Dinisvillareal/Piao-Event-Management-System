import { useEffect, useRef, useState, type ReactNode } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { useLanguage } from "../../i18n/LanguageContext";

export type GmailFilterRow =
  | { key: string; label: string; kind: "select"; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }
  | { key: string; label: string; kind: "node"; node: ReactNode };

/**
 * Gmail-style filter: a wide rounded bar that shows what is filtered; clicking it opens a panel with labelled
 * rows (label on the left, underlined field on the right) and a Clear / Apply footer.
 * Filters take effect right away, "Apply" only closes the panel.
 */
export default function GmailFilter({
  summary, rows, onReset, clearLabel, applyLabel, ariaLabel, search, onSearch, placeholder,
}: {
  summary: string;
  search: string;
  onSearch: (v: string) => void;
  placeholder: string;
  rows: GmailFilterRow[];
  onReset: () => void;
  clearLabel: string;
  applyLabel: string;
  ariaLabel: string;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  return (
    <div ref={wrap} className="relative max-w-2xl">
      <div className="gm-bar flex h-12 w-full items-center gap-3 rounded-full pl-4 pr-2 transition">
        <Search className="h-5 w-5 shrink-0" />
        <input
          type="text"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          className="gm-input min-w-0 flex-1 bg-transparent text-[14px] font-normal focus:outline-none"
        />
        {search && (
          <button type="button" onClick={() => onSearch("")} aria-label={t("clearBtnLabel")} className="gm-icon-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-full">
            <X className="h-4 w-4" />
          </button>
        )}
        <span className="hidden max-w-[16rem] truncate text-[12px] font-normal opacity-60 lg:block">{summary}</span>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={ariaLabel}
          title={ariaLabel}
          className="gm-icon-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
        >
          <SlidersHorizontal className="h-5 w-5" />
        </button>
      </div>

      {open && (
        <div className="gm-panel absolute left-0 right-0 top-[calc(100%+4px)] z-40 rounded-xl p-5" role="dialog" aria-label={ariaLabel}>
          <div className="space-y-4">
            {rows.map((r) => (
              <div key={r.key} className="grid grid-cols-[9rem_minmax(0,1fr)] items-center gap-4">
                <span className="gm-label text-[13px] font-normal">{r.label}</span>
                {r.kind === "select" ? (
                  <select
                    value={r.value}
                    onChange={(e) => r.onChange(e.target.value)}
                    className="gm-field h-9 w-full cursor-pointer bg-transparent text-[13px] font-normal focus:outline-none"
                  >
                    {r.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                ) : (
                  <div className="min-w-0 [&_button]:!text-[13px] [&_button]:!font-normal [&_button]:!min-h-9 [&_button]:!h-9">{r.node}</div>
                )}
              </div>
            ))}
          </div>
          <div className="mt-6 flex items-center justify-end gap-3">
            <button type="button" onClick={onReset} className="gm-clear rounded-full px-4 py-1.5 text-[13px] font-normal transition">{clearLabel}</button>
            <button type="button" onClick={() => setOpen(false)} className="rounded-full bg-[#3B5B8F] px-5 py-1.5 text-[13px] font-normal !text-white transition hover:bg-[#324F7E]">{applyLabel}</button>
          </div>
        </div>
      )}
    </div>
  );
}
