import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, ChevronDown, History, Search, SlidersHorizontal, X } from "lucide-react";
import { useLanguage } from "../../i18n/LanguageContext";

/*
 * Phone-only "inbox" look (the same shape as the Gmail app) shared by the staff Notifications tabs:
 *  - MailSearchPill: the tall rounded search bar. Tapping it opens the full-screen search.
 *  - MailSearchSheet: the full-screen search (back arrow, input, filter chips, recent searches / results).
 *    The filter chips only exist here, never on the list page.
 *  - MailLabel: the small "Inbox"-style heading above the list.
 *  - MailList / MailRow: the grouped rows (letter avatar, name, subject, preview, date).
 * Everything here is meant for phones: render it inside `sm:hidden`.
 */

export interface MailChip {
  key: string;
  label: string;
  value: string;
  defaultValue: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}

const AVATAR_COLORS = ["bg-[#2E8E82]", "bg-[#B565C9]", "bg-[#4DB380]", "bg-[#5B8DEF]", "bg-[#E8884A]", "bg-[#D9577A]", "bg-[#7A8BA0]"];

export function mailAvatarColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

/** Gmail-style date: today shows the time, this year "9 Dec", older "9 Dec 2025". */
export function mailDate(value: string | Date, locale: string): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", hour12: true }).toLowerCase();
  }
  return d.toLocaleDateString(locale, d.getFullYear() === now.getFullYear() ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
}

export function MailSearchPill({ value, placeholder, onOpen, onClear, flush = false, chips, withIcon = false }: { value: string; placeholder: string; onOpen: () => void; onClear: () => void; flush?: boolean; chips?: MailChip[]; withIcon?: boolean }) {
  const { t } = useLanguage();
  return (
    <div className={`flex items-center gap-2 ${flush ? "" : "mt-4"}`}>
      <div className="relative flex h-14 min-w-0 flex-1 items-center rounded-full dash-tile mail-surface !border-0">
        {withIcon && <Search className="pointer-events-none absolute left-5 h-5 w-5 text-white" aria-hidden="true" />}
        <button
          type="button"
          onClick={onOpen}
          aria-label={placeholder}
          className={`h-full min-w-0 flex-1 truncate rounded-full px-14 text-center text-base ${value ? "font-medium text-white" : "text-white/60"}`}
        >
          {value || placeholder}
        </button>
        {value && (
          <button type="button" onClick={onClear} aria-label={t("clearLabel")} className="absolute right-2 flex h-10 w-10 items-center justify-center rounded-full text-white/70 active:bg-white/10">
            <X className="h-5 w-5" />
          </button>
        )}
      </div>
      {chips && chips.length > 0 && <MailFilterButton chips={chips} onOpen={onOpen} />}
    </div>
  );
}

/** The filter icon beside the search bar. It opens the same full-screen search as the bar does (the chips live there). */
export function MailFilterButton({ chips, onOpen }: { chips: MailChip[]; onOpen: () => void }) {
  const { t } = useLanguage();
  const activeCount = chips.filter((c) => c.value !== c.defaultValue).length;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("mailFilters")}
      className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-full dash-tile mail-surface !border-0 text-white active:brightness-95"
    >
      <SlidersHorizontal className="h-5 w-5" />
      {activeCount > 0 && (
        <span className="absolute right-3 top-3 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#3B5B8F] px-1 text-[10px] font-bold leading-none !text-white">{activeCount}</span>
      )}
    </button>
  );
}

export function MailLabel({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mt-6 flex items-center justify-between gap-3 px-2">
      <p className="text-sm font-medium text-white/70">{children}</p>
      {action}
    </div>
  );
}

export function MailList({ children }: { children: ReactNode }) {
  return <div className="mt-1.5 flex flex-col gap-px overflow-hidden rounded-[24px]">{children}</div>;
}

