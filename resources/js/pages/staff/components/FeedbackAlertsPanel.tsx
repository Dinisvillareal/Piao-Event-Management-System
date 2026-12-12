import { createPortal } from "react-dom";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { CheckCheck, Filter, MessageSquareText, Star } from "lucide-react";
import api from "../../../lib/api";
import FilterBar from "../../../components/ui/FilterBar";
import GmailFilter from "../../../components/ui/GmailFilter";
import Skeleton from "../../../components/ui/Skeleton";
import { useLanguage } from "../../../i18n/LanguageContext";
import { notifyStaffAlertsChanged, STAFF_ALERTS_CHANGED, useStaffAlertsUnread } from "../../../lib/staffAlertsStore";
import { RatingOrReason } from "./NotificationBell";
import { absenceKeyFromLabel } from "../../../lib/absence";
import { MailLabel, MailList, MailRow, MailSearchPill, MailSearchSheet, MailSentinel, mailDate } from "../../../components/ui/MailUI";
import type { MailChip } from "../../../components/ui/MailUI";
import type { StaffAlert } from "./NotificationBell";
import { useCappedLoading } from "../../../hooks/useCappedLoading";

// The Notifications page's "Feedback" tab: the full, searchable history of the
// feedback members sent, next to the live bell. Server-paginated and filtered.

const PER_PAGE = 50;

const initialsOf = (title: string) => {
  const parts = title.replace(/\s+(sent feedback|updated their feedback|sent a reason for not attending|liked your reply on their (?:feedback|response))$/i, "").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
};

