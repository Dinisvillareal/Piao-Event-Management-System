import { highlightMatches } from "../../../lib/highlight";
import React, { useEffect, useRef, useState } from "react";
import { Lock, Banknote, PiggyBank, AlertTriangle, ChevronRight, ChevronDown, Wallet, LayoutList, Clock, CalendarClock, Archive } from "lucide-react";
import api, { apiErrorMessage } from "../../../lib/api";
import Skeleton from "../../../components/ui/Skeleton";
import DatePicker from "../../../components/ui/DatePicker";
import FormDrawer from "../../../components/ui/FormDrawer";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import PhonePageSearch from "../../../components/ui/PhonePageSearch";
import GmailFilter from "../../../components/ui/GmailFilter";
import { MailBottomNav } from "../../../components/ui/MailUI";
import SimplePager from "../../../components/ui/SimplePager";
import { useLanguage } from "../../../i18n/LanguageContext";

import EventBudgetWorkspace, { type EventOption, money, budgetStateOf } from "../../../components/budget/EventBudgetWorkspace";
import { makeEventTiming, STATUS_META } from "../../../lib/eventTiming";
import { LineChart, CHART_COLORS } from "../../../components/ui/Charts";

import { tc } from "../../../lib/contentTranslations";
import { useCappedLoading } from "../../../hooks/useCappedLoading";
/**
 * UC-8: Record Event Budget and Expenses. A portfolio-wide KPI strip (total
 * approved, total spent, remaining, events over budget) sits on top of the
 * same master-detail layout this page always needed -- pick an event on the
 * left, work its budget on the right -- so staff get the fleet-wide picture
 * before drilling into any one event's ledger.
 */
// Event cards per page (3 x 3 on a wide screen).
const EVENTS_PAGE_SIZE = 9;

