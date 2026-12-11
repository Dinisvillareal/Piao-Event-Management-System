import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import { SlidersHorizontal, Filter, FileText, Download, TrendingUp, Users, CalendarDays, CalendarCheck, Star, Award, Wallet, Package, ChevronDown, MapPin, Clock, AlertTriangle, CheckCircle2, History as HistoryIcon, Search as SearchIcon, X as XIcon } from "lucide-react";
import { OPEN_PAGE_SEARCH_EVENT } from "../../../components/layout/PhoneChrome";
import { matchesSearch } from "../../../lib/search";
import api, { apiErrorMessage } from "../../../lib/api";
import DateRangePicker from "../../../components/ui/DateRangePicker";
import FilterDropdown from "../../../components/ui/FilterDropdown";
import { MailBottomNav, MailSearchSheet, type MailChip } from "../../../components/ui/MailUI";
import FilterBar, { type FilterDef } from "../../../components/ui/FilterBar";
import QuickTabs from "../../../components/ui/QuickTabs";
import StatusModal from "../../../components/ui/StatusModal";
import Skeleton from "../../../components/ui/Skeleton";
import { useLanguage } from "../../../i18n/LanguageContext";
import { translate } from "../../../i18n/translations";
import { buildReportMessage, dateRangeScope } from "../../../lib/reportMessage";
import { useBarangayOfficials } from "../../../lib/barangayOfficials";
import { type AttendeeFilter, type SectionDef } from "./ReportOptionsModal";
import ReportGenerateDrawer, { type ReportFormat } from "./reports/ReportGenerateDrawer";
import ReportHistoryPanel, { type HistoryItem } from "./reports/ReportHistoryPanel";
import LiveStatus from "./reports/LiveStatus";
import KpiDelta from "./reports/KpiDelta";
import EventBreakdownTable from "./reports/EventBreakdownTable";
import { AttendanceCharts, BudgetCharts, FollowUpCards, MembershipCharts, InventoryCharts } from "./reports/ReportCharts";
import AnimatedNumber from "../../../components/ui/AnimatedNumber";
import { useCappedLoading } from "../../../hooks/useCappedLoading";

interface Membership {
  id: string | number;
  name: string;
}

interface EventOption {
  id: string | number;
  title?: string;
  name?: string;
  event_start?: string;
  date?: string;
}

interface ReportsViewProps {
  memberships?: Membership[];
  // Budget tab: lets staff pin the report to one specific event instead of
  // a date range -- Staff.tsx's already-loaded event list, so this doesn't
  // need its own fetch. Items come from the events data source, which
  // calls the field "title" rather than "name" -- accept either.
  events?: EventOption[];
}

type AgeBracketOption = { id: number; label: string; min_age: number; max_age: number | null; sort_order?: number };
const bracketText = (b: AgeBracketOption) => `${b.label} (${b.max_age === null ? `${b.min_age}+` : `${b.min_age}-${b.max_age}`})`;

const CONDITIONS = ["New", "Good", "Fair", "Poor", "Lost", "Damaged"];

// Attendance and Budget default to the current calendar month instead of
// "All dates" -- as the barangay's history grows, "All dates" would pull
// every record ever logged into the charts/tables (and, since this is a
// print report, into a many-page printout) the instant the page opens,
// which is both slow and not what someone opening a report is usually
// after. Staff can still get the full history in one click via the date
// picker's own "All dates"/Clear controls -- this only changes the
// starting point, not what's reachable.
function getThisMonthRange(): { from: string; to: string } {
  const pad = (n: number) => String(n).padStart(2, "0");
  const toISO = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return { from: toISO(start), to: toISO(end) };
}

// Quick period choices above the filters. "all" is the open-ended range.
function getPresetRanges() {
  const pad = (n: number) => String(n).padStart(2, "0");
  const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const diff = now.getDay() === 0 ? 6 : now.getDay() - 1; // weeks run Monday to Sunday
  const weekStart = new Date(now);
  weekStart.setDate(now.getDate() - diff);
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekStart.getDate() + 6);
  const q = Math.floor(m / 3) * 3;
  return {
    week: { from: iso(weekStart), to: iso(weekEnd) },
    month: { from: iso(new Date(y, m, 1)), to: iso(new Date(y, m + 1, 0)) },
    lastMonth: { from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) },
    quarter: { from: iso(new Date(y, q, 1)), to: iso(new Date(y, q + 3, 0)) },
    year: { from: iso(new Date(y, 0, 1)), to: iso(new Date(y, 11, 31)) },
    all: { from: "", to: "" },
  } as Record<string, { from: string; to: string }>;
}

// Open an event on the Events page (the same hook the notification bell uses).
const openEvent = (id: string | number, tab: string) =>
  window.dispatchEvent(new CustomEvent("staff:open-event", { detail: { eventId: Number(id), tab } }));

type ReportType = "attendance" | "membership" | "budget" | "inventory";

const REPORT_TYPES: { key: ReportType; labelKey: string; icon: any }[] = [
  { key: "attendance", labelKey: "reportTypeAttendance", icon: CalendarDays },
  { key: "membership", labelKey: "reportTypeMembership", icon: Award },
  { key: "budget", labelKey: "reportTypeBudget", icon: Wallet },
  { key: "inventory", labelKey: "reportTypeInventory", icon: Package },
];

// Translation keys for the print-only letterhead's formal report title,
// keyed by report type -- resolved through t() so the printed report
// follows the language switcher like every other screen.
const REPORT_PRINT_TITLE_KEYS: Record<ReportType, string> = {
  attendance: "reportPrintTitleAttendance",
  membership: "reportPrintTitleMembership",
  budget: "reportPrintTitleBudget",
  inventory: "reportPrintTitleInventory",
};

// What can be included in a printout / PDF / Word file, per report type.
// The keys must match the backend's allowed list in
// ReportController::buildExportPayload().
const SECTION_DEFS: Record<ReportType, SectionDef[]> = {
  attendance: [
    { key: "summary", labelKey: "rptSecSummary", descKey: "rptSecSummaryAtt" },
    { key: "charts", labelKey: "rptSecCharts", descKey: "rptSecChartsDesc" },
    { key: "age", labelKey: "rptSecAge", descKey: "rptSecAgeDesc" },
    { key: "followup", labelKey: "rptSecFollowup", descKey: "rptSecFollowupDesc" },
    { key: "events", labelKey: "rptSecEvents", descKey: "rptSecEventsDesc" },
    { key: "records", labelKey: "rptSecRecords", descKey: "rptSecRecordsDesc" },
    { key: "message", labelKey: "rptSecMessage", descKey: "rptSecMessageDesc", group: "other" },
  ],
  membership: [
    { key: "summary", labelKey: "rptSecSummary", descKey: "rptSecSummaryMem" },
    { key: "memberships", labelKey: "rptSecMemberships", descKey: "rptSecMembershipsDesc" },
    { key: "message", labelKey: "rptSecMessage", descKey: "rptSecMessageDesc", group: "other" },
  ],
  budget: [
    { key: "summary", labelKey: "rptSecSummary", descKey: "rptSecSummaryBud" },
    { key: "overBudget", labelKey: "rptSecOverBudget", descKey: "rptSecOverBudgetDesc" },
    { key: "perEvent", labelKey: "rptSecBudgetEvents", descKey: "rptSecBudgetEventsDesc" },
    { key: "expenses", labelKey: "rptSecExpenses", descKey: "rptSecExpensesDesc" },
    { key: "topExpenses", labelKey: "rptSecTopExpenses", descKey: "rptSecTopExpensesDesc" },
    { key: "noBudget", labelKey: "rptSecNoBudget", descKey: "rptSecNoBudgetDesc" },
    { key: "message", labelKey: "rptSecMessage", descKey: "rptSecMessageDesc", group: "other" },
  ],
  inventory: [
    { key: "summary", labelKey: "rptSecSummary", descKey: "rptSecSummaryInv" },
    { key: "condition", labelKey: "rptSecCondition", descKey: "rptSecConditionDesc" },
    { key: "items", labelKey: "rptSecItems", descKey: "rptSecItemsDesc" },
    { key: "message", labelKey: "rptSecMessage", descKey: "rptSecMessageDesc", group: "other" },
  ],
};

const ALL_SECTIONS = (): Record<ReportType, string[]> => ({
  attendance: SECTION_DEFS.attendance.map((x) => x.key),
  membership: SECTION_DEFS.membership.map((x) => x.key),
  budget: SECTION_DEFS.budget.map((x) => x.key),
  inventory: SECTION_DEFS.inventory.map((x) => x.key),
});

const EVENT_STATUS_PILL: Record<string, string> = {
  Upcoming: "bg-sky-500/15 text-sky-300 print:bg-sky-50 print:text-sky-700",
  Ongoing: "bg-emerald-500/15 text-emerald-300 print:bg-emerald-50 print:text-emerald-700",
  Past: "bg-white/10 text-white/50 print:bg-gray-100 print:text-gray-500",
  Cancelled: "bg-red-500/15 text-red-300 print:bg-red-50 print:text-red-700",
};

const BUDGET_STATUS_PILL: Record<string, { cls: string; key: string }> = {
  "Over budget": { cls: "bg-red-500/15 text-red-300 print:bg-red-50 print:text-red-600", key: "rptBSOver" },
  "Near limit": { cls: "bg-amber-500/15 text-amber-300 print:bg-amber-50 print:text-amber-700", key: "rptBSNear" },
  "Within budget": { cls: "bg-[#4FBEB0]/15 text-[#7DD8CB] print:bg-teal-50 print:text-teal-700", key: "rptBSWithin" },
};

/** True on phones and tablets (including iPadOS, which reports itself as a Mac). */
const isPhoneOrTablet = () => {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/Android|iPhone|iPad|iPod|Mobile|Tablet|Silk|Kindle/i.test(ua)) return true;
  if (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) return true;
  return typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse) and (hover: none)").matches;
};