export function MailRow({
  name, subject, preview, date, onClick, unread = false, read = false, avatar, plainSubject = false, noBold = false, gmail = false,
}: { name: string; subject?: string; preview?: string; date: string; onClick?: () => void; unread?: boolean; /** Already opened: the title and subject are not bold (Gmail style). */ read?: boolean; avatar?: ReactNode; /** Bold white title, white subject that is not bold. */ plainSubject?: boolean; /** Nothing in the row is bold. */ noBold?: boolean; /** Gmail style: bold while unseen, normal weight once seen. */ gmail?: boolean }) {
  const letter = (name.trim()[0] ?? "?").toUpperCase();
  return (
    <div
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={onClick ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); } } : undefined}
      className="flex items-start gap-3 dash-tile mail-surface !rounded-[6px] !border-0 py-2.5 pl-[11px] pr-[11px] first:!rounded-t-[24px] last:!rounded-b-[24px] active:brightness-95"
    >
      {avatar ?? (
        <span className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xl font-normal !text-white ${mailAvatarColor(name)}`}>{letter}</span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <p className={`min-w-0 truncate text-base leading-5 ${gmail ? (unread ? "font-bold text-white" : "font-normal text-white") : "text-white"} ${gmail ? "" : noBold ? "font-normal" : plainSubject ? "font-semibold" : read ? "font-normal" : "font-medium"}`}>{name}</p>
          <span className={`flex shrink-0 items-center gap-2 text-xs ${gmail ? (unread ? "font-bold text-white" : "font-normal text-white/55") : `${noBold ? "font-normal" : "font-semibold"} text-white/70`}`}>
            {date}
            {unread && <span className="h-2.5 w-2.5 rounded-full bg-red-500" aria-hidden="true" />}
          </span>
        </div>
        {subject && <p className={`truncate text-sm leading-5 ${gmail ? (unread ? "font-normal text-white" : "font-normal text-white/55") : noBold ? (read ? "font-normal text-white/75" : "font-normal text-white") : plainSubject ? "font-normal text-white/80" : read ? "font-normal text-white/75" : "font-semibold text-white"}`}>{subject}</p>}
        {preview && <p className="truncate text-sm leading-5 text-white/60">{preview}</p>}
      </div>
    </div>
  );
}

const readRecent = (key: string): string[] => {
  try {
    const raw = window.localStorage.getItem(`mail-recent-${key}`);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((s) => typeof s === "string").slice(0, 6) : [];
  } catch {
    return [];
  }
};

/** The row of outlined filter chips; each opens a bottom sheet with its options. Used on the list page and inside the search. */
export function MailChipBar({ chips, className = "" }: { chips: MailChip[]; className?: string }) {
  const { t } = useLanguage();
  const [openChip, setOpenChip] = useState<string | null>(null);
  const active = useMemo(() => chips.find((c) => c.key === openChip) ?? null, [chips, openChip]);
  if (chips.length === 0) return null;
  return (
    <>
      <div className={`flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${className}`}>
        {chips.map((c) => {
          const on = c.value !== c.defaultValue;
          const shown = on ? c.options.find((o) => o.value === c.value)?.label ?? c.label : c.label;
          return (
            <button
              key={c.key}
              type="button"
              onClick={() => setOpenChip(c.key)}
              aria-haspopup="listbox"
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition ${on ? "border-[#A3C0BC] bg-[#A3C0BC]/15 text-white" : "border-white/25 text-white/80"}`}
            >
              <span className="max-w-[10rem] truncate">{shown}</span>
              {on ? (
                <span
                  role="button"
                  aria-label={t("clearLabel")}
                  onClick={(e) => { e.stopPropagation(); c.onChange(c.defaultValue); }}
                  className="-mr-1 flex h-5 w-5 items-center justify-center rounded-full active:bg-white/15"
                >
                  <X className="h-3.5 w-3.5" />
                </span>
              ) : (
                <ChevronDown className="h-4 w-4 text-white/60" />
              )}
            </button>
          );
        })}
      </div>
      {active && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[120] flex items-end bg-black/45 sm:hidden" onClick={() => setOpenChip(null)}>
          <div role="listbox" aria-label={active.label} onClick={(e) => e.stopPropagation()} className="dash-canvas max-h-[70dvh] w-full overflow-y-auto rounded-t-[28px] p-3 pb-6 shadow-2xl">
            <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/25" />
            <p className="px-3 pb-2 pt-1 text-sm font-semibold text-white/60">{active.label}</p>
            {active.options.map((o) => (
              <button
                key={o.value}
                type="button"
                role="option"
                aria-selected={o.value === active.value}
                onClick={() => { active.onChange(o.value); setOpenChip(null); }}
                className="flex w-full items-center justify-between gap-3 rounded-2xl px-4 py-3.5 text-left text-base text-white active:bg-white/10"
              >
                <span className="min-w-0 truncate">{o.label}</span>
                {o.value === active.value && <Check className="h-5 w-5 shrink-0 text-[#A3C0BC]" />}
              </button>
            ))}
          </div>
        </div>,
        document.body
      )}
    </>
  );
}

