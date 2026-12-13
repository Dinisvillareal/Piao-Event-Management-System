import { useEffect, useMemo, useState } from "react";
import { LogRowsSkeleton } from "./Skeleton";
import { FormSection } from "./FormDrawer";
import HistoryModal from "./HistoryModal";
import { useLanguage } from "../../i18n/LanguageContext";
import { Search, X as XIcon } from "lucide-react";
import FormSelect from "./FormSelect";
import DateRangePicker from "./DateRangePicker";

/**
 * The edit trail of a return or an expense. Like the budget history, it stays
 * out of the way: a "View history" link opens a pop-up with one plain row per
 * edit (what changed, from -> to, who and when). Photos or receipts an edit
 * added or replaced are never deleted: each row has a "View (n)" link for them.
 * `defaultOpen` lists the rows right on the page (the read-only history drawers).
 */
export interface ActivityChange {
  field: string;
  from: string | number | null;
  to: string | number | null;
}
export interface ActivityEntry {
  changes: ActivityChange[];
  photo_urls: string[];
  added_urls?: string[];
  by: string | null;
  at: string | null;
}

const FIELD_KEY: Record<string, string> = {
  new: "conditionNew",
  good: "conditionGood",
  fair: "conditionFair",
  poor: "conditionPoor",
  quantity: "activityFieldQuantity",
  item: "activityFieldItem",
  amount: "activityFieldAmount",
  notes: "notesLabel",
};