export default function BudgetView({ allEvents = [] }: { allEvents?: EventOption[] }) {
  const { t, locale, language } = useLanguage();
  const [search, setSearch] = useState("");
  // Left list: which time bucket to show. "all" keeps every bucket on screen, in sections.
  const [timeTab, setTimeTab] = useState<"all" | "ongoing" | "upcoming" | "past">("all");
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  // Unsaved Add Expense typing inside the open drawer -- closing asks first.
  const [budgetDirty, setBudgetDirty] = useState(false);
  const [confirmDiscardBudget, setConfirmDiscardBudget] = useState(false);
  // Left list filter: every event, only those close to their limit, or only the over-budget ones.
  const [budgetFilter, setBudgetFilter] = useState<"all" | "near" | "over">("all");
  // Left list: one picked day (matches events starting that day; "" = every date) and current page.
  const [selectedDate, setSelectedDate] = useState("");
  const [sortKey, setSortKey] = useState("default");
  // Spending chart is folded away until the header is clicked.
  const [showTrend, setShowTrend] = useState(false);
  // Portfolio-wide KPI strip -- the same /reports/budget-summary endpoint
  // the Reports and Dashboard pages already use, called with no date
  // range so it covers every event ever recorded. Kept as its OWN fetch,
  // separate from the per-event `summary` below, so the top-of-page
  // totals stay put while browsing/searching the event list, and instead
  // refresh on their own short interval like a real live dashboard.
  const [portfolio, setPortfolio] = useState<{ summary: any; per_event: any[]; trend?: any; status_counts?: any } | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Page-open skeleton: shown every time this page is opened from the
  // sidebar (the view remounts on navigation), until the first portfolio
  // fetch lands. The short minimum keeps it from flashing for a single
  // frame on a fast response, so opening the page always reads as a
  // deliberate load like the other modules.
  // Only the KPI strip waits for the portfolio figures; the event cards load on their own.
  const initialLoading = portfolio === null;

  const fetchPortfolio = async () => {
    try {
      const res = await api.get("/reports/budget-summary");
      setPortfolio({ summary: res.data?.summary ?? null, per_event: res.data?.per_event ?? [], trend: res.data?.trend, status_counts: res.data?.status_counts });
      setLastUpdated(new Date());
    } catch (e) {
      // Silent -- the KPI strip just keeps showing its last good numbers;
      // the per-event panel below has its own error modal if the API is
      // actually unreachable.
      // On the very first load, fall back to an empty portfolio so the
      // page-open skeleton ends instead of spinning forever.
      setPortfolio((p) => p ?? { summary: null, per_event: [] });
    }
  };

  useEffect(() => {
    fetchPortfolio();
    const poll = setInterval(() => fetchPortfolio(), 20000);
    return () => clearInterval(poll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const tick = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  const secondsSinceUpdate = lastUpdated ? Math.max(0, Math.floor((nowTick - lastUpdated.getTime()) / 1000)) : null;
  const lastUpdatedLabel =
    secondsSinceUpdate === null
      ? ""
      : secondsSinceUpdate < 5
      ? t("updatedJustNowLabel")
      : secondsSinceUpdate < 60
      ? t("updatedSecondsAgoLabel").replace("{n}", String(secondsSinceUpdate))
      : t("updatedMinutesAgoLabel").replace("{n}", String(Math.floor(secondsSinceUpdate / 60)));

  const portfolioSummary = portfolio?.summary ?? {
    total_events: 0,
    total_approved_budget: 0,
    total_expenses: 0,
    total_remaining: 0,
    events_over_budget: 0,
    total_over_amount: 0,
  };

  // Shared event-timing helpers (same ones the budget workspace uses).
  const { eventWindow, relativeLabel, eventStatusLabel, formatTimeFriendly, parseEventDateTime, getEventStatus } = makeEventTiming(t);

  // Search, status tab, budget health, date, sort and paging are all done by the
  // server (EventController::pagedEvents), so the cards, counts and pages agree.
  const [pageEvents, setPageEvents] = useState<(EventOption & { budget_spent?: number; approved_budget?: number | string | null })[]>([]);
  const [pageNo, setPageNo] = useState(1);
  const [meta, setMeta] = useState({ total: 0, last_page: 1 });
  const [counts, setCounts] = useState({ status: { all: 0, ongoing: 0, upcoming: 0, past: 0 }, budget: { all: 0, near: 0, over: 0 } });
  const [pageLoading, setPageLoading] = useCappedLoading(true);
  // True once the first count has arrived. Until then the tabs show no number at all (never a fake 0),
  // and after that they keep the last real numbers while a new tab / search is loading.
  const [countsReady, setCountsReady] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const pageSeq = useRef(0);
  const prevSearch = useRef(search);

  const fetchPage = async (silent = false) => {
    const seq = ++pageSeq.current;
    if (!silent) setPageLoading(true);
    try {
      const res = await api.get("/events-data", {
        params: {
          paged: 1,
          search: search.trim() || undefined,
          status: timeTab,
          budget: budgetFilter,
          date: selectedDate || undefined,
          sort: sortKey,
          page: pageNo,
          per_page: typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches ? 100 : EVENTS_PAGE_SIZE,
        },
      });
      if (seq !== pageSeq.current) return;
      const body = res.data;
      if (body.meta.last_page < pageNo) {
        setPageNo(Math.max(1, body.meta.last_page));
        return;
      }
      setPageEvents((body.data ?? []).map((d: any) => ({ ...d, title: d.name, date: d.event_start })));
      setMeta({ total: body.meta.total, last_page: body.meta.last_page });
      setCounts({ status: body.counts.status, budget: body.counts.budget });
      setCountsReady(true);
    } catch (e) {
      if (seq === pageSeq.current) console.error("Error loading budget events:", e);
    } finally {
      if (seq === pageSeq.current) setPageLoading(false);
    }
  };
  const fetchPageRef = useRef(fetchPage);
  fetchPageRef.current = fetchPage;

  // A new search / filter / sort starts again from page 1.
  const filterKey = `${search}|${timeTab}|${budgetFilter}|${selectedDate}|${sortKey}`;
  const prevFilterKey = useRef(filterKey);
  useEffect(() => {
    if (prevFilterKey.current !== filterKey) {
      prevFilterKey.current = filterKey;
      if (pageNo !== 1) { setPageNo(1); return; }
    }
    const typed = prevSearch.current !== search;
    prevSearch.current = search;
    const timer = setTimeout(() => fetchPageRef.current(), typed ? 150 : 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, pageNo]);
  // An expense was saved: refresh the cards quietly.
  useEffect(() => {
    if (reloadTick > 0) fetchPageRef.current(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadTick]);

  // Money spent changes while staff work -- keep the cards in step with the KPI strip's poll.
  const firstPortfolio = useRef(true);
  useEffect(() => {
    if (!lastUpdated) return;
    if (firstPortfolio.current) { firstPortfolio.current = false; return; }
    fetchPageRef.current(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastUpdated]);

  // Spent / approved per event: the page rows already carry both.
  const figuresOf = (e: { budget_spent?: number; approved_budget?: number | string | null }) => {
    const approved = e.approved_budget != null ? Number(e.approved_budget) : null;
    const spent = Number(e.budget_spent) || 0;
    const pct = approved ? Math.min(100, (spent / approved) * 100) : approved === 0 ? (spent > 0 ? 100 : 0) : null;
    return { approved, spent, pct };
  };

  // Cards stay grouped under their real status heading (the server already ordered them that way).
  const pagedSections = (["Ongoing", "Upcoming", "Past"] as const)
    .map((k) => ({
      key: k,
      total: counts.status[k.toLowerCase() as "ongoing" | "upcoming" | "past"],
      items: pageEvents.filter((e) => getEventStatus(e).label === k).map((e) => ({ e, status: k })),
    }))
    .filter((sec) => sec.items.length > 0);

  const listLoading = pageLoading;
  
  const selectedEvent = allEvents.find((e) => String(e.id) === String(selectedEventId)) ?? pageEvents.find((e) => String(e.id) === String(selectedEventId));

  return (
    <>
    {/* Full-bleed dark navy page -- same technique and palette as the
        Dashboard/Residents/Households/Memberships/Events pages, so Budget
        & Expenses reads as part of the same system instead of the old
        light "paper" page. The smaller modals further below (receipt
        viewer, confirm/success/error/delete) stay on their original light
        theme, same scoping used on every other staff view; the Edit
        Expense modal is darkened along with the page, matching the
        Households/Inventory Edit modal treatment. */}
    <div className="-m-3 sm:-m-6 min-h-[calc(100dvh-73px)] dash-canvas p-4 sm:p-8">
    {/* Phones: All / Ongoing / Upcoming / Past as a tab row at the top (like Events and Reports). */}
    <MailBottomNav
      ariaLabel="Budget"
      value={timeTab}
      items={([
        { key: "all", label: t("budgetFilterAll"), icon: LayoutList, count: countsReady ? counts.status.all : 0, tone: "quiet" },
        { key: "ongoing", label: t("timeTabOngoing"), icon: Clock, count: countsReady ? counts.status.ongoing : 0, tone: "quiet" },
        { key: "upcoming", label: t("timeTabUpcoming"), icon: CalendarClock, count: countsReady ? counts.status.upcoming : 0, tone: "quiet" },
        { key: "past", label: t("timeTabPast"), icon: Archive, count: countsReady ? counts.status.past : 0, tone: "quiet" },
      ] as const).map((o) => ({ ...o, onSelect: () => setTimeTab(o.key) }))}
    />
    <div className="space-y-6 max-sm:flex max-sm:flex-col">
      <div className="dash-card rep-plain flex flex-col justify-between gap-4 rounded-[32px] p-5 sm:flex-row sm:items-center sm:p-6 max-sm:order-[-3] max-sm:hidden">
        <div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl page-title-gradient page-title-fit">{t("budget")}</h1>
          <p className="mt-1.5 text-sm text-white/50 max-w-xl">{t("budgetSubtitle")}</p>
        </div>
        {/* Genuinely live -- fetchPortfolio() re-polls /reports/budget-summary
            every 20s (see effect above), this just renders how long ago
            that last landed, ticking every second off nowTick. */}
        <div className="hidden sm:inline-flex items-center gap-1.5 self-start sm:self-auto text-xs font-normal text-white/70 shrink-0" title={t("liveLabel")}>
          {lastUpdatedLabel}
        </div>
      </div>

      {/* Portfolio KPI strip -- same gradient-card language as the
          Dashboard's stat strip, computed across every event (see
          fetchPortfolio above), not just the one currently selected. */}
      {/* Phones: title, then search + filters, then ONE compact summary card (2x2 figures) and a collapsible spending chart, then the list. */}
      <div className="sm:space-y-6 max-sm:flex max-sm:flex-col max-sm:gap-3 max-sm:order-[-1]">
      <div>
        <div className="kpi-strip grid grid-cols-2 gap-3 lg:grid-cols-4">
          {([
            { label: t("totalApprovedBudgetStatLabel"), value: Number(portfolioSummary.total_approved_budget || 0), money: true, icon: Wallet, tone: "" },
            { label: t("totalSpentStatLabel"), value: Number(portfolioSummary.total_expenses || 0), money: true, icon: Banknote, tone: "" },
            { label: t("remainingBudgetStatLabel"), value: Number(portfolioSummary.total_remaining || 0), money: true, icon: PiggyBank, tone: "" },
            { label: t("eventsOverBudgetStatLabel"), value: Number(portfolioSummary.events_over_budget || 0), money: false, icon: AlertTriangle, tone: Number(portfolioSummary.events_over_budget || 0) > 0 ? "text-red-500" : "" },
          ]).map((c, i) => (
            <div key={i} className="dash-card min-w-0 rounded-[22px] p-4 text-white">
              <c.icon className="h-5 w-5 text-[#A3C0BC]" />
              {initialLoading ? <Skeleton className="mt-2 h-6 w-24" /> : (
                <h2 className={`mt-2 whitespace-nowrap text-xl font-black tabular-nums ${c.tone || "text-white"}`}>{c.money ? money(c.value) : c.value}</h2>
              )}
              <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-white/70">{c.label}</p>
            </div>
          ))}
        </div>
      </div>
      {/* One graphic: spending over time (curve with a hover tooltip). */}
      {portfolio && (
        <>
        <div>
          {(() => {
            const pts: any[] = portfolio.trend?.points ?? [];
            const total = pts.reduce((a: number, p: any) => a + (Number(p.amount) || 0), 0);
            return (
              <>
                <button
                  type="button"
                  onClick={() => setShowTrend((v) => !v)}
                  aria-expanded={showTrend}
                  className="flex w-full items-center justify-between gap-3 px-1 py-2 text-left text-white"
                >
                  <span className="min-w-0">
                    <span className="block text-base font-normal">{t("rpSpendTrendTitle")}</span>
                    <span className="block text-[13px] font-normal text-white/60">{t("rpSpendTrendDesc")}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="text-base font-normal tabular-nums text-white">{money(total)}</span>
                    <ChevronDown className={`h-5 w-5 text-white/70 transition-transform ${showTrend ? "rotate-180" : ""}`} />
                  </span>
                </button>
                {showTrend && (
                  <div className="mt-2">
                    {pts.length >= 2 ? (
                      <LineChart
                        labels={pts.map((p: any) => p.label)}
                        tooltipLabels={pts.map((p: any) => p.full)}
                        series={[{ key: "cur", label: t("rpMetricSpent"), color: CHART_COLORS[0], area: true, values: pts.map((p: any) => Number(p.amount) || 0) }]}
                        format={(n: number) => money(n)}
                      />
                    ) : (
                      <p className="py-10 text-center text-sm italic text-white/40">{t("rpNoTrend")}</p>
                    )}
                  </div>
                )}
              </>
            );
          })()}
        </div>
        </>
      )}
      </div>

      {/* Toolbar: status tabs + search / budget health / sort / date, then the event cards. */}
      <PhonePageSearch
        value={search}
        onChange={setSearch}
        placeholder={t("searchEventsPlaceholder")}
        recentKey="staff-budget"
        resultCount={countsReady && !pageLoading ? meta.total : undefined}
        chips={[
          { key: "budget", label: t("budgetFilterLabel"), value: budgetFilter, defaultValue: "all", onChange: (v: string) => setBudgetFilter(v as typeof budgetFilter), options: [
            { value: "all", label: t("budgetFilterAll") },
            { value: "near", label: t("budgetFilterNear") },
            { value: "over", label: t("budgetFilterOver") },
          ] },
          { key: "sort", label: t("fltSortBy"), value: sortKey, defaultValue: "default", onChange: setSortKey, options: [
            { value: "default", label: t("sortEventDefault") },
            { value: "soonest", label: t("sortEventSoonest") },
            { value: "latest", label: t("sortEventLatest") },
            { value: "spent", label: t("sortSpentHigh") },
            { value: "used", label: t("sortUsedHigh") },
          ] },
        ]}
      />
      <div className="dash-card rep-plain res-filter space-y-4 rounded-[32px] p-4 sm:p-5 max-sm:order-[-2] max-sm:hidden">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {([
              { key: "all", label: t("budgetFilterAll"), count: counts.status.all },
              { key: "ongoing", label: t("timeTabOngoing"), count: counts.status.ongoing },
              { key: "upcoming", label: t("timeTabUpcoming"), count: counts.status.upcoming },
              { key: "past", label: t("timeTabPast"), count: counts.status.past },
            ] as const).map((o) => (
              <button
                key={o.key}
                type="button"
                onClick={() => setTimeTab(o.key)}
                aria-pressed={timeTab === o.key}
                className={`inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-full px-4 text-[13px] font-medium transition ${timeTab === o.key ? "mail-tab-on" : "text-white hover:bg-white/10"}`}
              >
                {o.label}
                <span className="mail-pill rounded-full px-2 py-0.5 text-[11px] font-bold">{countsReady ? o.count : 0}</span>
              </button>
            ))}
          </div>
          <GmailFilter
            ariaLabel={t("mailFilters")}
            search={search}
            onSearch={setSearch}
            placeholder={t("searchEventsPlaceholder")}
            summary={[
              budgetFilter !== "all" ? t(budgetFilter === "near" ? "budgetFilterNear" : "budgetFilterOver") : "",
              sortKey !== "default" ? String([{ value: "soonest", label: t("sortEventSoonest") }, { value: "latest", label: t("sortEventLatest") }, { value: "spent", label: t("sortSpentHigh") }, { value: "used", label: t("sortUsedHigh") }].find((o) => o.value === sortKey)?.label ?? "") : "",
              selectedDate ? new Date(selectedDate).toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" }) : "",
            ].filter(Boolean).join(" · ")}
            clearLabel={t("clearLabel")}
            applyLabel={t("applyLabel")}
            onReset={() => { setBudgetFilter("all"); setSortKey("default"); setSelectedDate(""); setTimeTab("all"); }}
            rows={[
              { key: "budget", label: t("budgetFilterLabel"), kind: "select" as const, value: budgetFilter, onChange: (v: string) => setBudgetFilter(v as typeof budgetFilter), options: [
                { value: "all", label: countsReady ? `${t("budgetFilterAll")} (${counts.budget.all})` : t("budgetFilterAll") },
                { value: "near", label: countsReady ? `${t("budgetFilterNear")} (${counts.budget.near})` : t("budgetFilterNear") },
                { value: "over", label: countsReady ? `${t("budgetFilterOver")} (${counts.budget.over})` : t("budgetFilterOver") },
              ] },
              { key: "sort", label: t("fltSortBy"), kind: "select" as const, value: sortKey, onChange: (v: string) => setSortKey(v), options: [
                { value: "default", label: t("sortEventDefault") },
                { value: "soonest", label: t("sortEventSoonest") },
                { value: "latest", label: t("sortEventLatest") },
                { value: "spent", label: t("sortSpentHigh") },
                { value: "used", label: t("sortUsedHigh") },
              ] },
              { key: "date", label: t("fltDateChip"), kind: "node" as const, node: (
                <DatePicker value={selectedDate} onChange={setSelectedDate} className="h-9 px-3" dark align="right" />
              ) },
            ]}
          />
          {countsReady && !pageLoading && <p className="px-1 text-xs text-white/60">{t("fltShowing").replace("{shown}", String(meta.total)).replace("{total}", String(counts.status.all))}</p>}
        </div>
      </div>

      {listLoading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="dash-card space-y-3 rounded-[28px] p-5 pl-7">
              <Skeleton className="h-3 w-1/3" />
              <Skeleton className="h-4 w-3/5" />
              <Skeleton className="h-3 w-2/5" />
              <Skeleton className="mt-4 h-2 w-full rounded-full" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          ))}
        </div>
      ) : pagedSections.length === 0 ? (
        <div className="dash-card rounded-[28px] p-10 text-center text-sm text-white/50">
          {budgetFilter !== "all" || timeTab !== "all" || selectedDate || search ? t("noEventsInFilter") : t("noEventsFound")}
        </div>
      ) : (
        <div className="space-y-8">
          {pagedSections.map((sec) => {
            const meta = STATUS_META[sec.key];
            return (
              <section key={sec.key}>
                <div className="mb-3 flex items-center gap-2.5">
                  <span className={`h-2 w-2 rounded-full ${meta.dot} ${sec.key === "Ongoing" ? "animate-pulse" : ""}`} />
                  <h3 className={`text-[13px] font-normal uppercase tracking-wider !text-white`}>{eventStatusLabel(sec.key)}</h3>
                  <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-white/70">{sec.total}</span>
                  <span className="h-px flex-1 bg-white/10" />
                  <span className="text-[11px] text-white/35">{t(meta.hint)}</span>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {sec.items.map(({ e, status }) => {
                    const locked = status === "Past";
                    const { approved, spent, pct } = figuresOf(e as any);
                    const state = budgetStateOf(approved, spent);
                    const over = state === "over";
                    const near = state === "near";
                    const startDate = parseEventDateTime(e.event_start || e.date);
                    const timeLine = formatTimeFriendly(e.event_start || e.date);
                    const dateLine = startDate
                      ? `${startDate.toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}${timeLine ? ` · ${timeLine}` : ""}`
                      : "";
                    return (
                      <button
                        key={e.id}
                        type="button"
                        onClick={() => setSelectedEventId(String(e.id))}
                        className="dash-card group relative flex w-full flex-col overflow-hidden rounded-[22px] p-4 text-left text-white transition focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className={`flex items-center gap-1.5 text-[13px] font-normal text-white`}>
                            {locked && <Lock className="h-3 w-3 shrink-0 opacity-70" aria-label={t("expenseAddLockedHint")} />}
                            {relativeLabel(e, status)}
                          </p>
                          {over && <span className="shrink-0 rounded-full bg-red-500 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">{t("budgetRowOverTag")}</span>}
                          {near && <span className="shrink-0 rounded-full bg-amber-500 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">{t("budgetRowNearTag")}</span>}
                        </div>
                        <p className="mt-2 break-words text-[14px] font-semibold leading-snug">{highlightMatches(tc(e.title, language as any), search)}</p>
                        {dateLine && <p className="mt-1 text-[13px] text-white/45">{dateLine}</p>}
                        <div className="mt-auto pt-4">
                          {pct !== null ? (
                            <>
                              <div className="h-2 overflow-hidden rounded-full bg-white/10">
                                <div className={`h-full rounded-full ${over ? "bg-red-500" : near ? "bg-amber-400" : "bg-[#A3C0BC]"}`} style={{ width: `${pct}%` }} />
                              </div>
                              <p className="mt-2 flex items-center justify-between gap-2 text-[13px] text-white/50">
                                <span>{money(spent)} / {money(approved ?? 0)}</span>
                                {over ? (
                                  <span className="font-bold text-red-400">{t("budgetRowOverBy").replace("{over}", money(spent - (approved ?? 0)))}</span>
                                ) : (
                                  <span>{t("budgetUsedPct").replace("{pct}", String(Math.round(pct)))}</span>
                                )}
                              </p>
                            </>
                          ) : (
                            <p className="text-[13px] italic text-white/35">{t("budgetRowNoBudget")}</p>
                          )}
                          <p className="mt-3 flex items-center justify-end gap-1 border-t border-white/10 pt-3 text-[13px] font-normal text-[#A5E5FF] transition group-hover:opacity-80">
                            {t("budgetOpenCard")} <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      <div className="max-sm:hidden"><SimplePager page={pageNo} totalPages={meta.last_page} onChange={setPageNo} loading={pageLoading} /></div>

      {/* The event's whole budget slides in from the right, like every other form. */}
      {selectedEvent && (
        <FormDrawer
          wide
          phoneLookAlways
          title={tc(selectedEvent.title, language as any)}
          subtitle={(() => {
            const sd = parseEventDateTime(selectedEvent.event_start || selectedEvent.date);
            const tl = formatTimeFriendly(selectedEvent.event_start || selectedEvent.date);
            return sd ? `${sd.toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}${tl ? ` · ${tl}` : ""}` : undefined;
          })()}
          onClose={() => (budgetDirty ? setConfirmDiscardBudget(true) : setSelectedEventId(null))}
        >
          <EventBudgetWorkspace event={selectedEvent} onDirtyChange={setBudgetDirty} onChanged={() => { fetchPortfolio(); setReloadTick((n) => n + 1); }} showHeader={false} />
        </FormDrawer>
      )}

      <ConfirmDialog
        open={confirmDiscardBudget}
        icon={<AlertTriangle size={36} />}
        title={t("unsavedChangesTitle")}
        body={t("unsavedChangesMessage")}
        cancelLabel={t("stayButton")}
        confirmLabel={t("discardCloseButton")}
        tone="warning"
        onCancel={() => setConfirmDiscardBudget(false)}
        onConfirm={() => { setConfirmDiscardBudget(false); setBudgetDirty(false); setSelectedEventId(null); }}
        z={10000}
      />
      </div>
      </div>

    </>
  );
}