/** Infinite scroll: calls onVisible whenever this marker scrolls into view (the list keeps growing instead of paging). */
export function MailSentinel({ onVisible, loading }: { onVisible: () => void; loading: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef(onVisible);
  cb.current = onVisible;
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) cb.current(); }, { rootMargin: "240px" });
    io.observe(el);
    return () => io.disconnect();
  }, [loading]);
  return (
    <div ref={ref} className="flex h-12 items-center justify-center" aria-hidden="true">
      {loading && <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/25 border-t-[#2E8E82]" />}
    </div>
  );
}

export function MailSearchSheet({
  open, onClose, value, onChange, placeholder, chips = [], recentKey, children, searchable = true, extra, footer,
}: {
  open: boolean;
  onClose: () => void;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  chips?: MailChip[];
  recentKey: string;
  children?: ReactNode;
  /** false: no text box (a filters-only screen, e.g. Reports) -- the title shows instead and the body is always shown. */
  searchable?: boolean;
  /** Always shown under the chips (tabs, a date range, a count...). */
  extra?: ReactNode;
  /** Pinned to the bottom of the screen (e.g. a "Show results" button). */
  footer?: ReactNode;
}) {
  const { t } = useLanguage();
  const [recent, setRecent] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setRecent(readRecent(recentKey));
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const id = window.setTimeout(() => input.current?.focus(), 60);
    return () => { document.body.style.overflow = prev; window.clearTimeout(id); };
  }, [open, recentKey]);

  const remember = (term: string) => {
    const clean = term.trim();
    if (!clean) return;
    const next = [clean, ...readRecent(recentKey).filter((s) => s.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
    try { window.localStorage.setItem(`mail-recent-${recentKey}`, JSON.stringify(next)); } catch { /* private mode: no history */ }
    setRecent(next);
  };
  const forget = (term: string) => {
    const next = readRecent(recentKey).filter((s) => s !== term);
    try { window.localStorage.setItem(`mail-recent-${recentKey}`, JSON.stringify(next)); } catch { /* private mode: no history */ }
    setRecent(next);
  };
  const finish = () => { remember(value); onClose(); };

  const filtered = chips.some((c) => c.value !== c.defaultValue);
  const showResults = !searchable || value.trim() !== "" || filtered;

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="dash-canvas mail-canvas shadow-flat fixed inset-0 z-[95] flex flex-col sm:hidden" role="dialog" aria-modal="true" aria-label={placeholder}>
      <div className="flex h-16 shrink-0 items-center gap-1 border-b border-white/10 px-2">
        <button type="button" onClick={finish} aria-label={t("closeLabel")} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white active:bg-white/10">
          <ArrowLeft className="h-6 w-6" />
        </button>
        {searchable ? (
          <>
        <input
          ref={input}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); finish(); } }}
          placeholder={placeholder}
          enterKeyHint="search"
          autoComplete="off"
          className="h-12 min-w-0 flex-1 bg-transparent px-2 text-base text-white placeholder:text-[14px] placeholder:font-light placeholder:text-white/55 focus:outline-none"
        />
        {value && (
          <button type="button" onClick={() => { onChange(""); input.current?.focus(); }} aria-label={t("clearLabel")} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white/70 active:bg-white/10">
            <X className="h-5 w-5" />
          </button>
        )}
          </>
        ) : (
          <p className="min-w-0 flex-1 truncate px-2 text-base font-medium text-white">{placeholder}</p>
        )}
      </div>

      <MailChipBar chips={chips} className="shrink-0 px-4 py-3" />

      {extra && <div className="shrink-0 px-4 pb-3">{extra}</div>}

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8">
        {showResults ? (
          children
        ) : (
          <>
            {recent.length > 0 && (
              <>
              <p className="mb-2 mt-3 text-sm font-medium text-white/70">{t("mailRecentSearches")}</p>
              <div className="flex flex-col gap-0.5 overflow-hidden rounded-[28px]">
                {recent.map((term) => (
                  <div
                    key={term}
                    className="flex items-center dash-tile mail-surface !rounded-[6px] !border-0 pl-5 pr-2 text-left first:!rounded-t-[28px] last:!rounded-b-[28px]"
                  >
                    <button type="button" onClick={() => { onChange(term); }} className="flex min-w-0 flex-1 items-center gap-5 py-4 text-left">
                      <History className="h-5 w-5 shrink-0 text-white/60" />
                      <span className="min-w-0 truncate text-base text-white">{term}</span>
                    </button>
                    <button type="button" onClick={() => forget(term)} aria-label={t("clearLabel")} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/60 active:bg-white/10">
                      <X className="h-5 w-5" />
                    </button>
                  </div>
                ))}
              </div>
              </>
            )}
          </>
        )}
      </div>

      {footer && <div className="shrink-0 border-t border-white/10 px-4 py-3">{footer}</div>}
    </div>,
    document.body
  );
}