export default function ActivityLog({
  entries,
  onOpen,
  defaultOpen = false,
  modalZ = 10000,
}: {
  entries: ActivityEntry[] | null | undefined;
  /** Opens the viewer on one of the replaced files; `urls` is that entry's whole set. */
  onOpen: (url: string, urls: string[]) => void;
  /** List the rows right on the page (the read-only history view) instead of behind "View history". */
  defaultOpen?: boolean;
  /** Layer of the pop-up: above the drawer that holds this log, below its photo viewer. */
  modalZ?: number;
}) {
  const { t, locale } = useLanguage();
  const [modalOpen, setModalOpen] = useState(false);
  const open = defaultOpen || modalOpen;
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"all" | "changes" | "added" | "removed">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const all = (entries ?? []).filter((e) => (e.changes?.length ?? 0) > 0 || (e.photo_urls?.length ?? 0) > 0 || (e.added_urls?.length ?? 0) > 0);
  // Brief skeleton when the list opens and each time a filter changes, like every other data list.
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setBusy(true);
    const id = setTimeout(() => setBusy(false), query.trim() ? 350 : 250);
    return () => clearTimeout(id);
  }, [open, query, kind, from, to]);
  const filtersOn = query.trim() !== "" || kind !== "all" || from !== "" || to !== "";
  const clearFilters = () => { setQuery(""); setKind("all"); setFrom(""); setTo(""); };
  const dayOf = (iso: string | null) => {
    if (!iso) return "";
    try { return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" }); } catch { return ""; }
  };
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((e) => {
      if (kind === "changes" && !(e.changes?.length > 0)) return false;
      if (kind === "added" && !(e.added_urls?.length ?? 0)) return false;
      if (kind === "removed" && !(e.photo_urls?.length ?? 0)) return false;
      const day = dayOf(e.at);
      if (from && (!day || day < from)) return false;
      if (to && (!day || day > to)) return false;
      if (q) {
        const hay = [e.by ?? "", ...(e.changes ?? []).flatMap((c) => [FIELD_KEY[c.field] ? t(FIELD_KEY[c.field]) : c.field, String(c.from ?? ""), String(c.to ?? "")])].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, query, kind, from, to, locale]);

  const when = (iso: string | null) => {
    try { return iso ? new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) : ""; } catch { return iso ?? ""; }
  };
  const label = (field: string) => (FIELD_KEY[field] ? t(FIELD_KEY[field]) : field);
  const val = (v: string | number | null) => (v === null || v === "" ? "—" : String(v));

  // Nothing to show for a record that was never edited -- no empty box on every form.
  if (all.length === 0) return null;

  const content = (
    <>
      <div className="space-y-3">
        <div className="gm-bar flex h-11 items-center gap-2 rounded-full pl-4 pr-2 transition">
          <Search className="h-4 w-4 shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("activitySearch")}
            aria-label={t("activitySearch")}
            className="gm-input min-w-0 flex-1 bg-transparent text-[14px] focus:outline-none"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} aria-label={t("clearSearchAria")} title={t("clearLabel")} className="gm-icon-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-full">
              <XIcon className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&_.ff-trigger]:!h-11 [&_.ff-trigger]:!px-4 [&_.ff-trigger]:!text-sm">
          <FormSelect value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="all">{t("unitsLogAllKinds")}</option>
            <option value="changes">{t("activityKindChanges")}</option>
            <option value="added">{t("activityAddedPhotos")}</option>
            <option value="removed">{t("activityReplacedPhotos")}</option>
          </FormSelect>
          <div className="min-w-0 [&>*]:w-full [&_button]:w-full">
            <DateRangePicker
              from={from}
              to={to}
              onChange={(f, tt) => { setFrom(f); setTo(tt); }}
              fromLabel={t("fromLabel")}
              toLabel={t("toLabel")}
              allDatesLabel={t("allDatesLabel")}
              todayLabel={t("todayLabel")}
              thisWeekLabel={t("dateRangeThisWeek")}
              thisMonthLabel={t("thisMonthLabel")}
              thisYearLabel={t("thisYearLabel")}
              clearLabel={t("clearLabel")}
              applyLabel={t("applyLabel")}
              dark
            />
          </div>
        </div>
        <div className="flex items-center justify-between gap-3 text-[13px]">
          <p className={filtersOn ? "font-semibold text-[#A3C0BC]" : "text-white/45"} aria-live="polite">
            {t("fltShowing").replace("{shown}", String(list.length)).replace("{total}", String(all.length))}
          </p>
          {filtersOn && <button type="button" onClick={clearFilters} className="font-semibold text-[#A3C0BC] hover:underline">{t("fltClearAll")}</button>}
        </div>
      </div>
      {busy && <LogRowsSkeleton rows={Math.min(3, Math.max(1, list.length))} />}
      {!busy && list.length === 0 && <p className="py-4 text-sm text-white/55">{t("fltNoMatches")}</p>}
      <ul className={`mt-2 divide-y divide-white/10 ${busy ? "hidden" : ""}`}>
        {list.map((e, i) => (
          <li key={i} className="py-3.5">
            {e.changes?.length > 0 && (
              <ul className="space-y-0.5 text-[14px] [font-variant-numeric:tabular-nums]">
                {e.changes.map((c, j) => (
                  <li key={j} className="text-white/90">
                    <span className="text-white/70">{label(c.field)}</span>: {val(c.from)} <span className="text-white/35">&rarr;</span> {val(c.to)}
                  </li>
                ))}
              </ul>
            )}
            {([
              { urls: e.added_urls ?? [], label: t("activityAddedPhotos") },
              { urls: e.photo_urls ?? [], label: t("activityReplacedPhotos") },
            ]).filter((g) => g.urls.length > 0).map((g) => (
              <p key={g.label} className="mt-1 text-[13px] text-white/60">
                {g.label}{" "}
                <button
                  type="button"
                  onClick={() => onOpen(g.urls[0], g.urls)}
                  className="font-semibold text-[#A3C0BC] underline underline-offset-2 transition hover:text-white"
                >
                  {t("historyViewFiles").replace("{n}", String(g.urls.length))}
                </button>
              </p>
            ))}
            <p className="mt-1 text-[12px] text-white/45">{[e.by ?? "—", e.at ? when(e.at) : ""].filter(Boolean).join(" · ")}</p>
          </li>
        ))}
      </ul>
    </>
  );

  // The read-only history drawers list the rows on the page itself.
  if (defaultOpen) {
    return (
      <FormSection title={t("activityLogTitle").replace("{n}", String(all.length))} className="space-y-3">
        <p className="text-sm text-white/55">{t("activityLogHint")}</p>
        {content}
      </FormSection>
    );
  }

  return (
    <>
      <FormSection title={t("activityLogTitle").replace("{n}", String(all.length))} className="space-y-3">
        <p className="text-sm text-white/55">{t("activityLogHint")}</p>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="text-sm font-semibold text-[#A3C0BC] underline underline-offset-2 transition hover:text-white"
        >
          {t("viewHistoryLabel")}
        </button>
      </FormSection>
      {modalOpen && (
        <HistoryModal title={t("activityLogTitle").replace("{n}", String(all.length))} onClose={() => setModalOpen(false)} z={modalZ}>
          {content}
        </HistoryModal>
      )}
    </>
  );
}