const peso = (n: any) => `₱${Number(n ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

// Big stat-tile numbers shrink as they get longer so a long peso amount such as
// "₱106,420.99" is never cut off inside its tile (screen and print).
const statSize = (v: any) => {
  const n = String(v ?? "").length;
  if (n >= 12) return "text-lg print:text-base";
  if (n >= 10) return "text-xl print:text-lg";
  if (n >= 8) return "text-2xl print:text-xl";
  return "text-3xl print:text-2xl";
};

const ATTENDANCE_PILL: Record<string, string> = {
  Present: "bg-emerald-500/15 text-emerald-300",
  Complete: "bg-emerald-500/15 text-emerald-300",
  Incomplete: "bg-amber-500/15 text-amber-300",
  Absent: "bg-red-500/15 text-red-300",
  Expected: "bg-sky-500/15 text-sky-300",
};

/**
 * Adviser recommendation: "Filtering (First) Data Analytics — Date, Summary
 * — Attendance, Percentage" + "What Events usually happen per year /
 * attendees" + "Profiling (Filter for Age)". Also satisfies UC-10 (Generate
 * Printable Reports) -- Staff chooses a report type (attendance, membership,
 * budget, or inventory) and a date range or event, then prints/saves it.
 *
 * Deliberately built as cards + charts/tables rather than one giant data
 * table -- this is a "read the summary at a glance" screen per report type.
 */
export default function ReportsView({ memberships = [], events = [] }: ReportsViewProps) {
  const { t: tUI, locale } = useLanguage();
  // Signature names on the printed report: whoever is marked Barangay Captain / Secretary on their resident record.
  const officials = useBarangayOfficials();
  const [reportType, setReportType] = useState<ReportType>("attendance");

  // Attendance-tab filters -- date range defaults to "this month" (see
  // getThisMonthRange above), shared with the Budget tab's date range too.
  const [dateFrom, setDateFrom] = useState(() => getThisMonthRange().from);
  const [dateTo, setDateTo] = useState(() => getThisMonthRange().to);
  const [membershipId, setMembershipId] = useState("");
  const [ageGroup, setAgeGroup] = useState("");
  // The age groups are the ones staff set up in Profiling Settings (the same list the Residents page uses).
  const [ageBrackets, setAgeBrackets] = useState<AgeBracketOption[]>([]);
  useEffect(() => {
    fetch("/age-brackets", { headers: { Accept: "application/json" } })
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((d: AgeBracketOption[]) => setAgeBrackets(Array.isArray(d) ? d : []))
      .catch((e) => console.error("age brackets load:", e));
  }, []);
  // Budget-tab filter -- narrows to one event instead of the date range
  const [eventId, setEventId] = useState("");
  // Inventory-tab filter
  const [conditionFilter, setConditionFilter] = useState("");

  // Budget tab's event picker only offers events that start inside the chosen
  // date range (same rule the server applies: event_start's date, inclusive),
  // so "Oct 1-31" never lists a September or November event. An empty bound
  // means open-ended, i.e. "All dates" lists every event.
  const eventsInRange = useMemo(() => {
    const day = (v?: string) => (v ? String(v).slice(0, 10) : "");
    return events.filter((ev) => {
      const d = day(ev.event_start ?? ev.date);
      if (!d) return !dateFrom && !dateTo;
      if (dateFrom && d < dateFrom) return false;
      if (dateTo && d > dateTo) return false;
      return true;
    });
  }, [events, dateFrom, dateTo]);

  // A pinned event that falls outside a newly chosen range is dropped, so the
  // report never keeps showing an event the date filter has excluded.
  useEffect(() => {
    if (eventId && !eventsInRange.some((ev) => String(ev.id) === eventId)) setEventId("");
  }, [eventsInRange, eventId]);

  const [loading, setLoading] = useCappedLoading(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<any | null>(null);

  // ── Print & export options ────────────────────────────────────────────────
  // Which parts of each report go on the printout / PDF / Word file. The
  // on-screen page always shows everything; unselected sections are only
  // hidden when printing (print:hidden), so staff never lose sight of data
  // just because they left it out of a printout.
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerFormat, setDrawerFormat] = useState<ReportFormat>("pdf");
  // "report" = the live report; "history" = every report generated before.
  const [view, setView] = useState<"report" | "history">("report");
  const [filtersOpen, setFiltersOpen] = useState(false); // phones: the full-screen filter sheet
  const [historyKey, setHistoryKey] = useState(0);
  const [selectedSections, setSelectedSections] = useState<Record<ReportType, string[]>>(ALL_SECTIONS);
  // null = every event in the current list gets an attendee list
  const [recordEventIds, setRecordEventIds] = useState<string[] | null>(null);
  const [attendeeFilter, setAttendeeFilter] = useState<AttendeeFilter>("all");
  // Attendee lists are loaded on demand (per event) and cached by filter+event
  const [attendeeCache, setAttendeeCache] = useState<Record<string, any[]>>({});
  const attendeeCacheRef = useRef<Record<string, any[]>>({});
  attendeeCacheRef.current = attendeeCache;
  const inflightRef = useRef<Set<string>>(new Set());
  const [expandedEvents, setExpandedEvents] = useState<string[]>([]);
  const [preparing, setPreparing] = useState(false);

  // Whether the browser is actively printing this page (set from the
  // beforeprint/afterprint events below, which fire no matter how printing
  // was triggered -- our own Print button, the browser's own Print menu
  // item, or Ctrl+P). While true, every t() call in this component resolves
  // through the English dictionary instead of the on-screen language, so
  // the printed/exported report always reads in English regardless of
  // what a staff member currently has the language switcher set to -- the
  // Dashboard and every other screen are unaffected and keep translating
  // normally, since none of them touch isPrinting or this t() override.
  const [isPrinting, setIsPrinting] = useState(false);
  useEffect(() => {
    const before = () => flushSync(() => setIsPrinting(true));
    const after = () => flushSync(() => setIsPrinting(false));
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
  const t = useMemo(
    () => (isPrinting ? (key: string) => translate(key, "en") : tUI),
    [isPrinting, tUI]
  );

  // Shared with fetchReport() below and with handleDownload() (Word/PDF
  // export) further down -- one source of truth for "what filters are
  // currently active for this report type" instead of two copies drifting
  // apart.
  const buildFilterParams = (): Record<string, string> => {
    if (reportType === "attendance") {
      const params: Record<string, string> = {};
      if (dateFrom) params.date_from = dateFrom;
      if (dateTo) params.date_to = dateTo;
      if (membershipId) params.membership_id = membershipId;
      if (ageGroup) params.age_group = ageGroup;
      return params;
    }
    if (reportType === "membership") {
      const params: Record<string, string> = {};
      if (membershipId) params.membership_id = membershipId;
      return params;
    }
    if (reportType === "budget") {
      const params: Record<string, string> = {};
      if (eventId) {
        params.event_id = eventId;
      } else {
        if (dateFrom) params.date_from = dateFrom;
        if (dateTo) params.date_to = dateTo;
      }
      return params;
    }
    const params: Record<string, string> = {};
    if (conditionFilter) params.condition = conditionFilter;
    return params;
  };

  const REPORT_ENDPOINTS: Record<ReportType, string> = {
    attendance: "/reports/attendance-summary",
    membership: "/reports/membership-summary",
    budget: "/reports/budget-summary",
    inventory: "/reports/inventory-summary",
  };

  // Live data: every load gets an id so a slower, older response can never
  // overwrite a newer one, and "silent" loads (the background refresh) swap
  // the numbers in place without flashing the skeleton.
  const reqIdRef = useRef(0);
  const [lastSync, setLastSync] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [syncFailed, setSyncFailed] = useState(false);
  const expandedRef = useRef<string[]>([]);

  const fetchReport = async (silent = false) => {
    const id = ++reqIdRef.current;
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
      setError(null);
    }
    try {
      const params: Record<string, string | number> = { ...buildFilterParams() };
      // The KPI cards compare with the period before (Attendance + Budget).
      if (reportType === "attendance" || reportType === "budget") params.compare = 1;
      const res = await api.get(REPORT_ENDPOINTS[reportType], { params });
      if (id !== reqIdRef.current) return;
      setData(res.data);
      setLastSync(Date.now());
      setSyncFailed(false);
      if (!silent) {
        // New filters = new event list: forget cached attendee lists and
        // go back to "every event" for the attendee-list selection.
        setAttendeeCache({});
        inflightRef.current.clear();
        setExpandedEvents([]);
        setRecordEventIds(null);
      } else {
        // Something changed: reload the lists the staff member has open.
        attendeeCacheRef.current = {};
        setAttendeeCache({});
        inflightRef.current.clear();
        if (reportType === "attendance" && expandedRef.current.length > 0) fetchAttendees(expandedRef.current);
      }
    } catch (e) {
      if (id !== reqIdRef.current) return;
      if (silent) setSyncFailed(true);
      else setError(apiErrorMessage(e, tUI("loadReportFailed")));
    } finally {
      if (id === reqIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  };
  // Always the latest closure, for timers and listeners that outlive a render.
  const fetchRef = useRef(fetchReport);
  fetchRef.current = fetchReport;

  // ── Word / PDF download (chosen from the Print & Export Options dialog) ──
  const [downloading, setDownloading] = useState(false);
  // "Are you sure?" step in front of every Word / PDF download.
  const [confirmDownload, setConfirmDownload] = useState<"pdf" | "word" | "csv" | null>(null);
  // Success confirmation shown after the file actually reaches the browser's
  // download handling -- mirrors Budget's success StatusModal for
  // Add/Update/Delete Expense.
  const [downloadSuccessFormat, setDownloadSuccessFormat] = useState<"pdf" | "word" | "csv" | null>(null);

  // The server-built file (PDF / Word) for the current report + options.
  const fetchReportBlob = async (format: "pdf" | "word" | "csv") => {
    const params: Record<string, string> = {
      ...buildFilterParams(),
      type: reportType,
      sections: selectedSections[reportType].join(","),
    };
    if (format !== "csv" && reportType === "attendance" && hasSection("records")) {
      params.event_ids = effectiveRecordIds.join(",");
      params.attendee_filter = attendeeFilter;
    }
    // "CSV / Excel": the server sends the report's data and the browser builds the styled workbook (letterhead, message, tiles, table).
    if (format === "csv") {
      const response = await api.get("/reports/export/csv", { params: { ...params, as: "json" } });
      const { buildReportWorkbookBlob } = await import("../../../lib/reportExcelExport");
      return buildReportWorkbookBlob(response.data);
    }
    const response = await api.get(`/reports/export/${format}`, { params, responseType: "blob" });
    const mime = format === "pdf"
      ? "application/pdf"
      : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    return new Blob([response.data], { type: mime });
  };

  const handleDownload = async (format: "pdf" | "word" | "csv") => {
    setDownloading(true);
    try {
      const blob = await fetchReportBlob(format);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${reportType}-report.${format === "pdf" ? "pdf" : format === "csv" ? "xlsx" : "docx"}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      // The blob request resolving and the browser accepting the triggered
      // <a download> click is as much confirmation of a successful download
      // as JavaScript ever gets (browsers don't expose a "file finished
      // saving to disk" event to the page) -- reaching this line without the
      // catch below firing means it went through, so surface that the same
      // way Budget confirms a successful Add/Update/Delete Expense.
      setDrawerOpen(false);
      setDownloadSuccessFormat(format);
      setHistoryKey((k) => k + 1);
    } catch {
      setError(tUI("downloadFailedMessage"));
    } finally {
      setDownloading(false);
    }
  };

  useEffect(() => {
    fetchReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportType, dateFrom, dateTo, membershipId, ageGroup, eventId, conditionFilter]);

  // ── Live updates ───────────────────────────────────────────────────────────
  // A tiny "has anything changed?" check every few seconds; the report itself
  // reloads (quietly) only when the data underneath it really changed, and
  // right away when the staff member comes back to this tab.
  const busyRef = useRef(false);
  busyRef.current = isPrinting || downloading || preparing;
  expandedRef.current = expandedEvents;
  useEffect(() => {
    if (view !== "report") return;
    let token: string | null = null;
    let cancelled = false;
    const check = async () => {
      if (cancelled || document.visibilityState !== "visible" || busyRef.current) return;
      try {
        const res = await api.get("/reports/pulse", { params: { type: reportType } });
        if (cancelled) return;
        const next = String(res.data?.token ?? "");
        if (token === null) token = next;
        else if (next !== token) {
          token = next;
          fetchRef.current(true);
        }
        setSyncFailed(false);
      } catch {
        if (!cancelled) setSyncFailed(true);
      }
    };
    check();
    const id = window.setInterval(check, 8000);
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [view, reportType]);

  // Coming back from Report History: refresh in case anything changed meanwhile.
  const seenView = useRef(false);
  useEffect(() => {
    if (!seenView.current) { seenView.current = true; return; }
    if (view === "report") fetchRef.current(true);
  }, [view]);

  // Switching report type: previous type's data shouldn't flash while the
  // new type loads, and a stale membership filter from the Attendance tab
  // shouldn't silently narrow the Membership tab.
  const handleReportTypeChange = (next: ReportType) => {
    setView("report");
    if (next === reportType) return;
    setData(null);
    setReportType(next);
  };

  // ── Report History: open (restore filters) / generate again ───────────────
  const applyHistoryItem = (it: HistoryItem, generate: boolean) => {
    const f = (it.filters ?? {}) as Record<string, string | number>;
    const str = (k: string) => (f[k] !== undefined && f[k] !== null ? String(f[k]) : "");
    setView("report");
    if (it.type !== reportType) setData(null);
    setReportType(it.type);
    if (it.type === "attendance" || it.type === "budget") {
      setDateFrom(str("date_from"));
      setDateTo(str("date_to"));
    }
    setMembershipId(it.type === "attendance" || it.type === "membership" ? str("membership_id") : "");
    setAgeGroup(it.type === "attendance" ? str("age_group") : "");
    setEventId(it.type === "budget" ? str("event_id") : "");
    setConditionFilter(it.type === "inventory" ? str("condition") : "");
    if (it.sections && it.sections.length > 0) {
      const valid = SECTION_DEFS[it.type].map((x) => x.key);
      const picked = it.sections.filter((k) => valid.includes(k));
      if (picked.length > 0) setSelectedSections((prev) => ({ ...prev, [it.type]: picked }));
    }
    if (generate) {
      setDrawerFormat(it.format);
      setDrawerOpen(true);
    }
  };

  // ── Attendance ────────────────────────────────────────────────────────────
  const summary = data?.summary ?? {
    total_events: 0,
    total_eligible: 0,
    total_attended: 0,
    attendance_percentage: 0,
    average_feedback_rating: null,
  };

  // Phones: the search icon in the header opens this search bar, which filters the lists inside the open report
  // (events, memberships, expenses, items ...) by what you type. The totals at the top stay the full figures.
  const [reportSearch, setReportSearch] = useState("");
  // The header search icon opens the same full-screen search + filters sheet as the Notifications page (only on a report, not on History).
  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => {
    const open = () => { if (viewRef.current === "report") setFiltersOpen(true); };
    window.addEventListener(OPEN_PAGE_SEARCH_EVENT, open);
    return () => window.removeEventListener(OPEN_PAGE_SEARCH_EVENT, open);
  }, []);
  // Each report type starts with a clean search.
  useEffect(() => { setReportSearch(""); }, [reportType, view]);
  const pick = (rows: any[]): any[] =>
    reportSearch.trim()
      ? rows.filter((r) => matchesSearch(reportSearch, ...Object.values(r ?? {}).filter((v) => typeof v === "string" || typeof v === "number")))
      : rows;
  const perEventAll = reportType === "attendance" ? (data?.per_event ?? []) : [];
  const perEvent = pick(perEventAll);

  // ── Section selection helpers ─────────────────────────────────────────────
  const hasSection = (key: string) => selectedSections[reportType].includes(key);
  // Tailwind class that drops an unselected section from the printed page.
  const ph = (key: string) => (hasSection(key) ? "" : "print:hidden");
  const setSectionsForType = (next: string[]) => setSelectedSections((prev) => ({ ...prev, [reportType]: next }));

  const allEventIds: string[] = perEvent.map((ev: any) => String(ev.id));
  const effectiveRecordIds: string[] = (recordEventIds ?? allEventIds).filter((id) => allEventIds.includes(id));
  const recordEventOptions = perEvent.map((ev: any) => ({
    id: String(ev.id),
    name: ev.name,
    date: ev.date ?? "",
    status: ev.status ?? "Past",
    eligible: ev.eligible ?? 0,
    attended: ev.attended ?? 0,
  }));

  const cacheKey = (id: string, filter: AttendeeFilter = attendeeFilter) => `${filter}:${id}`;

  // Loads attendee lists for the given events (skipping ones already cached
  // or in flight). One request for the whole batch.
  const fetchAttendees = async (ids: string[], filter: AttendeeFilter = attendeeFilter): Promise<boolean> => {
    const busy = ids.filter((id) => inflightRef.current.has(cacheKey(id, filter)));
    const need = ids.filter((id) => attendeeCacheRef.current[cacheKey(id, filter)] === undefined && !inflightRef.current.has(cacheKey(id, filter)));
    const waitForOthers = async () => {
      // Lists another request is already loading (e.g. an expanded row):
      // wait for them instead of printing without them.
      for (let i = 0; i < 40 && busy.some((id) => inflightRef.current.has(cacheKey(id, filter))); i++) {
        await new Promise((r) => window.setTimeout(r, 250));
      }
    };
    if (need.length === 0) {
      await waitForOthers();
      return true;
    }
    need.forEach((id) => inflightRef.current.add(cacheKey(id, filter)));
    try {
      const res = await api.get(REPORT_ENDPOINTS.attendance, {
        params: { ...buildFilterParams(), include_attendees: 1, event_ids: need.join(","), attendee_filter: filter },
      });
      const rows: any[] = res.data?.per_event ?? [];
      setAttendeeCache((prev) => {
        const next = { ...prev };
        need.forEach((id) => {
          const row = rows.find((r) => String(r.id) === id);
          next[cacheKey(id, filter)] = row?.attendees ?? [];
        });
        return next;
      });
      need.forEach((id) => inflightRef.current.delete(cacheKey(id, filter)));
      await waitForOthers();
      return true;
    } catch (e) {
      need.forEach((id) => inflightRef.current.delete(cacheKey(id, filter)));
      setError(apiErrorMessage(e, tUI("loadReportFailed")));
      return false;
    }
  };

  // Keep every expanded event's list in step with the attendee filter.
  useEffect(() => {
    if (reportType !== "attendance" || expandedEvents.length === 0) return;
    fetchAttendees(expandedEvents);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attendeeFilter, expandedEvents, reportType]);

  const toggleExpanded = (id: string) =>
    setExpandedEvents((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  // ── Membership ─────────────────────────────────────────────────────────────
  const membershipSummary = data?.summary ?? { total_memberships: 0, total_assignments: 0 };
  const perMembershipAll = reportType === "membership" ? (data?.per_membership ?? []) : [];
  const perMembership = pick(perMembershipAll);

  // ── Budget ──────────────────────────────────────────────────────────────────
  const budgetSummary = data?.summary ?? {
    total_events: 0,
    total_approved_budget: 0,
    total_expenses: 0,
    total_remaining: 0,
    events_over_budget: 0,
  };
  const budgetPerEventAll = reportType === "budget" ? (data?.per_event ?? []) : [];
  const budgetPerEvent = pick(budgetPerEventAll);
  const topExpenses = pick(reportType === "budget" ? (data?.top_expenses ?? []) : []);
  const overBudgetList = pick(reportType === "budget" ? (data?.over_budget ?? []) : []);
  const unbudgetedAll = reportType === "budget" ? (data?.unbudgeted ?? []) : [];
  const unbudgeted = pick(unbudgetedAll);

  // ── Inventory ───────────────────────────────────────────────────────────────
  const inventorySummary = data?.summary ?? { total_items: 0, total_quantity: 0 };
  const inventoryItemsAll = reportType === "inventory" ? (data?.items ?? []) : [];
  const inventoryItems = pick(inventoryItemsAll);

  // Same mapping as InventoryView's CONDITION_STYLES -- reused as-is so the
  // condition badges look identical between the two pages.
  const conditionLabel = (c: string) => (["New", "Good", "Fair", "Poor", "Lost", "Damaged"].includes(c) ? t("condition" + c) : c);
  const conditionColor: Record<string, string> = {
    New: "bg-[#4FBEB0]/20 text-[#7DD8CB] print:bg-teal-50 print:text-teal-700",
    Good: "bg-[#4FBEB0]/10 text-[#7DD8CB] print:bg-emerald-50 print:text-emerald-700",
    Fair: "bg-gold-400/15 text-gold-300 print:bg-amber-50 print:text-amber-700",
    Poor: "bg-[#8A3D2C]/25 text-[#E2A088] print:bg-orange-50 print:text-orange-700",
    Lost: "bg-red-500/15 text-red-400 print:bg-red-50 print:text-red-600",
    Damaged: "bg-amber-500/15 text-amber-400 print:bg-amber-50 print:text-amber-700",
  };

  const isEmpty =
    (reportType === "attendance" && !loading && perEventAll.length === 0) ||
    (reportType === "membership" && !loading && perMembershipAll.length === 0) ||
    (reportType === "budget" && !loading && budgetPerEventAll.length === 0 && unbudgetedAll.length === 0) ||
    (reportType === "inventory" && !loading && inventoryItemsAll.length === 0);
  // Something is typed in the phone search and nothing in the open report matches it.
  const searchNoMatch =
    !!reportSearch.trim() && !loading && !isEmpty &&
    ((reportType === "attendance" && perEvent.length === 0) ||
      (reportType === "membership" && perMembership.length === 0) ||
      (reportType === "budget" && budgetPerEvent.length === 0 && unbudgeted.length === 0 && topExpenses.length === 0) ||
      (reportType === "inventory" && inventoryItems.length === 0));

  // ── Print-only letterhead ─────────────────────────────────────────────────
  // A one-line "as of" summary of whatever filter is active for the current
  // report type, shown under the official address block on the printed page
  // so a printed copy is self-describing without the on-screen filter bar.
  const printFilterSummary = useMemo(() => {
    if (reportType === "budget" && eventId) {
      const ev = events.find((x) => String(x.id) === eventId);
      return ev ? `${t("eventColumnLabel")}: ${ev.title || ev.name}` : `${t("printPeriodLabel")}: ${t("allDatesLabel")}`;
    }
    if (reportType === "attendance" || reportType === "budget") {
      return dateFrom || dateTo
        ? `${t("printPeriodLabel")}: ${dateFrom || t("printRangeStartLabel")} – ${dateTo || t("printRangePresentLabel")}`
        : `${t("printPeriodLabel")}: ${t("allDatesLabel")}`;
    }
    if (reportType === "membership") {
      const m = memberships.find((x) => String(x.id) === membershipId);
      return m ? `${t("reportTypeMembership")}: ${m.name}` : t("allMembershipsOption");
    }
    return conditionFilter ? `${t("conditionColumn")}: ${conditionFilter}` : t("allConditionsOption");
  }, [reportType, dateFrom, dateTo, membershipId, eventId, conditionFilter, memberships, events, t]);

  // Filipino/Cebuano don't have widely-supported browser locale data for
  // month names, so both fall back to "fil-PH" (Filipino) rather than
  // "en-PH" -- close enough for a printed date, and still distinct from
  // English when the browser does have it. Forced to "en-PH" while actually
  // printing, same reasoning as the `t` override above.
  const dateLocale = isPrinting ? "en-PH" : locale;
  const printedOn = new Date().toLocaleDateString(dateLocale, { year: "numeric", month: "long", day: "numeric" });
  // Time of the printout, same 12-hour clock the Activity Logs show.
  const printedAtTime = new Date().toLocaleTimeString(dateLocale, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true });

  // "Message" printed under the letterhead: what the report is and exactly
  // what this printout includes (follows the Print & Export Options picks).
  const printMessage = useMemo(() => {
    const scope =
      reportType === "attendance"
        ? (() => {
            const m = memberships.find((x) => String(x.id) === membershipId);
            return dateRangeScope(dateFrom, dateTo) + (m ? `, for the "${m.name}" membership only` : "") + (ageGroup ? `, for the age group ${ageGroup} only` : "");
          })()
        : reportType === "budget"
        ? eventId
          ? `the event "${(() => { const ev = events.find((x) => String(x.id) === eventId); return ev?.title || ev?.name || ""; })()}"`
          : dateRangeScope(dateFrom, dateTo)
        : reportType === "membership"
        ? (() => { const m = memberships.find((x) => String(x.id) === membershipId); return m ? `the "${m.name}" membership` : "all memberships"; })()
        : conditionFilter
        ? conditionFilter === "Lost"
          ? "items with lost units"
          : conditionFilter === "Damaged"
          ? "items with damaged units waiting for repair"
          : `items in ${conditionFilter} condition`
        : "all items";
    return buildReportMessage({
      type: reportType,
      title: translate(REPORT_PRINT_TITLE_KEYS[reportType], "en"),
      data,
      sections: selectedSections[reportType],
      scope,
      printedOn: new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }),
      recordEventCount: effectiveRecordIds.length,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportType, data, selectedSections, dateFrom, dateTo, eventId, membershipId, ageGroup, conditionFilter, events, memberships, recordEventIds]);

  // The native "Page X of Y" footer (app.css's @page rule) is plain CSS,
  // outside React's render tree -- it can't call t() directly. Instead it
  // reads two CSS custom properties, which this keeps in sync with the
  // current language (or forced English while printing, via the `t`
  // override above) so the physical page footer matches. useLayoutEffect
  // (not useEffect) so this is guaranteed to run inside the same
  // synchronous flush the beforeprint handler forces above -- a plain
  // useEffect here could still be pending when the browser captures the
  // print snapshot, leaving the footer one state behind.
  useLayoutEffect(() => {
    const root = document.documentElement.style;
    root.setProperty("--print-page-word", JSON.stringify(t("printPageWord")));
    root.setProperty("--print-of-word", JSON.stringify(t("printOfWord")));
  }, [t]);

  // window.print() is standard and works the same on phones and tablets as
  // it does on desktop (it opens the OS/browser's own print-or-save-as-PDF
  // sheet) -- but a small number of embedded/older mobile browsers don't
  // implement it at all, and tapping the button would otherwise just do
  // nothing with no feedback. Guard it so those cases surface the same
  // shared error popup every other failure on this page uses, instead of a
  // silently dead button. Uses tUI (not the print-forced t) since this
  // error, when it fires, is shown on screen before any printing happened.
  const handlePrint = () => {
    if (typeof window === "undefined" || typeof window.print !== "function") {
      setError(tUI("printNotSupportedMessage"));
      return;
    }
    try {
      window.print();
    } catch {
      setError(tUI("printNotSupportedMessage"));
    }
  };

  // Print from the options dialog: make sure the selected events' attendee
  // lists are loaded first, then hand off to the browser.
  // Phones and tablets: window.print() of this page is unreliable there (many
  // mobile browsers and installed web apps print nothing, or a cut-off copy), so
  // "Print" builds the very same report as a PDF on the server and opens it in the
  // device's own PDF viewer, which has the native Print / Share / Save actions.
  const printViaPdf = async () => {
    // Open the tab right now, inside the tap -- browsers block pop-ups opened after an await.
    const win = window.open("", "_blank");
    setDownloading(true);
    try {
      const blob = await fetchReportBlob("pdf");
      const url = URL.createObjectURL(blob);
      if (win && !win.closed) {
        win.location.href = url;
      } else {
        // Pop-up blocked (some in-app browsers): fall back to a normal download.
        const link = document.createElement("a");
        link.href = url;
        link.download = `${reportType}-report.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 120000);
      setDrawerOpen(false);
    } catch {
      win?.close();
      setError(tUI("downloadFailedMessage"));
    } finally {
      setDownloading(false);
    }
  };

  const handlePrintConfirmed = async () => {
    if (isPhoneOrTablet()) {
      await printViaPdf();
      return;
    }
    if (reportType === "attendance" && hasSection("records")) {
      setPreparing(true);
      const ok = await fetchAttendees(effectiveRecordIds);
      setPreparing(false);
      if (!ok) return;
    }
    setDrawerOpen(false);
    // The browser can't say whether Print or Cancel was pressed, so the Report History and Activity Logs record
    // only that the print window was opened ("Print window opened"), never that a page was printed.
    api.post("/reports/history", { ...buildFilterParams(), type: reportType, sections: selectedSections[reportType].join(",") })
      .then(() => setHistoryKey((k) => k + 1))
      .catch(() => {});
    window.setTimeout(handlePrint, 250);
  };

  // The Generate Report drawer: Print goes to the browser, the files ask first.
  const handleGenerate = (format: ReportFormat) => {
    if (format === "print") handlePrintConfirmed();
    else setConfirmDownload(format);
  };

  const attendeeFilterLabel =
    attendeeFilter === "present" ? t("rptAttPresent") : attendeeFilter === "absent" ? t("rptAttAbsent") : t("rptAttAll");

  // Shared attendee table: dark card styling on screen, light ruled table
  // on paper (the printed copy always uses variant "print").
  const renderAttendeeTable = (rows: any[], variant: "screen" | "print") => {
    const screen = variant === "screen";
    if (rows.length === 0) {
      return <p className={`py-4 text-center text-sm italic ${screen ? "text-white/40" : "text-[10px] text-gray-500"}`}>{t("rptNoAttendees")}</p>;
    }
    const cols = ["rptColNo", "rptColName", "rptColId", "rptColAge", "rptColGender", "rptColContact", "rptColStatus", "rptColTimeIn", "rptColTimeOut"];
    const cell = screen ? "px-3.5 py-2.5" : "px-2 py-1";
    return (
      <div className={screen ? "overflow-x-auto rounded-xl border border-white/10" : ""}>
        <table className={`w-full border-collapse text-left ${screen ? "text-sm" : "text-[10px]"}`}>
          <thead className={screen ? "bg-white/[0.06] text-[11px] uppercase tracking-wide text-white/55" : "bg-[#17365D] text-white [display:table-header-group]"}>
            <tr>
              {cols.map((c) => (
                <th key={c} className={`${cell} font-semibold whitespace-nowrap ${screen ? "" : "text-[9px] uppercase tracking-wide"}`}>{t(c)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((a: any, i: number) => (
              <tr
                key={a.id ?? i}
                className={screen ? "border-t border-white/[0.06] text-white/80 hover:bg-white/[0.03]" : "break-inside-avoid border-b border-[#DCEAE5] text-[#222] even:bg-[#EEF4F1]"}
              >
                <td className={`${cell} ${screen ? "text-white/40" : "text-[#222]"}`}>{i + 1}</td>
                <td className={`${cell} ${screen ? "font-semibold text-white" : "font-bold text-[#222]"}`}>{a.name}</td>
                <td className={`${cell} whitespace-nowrap`}>{a.user_code ?? "—"}</td>
                <td className={cell}>{a.age ?? "—"}</td>
                <td className={cell}>{a.gender ?? "—"}</td>
                <td className={`${cell} whitespace-nowrap`}>{a.contact_number ?? "—"}</td>
                <td className={cell}>
                  {screen ? (
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${ATTENDANCE_PILL[a.attendance] ?? ATTENDANCE_PILL.Absent}`}>{t(`rptRow${a.attendance}`)}</span>
                  ) : (
                    <span>{t(`rptRow${a.attendance}`)}</span>
                  )}
                </td>
                <td className={`${cell} whitespace-nowrap`}>{a.time_in ?? "—"}</td>
                <td className={`${cell} whitespace-nowrap`}>{a.time_out ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  // Itemized expense table (screen = dark card, print = light ruled table).
  const renderExpenseTable = (rows: any[], total: number, variant: "screen" | "print") => {
    const screen = variant === "screen";
    if (!rows || rows.length === 0) {
      return <p className={`py-4 text-center text-sm italic ${screen ? "text-white/40" : "text-[10px] text-gray-500"}`}>{t("rptNoExpenses")}</p>;
    }
    const cell = screen ? "px-3.5 py-2.5" : "px-2 py-1";
    const cols: [string, boolean][] = [["rptColNo", false], ["rptColItem", false], ["rptColAmount", true], ["rptColNotes", false], ["rptColRecordedBy", false], ["rptColDate", false]];
    return (
      <div className={screen ? "overflow-x-auto rounded-xl border border-white/10" : ""}>
        <table className={`w-full border-collapse text-left ${screen ? "text-sm" : "text-[10px]"}`}>
          <thead className={screen ? "bg-white/[0.06] text-[11px] uppercase tracking-wide text-white/55" : "bg-[#17365D] text-white [display:table-header-group]"}>
            <tr>
              {cols.map(([c, right]) => (
                <th key={c} className={`${cell} font-semibold whitespace-nowrap ${right ? "text-right" : ""} ${screen ? "" : "text-[9px] uppercase tracking-wide"}`}>{t(c)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((x: any, i: number) => (
              <tr key={i} className={screen ? "border-t border-white/[0.06] text-white/80 hover:bg-white/[0.03]" : "break-inside-avoid border-b border-[#DCEAE5] text-[#222] even:bg-[#EEF4F1]"}>
                <td className={`${cell} ${screen ? "text-white/40" : "text-gray-500"}`}>{i + 1}</td>
                <td className={`${cell} font-semibold ${screen ? "text-white" : "text-[#005f63]"}`}>{x.item}</td>
                <td className={`${cell} text-right font-semibold whitespace-nowrap`}>{peso(x.amount)}</td>
                <td className={cell}>{x.notes || "—"}</td>
                <td className={`${cell} whitespace-nowrap`}>{x.recorded_by || "—"}</td>
                <td className={`${cell} whitespace-nowrap`}>{x.date || "—"}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className={screen ? "border-t border-white/15 bg-white/[0.05] text-white" : "bg-[#DCEAE5] text-[#005f63]"}>
              <td className={cell}></td>
              <td className={`${cell} font-bold`}>{t("rptTotalLabel")}</td>
              <td className={`${cell} text-right font-black whitespace-nowrap`}>{peso(total)}</td>
              <td className={cell} colSpan={3}></td>
            </tr>
          </tfoot>
        </table>
      </div>
    );
  };

  const budgetEventsAll: any[] = reportType === "budget" ? [...budgetPerEvent, ...unbudgeted] : [];
  const printExpenseEvents = budgetEventsAll.filter((ev: any) => (ev.expenses ?? []).length > 0);

  const printRecordEvents = perEvent.filter(
    (ev: any) => effectiveRecordIds.includes(String(ev.id)) && attendeeCache[cacheKey(String(ev.id))] !== undefined
  );

  // ── Filters, period presets and comparison (screen only) ──────────────────
  const usesDates = reportType === "attendance" || reportType === "budget";
  const presetRanges = getPresetRanges();
  const matchedPreset = Object.keys(presetRanges).find((k) => presetRanges[k].from === dateFrom && presetRanges[k].to === dateTo);
  const activePreset = matchedPreset ?? "custom";
  const presetTabs = [
    { key: "week", label: tUI("dateRangeThisWeek") },
    { key: "month", label: tUI("thisMonthLabel") },
    { key: "lastMonth", label: tUI("rpPresetLastMonth") },
    { key: "quarter", label: tUI("rpPresetQuarter") },
    { key: "year", label: tUI("thisYearLabel") },
    { key: "all", label: tUI("allDatesLabel") },
    ...(matchedPreset ? [] : [{ key: "custom", label: tUI("rpPresetCustom") }]),
  ];
  const applyPreset = (key: string) => {
    const r = presetRanges[key];
    if (!r) return;
    setDateFrom(r.from);
    setDateTo(r.to);
  };

  const filterIcon = (Icon: any) => <Icon className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#4FBEB0] pointer-events-none" />;
  const membershipOptions = [
    { value: "", label: tUI("allMembershipsOption") },
    ...memberships.slice().sort((a, b) => a.name.localeCompare(b.name)).map((m) => ({ value: String(m.id), label: m.name })),
  ];
  const filterDefs: FilterDef[] =
    reportType === "attendance"
      ? [
          { key: "membership", label: tUI("reportTypeMembership"), value: membershipId, defaultValue: "", onChange: setMembershipId, options: membershipOptions, searchable: true, icon: filterIcon(Users) },
          { key: "age", label: tUI("fltAge"), value: ageGroup, defaultValue: "", onChange: setAgeGroup, options: [
            { value: "", label: tUI("ageAll") },
            ...[...ageBrackets].sort((x, y) => (x.sort_order ?? 0) - (y.sort_order ?? 0) || x.min_age - y.min_age).map((b) => ({ value: b.label, label: bracketText(b) })),
            // A group opened from an older Report History entry that is no longer one of the brackets still shows.
            ...(ageGroup && !ageBrackets.some((b) => b.label.toLowerCase() === ageGroup.toLowerCase()) ? [{ value: ageGroup, label: ageGroup }] : []),
          ], icon: filterIcon(Filter) },
        ]
      : reportType === "membership"
      ? [{ key: "membership", label: tUI("reportTypeMembership"), value: membershipId, defaultValue: "", onChange: setMembershipId, options: membershipOptions, searchable: true, icon: filterIcon(Award) }]
      : reportType === "budget"
      ? [
          {
            key: "event",
            label: tUI("events"),
            value: eventId,
            defaultValue: "",
            onChange: setEventId,
            searchable: true,
            icon: filterIcon(CalendarCheck),
            options: [
              { value: "", label: tUI("allEvents") },
              ...eventsInRange
                .slice()
                .sort((a, b) => (a.title || a.name || "").localeCompare(b.title || b.name || ""))
                .map((ev) => ({ value: String(ev.id), label: ev.title || ev.name || "" })),
            ],
          },
        ]
      : [
          {
            key: "condition",
            label: tUI("conditionColumn"),
            value: conditionFilter,
            defaultValue: "",
            onChange: setConditionFilter,
            icon: filterIcon(Package),
            options: [{ value: "", label: tUI("allConditionsOption") }, ...CONDITIONS.map((c) => ({ value: c, label: conditionLabel(c) }))],
          },
        ];
  // Phones: the same full-screen filter sheet as the Notifications page (chips that each open a list of choices).
  const reportChips: MailChip[] = [
    ...(usesDates ? [{ key: "period", label: tUI("rpPeriodLabel"), value: activePreset, defaultValue: "month", onChange: applyPreset, options: presetTabs.map((x) => ({ value: x.key, label: x.label })) }] : []),
    ...filterDefs.map((d) => ({ key: d.key, label: d.label, value: String(d.value ?? ""), defaultValue: String(d.defaultValue ?? ""), onChange: d.onChange, options: d.options.map((o) => ({ value: o.value, label: o.label })) })),
  ];
  const rowCount =
    reportType === "attendance" ? perEvent.length
    : reportType === "membership" ? perMembership.length
    : reportType === "budget" ? budgetPerEvent.length + unbudgeted.length
    : inventoryItems.length;

  // Change versus the period before (Attendance + Budget, when a full date range is chosen).
  const previous = (reportType === "attendance" || reportType === "budget") ? data?.previous : null;
  const prevSummary = previous?.summary ?? null;
  const shortDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" });
  const prevRangeLabel = previous ? `${shortDate(previous.date_from)} – ${shortDate(previous.date_to)}` : "";
  const prevTip = (value: string | number) => tUI("rpPrevTip").replace("{value}", `${value}${prevRangeLabel ? ` (${prevRangeLabel})` : ""}`);

  // What the Generate Report drawer previews: the same query the server export uses.
  const previewParams: Record<string, string> = {
    ...buildFilterParams(),
    type: reportType,
    sections: selectedSections[reportType].filter((k) => k !== "records").join(","),
  };

  return (
    <>
      <div className="-m-3 sm:-m-6 min-h-[calc(100dvh-73px)] dash-canvas shadow-flat reports-root p-4 max-sm:px-4 max-sm:pt-0 max-sm:pb-20 sm:p-8 print:!m-0 print:!p-0 print:bg-white print:!min-h-0">
        {/* Step 1 per UC-10: choose a report type */}
        <MailBottomNav
          ariaLabel="Reports"
          value={view === "history" ? "history" : reportType}
          items={[
            ...REPORT_TYPES.map((rt) => ({ key: rt.key as string, label: t(rt.labelKey), icon: rt.icon, onSelect: () => handleReportTypeChange(rt.key) })),
            { key: "history", label: tUI("rpHistoryTab"), icon: HistoryIcon, onSelect: () => setView("history") },
          ]}
        />
        <div className="space-y-6 print:space-y-3">
      {/* Not sticky -- matches every other converted page (Inventory, Budget,
          Returns, Activity Logs, Archive), none of which pin their header
          while scrolling. A sticky header here fought with the full-bleed
          dark page wrapper's own top padding and let content peek through
          above it while scrolling. */}
      <div className="print:pb-0">
        {/* Official letterhead -- print only (hidden on screen). Makes a
            printed report a self-contained barangay hall record: full
            Republic/Province/Municipality/Barangay address block, the
            report's formal title, the filter it was generated under, and
            the date it was printed. Seal on the left, same as the
            PDF/Word exports -- a matching empty spacer on the right keeps
            the address block itself truly centered instead of drifting
            right, the same balance an official letterhead keeps between a
            seal and the margin on the other side. */}
        <div className="hidden print:block print:mb-0">
          <div className="flex items-start justify-between gap-6">
            <div className="flex items-center gap-4">
              <img src="/logo-removebg-preview.png" alt="" className="h-[72px] w-[72px] shrink-0 object-contain" />
              <div className="text-left leading-tight">
                <p className="text-[9.5px] font-bold uppercase tracking-[0.2em] text-[#222]">{t("printCountryLabel")}</p>
                <p className="mt-0.5 text-[10px] text-[#222]">{t("printProvinceLabel")}</p>
                <p className="text-[10px] text-[#222]">{t("printMunicipalityLabel")}</p>
                <p className="mt-1.5 text-[13px] font-extrabold uppercase leading-none tracking-wide text-black">{t("printBarangayLabel")}</p>
                <p className="mt-1.5 text-[10px] text-[#222]">{t("printAddressLabel")}</p>
              </div>
            </div>
            <div className="shrink-0 text-right leading-tight">
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#4FBEB0]">{t("printSystemName")}</p>
              <p className="mt-2 text-[9px] text-[#667777]">{t("printGeneratedOnLabel")}</p>
              <p className="text-[10px] font-semibold text-[#005f63]">{printedOn}</p>
              <p className="text-[10px] font-semibold text-[#005f63]">{printedAtTime}</p>
            </div>
          </div>
          <div className="mt-3 h-[3px] bg-[#005f63]" />
          <div className="mt-3 flex items-end justify-between gap-4">
            <h2 className="text-lg font-black uppercase tracking-wide text-[#005f63]">{t(REPORT_PRINT_TITLE_KEYS[reportType])}</h2>
            <p className="text-right text-[10px] text-[#667777]">{printFilterSummary}</p>
          </div>
          <div className="mt-2 h-px bg-[#ddd5ca]" />

          {/* Message -- opens the printed report (like the "I. MESSAGE" of an
              annual report): what it is and what it includes. */}
          {hasSection("message") && (
            <div className="mt-4">
              <h3 className="text-[13px] font-black tracking-wide text-black">I.&nbsp;&nbsp;&nbsp;MESSAGE</h3>
              {printMessage.map((para, i) => (
                <p key={i} className="mt-2 text-justify text-[11.5px] leading-relaxed text-[#1a1a1a] indent-8">{para}</p>
              ))}
              <h3 className="mt-8 text-[13px] font-black tracking-wide text-black">II.&nbsp;&nbsp;&nbsp;REPORT DETAILS</h3>
            </div>
          )}
        </div>

        <div className="reports-outer max-sm:-mb-2 dash-card rounded-[32px] p-5 sm:p-6 print:hidden">
        {/* Phones: just a "Reports" label with the filter pill (Gmail style) instead of the big title card. */}
        <div className="flex items-center justify-between gap-3 px-2 pt-3 sm:hidden">
          <p className="min-w-0 truncate text-sm text-white/70">{view === "history" ? tUI("rpHistoryTab") : t(REPORT_TYPES.find((r) => r.key === reportType)?.labelKey ?? "reports")}</p>
          {view === "report" && (
            <button
              type="button"
              onClick={() => setFiltersOpen(true)}
              aria-label={t("mailFilters")}
              className={`mail-pill flex h-10 shrink-0 items-center gap-3 rounded-full pl-4 pr-3.5 text-sm active:brightness-95 ${reportChips.some((c) => c.value !== c.defaultValue) || reportSearch.trim() !== "" ? "!text-[#2E8E82] font-semibold" : "text-white/80"}`}
            >
              <span className="max-w-[9rem] truncate">{usesDates ? (presetTabs.find((x) => x.key === activePreset)?.label ?? t("mailFilters")) : t("mailFilters")}</span>
              <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="currentColor" aria-hidden="true"><path d="M7 10l5 5 5-5z" /></svg>
            </button>
          )}
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 max-sm:hidden print:hidden">
          {/* On-screen page title only -- the letterhead above already
              carries the report's own formal title for print, so this
              stays hidden on the printed page instead of duplicating it. */}
          <div className="print:hidden">
            <h1
              className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl page-title-gradient"
            >
              {t("reports")}
            </h1>
            <p className="mt-1.5 text-sm text-white/50 max-w-xl">{t("reportsSubtitle")}</p>
          </div>
          {view === "report" && (
            <div className="print:hidden flex w-full flex-row items-center justify-between gap-3 max-sm:hidden sm:w-auto sm:flex-wrap sm:justify-start sm:self-auto">
              <span className="max-sm:hidden"><LiveStatus lastSync={lastSync} refreshing={refreshing} failed={syncFailed} onRefresh={() => { setLoading(true); fetchRef.current(true); }} /></span>
              <button
                type="button"
                onClick={() => { setDrawerFormat("pdf"); setDrawerOpen(true); }}
                disabled={loading || isEmpty}
                className="btn-live-navy group inline-flex items-center justify-between gap-3 rounded-full border border-[#1E3A5F] bg-[#1E3A5F] pl-6 pr-2 py-2 text-base font-semibold !text-white max-sm:w-full sm:gap-3.5 sm:pl-7 sm:text-[17px] shadow-md transition-all duration-500 ease-out hover:border-[#274A77] hover:bg-[#274A77] active:scale-95 disabled:pointer-events-none disabled:opacity-50"
              >
                {tUI("rpGenerate")}
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15 transition-colors duration-500 ease-out group-hover:bg-white/25">
                  <FileText className="h-5 w-5 text-white" />
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Phones: Generate Report floats above the bottom bar as a single icon. */}
        {view === "report" && (
          <button
            type="button"
            onClick={() => { setDrawerFormat("pdf"); setDrawerOpen(true); }}
            disabled={loading || isEmpty}
            aria-label={tUI("rpGenerate")}
            title={tUI("rpGenerate")}
            className="fab-phone btn-live-navy sm:hidden print:hidden"
          >
            <FileText className="h-6 w-6 shrink-0 text-white" /><span className="fab-label">{tUI("fabGenerate")}</span>
          </button>
        )}

        <div className="no-scrollbar -mx-5 mt-5 flex snap-x gap-2 overflow-x-auto px-5 pb-1 max-sm:hidden print:hidden sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
          {REPORT_TYPES.map((rt) => (
            <button
              key={rt.key}
              onClick={() => handleReportTypeChange(rt.key)}
              title={t(rt.labelKey)}
              aria-label={t(rt.labelKey)}
              className={`inline-flex h-11 shrink-0 max-sm:h-12 max-sm:w-12 max-sm:justify-center max-sm:px-0 snap-start items-center gap-2 whitespace-nowrap rounded-full px-4 text-[13px] font-semibold transition-colors sm:h-11 sm:px-5 sm:text-[14px] ${
                view === "report" && reportType === rt.key
                  ? "bg-[#2E8E82] !text-white shadow-sm hover:bg-[#267a70]"
                  : "dash-tile text-white/70 hover:text-white"
              }`}
            >
              <rt.icon className="h-4 w-4 max-sm:h-5 max-sm:w-5" /> <span className="max-sm:hidden">{t(rt.labelKey)}</span>
            </button>
          ))}
          <button
            onClick={() => setView("history")}
            title={tUI("rpHistoryTab")}
            aria-label={tUI("rpHistoryTab")}
            className={`inline-flex h-11 shrink-0 max-sm:h-12 max-sm:w-12 max-sm:justify-center max-sm:px-0 snap-start items-center gap-2 whitespace-nowrap rounded-full px-4 text-[13px] font-semibold transition-colors sm:h-11 sm:px-5 sm:text-[14px] ${
              view === "history"
                ? "bg-[#2E8E82] !text-white shadow-sm hover:bg-[#267a70]"
                : "dash-tile text-white/70 hover:text-white"
            }`}
          >
            <HistoryIcon className="h-4 w-4 max-sm:h-5 max-sm:w-5" /> <span className="max-sm:hidden">{tUI("rpHistoryTab")}</span>
          </button>
        </div>
        </div>
        {/* Step 2 per UC-10: one tidy toolbar -- period on top (quick choices on
            the left, exact dates on the right), the report's own filters below. */}
        {view === "report" && (
          <div className="mt-5 dash-card rounded-[32px] p-4 max-sm:hidden sm:p-6 print:hidden">
            <div className="sm:mt-0 sm:block">
            {usesDates && (
              <div className="max-sm:hidden">
              <>
                <div className="flex flex-col gap-x-4 gap-y-3 sm:flex-row sm:flex-wrap sm:items-center">
                  <div className="flex min-w-0 flex-col gap-x-3 gap-y-2 sm:flex-row sm:flex-wrap sm:items-center">
                    <span className="shrink-0 text-xs font-semibold uppercase tracking-wide text-white/45 sm:w-14">{tUI("rpPeriodLabel")}</span>
                    <div className="no-scrollbar max-w-full overflow-x-auto sm:overflow-visible">
                      <QuickTabs variant="segmented" value={activePreset} onChange={applyPreset} tabs={presetTabs} />
                    </div>
                  </div>
                  <div className="min-w-0 sm:ml-auto sm:shrink-0 max-sm:[&>*]:w-full max-sm:[&_button]:w-full max-sm:[&_button]:justify-between">
                    <DateRangePicker
                      from={dateFrom}
                      to={dateTo}
                      onChange={(f, to) => { setDateFrom(f); setDateTo(to); }}
                      fromLabel={tUI("fromLabel")}
                      toLabel={tUI("toLabel")}
                      allDatesLabel={tUI("allDatesLabel")}
                      todayLabel={tUI("todayLabel")}
                      thisWeekLabel={tUI("dateRangeThisWeek")}
                      thisMonthLabel={tUI("thisMonthLabel")}
                      thisYearLabel={tUI("thisYearLabel")}
                      clearLabel={tUI("clearLabel")}
                      applyLabel={tUI("applyLabel")}
                      dark
                    />
                  </div>
                </div>
                <div className="my-4 h-px bg-white/10" />
              </>
              </div>
            )}
            <div className="flex flex-col gap-x-3 gap-y-2 sm:flex-row sm:flex-wrap sm:items-start">
              <span className="max-sm:hidden flex shrink-0 items-center text-xs font-semibold uppercase tracking-wide text-white/45 sm:h-11 sm:w-14">{tUI("rpFiltersLabel")}</span>
              <FilterBar className="min-w-0 flex-1" filters={filterDefs} />
            </div>
            </div>
            <div className="mt-4 flex flex-col gap-y-1.5 border-t border-white/10 pt-3 text-xs text-white/45 max-sm:mt-3 max-sm:border-t-0 max-sm:pt-0 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-4">
              <span className="font-semibold text-white/70 sm:font-normal sm:text-white/45">{loading ? "" : tUI("fltResults").replace("{n}", String(rowCount))}</span>
              {previous && !loading && <span className="flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5 shrink-0 sm:hidden" />{tUI("rpComparedWith").replace("{range}", prevRangeLabel)}</span>}
            </div>
          </div>
        )}
      </div>

      {view === "history" ? (
        <ReportHistoryPanel
          refreshKey={historyKey}
          onOpen={(it) => applyHistoryItem(it, false)}
          onGenerateAgain={(it) => applyHistoryItem(it, true)}
          onError={setError}
        />
      ) : loading ? (
        // Same two-column shape as the loaded report: KPI strip, two charts, the per-event table card and the
        // attendee-records card on the left, the side panel on the right.
        <div aria-busy="true">
          <div className="min-w-0 space-y-6">
            <div className="grid gap-4 grid-cols-2 xl:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-[132px] rounded-[30px]" />
              ))}
            </div>
            <div className="grid gap-6 xl:grid-cols-2">
              <Skeleton className="h-72 rounded-[32px]" />
              <Skeleton className="h-72 rounded-[32px]" />
            </div>
            <div className="dash-card rounded-[32px] p-5 space-y-3">
              <Skeleton className="h-6 w-56" />
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full rounded-xl" />
              ))}
            </div>
            <div className="dash-card rounded-[32px] p-5 sm:p-6 space-y-3">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-2">
                  <Skeleton className="h-6 w-48" />
                  <Skeleton className="h-3.5 w-64 max-w-full" />
                </div>
                <Skeleton className="h-10 w-56 rounded-full" />
              </div>
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-14 w-full rounded-2xl" />
              ))}
            </div>
          </div>
        </div>
      ) : isEmpty ? (
        // UC-10 extension 4a: no records exist for the selected type/range
        <div className="print:break-inside-avoid rounded-[30px] border border-dashed border-white/15 bg-white/[0.02] p-10 text-center print:border-gray-200 print:bg-white">
          <p className="text-base font-semibold text-white/70 print:text-gray-500">{tUI("rpNoDataTitle")}</p>
          <p className="mt-1 text-sm italic text-white/40 print:text-gray-400">{t("noDataAvailableForReport")}</p>
          {usesDates && (dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => { setDateFrom(""); setDateTo(""); }}
              className="mt-5 rounded-full border border-white/20 px-5 py-2 text-sm font-semibold text-white transition hover:bg-white/10 print:hidden"
            >
              {tUI("rpShowAllDates")}
            </button>
          )}
        </div>
      ) : reportType === "attendance" ? (
        <>
          <div className="min-w-0 space-y-6 print:space-y-3">
          <div className={`kpi-strip report-stagger grid gap-4 grid-cols-2 xl:grid-cols-4 print:grid-cols-4 print:gap-3 ${ph("summary")}`}>
            <div className="print:break-inside-avoid rounded-[30px] print:rounded-2xl print:p-3.5 dash-card !shadow-[0_14px_34px_rgba(15,23,42,0.18)] print:!shadow-none p-5 text-white">
              <Users className="h-5 w-5 text-[#2E8E82]" />
              <h2 className={`mt-2 font-black whitespace-nowrap ${statSize(summary.registered_residents)}`}><AnimatedNumber value={summary.registered_residents} delay={0} /></h2>
              <p className="mt-1 text-xs font-semibold uppercase tracking-wide">{t("rpKpiRegistered")}</p>
            </div>
            <div className="print:break-inside-avoid rounded-[30px] print:rounded-2xl print:p-3.5 dash-card !shadow-[0_14px_34px_rgba(15,23,42,0.18)] print:!shadow-none p-5 text-white">
              <TrendingUp className="h-5 w-5 text-[#2E8E82]" />
              <h2 className="mt-2 text-3xl font-black print:text-2xl"><AnimatedNumber value={summary.attendance_percentage} delay={70} decimals={1} />%</h2>
              <p className="mt-1 text-xs font-semibold uppercase tracking-wide">{t("attendanceRateLabel")}</p>
              <KpiDelta t={tUI} cur={summary.attendance_percentage} prev={prevSummary?.attendance_percentage} mode="points" tip={prevTip(`${prevSummary?.attendance_percentage ?? 0}%`)} />
            </div>
            <div className="print:break-inside-avoid rounded-[30px] print:rounded-2xl print:p-3.5 dash-card !shadow-[0_14px_34px_rgba(15,23,42,0.18)] print:!shadow-none p-5 text-white">
              <CalendarDays className="h-5 w-5 text-[#2E8E82]" />
              <h2 className={`mt-2 font-black whitespace-nowrap ${statSize(summary.total_events)}`}><AnimatedNumber value={summary.total_events} delay={140} /></h2>
              <p className="mt-1 text-xs font-semibold uppercase tracking-wide">{t("rpKpiEventsHeld")}</p>
              <KpiDelta t={tUI} cur={summary.total_events} prev={prevSummary?.total_events} mode="percent" tip={prevTip(prevSummary?.total_events ?? 0)} />
            </div>
            <div className="print:break-inside-avoid rounded-[30px] print:rounded-2xl print:p-3.5 dash-card !shadow-[0_14px_34px_rgba(15,23,42,0.18)] print:!shadow-none p-5 text-white">
              <CalendarCheck className="h-5 w-5 text-[#2E8E82]" />
              <h2 className={`mt-2 font-black whitespace-nowrap ${statSize(summary.active_people)}`}><AnimatedNumber value={summary.active_people ?? 0} delay={210} /></h2>
              <p className="mt-1 text-xs font-semibold uppercase tracking-wide">{t("rpKpiActive")}</p>
              <p className="mt-1 text-[11px] text-white/50 print:text-gray-500">{t("rpKpiActiveOf").replace("{n}", String((summary.active_people ?? 0) + (summary.inactive_people ?? 0)))}</p>
            </div>
          </div>

          <AttendanceCharts t={t} data={data} previous={previous} chartsClass={ph("charts")} ageClass={ph("age")} ageGroup={ageGroup} onAgeSelect={setAgeGroup} />

          <FollowUpCards t={t} data={data} className={ph("followup")} />

          <div className={`dash-card rounded-[32px] p-5 print:border-[#ddd5ca] print:bg-white ${ph("events")}`}>
            <h3 className="text-lg font-bold text-white mb-4 print:break-after-avoid print:text-[#005f63]">{t("perEventBreakdown")}</h3>
            <EventBreakdownTable
              events={perEvent}
              t={t}
              onOpen={(id) => openEvent(id, "attendance")}
              statusPill={(st) => EVENT_STATUS_PILL[st] ?? EVENT_STATUS_PILL.Past}
            />
          </div>

          {/* On-screen attendee lists: one expandable row per event. Lists
              load on demand. (Hidden on paper -- the printed version below
              is built from the events picked in Print & Export Options.) */}
          <div className="print:hidden dash-card rounded-[32px] p-5 sm:p-6">
            <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-white">{t("rptRecordsScreenTitle")}</h3>
                <p className="mt-0.5 text-xs text-white/40">{t("rptRecordsScreenDesc")}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="inline-flex dash-tile rounded-full p-1">
                  {([["all", "rptAttAll"], ["present", "rptAttPresent"], ["absent", "rptAttAbsent"]] as [AttendeeFilter, string][]).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setAttendeeFilter(k)}
                      className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${attendeeFilter === k ? "bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm" : "text-white/55 hover:text-white"}`}
                    >
                      {t(label)}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setExpandedEvents(expandedEvents.length === allEventIds.length ? [] : allEventIds)}
                  className="dash-tile rounded-full px-4 py-2 text-xs font-semibold text-white/70 transition hover:border-white/30 hover:bg-white/10 hover:text-white"
                >
                  {expandedEvents.length === allEventIds.length ? t("rptCollapseAll") : t("rptExpandAll")}
                </button>
              </div>
            </div>

            <div className="space-y-3">
              {perEvent.map((ev: any) => {
                const id = String(ev.id);
                const open = expandedEvents.includes(id);
                const rows = attendeeCache[cacheKey(id)];
                return (
                  <div key={id} className="overflow-hidden dash-tile rounded-2xl">
                    <button type="button" onClick={() => toggleExpanded(id)} className="flex w-full items-center gap-4 px-5 py-4 max-sm:gap-3 max-sm:px-3.5 max-sm:py-3 text-left transition hover:bg-white/[0.04]">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <p className="truncate font-bold text-white max-sm:text-[14px]">{ev.name}</p>
                          {ev.status && (
                            <span className={`rounded-full px-2.5 py-0.5 text-[11px] max-sm:px-2 max-sm:text-[11px] font-semibold ${EVENT_STATUS_PILL[ev.status] ?? EVENT_STATUS_PILL.Past}`}>{t(`rptStatus${ev.status}`)}</span>
                          )}
                        </div>
                        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs max-sm:mt-1 max-sm:text-[12px] text-white/45 sm:gap-x-4">
                          <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5" />{ev.date}</span>
                          {ev.start_time && (
                            <span className="inline-flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" />{ev.start_time}{ev.end_time ? ` – ${ev.end_time}` : ""}</span>
                          )}
                          {ev.location && (
                            <span className="inline-flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5" />{ev.location}</span>
                          )}
                        </p>
                      </div>
                      <div className="hidden shrink-0 items-center gap-6 text-center sm:flex">
                        <div><p className="text-lg font-black text-white">{ev.eligible}</p><p className="text-[10px] uppercase tracking-wide text-white/40">{t("rptStatRegistered")}</p></div>
                        <div><p className="text-lg font-black text-emerald-300">{ev.attended}</p><p className="text-[10px] uppercase tracking-wide text-white/40">{t("rptStatPresent")}</p></div>
                        <div><p className="text-lg font-black text-red-300">{ev.absent ?? Math.max(0, ev.eligible - ev.attended)}</p><p className="text-[10px] uppercase tracking-wide text-white/40">{t("rptStatAbsent")}</p></div>
                      </div>
                      <ChevronDown className={`h-5 w-5 shrink-0 text-white/50 transition-transform ${open ? "rotate-180" : ""}`} />
                    </button>
                    {open && (
                      <div className="border-t border-white/10 px-5 py-4">
                        {rows === undefined ? <Skeleton className="h-32 rounded-xl" /> : renderAttendeeTable(rows, "screen")}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Printed attendee lists -- only for the events chosen in Print &
              Export Options, and only once their lists have been loaded. */}
          {hasSection("records") && printRecordEvents.length > 0 && (
            <div className={`hidden print:block ${selectedSections.attendance.length > 1 ? "print:break-before-page" : ""}`}>
              <h3 className="text-lg font-black uppercase tracking-wide text-[#005f63] print:break-after-avoid">{t("rptRecordsScreenTitle")}</h3>
              <p className="mt-0.5 text-[10px] text-[#667777]">{attendeeFilterLabel} · {printRecordEvents.length} {t("rptEventsWord")}</p>
              {printRecordEvents.map((ev: any) => {
                const rows = attendeeCache[cacheKey(String(ev.id))] ?? [];
                return (
                  <div key={ev.id} className="mt-5">
                    <div className="mb-1.5 flex items-end justify-between gap-4 border-b-2 border-[#4FBEB0] pb-1.5 print:break-after-avoid">
                      <div className="min-w-0">
                        <p className="text-sm font-black text-black">{ev.name}</p>
                        <p className="text-[10px] text-[#222]">
                          {ev.date}{ev.start_time ? ` · ${ev.start_time}${ev.end_time ? ` – ${ev.end_time}` : ""}` : ""}{ev.location ? ` · ${ev.location}` : ""}
                        </p>
                      </div>
                      <p className="shrink-0 text-[10px] font-semibold text-[#111]">
                        {t(`rptStatus${ev.status ?? "Past"}`)} · {ev.eligible} {t("rptStatRegistered")} · {ev.attended} {t("rptStatPresent")} · {ev.absent ?? Math.max(0, ev.eligible - ev.attended)} {t("rptStatAbsent")}
                      </p>
                    </div>
                    {renderAttendeeTable(rows, "print")}
                  </div>
                );
              })}
            </div>
          )}
          </div>
        </>
      ) : reportType === "membership" ? (
        <>
          <div className={`kpi-strip report-stagger grid gap-4 grid-cols-1 sm:grid-cols-2 print:grid-cols-2 print:gap-3 ${ph("summary")}`}>
            <div className="print:break-inside-avoid rounded-[30px] print:rounded-2xl print:p-3.5 dash-card !shadow-[0_14px_34px_rgba(15,23,42,0.18)] print:!shadow-none p-5 text-white">
              <Award className="h-5 w-5 text-[#2E8E82]" />
              <h2 className={`mt-2 font-black whitespace-nowrap ${statSize(membershipSummary.total_memberships)}`}><AnimatedNumber value={membershipSummary.total_memberships} delay={0} /></h2>
              <p className="mt-1 text-xs font-semibold uppercase tracking-wide">{t("totalMembershipsLabel")}</p>
            </div>
            <div className="print:break-inside-avoid rounded-[30px] print:rounded-2xl print:p-3.5 dash-card !shadow-[0_14px_34px_rgba(15,23,42,0.18)] print:!shadow-none p-5 text-white">
              <Users className="h-5 w-5 text-[#2E8E82]" />
              <h2 className={`mt-2 font-black whitespace-nowrap ${statSize(membershipSummary.total_assignments)}`}><AnimatedNumber value={membershipSummary.total_assignments} delay={70} /></h2>
              <p className="mt-1 text-xs font-semibold uppercase tracking-wide">{t("totalEnrolledResidentsLabel")}</p>
            </div>
          </div>

          <MembershipCharts t={t} data={data} className={ph("summary")} />

          <div className={`dash-card rounded-[32px] p-5 print:border-[#ddd5ca] print:bg-white ${ph("memberships")}`}>
            <h3 className="text-lg font-bold text-white mb-3 print:break-after-avoid print:text-[#005f63]">{t("enrollmentByMembershipLabel")}</h3>
            <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
              {perMembership.map((m: any) => (
                <div key={m.id} className="print:break-inside-avoid dash-tile rounded-2xl p-4 print:border-gray-100 print:bg-gray-50">
                  <p className="font-bold text-white text-sm truncate print:text-[#005f63]">{m.name}</p>
                  <p className="mt-1 text-2xl font-black text-white print:text-gray-800">{m.member_count}</p>
                  <p className="text-[11px] text-white/40 print:text-gray-500">{t("membersLabel")}</p>
                  {m.attendance_rate !== null && m.attendance_rate !== undefined && (
                    <p className="mt-1 text-[11px] text-white/55 print:text-gray-600">{t("rpMemTurnout").replace("{rate}", String(m.attendance_rate)).replace("{n}", String(m.events_held ?? 0))}</p>
                  )}
                  {(m.eligible_age_bracket || m.eligible_civil_status || m.eligible_gender) && (
                    <p className="mt-2 text-[11px] text-[#7DD8CB] bg-[#4FBEB0]/15 border border-[#4FBEB0]/30 rounded-full px-2.5 py-1 inline-block print:text-teal-700 print:bg-teal-50 print:border-teal-200">
                      {t("requiresLabelShort")} {[m.eligible_age_bracket, m.eligible_civil_status, m.eligible_gender].filter(Boolean).join(" • ")}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      ) : reportType === "budget" ? (
        <>
          <div className={`space-y-4 print:space-y-3 ${ph("summary")}`}>
            <div className="kpi-strip report-stagger grid gap-4 grid-cols-2 lg:grid-cols-4 print:grid-cols-4 print:gap-3">
              <div className="print:break-inside-avoid rounded-[30px] print:rounded-2xl print:p-3.5 dash-card !shadow-[0_14px_34px_rgba(15,23,42,0.18)] print:!shadow-none p-5 text-white">
                <Wallet className="h-5 w-5 text-[#2E8E82]" />
                <h2 className={`mt-2 font-black whitespace-nowrap ${statSize(peso(budgetSummary.total_approved_budget))}`}><AnimatedNumber value={budgetSummary.total_approved_budget} format={peso} decimals={2} delay={0} /></h2>
                <p className="mt-1 text-xs font-semibold uppercase tracking-wide">{t("totalApprovedBudgetLabel")}</p>
              <KpiDelta t={tUI} cur={budgetSummary.total_approved_budget} prev={prevSummary?.total_approved_budget} mode="percent" good="neutral" tip={prevTip(peso(prevSummary?.total_approved_budget))} />
              </div>
              <div className="print:break-inside-avoid rounded-[30px] print:rounded-2xl print:p-3.5 dash-card !shadow-[0_14px_34px_rgba(15,23,42,0.18)] print:!shadow-none p-5 text-white">
                <TrendingUp className="h-5 w-5 text-[#2E8E82]" />
                <h2 className={`mt-2 font-black whitespace-nowrap ${statSize(peso(budgetSummary.total_expenses))}`}><AnimatedNumber value={budgetSummary.total_expenses} format={peso} decimals={2} delay={70} /></h2>
                <p className="mt-1 text-xs font-semibold uppercase tracking-wide">{t("totalSpentLabel")}</p>
              <KpiDelta t={tUI} cur={budgetSummary.total_expenses} prev={prevSummary?.total_expenses} mode="percent" good="neutral" tip={prevTip(peso(prevSummary?.total_expenses))} />
              </div>
              <div className="print:break-inside-avoid rounded-[30px] print:rounded-2xl print:p-3.5 dash-card !shadow-[0_14px_34px_rgba(15,23,42,0.18)] print:!shadow-none p-5 text-white">
                <CalendarDays className="h-5 w-5 text-[#2E8E82]" />
                <h2 className={`mt-2 font-black whitespace-nowrap ${statSize(peso(budgetSummary.total_remaining))}`}><AnimatedNumber value={budgetSummary.total_remaining} format={peso} decimals={2} delay={140} /></h2>
                <p className="mt-1 text-xs font-semibold uppercase tracking-wide">{t("remainingBudgetLabel")}</p>
              <KpiDelta t={tUI} cur={budgetSummary.total_remaining} prev={prevSummary?.total_remaining} mode="percent" tip={prevTip(peso(prevSummary?.total_remaining))} />
              </div>
              <div className="print:break-inside-avoid rounded-[30px] print:rounded-2xl print:p-3.5 dash-card !shadow-[0_14px_34px_rgba(15,23,42,0.18)] print:!shadow-none p-5 text-white">
                <Users className="h-5 w-5 text-[#2E8E82]" />
                <h2 className={`mt-2 font-black whitespace-nowrap ${statSize(budgetSummary.cost_per_attendee == null ? "—" : peso(budgetSummary.cost_per_attendee))}`}>
                  {budgetSummary.cost_per_attendee == null ? "—" : <AnimatedNumber value={budgetSummary.cost_per_attendee} format={peso} decimals={2} delay={210} />}
                </h2>
                <p className="mt-1 text-xs font-semibold uppercase tracking-wide">{t("rpKpiCostPerPerson")}</p>
              </div>
            </div>
          </div>

          <div className={ph("summary")}>
            <BudgetCharts t={t} data={data} previous={previous} money={peso} />
          </div>

          <div className={`rounded-[30px] border p-5 ${overBudgetList.length > 0 ? "border-red-500/25 bg-red-500/[0.06] print:border-red-200 print:bg-white" : "border-white/10 bg-white/[0.03] print:border-[#ddd5ca] print:bg-white"} ${ph("overBudget")}`}>
            <div className="mb-4 flex items-start justify-between gap-3 print:break-after-avoid">
              <div className="flex items-start gap-3">
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl print:hidden ${overBudgetList.length > 0 ? "bg-red-500/15 text-red-300" : "bg-[#4FBEB0]/15 text-[#4FBEB0]"}`}>
                  {overBudgetList.length > 0 ? <AlertTriangle className="h-5 w-5" /> : <CheckCircle2 className="h-5 w-5" />}
                </span>
                <div>
                  <h3 className="text-lg font-bold text-white print:text-[#005f63]">{t("rptOverBudgetTitle")}</h3>
                  <p className="mt-0.5 text-xs text-white/45 print:text-gray-500">{t("rptOverBudgetDesc")}</p>
                </div>
              </div>
              {overBudgetList.length > 0 && (
                <span className="shrink-0 rounded-full bg-red-500/20 px-3 py-1 text-xs font-bold text-red-300 print:bg-red-50 print:text-red-600">{overBudgetList.length}</span>
              )}
            </div>
            {overBudgetList.length === 0 ? (
              <p className="rounded-2xl border border-[#4FBEB0]/25 bg-[#4FBEB0]/[0.07] px-4 py-3 text-sm text-[#7DD8CB] print:border-teal-100 print:bg-teal-50 print:text-teal-700">{t("rptNoOverBudget")}</p>
            ) : (
              <div className="space-y-2.5">
                {overBudgetList.map((ev: any) => (
                  <div key={ev.id} className="print:break-inside-avoid rounded-2xl border border-red-500/20 bg-white/[0.04] p-4 print:border-red-100 print:bg-red-50/60">
                    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
                      <div className="min-w-0">
                        <button type="button" onClick={() => openEvent(ev.id, "budget")} title={tUI("rpOpenBudget")} className="block max-w-full truncate text-left font-bold text-white transition hover:text-[#7DD8CB] hover:underline print:text-[#005f63] print:no-underline">{ev.name}</button>
                        <p className="mt-0.5 text-xs text-white/45 print:text-gray-500">{ev.date} · {t(`rptStatus${ev.event_status}`)}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
                        <span className="text-white/60 print:text-gray-600">{t("rptApproved")} <b className="text-white print:text-gray-800">{peso(ev.approved_budget)}</b></span>
                        <span className="text-white/60 print:text-gray-600">{t("rptSpent")} <b className="text-white print:text-gray-800">{peso(ev.total_expenses)}</b></span>
                        <span className="font-bold text-red-400 print:text-red-600">{t("rptOverBy")} {peso(ev.over_by)}</span>
                      </div>
                    </div>
                    <div className="mt-3 flex items-center gap-3">
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/10 print:bg-gray-200"><div className="h-full w-full bg-red-400" /></div>
                      <span className="shrink-0 text-xs font-bold text-red-300 print:text-red-600">{ev.utilization}% {t("rptUsed")}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className={`dash-card rounded-[32px] p-5 print:border-[#ddd5ca] print:bg-white ${ph("perEvent")}`}>
            <h3 className="text-lg font-bold text-white mb-3 print:break-after-avoid print:text-[#005f63]">{t("budgetPerEventLabel")}</h3>
            <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
              {budgetPerEvent.map((ev: any) => {
                const st = BUDGET_STATUS_PILL[ev.budget_status] ?? BUDGET_STATUS_PILL["Within budget"];
                return (
                  <div key={ev.id} className={`print:break-inside-avoid rounded-2xl border p-5 ${ev.is_over_budget ? "border-red-500/25 bg-red-500/10 print:border-red-200 print:bg-red-50" : "border-white/10 bg-white/[0.04] print:border-gray-100 print:bg-gray-50"}`}>
                    <div className="flex items-start justify-between gap-2">
                      <button type="button" onClick={() => openEvent(ev.id, "budget")} title={tUI("rpOpenBudget")} className="min-w-0 truncate text-left font-bold text-white text-base transition hover:text-[#7DD8CB] hover:underline print:text-[#005f63] print:no-underline">{ev.name}</button>
                      <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${st.cls}`}>{t(st.key)}</span>
                    </div>
                    <p className="text-[13px] text-white/40 mt-1 print:text-gray-500">{ev.date} · {t(`rptStatus${ev.event_status}`)}</p>
                    <p className="text-xs text-white/50 mt-3 print:text-gray-600">{t("budgetColon")} {peso(ev.approved_budget)}</p>
                    <p className="text-xs text-white/50 mt-0.5 print:text-gray-600">{t("spentColon")} {peso(ev.total_expenses)} · {ev.expense_count} {ev.expense_count === 1 ? t("rptEntryWord") : t("rptEntriesWord")}</p>
                    {ev.cost_per_attendee != null && <p className="text-xs text-white/50 mt-0.5 print:text-gray-600">{t("rpCostPerPersonShort")}: {peso(ev.cost_per_attendee)}</p>}
                    <div className="mt-3 flex items-center gap-3">
                      <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-white/10 print:bg-gray-200">
                        <div className={`h-full ${ev.is_over_budget ? "bg-red-400" : ev.budget_status === "Near limit" ? "bg-amber-400" : "bg-[#4FBEB0]"}`} style={{ width: `${Math.min(100, ev.utilization)}%` }} />
                      </div>
                      <span className="shrink-0 text-sm font-bold text-white/80 print:text-gray-700">{ev.utilization}%</span>
                    </div>
                    <p className={`text-xs font-semibold mt-2 ${ev.is_over_budget ? "text-red-400 print:text-red-600" : "text-[#7DD8CB] print:text-teal-700"}`}>
                      {ev.is_over_budget ? t("overBudgetByLabel") : t("remainingLabel")} {peso(Math.abs(ev.remaining))}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Itemized expenses -- one expandable row per event on screen;
              printed as full tables (below) when selected. */}
          {budgetEventsAll.length > 0 && (
            <div className="print:hidden dash-card rounded-[32px] p-5 sm:p-6">
              <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h3 className="text-lg font-bold text-white">{t("rptExpensesTitle")}</h3>
                  <p className="mt-0.5 text-xs text-white/40">{t("rptExpensesDesc")}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const ids = budgetEventsAll.map((ev: any) => String(ev.id));
                    setExpandedEvents(expandedEvents.length === ids.length ? [] : ids);
                  }}
                  className="dash-tile rounded-full px-4 py-2 text-xs font-semibold text-white/70 transition hover:border-white/30 hover:bg-white/10 hover:text-white"
                >
                  {expandedEvents.length === budgetEventsAll.length ? t("rptCollapseAll") : t("rptExpandAll")}
                </button>
              </div>
              <div className="space-y-3">
                {budgetEventsAll.map((ev: any) => {
                  const id = String(ev.id);
                  const open = expandedEvents.includes(id);
                  const hasBudget = ev.approved_budget !== undefined;
                  return (
                    <div key={id} className={`overflow-hidden rounded-2xl border ${ev.is_over_budget ? "border-red-500/25 bg-red-500/[0.06]" : "border-white/10 bg-white/[0.04]"}`}>
                      <button type="button" onClick={() => toggleExpanded(id)} className="flex w-full items-center gap-4 px-5 py-4 max-sm:gap-3 max-sm:px-3.5 max-sm:py-3 text-left transition hover:bg-white/[0.04]">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <p className="truncate font-bold text-white max-sm:text-[14px]">{ev.name}</p>
                            {hasBudget ? (
                              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${(BUDGET_STATUS_PILL[ev.budget_status] ?? BUDGET_STATUS_PILL["Within budget"]).cls}`}>{t((BUDGET_STATUS_PILL[ev.budget_status] ?? BUDGET_STATUS_PILL["Within budget"]).key)}</span>
                            ) : (
                              <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-white/55">{t("rptNoBudgetSet")}</span>
                            )}
                          </div>
                          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs max-sm:mt-1 max-sm:text-[12px] text-white/45 sm:gap-x-4">
                            <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5" />{ev.date}</span>
                            <span>{t(`rptStatus${ev.event_status}`)}</span>
                            <span>{ev.expense_count} {ev.expense_count === 1 ? t("rptEntryWord") : t("rptEntriesWord")}</span>
                          </p>
                        </div>
                        <div className="hidden shrink-0 items-center gap-6 text-center sm:flex">
                          {hasBudget && (
                            <div><p className="text-base font-black text-white">{peso(ev.approved_budget)}</p><p className="text-[10px] uppercase tracking-wide text-white/40">{t("rptApproved")}</p></div>
                          )}
                          <div><p className="text-base font-black text-gold-300">{peso(ev.total_expenses)}</p><p className="text-[10px] uppercase tracking-wide text-white/40">{t("rptSpent")}</p></div>
                          {hasBudget && (
                            <div>
                              <p className={`text-base font-black ${ev.is_over_budget ? "text-red-400" : "text-[#7DD8CB]"}`}>{peso(Math.abs(ev.remaining))}</p>
                              <p className="text-[10px] uppercase tracking-wide text-white/40">{ev.is_over_budget ? t("rptOverBy") : t("remainingLabel")}</p>
                            </div>
                          )}
                        </div>
                        <ChevronDown className={`h-5 w-5 shrink-0 text-white/50 transition-transform ${open ? "rotate-180" : ""}`} />
                      </button>
                      {open && <div className="border-t border-white/10 px-5 py-4">{renderExpenseTable(ev.expenses ?? [], ev.total_expenses, "screen")}</div>}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {hasSection("expenses") && printExpenseEvents.length > 0 && (
            <div className={`hidden print:block ${selectedSections.budget.length > 1 ? "print:break-before-page" : ""}`}>
              <h3 className="text-lg font-black uppercase tracking-wide text-[#005f63] print:break-after-avoid">{t("rptExpensesTitle")}</h3>
              {printExpenseEvents.map((ev: any) => (
                <div key={ev.id} className="mt-5">
                  <div className="mb-1.5 flex items-end justify-between gap-4 border-b-2 border-[#4FBEB0] pb-1.5 print:break-after-avoid">
                    <div className="min-w-0">
                      <p className="text-sm font-black text-[#005f63]">{ev.name}</p>
                      <p className="text-[10px] text-[#667777]">{ev.date} · {t(`rptStatus${ev.event_status}`)}</p>
                    </div>
                    <p className={`shrink-0 text-[10px] font-semibold ${ev.is_over_budget ? "text-red-600" : "text-[#005f63]"}`}>
                      {ev.approved_budget !== undefined
                        ? `${t("rptApproved")} ${peso(ev.approved_budget)} · ${t("rptSpent")} ${peso(ev.total_expenses)} · ${ev.is_over_budget ? `${t("rptOverBy")} ${peso(ev.over_by)}` : `${t("remainingLabel")} ${peso(ev.remaining)}`}`
                        : `${t("rptNoBudgetSet")} · ${t("rptSpent")} ${peso(ev.total_expenses)}`}
                    </p>
                  </div>
                  {renderExpenseTable(ev.expenses ?? [], ev.total_expenses, "print")}
                </div>
              ))}
            </div>
          )}

          {topExpenses.length > 0 && (
            <div className={`dash-card rounded-[32px] p-5 print:border-[#ddd5ca] print:bg-white ${ph("topExpenses")}`}>
              <h3 className="text-lg font-bold text-white mb-3 print:break-after-avoid print:text-[#005f63]">{t("topExpensesLabel")}</h3>
              <div className="space-y-2">
                {topExpenses.map((ex: any, i: number) => (
                  <div key={i} className="print:break-inside-avoid flex items-center justify-between rounded-xl bg-white/[0.04] border border-white/10 px-4 py-2.5 text-sm print:bg-gray-50 print:border-gray-100">
                    <div>
                      <p className="font-semibold text-white print:text-gray-800">{ex.item}</p>
                      <p className="text-xs text-white/40 print:text-gray-500">{ex.event_name}</p>
                    </div>
                    <span className="font-bold text-gold-300 print:text-[#005f63]">{peso(ex.amount)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {unbudgeted.length > 0 && (
            <div className={`dash-card rounded-[32px] p-5 print:border-[#ddd5ca] print:bg-white ${ph("noBudget")}`}>
              <h3 className="text-lg font-bold text-white print:break-after-avoid print:text-[#005f63]">{t("rptNoBudgetTitle")}</h3>
              <p className="mt-0.5 mb-3 text-xs text-white/45 print:text-gray-500">{t("rptNoBudgetDesc")}</p>
              <div className="space-y-2">
                {unbudgeted.map((ev: any) => (
                  <div key={ev.id} className="print:break-inside-avoid flex items-center justify-between gap-4 rounded-xl bg-white/[0.04] border border-white/10 px-4 py-2.5 text-sm print:bg-gray-50 print:border-gray-100">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-white print:text-gray-800">{ev.name}</p>
                      <p className="text-xs text-white/40 print:text-gray-500">{ev.date} · {t(`rptStatus${ev.event_status}`)} · {ev.expense_count} {ev.expense_count === 1 ? t("rptEntryWord") : t("rptEntriesWord")}</p>
                    </div>
                    <span className="shrink-0 font-bold text-gold-300 print:text-[#005f63]">{peso(ev.total_expenses)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <div className={`kpi-strip report-stagger grid gap-4 grid-cols-2 lg:grid-cols-4 print:grid-cols-4 print:gap-3 ${ph("summary")}`}>
            <div className="print:break-inside-avoid rounded-[30px] print:rounded-2xl print:p-3.5 dash-card !shadow-[0_14px_34px_rgba(15,23,42,0.18)] print:!shadow-none p-5 text-white">
              <Package className="h-5 w-5 text-[#2E8E82]" />
              <h2 className={`mt-2 font-black whitespace-nowrap ${statSize(inventorySummary.total_items)}`}><AnimatedNumber value={inventorySummary.total_items} delay={0} /></h2>
              <p className="mt-1 text-xs font-semibold uppercase tracking-wide">{t("totalInventoryItemsLabel")}</p>
            </div>
            <div className="print:break-inside-avoid rounded-[30px] print:rounded-2xl print:p-3.5 dash-card !shadow-[0_14px_34px_rgba(15,23,42,0.18)] print:!shadow-none p-5 text-white">
              <TrendingUp className="h-5 w-5 text-[#2E8E82]" />
              <h2 className={`mt-2 font-black whitespace-nowrap ${statSize(inventorySummary.total_quantity)}`}><AnimatedNumber value={inventorySummary.total_quantity} delay={70} /></h2>
              <p className="mt-1 text-xs font-semibold uppercase tracking-wide">{t("totalQuantityLabel")}</p>
            </div>
            <div className="print:break-inside-avoid rounded-[30px] print:rounded-2xl print:p-3.5 dash-card !shadow-[0_14px_34px_rgba(15,23,42,0.18)] print:!shadow-none p-5 text-white">
              <CheckCircle2 className="h-5 w-5 text-[#2E8E82]" />
              <h2 className={`mt-2 font-black whitespace-nowrap ${statSize(inventorySummary.usable_units ?? 0)}`}><AnimatedNumber value={inventorySummary.usable_units ?? 0} delay={140} /></h2>
              <p className="mt-1 text-xs font-semibold uppercase tracking-wide">{t("rpKpiUsable")}</p>
              <p className="mt-1 text-[11px] text-white/50 print:text-gray-500">{t("rpUsableNote").replace("{p}", String(inventorySummary.usable_percentage ?? 0))}</p>
            </div>
            <div className="print:break-inside-avoid rounded-[30px] print:rounded-2xl print:p-3.5 dash-card !shadow-[0_14px_34px_rgba(15,23,42,0.18)] print:!shadow-none p-5 text-white">
              <AlertTriangle className="h-5 w-5 text-[#2E8E82]" />
              <h2 className={`mt-2 font-black whitespace-nowrap ${statSize(inventorySummary.lost_units ?? 0)}`}><AnimatedNumber value={inventorySummary.lost_units ?? 0} delay={210} /></h2>
              <p className="mt-1 text-xs font-semibold uppercase tracking-wide">{t("lostUnitsLabel")}</p>
              {Number(inventorySummary.damaged_units ?? 0) > 0 && (
                <p className="mt-1 text-[11px] text-white/50 print:text-gray-500">{t("damagedWaitingBadge").replace("{n}", String(inventorySummary.damaged_units))}</p>
              )}
            </div>
          </div>

          <InventoryCharts t={t} data={data} conditionLabel={conditionLabel} className={ph("condition")} />

          <div className={`dash-card rounded-[32px] p-5 print:border-[#ddd5ca] print:bg-white ${ph("items")}`}>
            <h3 className="text-lg font-bold text-white mb-3 print:break-after-avoid print:text-[#005f63]">{t("inventoryItemsLabel")}</h3>
            <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
              {inventoryItems.map((item: any) => (
                <div key={item.id} className="print:break-inside-avoid dash-tile rounded-2xl p-5 print:border-gray-100 print:bg-gray-50">
                  <p className="font-bold text-white text-base truncate print:text-[#005f63]">{item.name}</p>
                  <p className="text-[13px] text-white/40 mt-1 print:text-gray-500">{item.storage_location || "—"}</p>
                  <div className="mt-3 flex items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(item.condition_units ?? [{ condition: item.condition, units: 0 }]).map((cu: any) => (
                        <span key={cu.condition} className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${conditionColor[cu.condition] ?? "bg-white/10 text-white/60 print:bg-gray-100 print:text-gray-600"}`}>
                          {conditionLabel(cu.condition)} ×{cu.units}
                        </span>
                      ))}
                      {Number(item.lost_quantity) > 0 && (
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${conditionColor.Lost}`}>
                          {conditionLabel("Lost")} ×{item.lost_quantity}
                        </span>
                      )}
                      {Number(item.damaged_quantity) > 0 && (
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${conditionColor.Damaged}`}>
                          {conditionLabel("Damaged")} ×{item.damaged_quantity}
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 text-base font-bold text-white print:text-gray-800">×{item.quantity}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {/* Certification footer -- print only. Standard "prepared by / noted
          by" signature lines so the printed report can double as a signed
          barangay hall record, plus a system attribution/print-date line. */}
      <div className="hidden print:block print:mt-10 pt-4 border-t border-[#ddd5ca] [break-inside:avoid]">
        {/* items-stretch + a fixed-height, bottom-aligned name box: a long name that wraps to two lines grows
            upward, so both signature lines (and their titles) always sit on the same level. */}
        <div className="mt-6 grid grid-cols-2 gap-10 px-2">
          <div className="flex flex-col">
            <p className="text-[12px] font-bold text-[#1a1a1a]">{t("rbPreparedBy")}</p>
            <div className="mx-2 mt-4 flex min-h-[3.25rem] items-end justify-center pb-0.5 text-center text-[13px] font-black uppercase leading-snug tracking-wide text-black [text-wrap:balance]">{officials.secretary?.name ?? ""}</div>
            <div className="mx-2 border-t border-[#667777] pt-1 text-center text-[12px] font-normal text-[#1a1a1a]">{t("rbBrgySecretary")}</div>
          </div>
          <div className="flex flex-col">
            <p className="text-[12px] font-bold text-[#1a1a1a]">{t("rbNoted")}</p>
            <div className="mx-2 mt-4 flex min-h-[3.25rem] items-end justify-center pb-0.5 text-center text-[13px] font-black uppercase leading-snug tracking-wide text-black [text-wrap:balance]">{officials.captain?.name ?? ""}</div>
            <div className="mx-2 border-t border-[#667777] pt-1 text-center text-[12px] font-normal text-[#1a1a1a]">{t("printBarangayCaptainLabel")}</div>
          </div>
        </div>
        <p className="mt-6 text-center text-[9px] text-[#999]">{t("printFooterAttributionLabel")} · {printedOn}, {printedAtTime}</p>
      </div>
        </div>
      </div>

      {/* Error alert -- the shared StatusModal, same convention as every
          other page's success/warning/error popups. Uses tUI, not the
          print-forced t, since this is on-screen UI chrome. */}
      <StatusModal open={!!error} type="error" title={tUI("errorTitle")} message={error || ""} okLabel={tUI("okLabel")} onClose={() => setError(null)} />

      {/* Phones: full-screen filters, the same sheet the Notifications page uses. */}
      {view === "report" && (
        <MailSearchSheet
          open={filtersOpen}
          onClose={() => setFiltersOpen(false)}
          value={reportSearch}
          onChange={setReportSearch}
          placeholder={t("search")}
          chips={reportChips}
          recentKey="staff-reports"
          extra={(
            <div className="flex flex-col gap-4 pt-1">
              {usesDates && (
                <div className="flex items-center gap-3">
                  <span className="w-[5.5rem] shrink-0 text-[13px] font-semibold text-white/60">{tUI("fltDateChip")}</span>
                  <div className="min-w-0 flex-1 [&>*]:w-full [&_button]:w-full [&_button]:justify-between">
                    <DateRangePicker
                      from={dateFrom}
                      to={dateTo}
                      onChange={(f, to) => { setDateFrom(f); setDateTo(to); }}
                      fromLabel={tUI("fromLabel")}
                      toLabel={tUI("toLabel")}
                      allDatesLabel={tUI("allDatesLabel")}
                      todayLabel={tUI("todayLabel")}
                      thisWeekLabel={tUI("dateRangeThisWeek")}
                      thisMonthLabel={tUI("thisMonthLabel")}
                      thisYearLabel={tUI("thisYearLabel")}
                      clearLabel={tUI("clearLabel")}
                      applyLabel={tUI("applyLabel")}
                      dark
                    />
                  </div>
                </div>
              )}
              <div className="flex flex-col gap-y-1.5 text-sm text-white/60">
                <span className="font-semibold text-white/70">{loading ? "" : tUI("fltResults").replace("{n}", String(rowCount))}</span>
                {previous && !loading && <span className="flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5 shrink-0" />{tUI("rpComparedWith").replace("{range}", prevRangeLabel)}</span>}
                {searchNoMatch && <span>{t("dashNoMatches")}</span>}
              </div>
              {(reportChips.some((c) => c.value !== c.defaultValue) || reportSearch.trim() !== "") && (
                <button type="button" onClick={() => { reportChips.forEach((c) => c.onChange(c.defaultValue)); setReportSearch(""); }} className="self-start text-sm font-semibold text-[#2E8E82]">{t("mailClearFilters")}</button>
              )}
            </div>
          )}
          footer={(
            <button type="button" onClick={() => setFiltersOpen(false)} className="flex h-12 w-full items-center justify-center rounded-full bg-[#2E8E82] text-base font-semibold !text-white active:brightness-95">
              {loading ? t("search") : tUI("fltResults").replace("{n}", String(rowCount))}
            </button>
          )}
        />
      )}

      {/* Generate Report -- slides in from the right: pick the format
          (Print, PDF, Word, CSV), choose what to include (and, for the
          attendance report, which events get a full attendee list), and see
          the first page before generating. */}
      {drawerOpen && (
        <ReportGenerateDrawer
          key={drawerFormat}
          initialFormat={drawerFormat}
          reportLabel={tUI(REPORT_TYPES.find((r) => r.key === reportType)!.labelKey)}
          scopeText={printFilterSummary}
          sections={SECTION_DEFS[reportType]}
          selected={selectedSections[reportType]}
          onSelectedChange={setSectionsForType}
          recordEvents={recordEventOptions}
          recordIds={effectiveRecordIds}
          onRecordIdsChange={setRecordEventIds}
          attendeeFilter={attendeeFilter}
          onAttendeeFilterChange={setAttendeeFilter}
          previewParams={previewParams}
          busy={preparing || downloading || loading}
          onClose={() => setDrawerOpen(false)}
          onGenerate={handleGenerate}
          t={tUI}
        />
      )}

      <ConfirmDialog
        open={confirmDownload !== null}
        icon={<Download className="h-9 w-9" />}
        title={tUI("confirmDownloadReportTitle")}
        body={confirmDownload === "word" ? tUI("confirmDownloadReportBodyWord") : confirmDownload === "csv" ? tUI("confirmDownloadReportBodyCsv") : tUI("confirmDownloadReportBodyPdf")}
        cancelLabel={tUI("cancelLabel")}
        confirmLabel={tUI("downloadLabel")}
        z={9999}
        onCancel={() => setConfirmDownload(null)}
        onConfirm={() => {
          const format = confirmDownload;
          setConfirmDownload(null);
          if (format) handleDownload(format);
        }}
      />

      {/* "Downloaded successfully" -- confirms the file actually reached the
          browser, same confirm-before/success-after convention as Budget's
          Add/Update/Delete Expense flow (ConfirmDialog, then this success
          StatusModal), instead of the download button going quiet after
          it's clicked. */}
      <StatusModal
        open={downloadSuccessFormat !== null}
        type="success"
        title={tUI("downloadSuccessTitle")}
        message={downloadSuccessFormat === "word" ? tUI("downloadSuccessWordMessage") : downloadSuccessFormat === "csv" ? tUI("downloadSuccessCsvMessage") : tUI("downloadSuccessPdfMessage")}
        okLabel={tUI("okLabel")}
        onClose={() => setDownloadSuccessFormat(null)}
      />
    </>
  );
}