export interface MailNavItem {
  key: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** A number shown on the icon. */
  count?: number;
  /** "alert" = red (something is waiting), "quiet" = grey (just a total). */
  tone?: "alert" | "quiet";
  onSelect: () => void;
}

/**
 * Phone tab row at the TOP of the page, laid out like Facebook's (All / Reels / Posts ...): plain words, not symbols,
 * 16px. The current one sits in a soft rounded pill, the others are bare white text, and the row slides sideways when
 * there are more words than fit. Counts show as a small number after the word. It is part of the page (not fixed).
 */
export function MailBottomNav({ items, value, ariaLabel = "Notifications" }: { items: MailNavItem[]; value: string; hidden?: boolean; ariaLabel?: string }) {
  const rowRef = useRef<HTMLDivElement>(null);
  // Keep the current tab in view when the row is wider than the screen.
  useEffect(() => {
    const row = rowRef.current;
    const el = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (row && el) row.scrollTo({ left: el.offsetLeft - row.clientWidth / 2 + el.offsetWidth / 2 });
  }, [value]);
  return (
    <nav aria-label={ariaLabel} className="mail-tabs shrink-0 pb-3.5 pt-1 sm:hidden print:hidden">
      <div ref={rowRef} className="-mx-2.5 flex items-center gap-2 overflow-x-auto px-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map((it) => {
          const on = it.key === value;
          const n = it.count ?? 0;
          return (
            <button
              key={it.key}
              type="button"
              aria-current={on ? "page" : undefined}
              onClick={() => { if (!on) it.onSelect(); }}
              className={`flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-medium transition-colors ${on ? "mail-tab-on" : "text-white active:bg-white/10"}`}
            >
              <span>{it.label}</span>
              {n > 0 && (
                <span className={`flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold leading-none ${it.tone === "alert" ? "bg-red-500 !text-white" : "mail-pill bg-white/20 text-white/80"}`}>
                  {n > 99 ? "99+" : n}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