export default function FeedbackAlertsPanel({ forceSkeleton = false, pillSlot = null }: { forceSkeleton?: boolean; pillSlot?: HTMLElement | null }) {
  const { t, locale } = useLanguage();
  const unread = useStaffAlertsUnread();
  const [rows, setRows] = useState<StaffAlert[]>([]);
  const [loading, setLoading] = useCappedLoading(true);
  const [search, setSearch] = useState("");
  const [rating, setRating] = useState("all");
  const [status, setStatus] = useState("all");
  const [kind, setKind] = useState<"all" | "rating" | "absence">("all");
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [total, setTotal] = useState(0);
  const reqRef = useRef(0);
  // Phones grow the list as you scroll (no page buttons); the extra pages are appended.
  const [loadingMore, setLoadingMore] = useState(false);
  const loadBusy = useRef(false);
  // Phones: the Gmail-style full-screen search holds the filter chips.
  const [searchOpen, setSearchOpen] = useState(false);

  const load = useCallback(async (quiet = false) => {
    const id = ++reqRef.current;
    const append = page > 1 && typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches;
    if (append) setLoadingMore(true);
    else if (!quiet) setLoading(true);
    try {
      const res = await api.get("/staff/alerts/all", {
        params: {
          page, per_page: PER_PAGE,
          search: search.trim() || undefined,
          kind: kind !== "all" ? kind : undefined,
          rating: kind !== "absence" && rating !== "all" ? rating : undefined,
          unread: status === "unread" ? 1 : undefined,
        },
      });
      if (id !== reqRef.current) return;
      const incoming: StaffAlert[] = res.data.data ?? [];
      setRows((prev) => (append ? [...prev, ...incoming.filter((r) => !prev.some((p) => p.id === r.id))] : incoming));
      setLastPage(res.data.last_page ?? 1);
      setTotal(res.data.total ?? 0);
    } catch {
      if (id === reqRef.current && !quiet) { setRows([]); setTotal(0); }
    } finally {
      if (id === reqRef.current) { setLoading(false); setLoadingMore(false); loadBusy.current = false; }
    }
  }, [page, search, rating, status, kind]);

  // Any filter change goes back to page 1.
  useEffect(() => { setPage(1); }, [search, rating, status, kind]);

  // Debounce typing, load immediately otherwise.
  useEffect(() => {
    const h = window.setTimeout(() => load(), search ? 250 : 0);
    return () => window.clearTimeout(h);
  }, [load, search]);

  // The list stays live: a new feedback (or a read-state change) refreshes it quietly.
  useEffect(() => {
    const refresh = () => load(true);
    window.addEventListener("staff:feedback-received", refresh);
    window.addEventListener(STAFF_ALERTS_CHANGED, refresh);
    return () => {
      window.removeEventListener("staff:feedback-received", refresh);
      window.removeEventListener(STAFF_ALERTS_CHANGED, refresh);
    };
  }, [load]);

  const markRead = async (a: StaffAlert) => {
    if (a.read) return;
    setRows((prev) => prev.map((x) => (x.id === a.id ? { ...x, read: true } : x)));
    try { await api.put(`/staff/alerts/${a.id}/read`); } finally { notifyStaffAlertsChanged(); }
  };
  const markAll = async () => {
    setRows((prev) => prev.map((x) => ({ ...x, read: true })));
    try { await api.put("/staff/alerts/read-all"); } finally { notifyStaffAlertsChanged(); }
  };
  const open = (a: StaffAlert) => {
    markRead(a);
    if (a.event_id) window.dispatchEvent(new CustomEvent("staff:open-event", { detail: { eventId: a.event_id, tab: "feedback", sub: a.absence_reason || a.kind === "absence" ? "reasons" : "ratings" } }));
  };

  const ratingOptions = [
    { value: "all", label: t("alertsAllRatings") },
    ...[5, 4, 3, 2, 1].map((n) => ({ value: String(n), label: t("alertsStarsOption").replace("{n}", String(n)) })),
  ];
  const kindOptions = [
    { value: "all", label: t("alertsAllTypes") },
    { value: "rating", label: t("absTabRatings") },
    { value: "absence", label: t("absTabReasons") },
  ];
  const statusOptions = [
    { value: "all", label: t("alertsAllStatus") },
    { value: "unread", label: t("alertsUnreadOnly") },
  ];
  const subject = (a: StaffAlert) => a.title.replace(/\s+(sent feedback|updated their feedback|sent a reason for not attending|liked your reply on their (?:feedback|response))$/i, "");
  const verb = (a: StaffAlert) => (/liked your reply on their/i.test(a.title) ? t("alertLikedReplyVerb") : /not attending$/i.test(a.title) ? t("alertAbsentVerb") : /updated their feedback$/i.test(a.title) ? t("alertUpdatedVerb") : t("alertSentVerb"));

  const mailChips: MailChip[] = [
    { key: "kind", label: t("fltFeedbackType"), value: kind, defaultValue: "all", onChange: (v) => setKind(v as "all" | "rating" | "absence"), options: kindOptions },
    ...(kind !== "absence" ? [{ key: "rating", label: t("fltRating"), value: rating, defaultValue: "all", onChange: setRating, options: ratingOptions }] : []),
    { key: "status", label: t("statusColumn"), value: status, defaultValue: "all", onChange: setStatus, options: statusOptions },
  ];

  const phoneLine = (a: StaffAlert) => {
    const first = a.reply_like ? t("alertReplyLiked") : a.absence_reason ? (absenceKeyFromLabel(a.absence_reason) ? t(`absReason_${absenceKeyFromLabel(a.absence_reason)}`) : a.absence_reason) : a.rating ? `★ ${a.rating}/5` : "";
    const quote = a.comment ? `\u201c${a.comment}\u201d` : "";
    return [first, quote].filter(Boolean).join(" · ") || t("alertsNoComment");
  };

  // Phones: grouped Gmail-style rows (the unread dot is the same one the desktop list shows).
  const renderPhoneRows = (inSheet: boolean) => {
    if (loading || forceSkeleton) {
      return (
        <div className="mt-3 flex flex-col gap-0.5 overflow-hidden rounded-[28px]">
          {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-[88px] rounded-[6px]" />)}
        </div>
      );
    }
    if (rows.length === 0) {
      return (
        <div className="mt-6 px-6 py-10 text-center text-white/50">
          <MessageSquareText size={40} className="mx-auto mb-3 text-white/20" />
          <p className="font-normal text-white italic">{t("alertsEmpty")}</p>
          <p className="mt-1 text-sm italic">{t("alertsEmptyHint")}</p>
        </div>
      );
    }
    return (
      <>
        <MailList>
          {rows.map((a) => (
            <MailRow
              key={a.id}
              name={subject(a)}
              subject={`${verb(a)}${a.event_name ? ` ${t("alertOn")} ${a.event_name}` : ""}`}
              preview={phoneLine(a)}
              date={mailDate(a.created_at, locale)}
              unread={!a.read}
              onClick={() => { if (inSheet) setSearchOpen(false); if (a.event_id) open(a); else markRead(a); }}
            />
          ))}
        </MailList>
        {page < lastPage && <MailSentinel loading={loadingMore} onVisible={() => { if (loadBusy.current || loading) return; loadBusy.current = true; setPage((p) => p + 1); }} />}
      </>
    );
  };

  return (
    // Same layout as the other tabs: search, count and pagination stay put
    // (static) and only the list below scrolls.
    <div className="lg:flex lg:h-full lg:min-h-0 lg:flex-col">
      {/* Phones: Gmail-style search bar + heading; the filters only show inside the full-screen search. */}
      <div className="sm:hidden">
        {/* The search bar is drawn into the page's pinned slot at the very top, outside the scrolling list. */}
        {pillSlot && createPortal(
          <MailSearchPill flush chips={mailChips} value={search} placeholder={t("mailSearchFeedback")} onOpen={() => setSearchOpen(true)} onClear={() => setSearch("")} />,
          pillSlot,
        )}
        <MailLabel
          action={
            <span className="flex items-center gap-4">
              {mailChips.some((c) => c.value !== c.defaultValue) && (
                <button type="button" onClick={() => mailChips.forEach((c) => c.onChange(c.defaultValue))} className="text-sm font-semibold text-[#A3C0BC]">{t("mailClearFilters")}</button>
              )}
              <button type="button" onClick={markAll} disabled={unread === 0} className="text-sm font-semibold text-[#A3C0BC] disabled:opacity-40">{t("alertsMarkAll")}</button>
            </span>
          }
        >
          {t("alertsTabLabel")}
        </MailLabel>
        <MailSearchSheet
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          value={search}
          onChange={setSearch}
          placeholder={t("mailSearchFeedback")}
          chips={mailChips}
          recentKey="staff-feedback"
        >
          {renderPhoneRows(true)}
        </MailSearchSheet>
        <div className="pb-4">{renderPhoneRows(false)}</div>
      </div>

      <div className="shrink-0 max-sm:hidden">
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <GmailFilter
            ariaLabel={t("mailFilters")}
            search={search}
            onSearch={setSearch}
            placeholder={t("alertsSearchPlaceholder")}
            summary={[kind !== "all" ? String(kindOptions.find((o) => o.value === kind)?.label ?? "") : "", kind !== "absence" && rating !== "all" ? String(ratingOptions.find((o) => o.value === rating)?.label ?? "") : "", status !== "all" ? String(statusOptions.find((o) => o.value === status)?.label ?? "") : ""].filter(Boolean).join(" · ")}
            clearLabel={t("clearLabel")}
            applyLabel={t("applyLabel")}
            onReset={() => { setKind("all"); setRating("all"); setStatus("all"); }}
            rows={[
              { key: "kind", label: t("fltFeedbackType"), kind: "select" as const, value: kind, onChange: (v: string) => setKind(v as "all" | "rating" | "absence"), options: kindOptions },
              ...(kind !== "absence" ? [{ key: "rating", label: t("fltRating"), kind: "select" as const, value: rating, onChange: (v: string) => setRating(v), options: ratingOptions }] : []),
              { key: "status", label: t("statusColumn"), kind: "select" as const, value: status, onChange: (v: string) => setStatus(v), options: statusOptions },
            ]}
          />
        </div>
        <button
          type="button"
          onClick={markAll}
          disabled={unread === 0}
          className="text-[13px] font-normal text-white/70 underline underline-offset-2 transition hover:text-white disabled:cursor-not-allowed disabled:opacity-40 disabled:no-underline"
        >
          {t("alertsMarkAll")}
        </button>
      </div>

      <p className="mt-2 text-xs text-white/40 max-sm:mt-0">{t("showingPerPage").replace("{n}", String(PER_PAGE))}</p>
      <div className="mt-4 flex h-8 justify-end max-sm:mt-0 max-sm:h-auto">
        {lastPage > 1 && !loading && (
          <div className="flex items-center gap-2">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1} className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95">←</button>
            <span className="h-8 w-8 rounded-full bg-[#3B5B8F] text-white flex items-center justify-center text-sm font-semibold">{page}</span>
            <button onClick={() => setPage((p) => Math.min(lastPage, p + 1))} disabled={page === lastPage} className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95">→</button>
          </div>
        )}
      </div>
      </div>

      <div className="mt-4 pb-4 max-sm:hidden lg:min-h-0 lg:flex-1 lg:overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {loading || forceSkeleton ? (
          Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24 rounded-2xl" />)
        ) : rows.length === 0 ? (
          <div className="dash-tile !border-0 !bg-transparent rounded-[28px] p-10 text-center text-white/50">
            <MessageSquareText size={40} className="mx-auto mb-3 text-white/20" />
            <p className="font-normal text-white italic">{t("alertsEmpty")}</p>
            <p className="mt-1 text-sm italic">{t("alertsEmptyHint")}</p>
          </div>
        ) : (
          rows.map((a) => (
            <Fragment key={a.id}>
            <div
              role={a.event_id ? "button" : undefined}
              tabIndex={a.event_id ? 0 : undefined}
              onClick={a.event_id ? () => open(a) : undefined}
              onKeyDown={a.event_id ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(a); } } : undefined}
              className={`nt-row dash-card rep-plain flex flex-col gap-4 rounded-none py-5 sm:flex-row sm:items-start ${a.event_id ? "cursor-pointer focus:outline-none" : ""} transition hover:bg-white/[0.04]`}
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/10 text-base font-normal text-white">
                {initialsOf(a.title)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="text-[15px] text-white">
                    <span className="font-medium">{subject(a)}</span> {verb(a)}
                    {a.event_name && <> {t("alertOn")} <span className="font-medium">{a.event_name}</span></>}
                  </p>
                  {!a.read && <span className="h-2.5 w-2.5 rounded-full bg-red-500" aria-label={t("alertsTabUnread")} />}
                </div>
                <div className="mt-1.5 flex items-center gap-0.5">
                  <RatingOrReason a={a} />
                </div>
                <p className={`mt-2 text-sm ${a.comment ? "text-white/80" : "italic text-white/40"}`}>
                  {a.comment ? <>&ldquo;{a.comment}&rdquo;</> : t("alertsNoComment")}
                </p>
                <p className="mt-2 text-xs text-white/40">
                  {new Date(a.created_at).toLocaleString(locale, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-stretch">
                {!a.read && (
                  <button type="button" onClick={(e) => { e.stopPropagation(); markRead(a); }} className="file-btn inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2 text-sm font-normal transition">
                    <CheckCheck className="h-4 w-4" />
                    {t("alertsMarkRead")}
                  </button>
                )}
              </div>
            </div>
            </Fragment>
          ))
        )}
      </div>
    </div>
  );
}
