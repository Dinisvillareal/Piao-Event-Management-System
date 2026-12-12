import PhotoViewer from "../../../components/ui/PhotoViewer";
import Portal from "../../../components/ui/Portal";
import { scrollListIntoView } from "../../../lib/scrollToList";
import useFilterSwitching from "../../../hooks/useFilterSwitching";
import { makeEventTiming, STATUS_META } from "../../../lib/eventTiming";
import FormSelect from "../../../components/ui/FormSelect";
import React, { useEffect, useMemo, useState, useRef } from "react";
import { createPortal } from "react-dom";
import FeedbackComment from "../../../components/ui/FeedbackComment";
import type { ResponseFields } from "../../../components/ui/FeedbackComment";
import {
  Filter, X, LogIn, LogOut, ChevronLeft, Archive, CalendarX, History,
  Package, Trash2, Star, Plus, Pencil, Calendar, MapPin, Clock, Search, ChevronDown,
  Megaphone, ClipboardList, Users, Wallet, AlertTriangle, ArrowLeft, Save, Download, Printer, CheckCircle2, ChevronRight, Eye, LayoutList, CalendarCheck, CalendarRange, MessageSquareWarning, Lock, PackageX, LayoutGrid, List as ListIcon } from "lucide-react";
import SearchableSelect from "../../../components/ui/SearchableSelect";
import FormDrawer from "../../../components/ui/FormDrawer";
import ActivityLog, { type ActivityEntry } from "../../../components/ui/ActivityLog";
import PhotoGallery, { PhotoItem } from "../../../components/ui/PhotoGallery";
import FilterDropdown from "../../../components/ui/FilterDropdown";
import FilterBar, { type ExtraChip } from "../../../components/ui/FilterBar";
import QuickTabs from "../../../components/ui/QuickTabs";
import SpeedDial from "../../../components/ui/SpeedDial";
import { MailBottomNav, MailSearchSheet, type MailChip } from "../../../components/ui/MailUI";
import PhonePageSearch from "../../../components/ui/PhonePageSearch";
import { OPEN_PAGE_SEARCH_EVENT, HEADER_BACK_EVENT } from "../../../components/layout/PhoneChrome";
import KpiCard from "../../../components/ui/KpiCard";
import DatePicker from "../../../components/ui/DatePicker";
import TimePicker from "../../../components/ui/TimePicker";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import ArchiveReasonDialog from "../../../components/ui/ArchiveReasonDialog";
import StatusModal from "../../../components/ui/StatusModal";
import AnnouncementPreviewModal, { type AnnouncementPreviewData } from "../../../components/ui/AnnouncementPreviewModal";
import NumberStepper from "../../../components/ui/NumberStepper";
import EventBudgetWorkspace from "../../../components/budget/EventBudgetWorkspace";
import Skeleton, { EventCardsSkeleton } from "../../../components/ui/Skeleton";
import { usePageOpenSkeleton } from "../../../components/ui/StatCardSkeleton";
import SlideOutGhost from "../../../components/ui/SlideOutGhost";
import ReportGenerateDrawer, { type ReportFormat } from "./reports/ReportGenerateDrawer";
import type { SectionDef, AttendeeFilter } from "./ReportOptionsModal";
import api, { apiErrorMessage } from "../../../lib/api";
import { useLanguage } from "../../../i18n/LanguageContext";

import { tc } from "../../../lib/contentTranslations";
import { useCappedLoading } from "../../../hooks/useCappedLoading";
// What can go on one event's printout / PDF / Word file. Keys must match the
// backend's allowed attendance sections (ReportController::buildExportPayload).
const EVENT_REPORT_SECTIONS: SectionDef[] = [
  { key: "summary", labelKey: "rptSecSummary", descKey: "rptSecSummaryAtt" },
  { key: "age", labelKey: "rptSecAge", descKey: "rptSecAgeDesc" },
  { key: "events", labelKey: "rptSecEvents", descKey: "rptSecEventsDesc" },
  { key: "records", labelKey: "rptSecRecords", descKey: "rptSecRecordsDesc" },
  { key: "message", labelKey: "rptSecMessage", descKey: "rptSecMessageDesc", group: "other" },
];

interface MyEvent {
  id: number | string;
  title: string;
  date: string;
  event_start?: string;
  event_end?: string;
  call_time_start?: string;
  call_time_end?: string;
  startDate?: string;
  endDate?: string;
  startTime: string;
  endTime: string;
  callStartTime?: string;
  callEndTime?: string;
  location: string;
  description: string;
  notificationMessage?: string;
  membershipIds?: (string | number)[];
  membershipNames?: string[];
  approvedBudget?: number | string | null;
  // How many different inventory items this event took (still out or already returned) -- known as soon as the events load.
  inventoryCount?: number;
  // Feedback + non-attendance reasons received for this event.
  feedbackCount?: number;
  // How many attendance rows the event has -- known as soon as the events load.
  attendanceCount?: number;
  borrowedItems?: { inventoryItemId: string; name: string; quantity: number; units: Record<string, number>; photos?: BorrowPhoto[] }[];
}

interface BorrowableInventoryItem {
  id: number | string;
  name: string;
  quantity: number;
  condition: string;
  // In-stock units per condition (they add up to `quantity`).
  new_quantity?: number;
  good_quantity?: number;
  fair_quantity?: number;
  poor_quantity?: number;
  storage_location?: string | null;
}

// One borrowed item in the Create/Edit Event form. `units` is how many of each
// condition staff picked (kept as strings, like the other form fields);
// `quantity` is always their sum.
// A photo of a borrowed item as it leaves. `path` is where the server saved it; it stays empty while the file is still uploading.
type BorrowPhoto = PhotoItem & { path: string };
type BorrowRow = { inventoryItemId: string; quantity: string; units: Record<string, string>; photos: BorrowPhoto[] };

let borrowPhotoUid = 0;

const BORROW_CONDITIONS = [
  { key: "new_quantity", label: "conditionNew", chip: "bg-[#4FBEB0]/20 text-[#7DD8CB]" },
  { key: "good_quantity", label: "conditionGood", chip: "bg-[#4FBEB0]/10 text-[#7DD8CB]" },
  { key: "fair_quantity", label: "conditionFair", chip: "bg-gold-400/15 text-gold-300" },
  { key: "poor_quantity", label: "conditionPoor", chip: "bg-[#8A3D2C]/25 text-[#E2A088]" },
] as const;

interface EventsViewProps {
  allEvents: MyEvent[];
  onDeleteEvent: (
    id: number | string,
    reason: string
  ) => Promise<number | { itemsStillOut?: number; announcementPreview?: AnnouncementPreviewData | null } | void>;
  onCreateEvent?: (event: MyEvent) => void;
  highlightText: (text: string, query: string) => React.ReactNode;
  residents?: any[];
  memberships?: any[];
  attendanceRecords?: any[];
  loading?: boolean;
  // Asks the page to open one event on a given tab (used by the bell notifications).
  openRequest?: { eventId: number; tab: string; sub?: string; nonce: number } | null;
  onOpenRequestHandled?: () => void;
}

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Week card: a dark teal header band with a little timeline, then the week's dates as big date blocks. Click a day to filter the list to it, click again to clear. */
function WeekStrip({ days, selected, onSelect, locale }: { days: Record<string, number>; selected: string; onSelect: (key: string) => void; locale: string }) {
  const { t } = useLanguage();
  const startOfWeek = (d: Date) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  const [start, setStart] = useState(() => startOfWeek(selected ? new Date(`${selected}T00:00:00`) : new Date()));
  const todayKey = dayKey(new Date());
  const week = Array.from({ length: 7 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const end = week[6];
  const sameMonth = start.getMonth() === end.getMonth();
  const label = sameMonth
    ? `${start.toLocaleDateString(locale, { month: "long" })} ${start.getFullYear()}`
    : `${start.toLocaleDateString(locale, { month: "short" })} – ${end.toLocaleDateString(locale, { month: "short", year: "numeric" })}`;
  const shift = (n: number) => setStart(new Date(start.getFullYear(), start.getMonth(), start.getDate() + n * 7));
  const glass = "flex h-10 items-center justify-center rounded-full bg-white/15 text-white ring-1 ring-white/25 transition hover:bg-white/25";

  return (
    <div className="dash-card flex flex-col overflow-hidden rounded-[32px]">
      <div className="relative bg-gradient-to-r from-[#5BBBA6] via-[#2A8A93] to-[#146088] px-5 py-4 text-white sm:px-6">
        <div className="pointer-events-none absolute -left-6 top-0 h-28 w-40 rounded-full bg-white/20 blur-3xl" />
        <div className="pointer-events-none absolute left-1/2 top-0 h-28 w-48 -translate-x-1/2 rounded-full bg-white/15 blur-3xl" />
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/30"><Calendar className="h-5 w-5 text-white" /></span>
            <h2 className="truncate font-display text-xl font-extrabold capitalize tracking-tight text-white sm:text-2xl">{label}</h2>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setStart(startOfWeek(new Date()))} className={`${glass} px-4 text-xs font-bold`}>{t("todayLabel")}</button>
            <button type="button" onClick={() => shift(-1)} aria-label={t("prevWeekAria")} className={`${glass} w-10`}><ChevronLeft className="h-4 w-4" /></button>
            <button type="button" onClick={() => shift(1)} aria-label={t("nextWeekAria")} className={`${glass} w-10`}><ChevronRight className="h-4 w-4" /></button>
          </div>
        </div>
        <div className="relative mt-4 flex items-center">
          <span className="h-2.5 w-2.5 rounded-full bg-white" />
          <span className="h-px flex-1 bg-white/40" />
          <span className="h-2.5 w-2.5 rounded-full bg-white/70" />
          <span className="h-px flex-1 bg-white/40" />
          <span className="h-2.5 w-2.5 rounded-full bg-white" />
        </div>
      </div>

      <div className="grid flex-1 grid-cols-2 content-center gap-y-3 px-3 py-5 sm:grid-cols-4 sm:px-4">
        {week.map((d, i) => {
          const key = dayKey(d);
          const count = days[key] ?? 0;
          const isSel = selected === key;
          const isToday = key === todayKey;
          return (
            <div key={key} className={`px-1.5 ${i % 4 !== 0 ? "sm:border-l sm:border-white/15" : ""}`}>
              <button
                type="button"
                onClick={() => onSelect(isSel ? "" : key)}
                className={`flex w-full flex-col items-center rounded-2xl px-2 py-3 text-center transition active:scale-[0.98] ${
                  isSel
                    ? "bg-gradient-to-br from-[#5BBBA6] via-[#2A8A93] to-[#146088] text-white shadow-md"
                    : isToday
                      ? "bg-[#2A8A93]/[0.08] text-white shadow-[0_10px_24px_-10px_rgba(20,96,136,0.5)] ring-1 ring-[#2A8A93]/30"
                      : "text-white hover:bg-[#2A8A93]/[0.07]"
                }`}
              >
                <span className="flex items-center justify-center gap-1.5">
                  <span className="font-display text-4xl font-extrabold leading-none tracking-tight sm:text-5xl">{d.getDate()}</span>
                  <span className="flex flex-col items-start text-left leading-none">
                    <span className="text-sm font-extrabold uppercase sm:text-base">{d.toLocaleDateString(locale, { month: "short" })}</span>
                    <span className={`mt-0.5 text-xs font-bold uppercase ${isSel ? "text-white/75" : "text-white/55"}`}>{d.toLocaleDateString(locale, { weekday: "short" })}</span>
                  </span>
                </span>
                <span className={`mt-2 text-xs font-medium ${isSel ? "text-white/80" : count ? "text-[#2E8E82]" : "text-white/40"}`}>
                  {count ? `${count} event${count === 1 ? "" : "s"}` : "No events"}
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function EventsView({
  allEvents,
  onDeleteEvent,
  onCreateEvent,
  highlightText,
  residents = [],
  memberships = [],
  attendanceRecords = [],
  loading = false,
  openRequest = null,
  onOpenRequestHandled,
}: EventsViewProps) {
  const { t, locale, language } = useLanguage();
  const eventStatusLabel = (label: string) => (label === "CheckIn" ? t("checkInOpenLabel") : label === "Upcoming" ? t("upcomingBadge") : label === "Ongoing" ? t("ongoingBadge") : t("pastBadge"));
  // The card/detail-view chip reads "Completed" for a finished event instead
  // of "Past" -- "Past" stays as-is everywhere else (filter dropdown option,
  // etc.) since that wording is still correct there.
  const eventStatusChipLabel = (label: string) => (label === "Past" ? t("completedBadge") : eventStatusLabel(label));
  const statusPillClasses = (label: string, dark = false) => {
    if (dark) {
      if (label === "CheckIn") return "bg-sky-400/15 text-sky-300";
      if (label === "Upcoming") return "bg-[#4FBEB0]/15 text-[#7DD8CB]";
      if (label === "Ongoing") return "bg-gold-400/15 text-gold-300";
      return "bg-white/10 text-white/50";
    }
    if (label === "Upcoming") return "bg-sage-50 text-sage-700";
    if (label === "Ongoing") return "bg-gold-50 text-gold-700";
    return "bg-[#E6E0D3]/70 text-[#6B7280]";
  };
  const statusDotClasses = (label: string, dark = false) => {
    if (dark) {
      if (label === "CheckIn") return "bg-sky-400 animate-pulse";
      if (label === "Upcoming") return "bg-[#4FBEB0]";
      if (label === "Ongoing") return "bg-gold-400";
      return "bg-[#8A8474]";
    }
    if (label === "Upcoming") return "bg-sage-600";
    if (label === "Ongoing") return "bg-gold-600";
    return "bg-[#8A8474]";
  };
  const attendanceStatusLabel = (label: string) => {
    if (label === "Complete") return t("statusComplete");
    if (label === "Incomplete") return t("statusIncomplete");
    if (label === "Upcoming") return t("upcomingBadge");
    if (label === "Ongoing") return t("ongoingBadge");
    return t("statusMissed");
  };
  const { relativeLabel, programEnded } = makeEventTiming(t);
  const [eventSearch, setEventSearch] = useState("");
  const [eventFilter, setEventFilter] = useState("all");
  const [membershipFilter, setMembershipFilter] = useState("all");
  const [selectedDate, setSelectedDate] = useState<string>("");
  // Quick tabs (Today / This week / Has feedback) and sort, on top of the status + membership + date filters.
  const [eventTab, setEventTab] = useState<"all" | "today" | "week" | "feedback">("all");
  const [eventSort, setEventSort] = useState("default");
  const [pageLoading, setPageLoading] = useCappedLoading(true); // the server page of cards is loading
  const [viewEv, setViewEv] = useState<MyEvent | null>(null);
  // Phones: while one event is open, the top bar shows a back arrow (instead of the menu button).
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(HEADER_BACK_EVENT, { detail: { onBack: viewEv ? () => setViewEv(null) : null } }));
    return () => { window.dispatchEvent(new CustomEvent(HEADER_BACK_EVENT, { detail: { onBack: null } })); };
  }, [viewEv]);
  // Tab to land on when the detail view opens (set by a bell notification).
  const pendingSubRef = useRef<"ratings" | "reasons" | null>(null);
  const pendingTabRef = useRef<"overview" | "attendance" | "inventory" | "budget" | "feedback" | null>(null);
  // Which of the 4 tabs (Overview / Attendance / Budget / Feedback) is
  // showing in the full-page event detail view.
  const [detailTab, setDetailTab] = useState<"overview" | "attendance" | "inventory" | "budget" | "feedback">("overview");
  // UC-16 (staff side): the ratings/comments residents left for this
  // event -- fetched from /feedback/event/{id} (backend already existed,
  // it just wasn't wired into any staff screen yet).
  type FeedbackRow = ResponseFields & { rating: number; comment: string | null; user?: { first_name: string; last_name: string } };
  type AbsenceRow = ResponseFields & { reason: string; comment: string | null; user?: { first_name: string; last_name: string } };
  const [eventFeedback, setEventFeedback] = useState<FeedbackRow[]>([]);
  const [eventAbsences, setEventAbsences] = useState<AbsenceRow[]>([]);
  const [feedbackSubTab, setFeedbackSubTab] = useState<"ratings" | "reasons">("ratings");
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  // The event's Inventory tab: what it borrowed, what is still out, and what
  // came back (and in which condition) -- from /events/{id}/inventory.
  type EventInventoryRow = {
    inventory_item_id: number; name: string; photo_url?: string | null; total: number; status: "borrowed" | "partial" | "returned" | "settled";
    out: number; out_units: Record<string, number>; returned: number; returned_units: Record<string, number>;
    lost: number; lost_units: Record<string, number>;
    damaged?: number; damaged_units?: Record<string, number>;
  };
  const [eventInventory, setEventInventory] = useState<{
    items: EventInventoryRow[];
    returns: { id: number; name: string; photo_url?: string | null; evidence_photo_urls?: string[]; quantity: number; units: Record<string, number>; released_by: string | null; released_at: string }[];
  }>({ items: [], returns: [] });
  const [eventInventoryLoading, setEventInventoryLoading] = useState(false);
  // Which items the Inventory tab lists: all of them, only those still out, or only those that are done.
  const [invFilter, setInvFilter] = useState<"all" | "out" | "done">("all");
  // Full-size look at an item photo or a return's evidence photo (prev/next, Esc closes).
  const [invPhoto, setInvPhoto] = useState<{ url: string; name: string; urls: string[] } | null>(null);
  const [feedbackCurrentPage, setFeedbackCurrentPage] = useState(1);

  // A new feedback arrived for the event on screen: refresh its Feedback tab live.
  useEffect(() => {
    const onFeedback = (e: Event) => {
      const id = (e as CustomEvent).detail?.eventId;
      if (!viewEv || id == null || String(viewEv.id) !== String(id)) return;
      api.get(`/feedback/event/${viewEv.id}`).then((res) => setEventFeedback(res.data ?? [])).catch(() => {});
      api.get(`/feedback/absence/event/${viewEv.id}`).then((res) => setEventAbsences(res.data ?? [])).catch(() => {});
    };
    window.addEventListener("staff:feedback-received", onFeedback);
    return () => window.removeEventListener("staff:feedback-received", onFeedback);
  }, [viewEv?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const feedbackItemsPerPage = 5;


  useEffect(() => {
    if (!viewEv) {
      setEventFeedback([]);
      setEventAbsences([]);
      setEventInventory({ items: [], returns: [] });
      return;
    }
    setDetailTab(pendingTabRef.current ?? "overview");
    pendingTabRef.current = null;
    setAttendanceCurrentPage(1);
    setAttendanceSearch("");
    setAttendanceStatusFilter("all");

    let cancelled = false;
    setFeedbackLoading(true);
    setFeedbackCurrentPage(1);
    setFeedbackSubTab(pendingSubRef.current ?? "ratings");
    pendingSubRef.current = null;
    api.get(`/feedback/absence/event/${viewEv.id}`)
      .then((res) => { if (!cancelled) setEventAbsences(res.data ?? []); })
      .catch(() => { if (!cancelled) setEventAbsences([]); });
    api.get(`/feedback/event/${viewEv.id}`)
      .then((res) => { if (!cancelled) setEventFeedback(res.data ?? []); })
      .catch(() => { if (!cancelled) setEventFeedback([]); })
      .finally(() => { if (!cancelled) setFeedbackLoading(false); });

    setEventInventoryLoading(true);
    api.get(`/events/${viewEv.id}/inventory`)
      .then((res) => { if (!cancelled) setEventInventory({ items: res.data?.items ?? [], returns: res.data?.returns ?? [] }); })
      .catch(() => { if (!cancelled) setEventInventory({ items: [], returns: [] }); })
      .finally(() => { if (!cancelled) setEventInventoryLoading(false); });


    return () => { cancelled = true; };
  }, [viewEv?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const feedbackTotalPages = Math.max(1, Math.ceil(eventFeedback.length / feedbackItemsPerPage));
  const paginatedFeedback = useMemo(() => {
    const start = (feedbackCurrentPage - 1) * feedbackItemsPerPage;
    return eventFeedback.slice(start, start + feedbackItemsPerPage);
  }, [eventFeedback, feedbackCurrentPage]);
  const averageRating = eventFeedback.length > 0 ? eventFeedback.reduce((sum, f) => sum + f.rating, 0) / eventFeedback.length : 0;

  const [eventToDelete, setEventToDelete] = useState<number | string | null>(null);
  const [deleteErrorMessage, setDeleteErrorMessage] = useState<string | null>(null);
  const [editingEvent, setEditingEvent] = useState<MyEvent | null>(null);
  // A running event only lets staff change its borrowed equipment (until 11:59 PM of its last day); every other field stays locked.
  const [equipmentOnly, setEquipmentOnly] = useState(false);
  // What the equipment edit may do right now (asked from the server when it opens): whether the program is over
  // (nothing new may leave) and which items are locked because units were already given back, lost or damaged.
  const [borrowRules, setBorrowRules] = useState<{ program_ended: boolean; locked: Record<string, string>; reasons: Record<string, string[]> } | null>(null);
  // The history of the photos of the borrowed items (who added what, when), loaded when staff open it.
  type PhotoLogRow = { id: number; inventory_item_id: number; item: string; action: string; url: string; by: string | null; at: string };
  // The item whose photo history is open (the small clock button on each borrowed item).
  const [photoHistoryItem, setPhotoHistoryItem] = useState<{ id: string; name: string } | null>(null);
  const [photoLog, setPhotoLog] = useState<PhotoLogRow[] | null>(null);
  const [photoLogLoading, setPhotoLogLoading] = useState(false);
  const loadPhotoLog = async (eventId: number | string) => {
    setPhotoLogLoading(true);
    try {
      const res = await api.get(`/events/${eventId}/borrowed-items/photo-log`);
      setPhotoLog(Array.isArray(res.data) ? res.data : []);
    } catch {
      setPhotoLog([]);
    } finally {
      setPhotoLogLoading(false);
    }
  };
  const [originalEventForm, setOriginalEventForm] = useState<string>("");
  // Whether the Add/Edit Event modal is open (renamed in spirit from the old
  // "formOpen" toggle for the persistent side panel this replaced).
  const [formOpen, setFormOpen] = useState(false);
  // Live "is this venue free?" answer for the form; the server checks again on save.
  const [venueConflict, setVenueConflict] = useState<{ name: string; venue: string; from: string; to: string } | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  // Brief skeleton flash whenever the page number is switched, same as the
  // Activity Logs page (which re-fetches per page). This list paginates
  // client-side over already-loaded data, so there's nothing to actually
  // wait on -- the flash is purely so switching pages always feels the same.
  const [pageSwitchingRaw, setPageSwitching] = useState(false);
  const filterSwitching = useFilterSwitching([eventSearch, eventFilter, membershipFilter, selectedDate, eventTab, eventSort]);
  const pageSwitching = pageSwitchingRaw || filterSwitching;
  // Page-open skeleton -- `loading` is only true during Staff's very first
  // fetch, so without this, opening Events later showed the cards instantly.
  const openSkeleton = usePageOpenSkeleton(pageLoading, 0);
  // While the page is still showing its skeleton the counters read 0, not the
  // numbers of a list that has not loaded yet.
  const countsLoading = openSkeleton || pageLoading;
  const pageSwitchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listTopRef = useRef<HTMLSpanElement | null>(null);
  const goToPage = (page: number) => {
    setCurrentPage(page);
    scrollListIntoView(listTopRef.current);
    setPageSwitching(true);
    if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current);
    pageSwitchTimer.current = setTimeout(() => setPageSwitching(false), 0);
  };
  useEffect(() => () => { if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current); }, []);
  // Same brief flash inside an event's detail view (tab switch, attendance /
  // feedback page switch).
  const [detailSwitching, setDetailSwitching] = useState(false);
  const detailSwitchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashDetail = () => {
    setDetailSwitching(true);
    if (detailSwitchTimer.current) clearTimeout(detailSwitchTimer.current);
    detailSwitchTimer.current = setTimeout(() => setDetailSwitching(false), 350);
  };
  useEffect(() => () => { if (detailSwitchTimer.current) clearTimeout(detailSwitchTimer.current); }, []);
  // Opening an event also flashes the detail skeleton, same as switching tabs.
  useEffect(() => { if (viewEv?.id) flashDetail(); }, [viewEv?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [successMessage, setSuccessMessage] = useState("");
  const [announcementPreview, setAnnouncementPreview] = useState<AnnouncementPreviewData | null>(null);
  const [showSaveConfirm, setShowSaveConfirm] = useState(false);
  const [showErrorModal, setShowErrorModal] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  // Phones show the whole list (one request, no pager); bigger screens page by 6.
  const [itemsPerPage] = useState(() => (typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches ? 100 : 6));
  const [phoneSearchOpen, setPhoneSearchOpen] = useState(false);
  const viewEvOpenRef = useRef(false);
  viewEvOpenRef.current = !!viewEv;
  useEffect(() => {
    const open = () => { if (!viewEvOpenRef.current) setPhoneSearchOpen(true); };
    window.addEventListener(OPEN_PAGE_SEARCH_EVENT, open);
    return () => window.removeEventListener(OPEN_PAGE_SEARCH_EVENT, open);
  }, []);
  // Phones: boxes (cards) or rows, remembered on the phone.
  const [eventRowView, setEventRowView] = useState<boolean>(() => {
    try { return window.localStorage.getItem("piao-events-view") === "row"; } catch { return false; }
  });
  const pickEventView = (row: boolean) => {
    setEventRowView(row);
    try { window.localStorage.setItem("piao-events-view", row ? "row" : "box"); } catch { /* ignore */ }
  };

  const [attendanceCurrentPage, setAttendanceCurrentPage] = useState(1);
  const [attendanceItemsPerPage] = useState(() => (typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches ? 100 : 10));

  const initialLoadDone = useRef(false);
  const [localEvents, setLocalEvents] = useState<MyEvent[]>([]);
  // What the cards show: one page, already filtered and sorted by the server, plus the
  // size of every tab and status (so the numbers always match the filters).
  const [pageEvents, setPageEvents] = useState<MyEvent[]>([]);
  const [eventMeta, setEventMeta] = useState({ total: 0, last_page: 1 });
  const [eventTabCounts, setEventTabCounts] = useState({ all: 0, today: 0, week: 0, feedback: 0 });
  const [statusCounts, setStatusCounts] = useState({ all: 0, ongoing: 0, upcoming: 0, past: 0 });
  const [eventsReloadTick, setEventsReloadTick] = useState(0);
  const eventsSeq = useRef(0);

  // Bell notification -> open that event on the requested tab. Waits for the
  // events to be loaded, then clears the request so it only fires once.
  useEffect(() => {
    if (!openRequest) return;
    const tabs = ["overview", "attendance", "inventory", "budget", "feedback"] as const;
    const tab = (tabs as readonly string[]).includes(openRequest.tab) ? (openRequest.tab as (typeof tabs)[number]) : "overview";
    const subTab = openRequest.sub === "reasons" ? "reasons" : "ratings";
    if (viewEv && String(viewEv.id) === String(openRequest.eventId)) {
      setDetailTab(tab);
      if (tab === "feedback") setFeedbackSubTab(subTab);
      onOpenRequestHandled?.();
      return;
    }
    const target = localEvents.find((e) => String(e.id) === String(openRequest.eventId));
    if (!target) return; // events still loading -- runs again when they arrive
    pendingTabRef.current = tab;
    pendingSubRef.current = tab === "feedback" ? subTab : null;
    setViewEv(target);
    onOpenRequestHandled?.();
  }, [openRequest, localEvents]); // eslint-disable-line react-hooks/exhaustive-deps


  const getStartOfWeek = (date: Date) => {
    const d = new Date(date);
    const day = d.getDay();
    const diff = (day === 0 ? 6 : day - 1);
    d.setDate(d.getDate() - diff);
    d.setHours(0, 0, 0, 0);
    return d;
  };

  const getEndOfWeek = (date: Date) => {
    const d = getStartOfWeek(date);
    d.setDate(d.getDate() + 6);
    d.setHours(23, 59, 59, 999);
    return d;
  };

  const getTodayString = () => {
    const today = new Date();
    return today.toISOString().split('T')[0];
  };

  // "HH:MM" for right now in the browser's local time -- used as the
  // time inputs' floor whenever the selected event date is today, so the
  // picker itself won't offer an already-passed time (matches the
  // call_time_start >= now guard the backend now also enforces).
  const getCurrentTimeString = () => {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  };

  const getMembershipName = (id: any) => {
    const found = memberships.find((m: any) => String(m.id) === String(id));
    return found ? found.name : null;
  };

  const getMembershipNames = (e: MyEvent): string[] => {
    if (e.membershipNames && e.membershipNames.length > 0) return e.membershipNames;
    if (e.membershipIds && e.membershipIds.length > 0) {
      return e.membershipIds.map((id) => getMembershipName(id)).filter(Boolean) as string[];
    }
    return [];
  };

  // "All residents" when the event is open to everyone, otherwise the
  // actual membership group name(s) (e.g. "Pantawid Pamilya", "Walang
  // Gutom") joined together -- the same two states shown on the card
  // footer and in the Overview tab's Coverage stat.
  const getCoverageLabel = (e: MyEvent): string => {
    const names = getMembershipNames(e);
    return names.length === 0 ? t("allResidentsCoverageLabel") : names.join(", ");
  };

  const formatDbEvent = (dbEvent: any): MyEvent => {
    let membershipIds: any[] = [];
    if (Array.isArray(dbEvent.membership_ids)) {
      membershipIds = dbEvent.membership_ids;
    } else if (typeof dbEvent.membership_ids === 'string' && dbEvent.membership_ids.startsWith('[')) {
      try { membershipIds = JSON.parse(dbEvent.membership_ids); } catch (e) {}
    } else if (dbEvent.membership_id) {
      membershipIds = [dbEvent.membership_id];
    }

    const startDate = dbEvent.event_start?.split(' ')[0] ?? '';
    const endDate = dbEvent.event_end?.split(' ')[0] ?? startDate;
    const startTime = dbEvent.event_start?.split(' ')[1]?.slice(0, 5) ?? '';
    const endTime = dbEvent.event_end?.split(' ')[1]?.slice(0, 5) ?? '';
    const callStartTime = dbEvent.call_time_start?.split(' ')[1]?.slice(0, 5) ?? '';
    const callEndTime = dbEvent.call_time_end?.split(' ')[1]?.slice(0, 5) ?? '';

    return {
      id: dbEvent.id,
      attendanceCount: typeof dbEvent.attendances_count === "number" ? dbEvent.attendances_count : undefined,
      inventoryCount: typeof dbEvent.inventory_items_count === "number" ? dbEvent.inventory_items_count : undefined,
      feedbackCount: typeof dbEvent.feedback_count === "number" ? dbEvent.feedback_count : undefined,
      title: dbEvent.name,
      date: dbEvent.event_start,
      event_start: dbEvent.event_start,
      event_end: dbEvent.event_end,
      call_time_start: dbEvent.call_time_start,
      call_time_end: dbEvent.call_time_end,
      startDate,
      endDate,
      startTime,
      endTime,
      callStartTime,
      callEndTime,
      location: dbEvent.location,
      description: dbEvent.description,
      notificationMessage: dbEvent.notification_message ?? '',
      membershipIds,
      membershipNames: [],
      approvedBudget: dbEvent.approved_budget ?? null,
      borrowedItems: Array.isArray(dbEvent.borrowed_items)
        ? dbEvent.borrowed_items.map((bi: any) => {
            const units: Record<string, number> = {
              New: Number(bi.new_quantity) || 0,
              Good: Number(bi.good_quantity) || 0,
              Fair: Number(bi.fair_quantity) || 0,
              Poor: Number(bi.poor_quantity) || 0,
            };
            // Borrows made before units were split count toward the item's main condition.
            const rest = (Number(bi.quantity) || 0) - Object.values(units).reduce((a, b) => a + b, 0);
            if (rest > 0) units[units[bi.inventory_item?.condition] !== undefined ? bi.inventory_item.condition : "Good"] += rest;
            return {
              inventoryItemId: String(bi.inventory_item_id),
              name: bi.inventory_item?.name ?? "",
              quantity: Number(bi.quantity) || 0,
              units,
              photos: (Array.isArray(bi.lend_photo_paths) ? bi.lend_photo_paths : []).map((path: string, i: number) => ({
                id: `lend-${bi.id ?? bi.inventory_item_id}-${i}`,
                url: bi.lend_photo_urls?.[i] ?? "",
                file: null,
                existingIndex: i,
                path,
              })),
            };
          })
        : [],
    };
  };

  const refreshEventsFromAPI = async (reloadPage = true) => {
    try {
      const response = await api.get('/events-data');
      const result = response.data;

      const rawEvents = Array.isArray(result.data)
        ? result.data
        : (result.data?.data ?? []);

      if (rawEvents.length > 0 || initialLoadDone.current) {
        setLocalEvents(rawEvents.map(formatDbEvent));
      }
      if (reloadPage) setEventsReloadTick((n) => n + 1); // the page of cards may have changed too
    } catch (error) {
      console.error("Error refreshing events:", error);
    }
  };

  useEffect(() => {
    if (!initialLoadDone.current) {
      initialLoadDone.current = true;
      if (allEvents.length > 0) {
        setLocalEvents(allEvents);
      }
      refreshEventsFromAPI(false); // the first page of cards is already being fetched
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!initialLoadDone.current && allEvents.length > 0) {
      setLocalEvents(allEvents);
    }
  }, [allEvents]);

  useEffect(() => {
    const handleRefresh = () => {
      refreshEventsFromAPI();
      setEventSearch("");
      setCurrentPage(1);
      setEventFilter("all");
      setMembershipFilter("all");
      setSelectedDate("");
    };

    window.addEventListener('refreshEvents', handleRefresh);
    return () => {
      window.removeEventListener('refreshEvents', handleRefresh);
    };
  }, []);

  const [liveAttendances, setLiveAttendances] = useState<Record<string, any[]>>({});

  // Only the event being viewed needs its attendance list, so fetch just that
  // one (instead of every event one-by-one). Cached copy shows instantly while
  // a fresh one loads in the background.
  useEffect(() => {
    if (!viewEv?.id) return;
    const event = viewEv;
    let cancelled = false;

    (async () => {
      try {
        const response = await api.get(`/events/${event.id}/attendances`);
        const formatted = (response.data as any[]).map((record: any) => ({
          eventId: event.id,
          residentId: record.user_id,
          residentName: record.user ? `${record.user.first_name} ${record.user.last_name}` : `User #${record.user_id}`,
          userCode: record.user?.user_code ?? "",
          timeIn: record.time_in,
          timeOut: record.time_out
        }));
        if (!cancelled) setLiveAttendances(prev => ({ ...prev, [event.id]: formatted }));
      } catch (error) {
        console.error("Failed to fetch live attendance for event:", error);
      }
    })();

    return () => { cancelled = true; };
  }, [viewEv?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Real-time-ish refresh: this app has no websocket/push layer, so a
  // second staff member adding/editing/attending an event elsewhere is
  // picked up here via light polling plus a refetch whenever this tab
  // regains focus or becomes visible again, matching the same pattern used
  // on the Memberships page. Paused while the Add/Edit modal or a delete
  // confirmation is open so a background refresh never yanks state out from
  // under an in-progress edit.
  const anyModalOpen = formOpen || eventToDelete !== null;
  const anyModalOpenRef = useRef(anyModalOpen);
  anyModalOpenRef.current = anyModalOpen;

  useEffect(() => {
    const poll = setInterval(() => {
      if (anyModalOpenRef.current) return;
      refreshEventsFromAPI();
    }, 20000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && !anyModalOpenRef.current) {
        refreshEventsFromAPI();
      }
    };
    const handleFocus = () => {
      if (!anyModalOpenRef.current) {
        refreshEventsFromAPI();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);

    return () => {
      clearInterval(poll);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, []);

  const getXsrfToken = () => {
    const token = document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="));
    return token ? decodeURIComponent(token.split("=")[1]) : "";
  };

  const [newEvent, setNewEvent] = useState({
    title: "",
    date: "",
    time: "",
    endTime: "",
    callTimeStart: "",
    callTimeEnd: "",
    location: "",
    description: "",
    notificationMessage: "",
    targetMembership: "all",
    approvedBudget: "",
    sendSms: false,
    postToFacebook: false,
    borrowedItems: [] as BorrowRow[],
  });

  const blankEventForm = {
    title: "", date: "", time: "", endTime: "", callTimeStart: "", callTimeEnd: "", location: "", description: "",
    notificationMessage: "", targetMembership: "all", approvedBudget: "", sendSms: false, postToFacebook: false, borrowedItems: [] as BorrowRow[],
  };

  // Whether the currently-selected event date is today -- used below to
  // reject an already-passed time the moment it's picked, rather than
  // only catching it on submit.
  const isEventDateToday = newEvent.date === getTodayString();

  // Per-field inline "that time already passed" messages for the four
  // time inputs. Deliberately NOT using the native `min` attribute for
  // this (we tried that first) -- on this Electron/Chromium build, an
  // empty <input type="time"> with `min` set would auto-fill itself from
  // min the moment it was focused/stepped, but mis-rendered the AM/PM
  // segment (showed e.g. "08:11 AM" for a min of 20:11/8:11 PM), so the
  // field silently ended up holding a real PAST value that looked like a
  // small, easy-to-miss discrepancy rather than an obviously invalid one.
  // Rejecting the change in JS and never writing the bad value into state
  // sidesteps that entirely, on any browser.
  const [timeFieldErrors, setTimeFieldErrors] = useState<{
    time?: string; endTime?: string; callTimeStart?: string; callTimeEnd?: string;
  }>({});

  const handleTimeFieldChange = (
    field: "time" | "endTime" | "callTimeStart" | "callTimeEnd",
    value: string
  ) => {
    // getCurrentTimeString() is re-read on every keystroke/step, not
    // cached, so this stays correct even if the form's been open a while.
    if (value && isEventDateToday && value <= getCurrentTimeString()) {
      setTimeFieldErrors((prev) => ({ ...prev, [field]: t("timeAlreadyPassedError") }));
      return; // reject -- never write an already-passed time into state
    }
    setTimeFieldErrors((prev) => ({ ...prev, [field]: undefined }));
    setNewEvent({ ...newEvent, [field]: value });
  };

  // UC-9 tie-in: items borrowed from Inventory for this event. Fetched
  // once (excludes Lost stock -- see InventoryController::
  // borrowable()) and reused for both Create and Edit, since they share
  // one form.
  const [borrowableItems, setBorrowableItems] = useState<BorrowableInventoryItem[]>([]);
  const [borrowableItemsLoading, setBorrowableItemsLoading] = useCappedLoading(true);
  const [borrowItemToAdd, setBorrowItemToAdd] = useState("");

  useEffect(() => {
    let cancelled = false;
    api.get("/inventory/borrowable")
      .then((res) => { if (!cancelled) setBorrowableItems(res.data ?? []); })
      .catch(() => { if (!cancelled) setBorrowableItems([]); })
      .finally(() => { if (!cancelled) setBorrowableItemsLoading(false); });
    return () => { cancelled = true; };
  }, []);

  // When editing, the item's current stock in `borrowableItems` already
  // has THIS event's own borrow deducted from it (the backend only
  // returns it when the event is saved) -- add that amount back per item
  // so the quantity cap reflects what's really available to re-select.
  const originalBorrowedMap = useMemo(() => {
    const map = new Map<string, number>();
    (editingEvent?.borrowedItems ?? []).forEach((bi) => map.set(String(bi.inventoryItemId), bi.quantity));
    return map;
  }, [editingEvent]);

  // Same idea per condition: units of this item this event already holds.
  const availableUnitsFor = (itemId: string, label: string): number => {
    const item = borrowableItems.find((it) => String(it.id) === String(itemId));
    const key = BORROW_CONDITIONS.find((c) => c.label === `condition${label}`)?.key;
    const inStock = key && item ? Number(item[key] ?? 0) : 0;
    const own = (editingEvent?.borrowedItems ?? []).find((bi) => String(bi.inventoryItemId) === String(itemId))?.units?.[label] ?? 0;
    return inStock + own;
  };

  const availableStockFor = (itemId: string): number => {
    const base = borrowableItems.find((it) => String(it.id) === String(itemId))?.quantity ?? 0;
    return base + (originalBorrowedMap.get(String(itemId)) ?? 0);
  };

  const addBorrowRow = (itemId: string) => {
    if (!itemId) return;
    if (newEvent.borrowedItems.some((r) => r.inventoryItemId === itemId)) return;
    // Start with one unit from the condition that has the most stock; staff
    // then choose how many of each condition they want.
    const best = BORROW_CONDITIONS.map((c) => c.label.replace("condition", "")).reduce(
      (top, label) => (availableUnitsFor(itemId, label) > availableUnitsFor(itemId, top) ? label : top),
      "Good"
    );
    const units: Record<string, string> = { New: "0", Good: "0", Fair: "0", Poor: "0" };
    units[best] = "1";
    setNewEvent((prev) => ({ ...prev, borrowedItems: [...prev.borrowedItems, { inventoryItemId: itemId, quantity: "1", units, photos: [] }] }));
    setBorrowItemToAdd("");
  };

  // Units this event already holds of an item, per condition (what an item with reports can never go below).
  const ownUnitsFor = (itemId: string, label: string): number =>
    Number((editingEvent?.borrowedItems ?? []).find((bi) => String(bi.inventoryItemId) === String(itemId))?.units?.[label] ?? 0);

  const updateBorrowUnits = (itemId: string, label: string, raw: string) => {
    const max = availableUnitsFor(itemId, label);
    // An item already given back, lost or damaged can get more units, never fewer than what is recorded.
    const floor = equipmentOnly && borrowRules?.locked?.[itemId] ? Math.min(max, ownUnitsFor(itemId, label)) : 0;
    const value = raw === "" ? floor : Math.max(floor, Math.min(max, Math.round(Number(raw)) || 0));
    setNewEvent((prev) => ({
      ...prev,
      borrowedItems: prev.borrowedItems.map((r) => {
        if (r.inventoryItemId !== itemId) return r;
        const units = { ...r.units, [label]: String(value) };
        const total = Object.values(units).reduce((a, b) => a + (Number(b) || 0), 0);
        return { ...r, units, quantity: String(total) };
      }),
    }));
  };

  const removeBorrowRow = (itemId: string) => {
    setNewEvent((prev) => ({ ...prev, borrowedItems: prev.borrowedItems.filter((r) => r.inventoryItemId !== itemId) }));
  };

  // ---- photos of each borrowed item (uploaded the moment they are picked) ----
  const [borrowUploads, setBorrowUploads] = useState(0);
  const borrowUploading = useRef<Set<string>>(new Set());

  const patchBorrowPhotos = (itemId: string, fn: (photos: BorrowPhoto[]) => BorrowPhoto[]) =>
    setNewEvent((prev) => ({ ...prev, borrowedItems: prev.borrowedItems.map((r) => (r.inventoryItemId === itemId ? { ...r, photos: fn(r.photos) } : r)) }));

  const uploadBorrowPhoto = async (itemId: string, photo: BorrowPhoto) => {
    if (!photo.file || borrowUploading.current.has(photo.id)) return;
    borrowUploading.current.add(photo.id);
    setBorrowUploads((n) => n + 1);
    try {
      const fd = new FormData();
      fd.append("photo", photo.file);
      const res = await api.post("/events/borrowed-items/photo", fd);
      URL.revokeObjectURL(photo.url);
      patchBorrowPhotos(itemId, (list) => list.map((p) => (p.id === photo.id ? { ...p, file: null, url: res.data.url, path: res.data.path } : p)));
    } catch (e) {
      patchBorrowPhotos(itemId, (list) => list.filter((p) => p.id !== photo.id));
      setErrorMessage(apiErrorMessage(e, t("borrowPhotoUploadFailed")));
      setShowErrorModal(true);
    } finally {
      borrowUploading.current.delete(photo.id);
      setBorrowUploads((n) => Math.max(0, n - 1));
    }
  };

  const changeBorrowPhotos = (itemId: string, next: PhotoItem[]) => {
    const withPath: BorrowPhoto[] = next.map((p) => ({ ...p, path: (p as Partial<BorrowPhoto>).path ?? "", id: p.id || `lend-new-${++borrowPhotoUid}` }));
    patchBorrowPhotos(itemId, () => withPath);
    withPath.filter((p) => p.file).forEach((p) => uploadBorrowPhoto(itemId, p));
  };

  // A borrowed item needs a photo, except an item lent before photos existed that is saved again with the same units.
  const borrowRowNeedsPhotos = (row: BorrowRow): boolean => {
    // More units added to an item that already has reports need a new photo of them.
    if (equipmentOnly && borrowRules?.locked?.[row.inventoryItemId] && originalEventForm) {
      try {
        const before = (JSON.parse(originalEventForm).borrowedItems ?? []).find((r: BorrowRow) => r.inventoryItemId === row.inventoryItemId);
        const raised = before && Number(row.quantity) > Number(before.quantity);
        const known = new Set<string>((before?.photos ?? []).map((p: BorrowPhoto) => p.path));
        if (raised && !row.photos.some((p) => p.path && !known.has(p.path))) return true;
      } catch { /* fall through to the normal rule */ }
    }
    if (Number(row.quantity) <= 0 || row.photos.length > 0) return false;
    if (editingEvent && originalEventForm) {
      try {
        const before = (JSON.parse(originalEventForm).borrowedItems ?? []).find((r: BorrowRow) => r.inventoryItemId === row.inventoryItemId);
        // Lent before photos existed: it may stay without photos as long as nothing is added (same units or fewer).
        if (before && (before.photos ?? []).length === 0 && Object.keys(row.units).every((k) => (Number(row.units[k]) || 0) <= (Number(before.units?.[k]) || 0))) return false;
      } catch { /* judge it as a new row */ }
    }
    return true;
  };
  const someBorrowRowNeedsPhotos = newEvent.borrowedItems.some(borrowRowNeedsPhotos);

  const getBorrowItemName = (itemId: string): string => {
    const fromList = borrowableItems.find((it) => String(it.id) === itemId);
    if (fromList) return fromList.name;
    const fromEditing = (editingEvent?.borrowedItems ?? []).find((bi) => bi.inventoryItemId === itemId);
    return fromEditing?.name || t("unknownItemLabel");
  };

  const [attendanceSearch, setAttendanceSearch] = useState("");
  const [attendanceStatusFilter, setAttendanceStatusFilter] = useState("all");
  // Skeleton flash on every search/status change, and always jump back to
  // page 1 -- otherwise a filter applied from page 3 left the table empty
  // (page 3 of a 1-page result), which looked like the filter did nothing.
  const attendanceFiltering = useFilterSwitching([attendanceSearch, attendanceStatusFilter]);
  useEffect(() => { setAttendanceCurrentPage(1); }, [attendanceSearch, attendanceStatusFilter]);

  const formatTime12Hour = (timeStr: string | undefined): string => {
    if (!timeStr) return "";

    let timePart = timeStr;
    if (timeStr.includes(" ")) {
      timePart = timeStr.split(" ")[1];
    }
    if (timePart.length < 5) return timeStr;

    const [hour, minute] = timePart.slice(0, 5).split(':');
    let hourNum = parseInt(hour, 10);
    const ampm = hourNum >= 12 ? 'PM' : 'AM';
    if (hourNum > 12) hourNum -= 12;
    if (hourNum === 0) hourNum = 12;

    if (timeStr.includes(" ")) {
      const datePart = timeStr.split(" ")[0];
      return `${datePart} ${hourNum}:${minute} ${ampm}`;
    }
    return `${hourNum}:${minute} ${ampm}`;
  };

  const highlightAttendanceText = (text: string, query: string) => {
    if (!query.trim()) return text;
    const regex = new RegExp(`(${query})`, "gi");
    const parts = text.split(regex);
    return parts.map((part, i) =>
      part.toLowerCase() === query.toLowerCase() ? (
        <span key={i} className="bg-yellow-300 text-black rounded-sm px-0.5">{part}</span>
      ) : (
        part
      )
    );
  };

  // Three real states now instead of just Upcoming/Past -- an event that
  // has started but hasn't ended yet (its own event_start/event_end, not
  // just the sign-in/out call-time window) reads as "Ongoing" rather than
  // staying "Upcoming" all the way through, or flipping straight to
  // "Past" the moment its date turns over.
  const parseEventDateTime = (value?: string | null): Date | null => {
    if (!value) return null;
    const iso = value.includes("T") ? value : value.replace(" ", "T");
    const d = new Date(iso);
    return isNaN(d.getTime()) ? null : d;
  };

  const getEventStatus = (event: MyEvent): { label: "Upcoming" | "Ongoing" | "Past"; color: string } => {
    const now = new Date();
    const upcoming = { label: "Upcoming" as const, color: "bg-sage-50 text-sage-700" };
    const ongoing = { label: "Ongoing" as const, color: "bg-gold-50 text-gold-700" };
    const past = { label: "Past" as const, color: "bg-[#E6E0D3]/70 text-[#6B7280]" };

    const start = parseEventDateTime(event.event_start) ?? parseEventDateTime(event.date) ?? parseEventDateTime(event.startDate);
    if (!start) return upcoming;

    //LAST WORKING IMPLEMENTATION NOV 29, 2026
    // Prefer the event's own end time, then the attendance window's
    // close, then (for legacy records with neither) end-of-day on the
    // start date so a record with no end info at all doesn't read as
    // "Ongoing" forever.
    // let end = parseEventDateTime(event.event_end) ?? parseEventDateTime(event.call_time_end);
    // if (!end) {
    //   end = new Date(start);
    //   end.setHours(23, 59, 59, 999);
    // }

    // if (now < start) return upcoming;
    // if (now > end) return past;
    // return ongoing;

    const baseEnd = parseEventDateTime(event.event_end) ?? start;
    const end = new Date(baseEnd);
    end.setHours(23, 59, 59, 999);

    if (now < start) return upcoming;
    if (now > end) return past;
    return ongoing;
  };

  // Display-only: an upcoming event whose sign-in window (call time start)
  // has already opened reads "Check-in open". Filters/locking still use the
  // real Upcoming/Ongoing/Past status.
  const chipKey = (event: MyEvent, label: string) => {
    if (label !== "Upcoming") return label;
    const open = parseEventDateTime(event.call_time_start);
    return open && new Date() >= open ? "CheckIn" : label;
  };


  const getFilterStatus = (event: MyEvent, filter: string): boolean => {
    const status = getEventStatus(event);
    if (filter === "all") return true;
    if (filter === "upcoming") return status.label === "Upcoming";
    if (filter === "ongoing") return status.label === "Ongoing";
    if (filter === "past") return status.label === "Past";
    return true;
  };

  // Search, membership, date, quick tab, status, sort and paging are all done by the
  // server (EventController::pagedEvents), so the cards, counts and pages agree.
  const fetchEventsPage = async (silent = false) => {
    const seq = ++eventsSeq.current;
    if (!silent) setPageLoading(true);
    try {
      const response = await api.get("/events-data", {
        params: {
          paged: 1,
          search: eventSearch.trim() || undefined,
          membership: membershipFilter === "all" ? undefined : membershipFilter,
          date: selectedDate || undefined,
          tab: eventTab,
          status: eventFilter,
          sort: eventSort,
          page: currentPage,
          per_page: itemsPerPage,
        },
      });
      if (seq !== eventsSeq.current) return;
      const body = response.data;
      // A page past the end (e.g. after the last event of a page was archived): go back.
      if (body.meta.last_page < currentPage) {
        setCurrentPage(Math.max(1, body.meta.last_page));
        return;
      }
      setPageEvents((body.data ?? []).map(formatDbEvent));
      setEventMeta({ total: body.meta.total, last_page: body.meta.last_page });
      setEventTabCounts(body.counts.tabs);
      setStatusCounts(body.counts.status);
    } catch (error) {
      if (seq === eventsSeq.current) console.error("Error loading events page:", error);
    } finally {
      if (seq === eventsSeq.current) setPageLoading(false);
    }
  };

  const totalPages = Math.max(1, eventMeta.last_page);
  const paginatedEvents = pageEvents;
  // Typing waits a moment so one request covers a burst of keystrokes; tabs, filters and
  // paging fetch straight away.
  const lastEventSearch = useRef(eventSearch);
  useEffect(() => {
    const typed = lastEventSearch.current !== eventSearch;
    lastEventSearch.current = eventSearch;
    const timer = setTimeout(() => fetchEventsPage(), typed ? 200 : 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventSearch, eventFilter, membershipFilter, selectedDate, eventTab, eventSort, currentPage]);
  // Background refreshes / saves: update the page quietly, no skeleton.
  useEffect(() => {
    if (eventsReloadTick > 0) fetchEventsPage(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventsReloadTick]);

  // The cards on the visible page show an attendee count, so load just those
  // few events' attendance, in parallel, once each (cached afterwards).
  const requestedAttendance = useRef<Set<string>>(new Set());
  useEffect(() => {
    paginatedEvents.forEach((event) => {
      const key = String(event.id);
      if (requestedAttendance.current.has(key) || liveAttendances[event.id]) return;
      requestedAttendance.current.add(key);
      api.get(`/events/${event.id}/attendances`)
        .then((response) => {
          const formatted = (response.data as any[]).map((record: any) => ({
            eventId: event.id,
            residentId: record.user_id,
            residentName: record.user ? `${record.user.first_name} ${record.user.last_name}` : `User #${record.user_id}`,
            userCode: record.user?.user_code ?? "",
            timeIn: record.time_in,
            timeOut: record.time_out
          }));
          setLiveAttendances(prev => ({ ...prev, [event.id]: formatted }));
        })
        .catch(() => requestedAttendance.current.delete(key));
    });
  }, [paginatedEvents]); // eslint-disable-line react-hooks/exhaustive-deps

  // Filters / search changing flashes the list skeleton too (not on first mount).
  const filtersMounted = useRef(false);
  useEffect(() => {
    setCurrentPage(1);
    if (!filtersMounted.current) { filtersMounted.current = true; return; }
    setPageSwitching(true);
    if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current);
    pageSwitchTimer.current = setTimeout(() => setPageSwitching(false), 0);
  }, [eventSearch, eventFilter, membershipFilter, selectedDate, eventTab, eventSort]);

  // Runs the field-level checks that used to live at the top of the old
  // handleSaveEvent, then -- if they pass -- opens the confirm step
  // instead of saving right away. The actual request now happens in
  // performSaveEvent, only once the user confirms.
  const handleSaveEvent = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (borrowUploads > 0) return;
    if (someBorrowRowNeedsPhotos) {
      setErrorMessage(t("borrowPhotosRequiredError"));
      setShowErrorModal(true);
      return;
    }
    if (equipmentOnly) { setShowSaveConfirm(true); return; }

    if (!newEvent.date) {
      setErrorMessage(t("eventDateRequiredError"));
      setShowErrorModal(true);
      return;
    }

    if (!newEvent.location.trim()) {
      setErrorMessage(t("eventLocationRequiredError"));
      setShowErrorModal(true);
      return;
    }

    if (venueConflict) {
      setErrorMessage(
        t("venueBookedBody")
          .replace("{venue}", venueConflict.venue)
          .replace("{event}", venueConflict.name)
          .replace("{from}", formatTime12Hour(venueConflict.from))
          .replace("{to}", formatTime12Hour(venueConflict.to))
      );
      setShowErrorModal(true);
      return;
    }

    //LAST WORKING IMPLEMENTATION NOV 29, 2026
    // if (newEvent.callTimeStart && newEvent.time && newEvent.callTimeStart === newEvent.time) {
    //   // Call Time Start must be strictly earlier than the event's own
    //   // Start Time -- equal would leave a zero-length sign-in window
    //   // (e.g. event starts 7:00, call time can't also be 7:00). Matches
    //   // the backend's before:event_start rule (was before_or_equal).
    //   setErrorMessage(t("callTimeEqualsStartError"));
    //   setShowErrorModal(true);
    //   return;
    // }

    // {
    //   // The earliest moment in the whole event window is Call Time Start
    //   // (it's required to be < the event's own Start Time), so checking
    //   // it here catches a past Start Time too. Runs for both create and
    //   // edit now -- editing an Upcoming event into a past time was never
    //   // actually blocked before, only creating one was.
    //   //
    //   // When editing, only flag this if the earliest time is actually
    //   // being CHANGED to a past value -- it's normal for an Upcoming
    //   // event's Call Time (sign-in opens) to have already passed while
    //   // the event itself hasn't started yet, and that alone must not
    //   // block unrelated edits (e.g. fixing the description). Matches the
    //   // same "only if changed" rule the backend now enforces.
    //   const earliestTimeField = newEvent.callTimeStart || newEvent.time;
    //   const selectedDateTime = new Date(`${newEvent.date}T${earliestTimeField}`);
    //   const now = new Date();

    //   let earliestTimeUnchanged = false;
    //   if (editingEvent) {
    //     const timeOnly = (value?: string) => (value ? new Date(value).toTimeString().slice(0, 5) : "");
    //     const originalDate = editingEvent.event_start
    //       ? new Date(editingEvent.event_start).toISOString().split("T")[0]
    //       : editingEvent.date;
    //     const originalEarliest = editingEvent.call_time_start
    //       ? timeOnly(editingEvent.call_time_start)
    //       : (editingEvent.callStartTime || editingEvent.startTime || "");
    //     earliestTimeUnchanged = originalDate === newEvent.date && originalEarliest === earliestTimeField;
    //   }

    {
      const earliestTimeField = newEvent.time;
      const selectedDateTime = new Date(`${newEvent.date}T${earliestTimeField}`);
      const now = new Date();

      let earliestTimeUnchanged = false;
      if (editingEvent) {
        const timeOnly = (value?: string) => (value ? new Date(value).toTimeString().slice(0, 5) : "");
        const originalDate = editingEvent.event_start
          ? new Date(editingEvent.event_start).toISOString().split("T")[0]
          : editingEvent.date;
        const originalEarliest = editingEvent.event_start
          ? timeOnly(editingEvent.event_start)
          : (editingEvent.startTime || "");
        earliestTimeUnchanged = originalDate === newEvent.date && originalEarliest === earliestTimeField;
      }

      if (earliestTimeField && !isNaN(selectedDateTime.getTime()) && selectedDateTime < now && !earliestTimeUnchanged) {
        const formattedDate = selectedDateTime.toLocaleDateString(locale, {
          month: "long", day: "numeric", year: "numeric"
        });
        const formattedTime = selectedDateTime.toLocaleTimeString(locale, {
          hour: "numeric", minute: "2-digit", hour12: true
        });
        setErrorMessage(`${t("pastDateTimeError")} (${formattedDate}, ${formattedTime}) ${t("pastDateTimeErrorSuffix")}`);
        setShowErrorModal(true);
        return;
      }
    }

    if (newEvent.approvedBudget.trim() !== "") {
      const budgetValue = Number(newEvent.approvedBudget);
      if (!Number.isFinite(budgetValue) || budgetValue < 0 || budgetValue > 99999999.99 || /\.\d{3,}/.test(newEvent.approvedBudget.trim())) {
        setErrorMessage(t("invalidBudgetAmountError"));
        setShowErrorModal(true);
        return;
      }
    }

    setShowSaveConfirm(true);
  };

  //LAST WORKING IMPLEMENTATION NOV 29 2026
  // useEffect(() => {
  //   const { location, date, time, endTime, callTimeStart } = newEvent;
  //   if (!formOpen || !location.trim() || !date || !time || !endTime) {
  //     setVenueConflict(null);
  //     return;
  //   }
  //   const controller = new AbortController();
  //   const timer = setTimeout(async () => {
  //     try {
  //       const res = await api.get("/events/venue-check", {
  //         params: {
  //           location,
  //           event_start: `${date} ${time}:00`,
  //           event_end: `${date} ${endTime}:00`,
  //           call_time_start: callTimeStart ? `${date} ${callTimeStart}:00` : undefined,
  //           exclude_id: editingEvent?.id,
  //         },
  //         signal: controller.signal,
  //       });
  //       setVenueConflict(res.data?.conflict ?? null);
  //     } catch {
  //       // No answer is not a conflict: the server checks again when the event is saved.
  //     }
  //   }, 350);
  //   return () => { clearTimeout(timer); controller.abort(); };
  // }, [formOpen, newEvent.location, newEvent.date, newEvent.time, newEvent.endTime, newEvent.callTimeStart, editingEvent?.id]); // eslint-disable-line react-hooks/exhaustive-deps

useEffect(() => {
    const { location, date, time, endTime } = newEvent;
    if (!formOpen || !location.trim() || !date || !time || !endTime) {
      setVenueConflict(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await api.get("/events/venue-check", {
          params: {
            location,
            event_start: `${date} ${time}:00`,
            event_end: `${date} ${endTime}:00`,
            exclude_id: editingEvent?.id,
          },
          signal: controller.signal,
        });
        setVenueConflict(res.data?.conflict ?? null);
      } catch {
        // No answer is not a conflict: the server checks again when the event is saved.
      }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [formOpen, newEvent.location, newEvent.date, newEvent.time, newEvent.endTime, editingEvent?.id]); // eslint-disable-line react-hooks/exhaustive-deps


  const formatLivePreviewSchedule = (mode: "sms" | "facebook") => {
    if (!newEvent.date) return mode === "sms" ? "Date TBA" : "Date & Time TBA";
    const parsedDate = new Date(`${newEvent.date}T00:00:00`);
    const dateLabel = Number.isNaN(parsedDate.getTime())
      ? newEvent.date
      : parsedDate.toLocaleDateString("en-US", {
          month: mode === "sms" ? "short" : "long",
          day: "numeric",
          ...(mode === "facebook" ? { year: "numeric" } : {}),
        });
    const fmtTime = (t: string) => {
      if (!t) return "";
      const [hStr, mStr] = t.split(":");
      const h = Number(hStr);
      if (Number.isNaN(h)) return t;
      const suffix = h >= 12 ? "PM" : "AM";
      const h12 = h % 12 || 12;
      return `${h12}:${mStr || "00"} ${suffix}`;
    };
    const startLabel = fmtTime(newEvent.time);
    const endLabel = fmtTime(newEvent.endTime);
    const timeRange = startLabel ? (endLabel ? `${startLabel}-${endLabel}` : startLabel) : "";
    return timeRange ? `${dateLabel}, ${timeRange}` : dateLabel;
  };

  const isReschedulingEdit = Boolean(
    editingEvent &&
    ((newEvent.date && newEvent.date !== (editingEvent.startDate || editingEvent.date?.split(" ")[0] || "")) ||
      (newEvent.time && newEvent.time !== (editingEvent.startTime || "")) ||
      (newEvent.endTime && newEvent.endTime !== (editingEvent.endTime || "")))
  );

  const previewHeadlinePrefix = !editingEvent
    ? "New Event"
    : isReschedulingEdit
      ? "Event Rescheduled"
      : "Event Updated";

  const previewFallbackNote = !editingEvent
    ? "New event announced by Barangay Piao."
    : isReschedulingEdit
      ? "Event schedule has been updated."
      : "Event details have been updated.";

  const liveSmsPreview = [
    (newEvent.title || "Untitled Event").trim(),
    (newEvent.notificationMessage || previewFallbackNote).trim(),
    `${formatLivePreviewSchedule("sms")}${newEvent.location.trim() ? ` @ ${newEvent.location.trim()}` : ""}`,
  ].join(" - ");

  const liveFbTitle = `${previewHeadlinePrefix}: ${(newEvent.title || "Untitled Event").trim()}`;
  const liveFbBody = [
    (newEvent.notificationMessage || newEvent.description || previewFallbackNote).trim(),
    "",
    `When: ${formatLivePreviewSchedule("facebook")}`,
    `Where: ${newEvent.location.trim() || "Barangay Piao"}`,
  ].join("\n");

  const performSaveEvent = async () => {
    setShowSaveConfirm(false);
    if (isSubmitting) return;
    setIsSubmitting(true);

    const membershipIds = newEvent.targetMembership === "all" ? [] : [newEvent.targetMembership];

    const payload: any = {
      name: newEvent.title,
      description: newEvent.description,
      notification_message: newEvent.notificationMessage,
      location: newEvent.location,

      //LAST WORKING IMPLEMENTATION NOV 29, 2026
      // event_start: `${newEvent.date} ${newEvent.time}:00`,
      // event_end: newEvent.endTime ? `${newEvent.date} ${newEvent.endTime}:00` : null,
      // call_time_start: newEvent.callTimeStart ? `${newEvent.date} ${newEvent.callTimeStart}:00` : null,
      // call_time_end: newEvent.callTimeEnd ? `${newEvent.date} ${newEvent.callTimeEnd}:00` : null,

      event_start: `${newEvent.date} ${newEvent.time}:00`,
      event_end: newEvent.endTime ? `${newEvent.date} ${newEvent.endTime}:00` : null,
      call_time_start: null,
      call_time_end: null,

      membership_ids: membershipIds,
      approved_budget: newEvent.approvedBudget !== "" ? newEvent.approvedBudget : null,
      borrowed_items: newEvent.borrowedItems
        .filter((r) => r.inventoryItemId && Number(r.quantity) > 0)
        .map((r) => ({
          inventory_item_id: Number(r.inventoryItemId),
          quantity: Number(r.quantity),
          // Exactly the units staff picked, per condition.
          conditions: Object.fromEntries(Object.entries(r.units).map(([k, v]) => [k, Number(v) || 0])),
          // The photos taken as the item leaves (already uploaded; only their paths are sent).
          photo_paths: r.photos.map((p) => p.path).filter(Boolean),
        })),
    };

    try {
      let response: any;
      // What a running event's save actually changed, so the confirmation names only that.
      let budgetChanged = false;
      let equipmentChanged = false;
      let photosOnlyChanged = false;
      if (equipmentOnly && editingEvent) {
        // A running event: only the budget and the borrowed equipment can change, each through its own route.
        const before = originalEventForm ? JSON.parse(originalEventForm) : null;
        if (!before || before.approvedBudget !== newEvent.approvedBudget) {
          budgetChanged = true;
          await api.put(`/events/${editingEvent.id}/budget`, { approved_budget: newEvent.approvedBudget !== "" ? newEvent.approvedBudget : null });
        }
        if (!before || JSON.stringify(before.borrowedItems) !== JSON.stringify(newEvent.borrowedItems)) {
          const beforeRows: BorrowRow[] = before?.borrowedItems ?? [];
          const pathsOf = (r?: BorrowRow) => (r?.photos ?? []).map((p) => p.path).filter(Boolean);
          const unitsKey = (r?: BorrowRow) => JSON.stringify(Object.keys(r?.units ?? {}).sort().map((k) => [k, Number(r!.units[k]) || 0]));
          // Photos that are new on a row, and whether anything else changed (units, rows, or a photo taken off).
          const added = newEvent.borrowedItems
            .map((r) => ({ inventory_item_id: Number(r.inventoryItemId), photo_paths: pathsOf(r).filter((p) => !pathsOf(beforeRows.find((b) => b.inventoryItemId === r.inventoryItemId)).includes(p)) }))
            .filter((r) => r.photo_paths.length > 0);
          const rowsChanged = newEvent.borrowedItems.length !== beforeRows.length
            || newEvent.borrowedItems.some((r) => {
              const b = beforeRows.find((x) => x.inventoryItemId === r.inventoryItemId);
              return !b || unitsKey(b) !== unitsKey(r) || pathsOf(b).some((p) => !pathsOf(r).includes(p));
            });
          if (rowsChanged) {
            // Units, rows or a removed photo changed: the server applies it all and writes the photo history.
            equipmentChanged = true;
            response = await api.put(`/events/${editingEvent.id}/borrowed-items`, { borrowed_items: payload.borrowed_items });
          } else if (added.length) {
            // Photos only: nothing about the list or the stock changes.
            photosOnlyChanged = true;
            response = await api.post(`/events/${editingEvent.id}/borrowed-items/photos`, { items: added });
          } else {
            response = await api.get(`/events/${editingEvent.id}`);
          }
        } else {
          response = await api.get(`/events/${editingEvent.id}`);
        }
      } else {
        response = await api.request({ url: editingEvent ? `/events/${editingEvent.id}` : "/events", method: editingEvent ? "PUT" : "POST", data: payload });
      }
      const result = response.data;
      await refreshEventsFromAPI();

      const savedEvent = result.event ?? result;
      if (savedEvent?.id) {
        setLiveAttendances(prev => {
          const updated = { ...prev };
          delete updated[savedEvent.id];
          return updated;
        });
      }

      const wasEditing = !!editingEvent;
      const shouldSendSms = !equipmentOnly && newEvent.sendSms;
      const shouldPostFb = !equipmentOnly && newEvent.postToFacebook;
      const confirmedSmsText = result?.announcement_preview?.sms_text || liveSmsPreview;
      const confirmedFbTitle = result?.announcement_preview?.facebook_title || liveFbTitle;
      const confirmedFbBody = result?.announcement_preview?.facebook_body || liveFbBody;

      const channelNotes: string[] = [];
      if (savedEvent?.id) {
        if (shouldSendSms) {
          try {
            const smsRes = await api.post(`/events/${savedEvent.id}/dispatch-sms`, { message: confirmedSmsText });
            channelNotes.push(smsRes.data?.message || "SMS broadcast sent.");
          } catch (smsErr: any) {
            channelNotes.push(`SMS failed: ${smsErr?.response?.data?.message || "check SMS gateway"}`);
          }
        }
        if (shouldPostFb) {
          try {
            const fbRes = await api.post(`/events/${savedEvent.id}/dispatch-facebook`, {
              title: confirmedFbTitle,
              message: confirmedFbBody,
            });
            channelNotes.push(fbRes.data?.message || "Posted to Facebook Page.");
          } catch (fbErr: any) {
            channelNotes.push(`Facebook failed: ${fbErr?.response?.data?.message || "check Page token"}`);
          }
        }
      }

      setEditingEvent(null);
      setEquipmentOnly(false);
      setFormOpen(false);
      setNewEvent(blankEventForm);
      setTimeFieldErrors({});

      if (onCreateEvent && savedEvent) {
        onCreateEvent(formatDbEvent(savedEvent));
      }

      // If this save was made from inside the detail view, keep it open on
      // the freshly-saved copy instead of dumping the user back to the grid.
      if (viewEv && savedEvent?.id && String(savedEvent.id) === String(viewEv.id)) {
        setViewEv(formatDbEvent(savedEvent));
      }

const baseSuccess = !wasEditing
        ? t("eventCreatedSuccess")
        : !equipmentOnly
        ? t("eventUpdatedSuccess")
        : budgetChanged && (equipmentChanged || photosOnlyChanged)
        ? t("budgetAndEquipmentUpdatedSuccess")
        : budgetChanged
        ? t("budgetUpdatedSuccess")
        : photosOnlyChanged
        ? t("borrowPhotosSavedSuccess")
        : t("equipmentUpdatedSuccess");
      setSuccessMessage(channelNotes.length > 0 ? `${baseSuccess} (${channelNotes.join(" · ")})` : baseSuccess);
      setShowSuccessModal(true);

    } catch (error: any) {
      console.error("Failed to save event:", error);
      setErrorMessage(error?.response?.data?.message || t("saveEventFailed"));
      setShowErrorModal(true);
      // A rejected edit reverts the form to what was actually loaded --
      // "Go Back" on the error popup should mean back to the real event,
      // not leave whatever half-invalid values were just typed sitting
      // in the fields.
      if (editingEvent && originalEventForm) {
        setNewEvent(JSON.parse(originalEventForm));
        setTimeFieldErrors({});
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const openAddEventModal = () => {
    if (editingEvent || isSubmitting) return;
    setNewEvent(blankEventForm);
    setTimeFieldErrors({});
    setFormOpen(true);
  };

  const startEditEvent = (event: MyEvent) => {
    if (isSubmitting) return;
    const status = getEventStatus(event);
    if (status.label === "Past") return;
    setEquipmentOnly(status.label === "Ongoing");
    setBorrowRules(null);
    setPhotoLog(null);
    setPhotoHistoryItem(null);
    if (status.label === "Ongoing") {
      api.get(`/events/${event.id}/borrowed-items/rules`)
        .then((res) => setBorrowRules({ program_ended: !!res.data?.program_ended, locked: res.data?.locked ?? {}, reasons: res.data?.reasons ?? {} }))
        .catch(() => setBorrowRules(null));   // the server still enforces every rule; this only explains them up front
      loadPhotoLog(event.id);
    }
    let eventDate = "";
    let eventTime = "";

    if (event.event_start) {
      const dateObj = new Date(event.event_start);
      eventDate = dateObj.toISOString().split('T')[0];
      eventTime = dateObj.toTimeString().slice(0, 5);
    } else if (event.date) {
      const parts = event.date.split(' ');
      eventDate = parts[0];
      eventTime = parts[1] ? parts[1].substring(0, 5) : "09:00";
    } else if (event.startDate && event.startTime) {
      eventDate = event.startDate;
      eventTime = event.startTime;
    }

    // Call time / end time all share the event's own date -- only the
    // time-of-day differs, so just pull HH:MM back out of each timestamp.
    const timeOnly = (value?: string) => (value ? new Date(value).toTimeString().slice(0, 5) : "");
    const eventEndTime = event.event_end ? timeOnly(event.event_end) : (event.endTime || "");
    const callStart = event.call_time_start ? timeOnly(event.call_time_start) : (event.callStartTime || "");
    const callEnd = event.call_time_end ? timeOnly(event.call_time_end) : (event.callEndTime || "");

    const currentMembershipId = event.membershipIds && event.membershipIds.length > 0 ? String(event.membershipIds[0]) : "all";

    setEditingEvent(event);
    setFormOpen(true);
    const initialForm = {
      title: event.title,
      date: eventDate,
      time: eventTime,
      endTime: eventEndTime,
      callTimeStart: callStart,
      callTimeEnd: callEnd,
      location: event.location,
      description: event.description,
      notificationMessage: event.notificationMessage || "",
      targetMembership: currentMembershipId,
      approvedBudget: event.approvedBudget !== null && event.approvedBudget !== undefined ? String(event.approvedBudget) : "",
      sendSms: false,
      postToFacebook: false,
      borrowedItems: (event.borrowedItems ?? []).map((bi) => ({
        inventoryItemId: bi.inventoryItemId,
        quantity: String(bi.quantity),
        units: Object.fromEntries(Object.entries(bi.units ?? {}).map(([k, v]) => [k, String(v)])) as Record<string, string>,
        photos: (bi.photos ?? []).map((p) => ({ ...p })),
      })),
    };
    setNewEvent(initialForm);
    setOriginalEventForm(JSON.stringify(initialForm));
    setTimeFieldErrors({});
  };

  // Nothing to submit if editing an event and the form still matches what
  // was loaded (title, schedule, borrowed items, everything).
  const isEventFormUnchanged = editingEvent
    ? JSON.stringify(newEvent) === originalEventForm
    : JSON.stringify(newEvent) === JSON.stringify(blankEventForm); // new event: nothing entered yet

  // Asks first (yellow warning) when the Add/Edit Event form has unsaved changes.
  const [confirmDiscardEvent, setConfirmDiscardEvent] = useState(false);
  const requestCloseEvent = () => {
    if (isSubmitting) return;
    if (!isEventFormUnchanged) { setConfirmDiscardEvent(true); return; }
    closeEventModal();
  };

  const closeEventModal = () => {
    if (isSubmitting) return;
    setFormOpen(false);
    setEditingEvent(null);
    setEquipmentOnly(false);
    setBorrowRules(null);
    setPhotoLog(null);
    setPhotoHistoryItem(null);
    setNewEvent(blankEventForm);
    setTimeFieldErrors({});
  };

  const [archivingEvent, setArchivingEvent] = useState(false);
  const [archiveSendSms, setArchiveSendSms] = useState(false);
  const [archivePostFb, setArchivePostFb] = useState(false);

  const eventBeingCancelled = eventToDelete !== null
    ? localEvents.find((e: any) => String(e.id) === String(eventToDelete))
      || pageEvents.find((e: any) => String(e.id) === String(eventToDelete))
      || (viewEv && String(viewEv.id) === String(eventToDelete) ? viewEv : null)
    : null;

  const archiveSubjectName = (eventBeingCancelled?.title || "Event").trim();
  const liveArchiveSmsPreview = `CANCELLED: ${archiveSubjectName} - This event has been cancelled. We apologize for the inconvenience.`;
  const liveArchiveFbTitle = `Event Cancelled: ${archiveSubjectName}`;
  const liveArchiveFbBody = `${archiveSubjectName} has been cancelled. We apologize for the inconvenience.`;

  const confirmDelete = async (reason: string) => {
    if (eventToDelete === null || archivingEvent) return;   // one archive at a time (a second click must not send it twice)
    const id = eventToDelete;
    const shouldSms = archiveSendSms;
    const shouldFb = archivePostFb;
    setArchivingEvent(true);
    
    try {
      const delRes = await onDeleteEvent(id, reason);
      const stillOut = typeof delRes === "number" ? delRes : Number(delRes?.itemsStillOut ?? 0);
      const preview = typeof delRes === "object" && delRes !== null ? delRes.announcementPreview ?? null : null;
      const confirmedSms = preview?.sms_text || liveArchiveSmsPreview;
      const confirmedFbTitle = preview?.facebook_title || liveArchiveFbTitle;
      const confirmedFbBody = preview?.facebook_body || liveArchiveFbBody;

      const channelNotes: string[] = [];
      if (shouldSms) {
        try {
          const smsRes = await api.post(`/events/${id}/dispatch-sms`, { message: confirmedSms });
          channelNotes.push(smsRes.data?.message || "SMS broadcast sent.");
        } catch (smsErr: any) {
          channelNotes.push(`SMS failed: ${smsErr?.response?.data?.message || "check SMS gateway"}`);
        }
      }
      if (shouldFb) {
        try {
          const fbRes = await api.post(`/events/${id}/dispatch-facebook`, {
            title: confirmedFbTitle,
            message: confirmedFbBody,
          });
          channelNotes.push(fbRes.data?.message || "Posted to Facebook Page.");
        } catch (fbErr: any) {
          channelNotes.push(`Facebook failed: ${fbErr?.response?.data?.message || "check Page token"}`);
        }
      }

      // Gone from every list right away (the cards, the totals, the calendar), then the page is reloaded
      // from the server so the numbers and the page count are exact.
      setLocalEvents(prev => prev.filter(e => String(e.id) !== String(id)));
      setPageEvents(prev => prev.filter(e => String(e.id) !== String(id)));
      setEventMeta(prev => ({ ...prev, total: Math.max(0, prev.total - 1) }));
      setEventsReloadTick((n) => n + 1);
      setEventToDelete(null);
      setArchiveSendSms(false);
      setArchivePostFb(false);
      // If the deleted event was the one open in the detail view, go back
      // to the grid instead of leaving a dead event on screen.
      if (viewEv && String(viewEv.id) === String(id)) setViewEv(null);
      const baseCancelMsg = stillOut > 0
        ? `${t("eventDeletedSuccess")} ${t("cancelItemsStillOutNote").replace("{n}", String(stillOut))}`
        : t("eventDeletedSuccess");
      setSuccessMessage(channelNotes.length > 0 ? `${baseCancelMsg} (${channelNotes.join(" · ")})` : baseCancelMsg);
      setShowSuccessModal(true);

    } catch (error: any) {
      setEventToDelete(null);
      setDeleteErrorMessage(error?.response?.data?.message || t("deleteEventFailed"));
    } finally {
      setArchivingEvent(false);
    }
  };

  const cancelDelete = () => setEventToDelete(null);

  const getMembersForEvent = (event: MyEvent) => {
    const membershipIds = event.membershipIds || [];
    if (membershipIds.length === 0) return residents;
    return residents.filter((r: any) => {
      if (Array.isArray(r.membershipIds))
        return r.membershipIds.some((id: any) => membershipIds.includes(id));
      return membershipIds.includes(r.membershipId);
    });
  };

  const getFullAttendanceList = (eventId: string | number, eligibleMembers: any[]) => {
    const recordsForEvent = liveAttendances[eventId] || attendanceRecords.filter((a: any) => a.eventId === eventId);

    const combinedList = recordsForEvent.map((record: any) => ({
      eventId: eventId,
      residentId: record.residentId,
      residentName: record.residentName,
      userCode: record.userCode || eligibleMembers.find((m: any) => m.id === record.residentId)?.user_code || "",
      timeIn: record.timeIn || "",
      timeOut: record.timeOut || ""
    }));

    eligibleMembers.forEach((member: any) => {
      if (!combinedList.some(item => item.residentId === member.id)) {
        const memberName = member.name || (member.first_name ? `${member.first_name} ${member.last_name}` : `Resident #${member.id}`);
        combinedList.push({
          eventId: eventId,
          residentId: member.id,
          residentName: memberName,
          userCode: member.user_code || "",
          timeIn: "",
          timeOut: ""
        });
      }
    });

    // Sort: Complete -> Incomplete -> Missed (who actually attended first),
    // then last name A-Z inside each group so a name is easy to find.
    const rank = (r: any) => (r.timeIn && r.timeOut ? 0 : r.timeIn || r.timeOut ? 1 : 2);
    const lastName = (name: string) => {
      const parts = String(name ?? "").trim().split(/\s+/);
      return (parts[parts.length - 1] || "").toLowerCase();
    };
    combinedList.sort((x: any, y: any) =>
      rank(x) - rank(y) ||
      lastName(x.residentName).localeCompare(lastName(y.residentName)) ||
      String(x.residentName).localeCompare(String(y.residentName))
    );

    return combinedList;
  };
  // "No scan" only means Missed once the event is over: before it starts the
  // row reads Upcoming, and while it is running, Ongoing.
  const getAttendanceStatus = (record: any) => {
    if (record.timeIn && record.timeOut) return { label: "Complete" };
    if (record.timeIn || record.timeOut) return { label: "Incomplete" };
    const ev = viewEv;
    if (ev) {
      const phase = getEventStatus(ev).label;
      if (phase === "Upcoming") return { label: "Upcoming" };
      if (phase === "Ongoing") return { label: "Ongoing" };
    }
    return { label: "Missed" };
  };

  // The status filter only offers what can exist for this event right now:
  // an event that hasn't started offers Upcoming (never Missed), a running one
  // offers Ongoing, and only a finished one offers Missed.
  const attendanceFilterOptions = (() => {
    const phase = viewEv ? getEventStatus(viewEv).label : "Past";
    const pending = phase === "Upcoming"
      ? [{ value: "upcoming", label: t("upcomingBadge") }]
      : phase === "Ongoing"
        ? [{ value: "ongoing", label: t("ongoingBadge") }]
        : [{ value: "missed", label: t("statusMissed") }];
    return [
      { value: "all", label: t("allStatus") },
      { value: "complete", label: t("statusComplete") },
      { value: "incomplete", label: t("statusIncomplete") },
      ...pending,
    ];
  })();

  // Attendance tab data -- keyed off the event currently open in the detail
  // view (`viewEv`) instead of a separate modal's own state, now that the
  // attendance table lives inside the Attendance tab rather than its own
  // popup.
  // The roster table is one server query (EventAttendanceController::getEventAttendees, paged=1):
  // name / ID search, status filter and paging all happen in the database.
  const [rosterRows, setRosterRows] = useState<any[]>([]);
  const [rosterPages, setRosterPages] = useState(1);
  const [rosterLoading, setRosterLoading] = useState(false);
  const rosterSeq = useRef(0);
  const fetchRoster = async (silent = false) => {
    if (!viewEv) return;
    const seq = ++rosterSeq.current;
    if (!silent) setRosterLoading(true);
    try {
      const res = await api.get(`/events/${viewEv.id}/attendances`, {
        params: {
          paged: 1,
          search: attendanceSearch.trim() || undefined,
          status: attendanceFilterOptions.some((o) => o.value === attendanceStatusFilter) ? attendanceStatusFilter : "all",
          page: attendanceCurrentPage,
          per_page: attendanceItemsPerPage,
        },
      });
      if (seq !== rosterSeq.current) return;
      const body = res.data;
      if (body.meta.last_page < attendanceCurrentPage) {
        setAttendanceCurrentPage(Math.max(1, body.meta.last_page));
        return;
      }
      setRosterRows((body.data ?? []).map((r: any) => ({ ...r, eventId: viewEv.id, timeIn: r.timeIn || "", timeOut: r.timeOut || "" })));
      setRosterPages(body.meta.last_page);
    } catch (error) {
      if (seq === rosterSeq.current) console.error("Failed to load the roster:", error);
    } finally {
      if (seq === rosterSeq.current) setRosterLoading(false);
    }
  };
  const fetchRosterRef = useRef(fetchRoster);
  fetchRosterRef.current = fetchRoster;
  useEffect(() => {
    if (!viewEv) return;
    const timer = setTimeout(() => fetchRosterRef.current(), 120);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewEv?.id, attendanceSearch, attendanceStatusFilter, attendanceCurrentPage]);
  // A scan lands (or the 20 s refresh brings new rows): refresh the table quietly.
  useEffect(() => {
    if (viewEv) fetchRosterRef.current(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveAttendances]);
  const paginatedAttendance = rosterRows;
  const attendanceTotalPages = viewEv ? rosterPages : 0;

  const fullAttendanceCountForTab = useMemo(() => {
    if (!viewEv) return 0;
    // Residents and the attendance rows arrive a moment after the event opens;
    // the server's own count is there from the start, so the tab never
    // begins at 0 and climbs.
    return Math.max(getFullAttendanceList(viewEv.id, getMembersForEvent(viewEv)).length, viewEv.attendanceCount ?? 0);
  }, [viewEv, liveAttendances]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Budget tab -------------------------------------------------------
  // The tab embeds the shared EventBudgetWorkspace (the very same component
  // the Budget & Expenses page uses), so an event's budget and expenses are
  // managed in one place and can be edited from either page. This just keeps
  // this page's copy of the event in step when the approved budget changes
  // there, so the Overview tile and the Edit Event form never show a stale
  // figure.
  const handleBudgetSummary = (summary: { approved_budget: number | string | null }) => {
    if (!viewEv) return;
    const next = summary.approved_budget === null || summary.approved_budget === undefined ? null : Number(summary.approved_budget);
    const cur = viewEv.approvedBudget === null || viewEv.approvedBudget === undefined ? null : Number(viewEv.approvedBudget);
    if (next === cur) return;
    const id = String(viewEv.id);
    setViewEv((prev) => (prev && String(prev.id) === id ? { ...prev, approvedBudget: next } : prev));
    setLocalEvents((prev) => prev.map((e) => (String(e.id) === id ? { ...e, approvedBudget: next } : e)));
  };

  // ---- Generate Report (per event) -- same Print & Export Options flow as
  // Reports & Analytics, scoped to the event open in the detail view.
  const [reportOpen, setReportOpen] = useState(false);
  const [reportSections, setReportSections] = useState<string[]>(EVENT_REPORT_SECTIONS.map((x) => x.key));
  const [reportAttendeeFilter, setReportAttendeeFilter] = useState<AttendeeFilter>("all");
  const [reportBusy, setReportBusy] = useState(false);
  const [reportConfirm, setReportConfirm] = useState<"pdf" | "word" | "csv" | null>(null);
  const [reportSuccess, setReportSuccess] = useState<"pdf" | "word" | "csv" | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);

  const openEventReport = () => {
    setReportSections(EVENT_REPORT_SECTIONS.map((x) => x.key));
    // Start from what the Attendance tab is showing: filtered to "Missed" -> the
    // report starts on "Absent" (the other statuses have no exact match, so "All").
    setReportAttendeeFilter(attendanceStatusFilter === "missed" ? "absent" : "all");
    setReportOpen(true);
  };

  const fetchEventReportBlob = async (format: "pdf" | "word" | "csv") => {
    if (!viewEv) throw new Error("no event");
    const params: Record<string, string> = {
      type: "attendance",
      event_id: String(viewEv.id),
      sections: reportSections.join(","),
    };
    if (reportSections.includes("records")) {
      params.event_ids = String(viewEv.id);
      params.attendee_filter = reportAttendeeFilter;
    }
    // Excel: the server sends this event's data and the browser builds the styled workbook.
    if (format === "csv") {
      const res = await api.get("/reports/export/csv", { params: { ...params, as: "json" } });
      const { buildReportWorkbookBlob } = await import("../../../lib/reportExcelExport");
      return buildReportWorkbookBlob(res.data);
    }
    const response = await api.get(`/reports/export/${format}`, { params, responseType: "blob" });
    const mime = format === "pdf"
      ? "application/pdf"
      : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    return new Blob([response.data], { type: mime });
  };

  const saveBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  const reportFileBase = () =>
    `${String(viewEv?.title ?? "event").replace(/[^\w\-]+/g, "_").replace(/^_+|_+$/g, "") || "event"}-report`;

  const isPhoneOrTabletDevice = () => {
    if (typeof navigator === "undefined") return false;
    const ua = navigator.userAgent || "";
    if (/Android|iPhone|iPad|iPod|Mobile|Tablet|Silk|Kindle/i.test(ua)) return true;
    if (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) return true;
    return typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse) and (hover: none)").matches;
  };

  // Desktop: the report is rendered by the browser itself in a hidden frame
  // on this very page and the print dialog opens straight away -- no new tab
  // and no blob: address. Printing the browser's own HTML (instead of a PDF
  // inside a frame) is what lets the page margins be exact, with no blank
  // band at the top. Phones/tablets can't print a hidden frame reliably, so
  // they open the PDF in the device's viewer instead (same as Reports).
  const handleEventReportPrint = async () => {
    const mobile = isPhoneOrTabletDevice();
    const win = mobile ? window.open("", "_blank") : null;
    setReportBusy(true);
    try {
      if (mobile) {
        const blob = await fetchEventReportBlob("pdf");
        const url = URL.createObjectURL(blob);
        if (win && !win.closed) win.location.href = url;
        else saveBlob(blob, `${reportFileBase()}.pdf`);
        window.setTimeout(() => URL.revokeObjectURL(url), 120000);
        setReportOpen(false);
        return;
      }
      const params: Record<string, string> = {
        type: "attendance",
        event_id: String(viewEv?.id ?? ""),
        sections: reportSections.join(","),
      };
      if (reportSections.includes("records")) {
        params.event_ids = String(viewEv?.id ?? "");
        params.attendee_filter = reportAttendeeFilter;
      }
      const response = await api.get("/reports/export/html", { params, responseType: "text", transformResponse: (d: any) => d });
      const html = String(response.data);
      const frame = document.createElement("iframe");
      frame.setAttribute("aria-hidden", "true");
      frame.style.cssText = "position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;";
      frame.onload = () => {
        window.setTimeout(async () => {
          try {
            // Wait for the seal image / fonts so the preview is complete.
            await (frame.contentDocument as any)?.fonts?.ready;
            frame.contentWindow?.focus();
            frame.contentWindow?.print();
          } catch {
            const blob = await fetchEventReportBlob("pdf");
            saveBlob(blob, `${reportFileBase()}.pdf`);
          }
          window.setTimeout(() => frame.remove(), 60000);
        }, 400);
      };
      frame.srcdoc = html;
      document.body.appendChild(frame);
      setReportOpen(false);
    } catch {
      win?.close();
      setReportError(t("downloadFailedMessage"));
    } finally {
      setReportBusy(false);
    }
  };

  const handleEventReportDownload = async (format: "pdf" | "word" | "csv") => {
    setReportBusy(true);
    try {
      const blob = await fetchEventReportBlob(format);
      saveBlob(blob, `${reportFileBase()}.${format === "pdf" ? "pdf" : format === "csv" ? "xlsx" : "docx"}`);
      setReportOpen(false);
      setReportSuccess(format);
    } catch {
      setReportError(t("downloadFailedMessage"));
    } finally {
      setReportBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {viewEv ? (
        (() => {
          const status = getEventStatus(viewEv);
          const coverageNames = getMembershipNames(viewEv);
          const coverageDisplay = coverageNames.length === 0 ? t("allResidentsCoverageLabel") : coverageNames.join(", ");
          const signedInCount = getFullAttendanceList(viewEv.id, getMembersForEvent(viewEv)).filter((a: any) => a.timeIn || a.timeOut).length;

          const tabs: { key: typeof detailTab; label: string; count?: number; Icon: any }[] = [
            { key: "overview", label: t("overviewTabLabel"), Icon: ClipboardList },
            { key: "attendance", label: t("attendanceTabLabel"), Icon: Users, count: status.label === "Upcoming" || signedInCount === 0 ? undefined : signedInCount },
            { key: "inventory", label: t("inventoryTabLabel"), Icon: Package, count: eventInventoryLoading ? (viewEv.inventoryCount ?? 0) : (eventInventory.items.length || viewEv.inventoryCount || 0) },
            { key: "budget", label: t("budgetTabLabel"), Icon: Wallet },
            { key: "feedback", label: t("feedbackTabLabel"), Icon: Star, count: eventFeedback.length },
          ];

          const eventActions = (
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await api.get(`/events/${viewEv.id}/announcement-preview`);
                        if (res.data?.announcement_preview) {
                          setAnnouncementPreview(res.data.announcement_preview);
                        }
                      } catch (err) {
                        setErrorMessage(apiErrorMessage(err, "Failed to load announcement preview."));
                        setShowErrorModal(true);
                      }
                    }}
                    title="Announcement Preview"
                    aria-label="Announcement Preview"
                    className="inline-flex shrink-0 whitespace-nowrap items-center justify-center max-sm:h-11 max-sm:w-11 max-sm:p-0 gap-2 rounded-full border border-[#4FBEB0]/40 mono-phone bg-[#4FBEB0]/15 px-5 py-2.5 text-[15px] font-semibold text-[#7DD8CB] shadow-sm transition hover:bg-[#4FBEB0]/25 active:scale-95"
                  >
                    <Megaphone className="h-4 w-4 shrink-0" /> <span className="max-sm:hidden">Announcement</span>
                  </button>
                  <button
                    onClick={() => startEditEvent(viewEv)}
                    disabled={isSubmitting || status.label === "Past"}
                    title={status.label === "Past" ? t("pastEventLockedHint") : status.label === "Ongoing" ? t("editEquipmentHint") : t("editTitle")}
                    aria-label={t("editTitle")}
                    className="btn-live-navy inline-flex shrink-0 whitespace-nowrap items-center justify-center max-sm:h-11 max-sm:w-11 max-sm:p-0 gap-2 rounded-full border border-[#1E3A5F] bg-[#1E3A5F] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm transition mono-phone hover:border-[#274A77] active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Pencil className="h-4 w-4 shrink-0" /> <span className="max-sm:hidden">{t("editTitle")}</span>
                  </button>
                  <button
                    onClick={() => setEventToDelete(viewEv.id)}
                    disabled={status.label === "Past"}
                    title={status.label === "Past" ? t("pastEventLockedHint") : status.label === "Ongoing" ? t("cancelRunningEventHint") : t("cancelEventTitle")}
                    aria-label={t("cancelEventTitle")}
                    className="inline-flex shrink-0 whitespace-nowrap items-center justify-center max-sm:h-11 max-sm:w-11 max-sm:p-0 gap-2 rounded-full border border-red-600 bg-red-600 px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm transition mono-phone hover:border-red-700 hover:bg-red-700 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <CalendarX className="h-4 w-4 shrink-0" /> <span className="max-sm:hidden">{t("cancelEventTitle")}</span>
                  </button>
                </div>
          );

          return (
            // Full-bleed dark navy wrapper -- same technique and palette as
            // the list view right below this (and the Dashboard/Residents/
            // Households pages), so the event detail reads as part of the
            // same system instead of the light page it used to be.
            <div className="-m-3 sm:-m-6 min-h-[calc(100dvh-73px)] dash-canvas tight-top p-4 sm:p-8">
            <div className="space-y-6">
              <div className="flex items-center justify-between gap-3 max-sm:hidden">
                <button
                  onClick={() => setViewEv(null)}
                  aria-label={t("backToEventsLabel")}
                  className="dash-tile inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold text-white/80 hover:text-white transition max-sm:hidden"
                >
                  <ChevronLeft className="h-4 w-4 max-sm:hidden" /><ArrowLeft className="hidden h-6 w-6 max-sm:block" aria-hidden="true" /><span className="max-sm:hidden">{t("backToEventsLabel")}</span>
                </button>
                <div className="sm:hidden">{eventActions}</div>
              </div>

              <div className="dash-card res-filter res-nogap max-sm:!mt-0 flex flex-col gap-4 rounded-[32px] p-5 sm:flex-row sm:items-start sm:justify-between sm:p-6">
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h1 className="font-display text-3xl font-extrabold tracking-tight text-white break-words max-sm:font-sans max-sm:text-[18px] max-sm:font-semibold max-sm:tracking-normal sm:text-4xl">{viewEv.title}</h1>
                    <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold shrink-0 ${statusPillClasses(chipKey(viewEv, status.label), true)}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${statusDotClasses(chipKey(viewEv, status.label), true)}`} />
                      {eventStatusChipLabel(chipKey(viewEv, status.label))}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-white/50 max-sm:flex-col max-sm:items-start max-sm:text-[12px] max-sm:text-white/60">
                    <span className="inline-flex items-center gap-1.5"><MapPin className="h-4 w-4 text-[#2E8E82] max-sm:text-white shrink-0" /> {viewEv.location}</span>
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="h-4 w-4 text-[#2E8E82] max-sm:text-white shrink-0" />
                      {(viewEv.startDate || viewEv.date)} · {formatTime12Hour(viewEv.startTime)}{viewEv.endTime ? ` – ${formatTime12Hour(viewEv.endTime)}` : ""}
                    </span>
                  </div>
                </div>
                <div className="max-sm:hidden">{eventActions}</div>
                <div className="sm:hidden -mt-1">{eventActions}</div><div className="h-3 sm:hidden" aria-hidden="true" />
              </div>

              <div className="dash-tile res-filter flex max-w-full items-center gap-1 overflow-x-auto rounded-full p-1 sm:inline-flex max-sm:justify-start max-sm:gap-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {tabs.map((tab) => (
                  <button
                    key={tab.key}
                    title={tab.label}
                    aria-label={tab.label}
                    onClick={() => { if (tab.key !== detailTab) flashDetail(); setDetailTab(tab.key); }}
                    className={`relative inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full transition max-sm:h-10 max-sm:flex-none max-sm:px-4 max-sm:text-[13px] sm:px-5 sm:py-2 text-[14px] font-semibold ${
                      detailTab === tab.key ? "flat-gray-phone bg-gradient-to-r from-[#0B0F14] to-[#18212B] !text-white shadow-sm" : "text-white/60 hover:text-white"
                    }`}
                  >
                    <span>{tab.label}<span className="max-sm:hidden">{tab.count !== undefined ? ` (${tab.count})` : ""}</span></span>
                    {tab.count !== undefined && tab.count > 0 && (
                      <span className={`inline-flex h-4 min-w-[1rem] items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none sm:hidden ${detailTab === tab.key ? "bg-white/25 text-white" : "bg-red-500 !text-white"}`}>{tab.count > 99 ? "99+" : tab.count}</span>
                    )}
                  </button>
                ))}
              </div>

              {detailTab === "overview" && (
                <div className="space-y-5">
                  {detailSwitching && (
                    <>
                      {/* Description card: small teal label, 3 text lines, then the notification box */}
                      <div className="dash-card rounded-[32px] p-5 sm:p-6">
                        <Skeleton className="h-3.5 w-28" />
                        <div className="mt-3 space-y-2.5">
                          <Skeleton className="h-4 w-full" />
                          <Skeleton className="h-4 w-11/12" />
                          <Skeleton className="h-4 w-2/3" />
                        </div>
                        <div className="mt-4 border-t border-white/10 pt-4">
                          <Skeleton className="h-3.5 w-40" />
                          <Skeleton className="mt-2 h-14 w-full rounded-xl" />
                        </div>
                      </div>
                      {/* 3 stat cards: icon on top, big number, label */}
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        {[0, 1, 2].map((k) => (
                          <div key={k} className="dash-card flex items-center gap-3.5 rounded-[24px] p-4 sm:block sm:rounded-[30px] sm:p-5">
                            <Skeleton className="h-12 w-12 shrink-0 rounded-2xl sm:h-5 sm:w-5 sm:rounded-md" />
                            <div className="min-w-0 flex-1">
                              <Skeleton className="h-8 w-24 rounded-lg sm:mt-3" />
                              <Skeleton className="mt-2 h-3 w-28" />
                            </div>
                          </div>
                        ))}
                      </div>
                      {/* 2 pill buttons: Broadcast SMS + Generate Report */}
                      <div className="flex flex-wrap gap-3">
                        <Skeleton className="h-11 w-44 rounded-full" />
                        <Skeleton className="h-11 w-48 rounded-full" />
                      </div>
                    </>
                  )}
                  <div className={`dash-card res-filter rounded-[32px] p-5 sm:p-6 ${detailSwitching ? "hidden" : ""}`}>
                    <h3 className="text-[13px] font-bold uppercase tracking-wide text-[#2E8E82] max-sm:text-[12px] max-sm:font-semibold max-sm:text-white mb-2">{t("descriptionLabel")}</h3>
                    <p className="text-[15px] text-white leading-relaxed whitespace-pre-wrap max-sm:text-[13px]">{viewEv.description || t("noDescription")}</p>
                    {viewEv.notificationMessage && (
                      <div className="mt-4 pt-4 border-t border-white/10">
                        <h4 className="text-[13px] font-bold uppercase tracking-wide text-[#2E8E82] max-sm:text-[12px] max-sm:font-semibold max-sm:text-white mb-1.5">{t("notificationPreview")}</h4>
                        <p className="text-[15px] text-[#2E8E82] bg-[#4FBEB0]/10 rounded-xl p-3 max-sm:!bg-transparent max-sm:!p-0 max-sm:text-[13px] max-sm:text-white">{viewEv.notificationMessage}</p>
                      </div>
                    )}
                  </div>

                  <div className={`dash-card divide-y divide-white/10 rounded-[24px] px-4 sm:hidden ${detailSwitching ? "hidden" : ""}`}>
                    {([
                      { Icon: Users, label: t("coverageStatLabel"), value: coverageDisplay, onClick: undefined as undefined | (() => void) },
                      { Icon: Wallet, label: t("approvedBudgetStatLabel"), value: viewEv.approvedBudget !== null && viewEv.approvedBudget !== undefined ? `₱${Number(viewEv.approvedBudget).toLocaleString()}` : "—", onClick: () => setDetailTab("budget") },
                      { Icon: ClipboardList, label: t("attendeesStatLabel"), value: String(signedInCount), onClick: undefined as undefined | (() => void) },
                    ]).map((row) => (
                      <button key={row.label} type="button" onClick={row.onClick} disabled={!row.onClick} className="flex w-full items-center gap-3 py-3.5 text-left disabled:cursor-default">
                        <row.Icon className="h-5 w-5 shrink-0 text-white/70" />
                        <span className="min-w-0 flex-1 text-[13px] text-white/60">{row.label}</span>
                        <span className="text-[14px] font-semibold text-white">{row.value}</span>
                      </button>
                    ))}
                  </div>

                  <div className={`report-stagger grid grid-cols-1 gap-4 sm:grid-cols-3 max-sm:hidden ${detailSwitching ? "hidden" : ""}`}>
                    <KpiCard value={coverageDisplay} label={t("coverageStatLabel")} icon={Users} gradient="" className="!shadow-[0_14px_34px_rgba(15,23,42,0.18)] max-sm:[&_svg]:!text-white" />
                    <KpiCard
                      value={viewEv.approvedBudget !== null && viewEv.approvedBudget !== undefined ? `₱${Number(viewEv.approvedBudget).toLocaleString()}` : "—"}
                      label={t("approvedBudgetStatLabel")}
                      icon={Wallet}
                      gradient=""
                      className="!shadow-[0_14px_34px_rgba(15,23,42,0.18)] max-sm:[&_svg]:!text-white"
                      onClick={() => setDetailTab("budget")}
                    />
                    <KpiCard value={signedInCount} label={t("attendeesStatLabel")} icon={ClipboardList} gradient="" className="!shadow-[0_14px_34px_rgba(15,23,42,0.18)] max-sm:[&_svg]:!text-white" />
                  </div>

                  <div className={`flex flex-wrap gap-3 max-sm:flex-col ${detailSwitching ? "hidden" : ""}`}>
                    <button
                      type="button"
                      disabled
                      title={t("featureComingSoonHint")}
                      className="dash-tile inline-flex items-center gap-2 rounded-full text-white/45 px-5 py-2.5 text-[15px] font-semibold opacity-80 cursor-not-allowed max-sm:order-2 max-sm:h-12 max-sm:w-full max-sm:justify-center max-sm:text-[13px]"
                    >
                      <Megaphone className="h-4 w-4" /> {t("broadcastSmsButton")}
                    </button>
                    <button
                      type="button"
                      onClick={openEventReport}
                      className="btn-live-navy edit-flat-phone inline-flex items-center gap-2 rounded-full border border-[#1E3A5F] bg-[#1E3A5F] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm transition hover:border-[#274A77] active:scale-95 max-sm:h-12 max-sm:w-full max-sm:justify-center max-sm:text-[14px]"
                    >
                      <ClipboardList className="h-4 w-4" /> {t("generateReportButton")}
                    </button>

                    {reportOpen && (
                      <ReportGenerateDrawer
                        initialFormat="pdf"
                        reportLabel={viewEv.title}
                        scopeText={String(viewEv.date ?? "")}
                        sections={EVENT_REPORT_SECTIONS}
                        selected={reportSections}
                        onSelectedChange={setReportSections}
                        recordEvents={[{
                          id: String(viewEv.id),
                          name: viewEv.title,
                          date: viewEv.date,
                          status: status.label,
                          eligible: fullAttendanceCountForTab,
                          attended: signedInCount,
                        }]}
                        recordIds={[String(viewEv.id)]}
                        onRecordIdsChange={() => {}}
                        attendeeFilter={reportAttendeeFilter}
                        onAttendeeFilterChange={setReportAttendeeFilter}
                        singleEvent
                        previewParams={{
                          type: "attendance",
                          event_id: String(viewEv.id),
                          sections: reportSections.join(","),
                          ...(reportSections.includes("records") ? { event_ids: String(viewEv.id), attendee_filter: reportAttendeeFilter } : {}),
                        }}
                        busy={reportBusy}
                        onClose={() => setReportOpen(false)}
                        onGenerate={(format: ReportFormat) => { if (format === "print") handleEventReportPrint(); else setReportConfirm(format); }}
                        t={t}
                      />
                    )}
                    <ConfirmDialog
                      open={reportConfirm !== null}
                      icon={<Download className="h-9 w-9" />}
                      title={t("confirmDownloadReportTitle")}
                      body={reportConfirm === "word" ? t("confirmDownloadReportBodyWord") : reportConfirm === "csv" ? t("confirmDownloadReportBodyCsv") : t("confirmDownloadReportBodyPdf")}
                      cancelLabel={t("cancelLabel")}
                      confirmLabel={t("downloadLabel")}
                      z={9999}
                      onCancel={() => setReportConfirm(null)}
                      onConfirm={() => {
                        const format = reportConfirm;
                        setReportConfirm(null);
                        if (format) handleEventReportDownload(format);
                      }}
                    />
                    <StatusModal
                      open={reportSuccess !== null}
                      type="success"
                      title={t("downloadSuccessTitle")}
                      message={reportSuccess === "word" ? t("downloadSuccessWordMessage") : reportSuccess === "csv" ? t("downloadSuccessCsvMessage") : t("downloadSuccessPdfMessage")}
                      okLabel={t("okLabel")}
                      onClose={() => setReportSuccess(null)}
                    />
                    <StatusModal
                      open={reportError !== null}
                      type="error"
                      title={t("errorLabel")}
                      message={reportError ?? ""}
                      okLabel={t("okLabel")}
                      onClose={() => setReportError(null)}
                    />
                  </div>
                </div>
              )}

              {detailTab === "attendance" && status.label === "Upcoming" && (
                <p className="py-10 text-center text-[13px] leading-relaxed text-white/60 sm:text-[15px]">{t("attendanceNotStartedYet")}</p>
              )}

              {detailTab === "attendance" && status.label !== "Upcoming" && (
                <div className="dash-card space-y-5 rounded-2xl p-4 max-sm:space-y-0 max-sm:px-4 max-sm:py-0 sm:rounded-[2rem] sm:p-6">
                  {/* Phones: the header search icon opens this (search + status filter). */}
                  <PhonePageSearch
                    value={attendanceSearch}
                    onChange={setAttendanceSearch}
                    placeholder={t("searchResidentNamePlaceholder")}
                    recentKey="staff-event-attendance"
                    resultCount={paginatedAttendance.length}
                    chips={[{ key: "status", label: t("statusColumn"), value: attendanceStatusFilter, defaultValue: "all", onChange: setAttendanceStatusFilter, options: attendanceFilterOptions }] as MailChip[]}
                  />
                  {/* Same search bar card/input pattern as the Residents,
                      Households, Memberships and main Events search --
                      the status filter sits alongside it, unchanged. */}
                  <div className="max-sm:hidden">
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="relative min-w-0 flex-1 basis-[180px] sm:min-w-[220px]">
                        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40" />
                        <input
                          type="text"
                          value={attendanceSearch}
                          onChange={(e) => setAttendanceSearch(e.target.value)}
                          placeholder={t("searchResidentNamePlaceholder")}
                          className="phone-search h-11 max-sm:h-12 w-full rounded-full border border-white/10 bg-white/[0.03] pl-11 max-sm:pl-12 pr-[4.5rem] text-sm max-sm:text-[15px] text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/20 focus:border-[#4FBEB0]/50"
                        />
                        {attendanceSearch && (
                          <button
                            type="button"
                            onClick={() => setAttendanceSearch("")}
                            aria-label={t("clearSearchAria")}
                            title={t("clearLabel")}
                            className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center justify-center rounded-full border border-white/10 bg-[#0A0E1A] px-3 py-1 text-xs font-bold text-white shadow-sm transition hover:bg-[#161C2E]"
                          >
                            {t("clearLabel")}
                          </button>
                        )}
                      </div>
                      <div className="shrink-0">
                        <FilterDropdown
                          value={attendanceStatusFilter}
                          onChange={setAttendanceStatusFilter}
                          options={attendanceFilterOptions}
                          iconOnlyOnMobile
                          className="h-11 pl-9 pr-8"
                          icon={<Filter className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#4FBEB0] pointer-events-none" />}
                          dark
                        />
                      </div>
                    </div>
                  </div>

                  <div className="sm:hidden">
                    {(detailSwitching || attendanceFiltering || rosterLoading) ? (
                      <div className="space-y-4">
                        {Array.from({ length: 5 }).map((_, i) => (<div key={i} className="space-y-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-1/2" /></div>))}
                      </div>
                    ) : paginatedAttendance.length === 0 ? (
                      <p className="py-4 text-left text-[13px] text-white/60">{t("noMatchingRecords")}</p>
                    ) : (
                      <ul className="divide-y divide-white/10">
                        {paginatedAttendance.map((record: any, i: number) => {
                          const recStatus = getAttendanceStatus(record);
                          return (
                            <li key={i} className="py-2">
                              <div className="flex items-start justify-between gap-3">
                                <p className="min-w-0 text-[14px] font-semibold text-white">{highlightAttendanceText(record.residentName, attendanceSearch)}</p>
                                <span className="shrink-0 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-white/80">{attendanceStatusLabel(recStatus.label)}</span>
                              </div>
                              <p className="mt-0.5 font-mono text-[12px] text-white/50">{record.userCode ? record.userCode : "—"}</p>
                              <div className="mt-1 flex gap-5 text-[12px] text-white/70">
                                <span className="flex items-center gap-1.5"><LogIn className="h-3.5 w-3.5 text-white/60" />{record.timeIn ? formatTime12Hour(record.timeIn) : "—"}</span>
                                <span className="flex items-center gap-1.5"><LogOut className="h-3.5 w-3.5 text-white/60" />{record.timeOut ? formatTime12Hour(record.timeOut) : "—"}</span>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  <div className="w-full overflow-x-auto rounded-2xl border border-white/10 max-sm:hidden">
                    <table className="rtable w-full text-base min-w-[680px]">
                      <thead className="bg-white/[0.06] sticky top-0 z-10">
                        <tr>
                          <th className="text-left px-5 py-3.5 text-xs font-bold uppercase tracking-wide text-white/60 w-[20%]">{t("idNumberColumn")}</th>
                          <th className="text-left px-5 py-3.5 text-xs font-bold uppercase tracking-wide text-white/60 w-[28%]">{t("residentNameColumn")}</th>
                          <th className="text-left px-5 py-3.5 text-xs font-bold uppercase tracking-wide text-white/60 w-[20%]">{t("timeInColumn")}</th>
                          <th className="text-left px-5 py-3.5 text-xs font-bold uppercase tracking-wide text-white/60 w-[20%]">{t("timeOutColumn")}</th>
                          <th className="text-left px-5 py-3.5 text-xs font-bold uppercase tracking-wide text-white/60 w-[12%]">{t("statusColumn")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detailSwitching || attendanceFiltering || rosterLoading ? (
                          Array.from({ length: 6 }).map((_, i) => (
                            <tr key={`sk-${i}`} className="border-t border-white/[0.06]">
                              <td className="px-5 py-4"><Skeleton className="h-4 w-8" /></td>
                              <td className="px-5 py-4"><Skeleton className="h-4 w-3/4" /></td>
                              <td className="px-5 py-4"><Skeleton className="h-4 w-20" /></td>
                              <td className="px-5 py-4"><Skeleton className="h-4 w-20" /></td>
                              <td className="px-5 py-4"><Skeleton className="h-6 w-20 rounded-full" /></td>
                            </tr>
                          ))
                        ) : paginatedAttendance.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="p-6 text-center text-white/40 italic bg-white/[0.03]">
                              {t("noMatchingRecords")}
                            </td>
                          </tr>
                        ) : (
                          paginatedAttendance.map((record: any, i: number) => {
                            const recStatus = getAttendanceStatus(record);
                            let statusColor = "text-white/50 bg-white/10";
                            if (recStatus.label === "Complete") statusColor = "text-[#7DD8CB] bg-[#4FBEB0]/15";
                            if (recStatus.label === "Incomplete") statusColor = "text-gold-300 bg-gold-400/15";
                            if (recStatus.label === "Missed") statusColor = "text-red-400 bg-red-500/15";
                            if (recStatus.label === "Upcoming") statusColor = "text-[#4A90B8] bg-[#146088]/15";
                            if (recStatus.label === "Ongoing") statusColor = "text-[#7DD8CB] bg-[#4FBEB0]/15";

                            return (
                              <tr key={i} className="border-t border-white/10 hover:bg-[#4FBEB0]/[0.06] transition-colors">
                                <td className="px-5 py-5 font-mono text-[15px] text-white/80">{record.userCode ? highlightAttendanceText(record.userCode, attendanceSearch) : "—"}</td>
                                <td className="px-5 py-5 text-white">{highlightAttendanceText(record.residentName, attendanceSearch)}</td>
                                <td className="px-5 py-5 text-white">
                                  {record.timeIn ? (
                                    <span className="flex items-center gap-2">
                                      <LogIn className="h-[18px] w-[18px] text-[#4FBEB0]" />
                                      {formatTime12Hour(record.timeIn)}
                                    </span>
                                  ) : "—"}
                                </td>
                                <td className="px-5 py-5 text-white">
                                  {record.timeOut ? (
                                    <span className="flex items-center gap-2">
                                      <LogOut className="h-[18px] w-[18px] text-red-400" />
                                      {formatTime12Hour(record.timeOut)}
                                    </span>
                                  ) : "—"}
                                </td>
                                <td className="px-5 py-5">
                                  <span className={`px-3 py-1 rounded-full text-sm font-medium ${statusColor}`}>
                                    {attendanceStatusLabel(recStatus.label)}
                                  </span>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  <p className="mt-2 text-xs text-white/40 max-sm:hidden">
                    {t("pageOfLabel")} {attendanceCurrentPage} {t("ofPagesLabel")} {Math.max(1, attendanceTotalPages)} • {paginatedAttendance.length} {t("recordsShownLabel")}
                  </p>

                  {/* PAGINATION - ← 1 → STYLE (SINGLE NUMBER, RIGHT ALIGNED) */}
                  <div className="flex justify-end mt-4 max-sm:hidden">
                    {attendanceTotalPages > 1 && (detailSwitching || attendanceFiltering ? null : (
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => { flashDetail(); setAttendanceCurrentPage(p => Math.max(1, p - 1)); }}
                            disabled={attendanceCurrentPage === 1}
                            className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
                          >
                            ←
                          </button>
                          <span className="h-8 w-8 rounded-full bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm flex items-center justify-center text-sm font-bold">
                            {attendanceCurrentPage}
                          </span>
                          <button
                            onClick={() => { flashDetail(); setAttendanceCurrentPage(p => Math.min(attendanceTotalPages, p + 1)); }}
                            disabled={attendanceCurrentPage === attendanceTotalPages}
                            className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
                          >
                            →
                          </button>
                        </div>
                    ))}
                  </div>
                </div>
              )}

              {detailTab === "inventory" && (
                <div className="space-y-5">
                  {eventInventoryLoading || detailSwitching ? (
                    <div className="dash-card rounded-[28px] p-5 space-y-3">
                      {[0, 1, 2].map((k) => <Skeleton key={k} className="h-16 w-full rounded-xl" />)}
                    </div>
                  ) : eventInventory.items.length === 0 ? (
                    <div className="dash-card rounded-[28px] p-8 text-center text-white/55">
                      {t("eventInventoryEmpty")}
                    </div>
                  ) : (
                    <>
                      {(() => {
                        const items = eventInventory.items;
                        const totalAll = items.reduce((a, r) => a + r.total, 0);
                        const outAll = items.reduce((a, r) => a + r.out, 0);
                        const backAll = items.reduce((a, r) => a + r.returned, 0);
                        // Units that never came back are shown neutrally: they are tracked on the item (Inventory),
                        // not held against this event.
                        const notBackAll = items.reduce((a, r) => a + r.lost, 0);
                        const pctOf = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : 0);
                        const doneItems = items.filter((r) => r.out === 0).length;
                        const visible = items
                          .filter((r) => (invFilter === "out" ? r.out > 0 : invFilter === "done" ? r.out === 0 : true))
                          .sort((x, y) => Number(y.out > 0) - Number(x.out > 0)); // items still out first
                        return (
                          <>
                            {/* Phones: one simple summary, no ring and no boxes. */}
                            <div className="pb-6 sm:hidden">
                              <h2 className="text-[16px] font-semibold text-white">
                                {outAll === 0 ? t("eventInventoryStatusReturned") : `${outAll} ${t("eventInventoryStillOut")}`}
                              </h2>
                              <p className="mt-0.5 text-[12px] text-white/60">
                                {t("eventInventoryItemsDone").replace("{a}", String(doneItems)).replace("{b}", String(items.length))}
                                {notBackAll > 0 ? ` · ${t("eventInventoryNotBackShort").replace("{n}", String(notBackAll))}` : ""}
                              </p>
                              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                                <div className="h-full rounded-full bg-white" style={{ width: `${pctOf(backAll, totalAll)}%` }} />
                              </div>
                              <p className="mt-1 text-[11px] text-white/50">{pctOf(backAll, totalAll)}% {t("eventInventoryPctReturned")}</p>
                              <div className="mt-4 grid grid-cols-3 divide-x divide-white/10 text-center">
                                {([
                                  [t("eventInventoryBorrowed"), totalAll],
                                  [t("eventInventoryStillOut"), outAll],
                                  [t("eventInventoryReturned"), backAll],
                                ] as const).map(([label, value]) => (
                                  <div key={label} className="px-1">
                                    <p className="text-[20px] font-semibold leading-none tabular-nums text-white">{value}</p>
                                    <p className="mt-1.5 text-[11px] text-white/60">{label}</p>
                                  </div>
                                ))}
                              </div>
                            </div>

                            <div className="dash-card rounded-[28px] p-5 max-sm:hidden sm:rounded-[32px] sm:p-8">
                              <div className="flex flex-col items-center gap-5 sm:gap-8 md:flex-row">
                                <div className="relative flex h-32 w-32 shrink-0 items-center justify-center sm:h-44 sm:w-44">
                                  <svg viewBox="0 0 160 160" className="absolute inset-0 -rotate-90">
                                    <circle cx="80" cy="80" r="68" fill="none" stroke="rgba(46,142,130,0.18)" strokeWidth="14" />
                                    <circle cx="80" cy="80" r="68" fill="none" stroke="#2E8E82" strokeWidth="14" strokeLinecap="round" strokeDasharray={`${2 * Math.PI * 68 * pctOf(backAll, totalAll) / 100} ${2 * Math.PI * 68}`} />
                                  </svg>
                                  <div className="text-center">
                                    <p className="font-display text-3xl font-extrabold leading-none text-white sm:text-4xl">{pctOf(backAll, totalAll)}%</p>
                                    <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-white/50">{t("eventInventoryPctReturned")}</p>
                                  </div>
                                </div>
                                <div className="w-full min-w-0 flex-1 text-center md:text-left">
                                  <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#2E8E82]">{t("eventInventoryProgress")}</p>
                                  <h2 className="mt-1 font-display text-xl font-extrabold leading-tight text-white sm:text-3xl">
                                    {outAll === 0 ? t("eventInventoryStatusReturned") : `${outAll} ${t("eventInventoryStillOut")}`}
                                  </h2>
                                  <p className="mt-1 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm text-white/55 md:justify-start">
                                    <span>{t("eventInventoryItemsDone").replace("{a}", String(doneItems)).replace("{b}", String(items.length))}</span>
                                    {notBackAll > 0 && (
                                      <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-bold text-white/70" title={t("eventInventoryNotBackNote").replace("{n}", String(notBackAll))}>
                                        {t("eventInventoryNotBackShort").replace("{n}", String(notBackAll))}
                                      </span>
                                    )}
                                  </p>
                                  <div className="mt-4 grid grid-cols-1 gap-2.5 sm:mt-5 sm:grid-cols-3 sm:gap-3">
                                    {([
                                      { label: t("eventInventoryBorrowed"), value: totalAll, Icon: Package, warn: false },
                                      { label: t("eventInventoryStillOut"), value: outAll, Icon: Clock, warn: outAll > 0 },
                                      { label: t("eventInventoryReturned"), value: backAll, Icon: CheckCircle2, warn: false },
                                    ] as const).map(({ label, value, Icon, warn }) => (
                                      <div key={label} className="dash-card flex items-center gap-3 rounded-2xl p-3 text-left !shadow-[0_14px_34px_rgba(15,23,42,0.18)] sm:block sm:p-3.5">
                                        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${warn ? "bg-[#F5C451]/25" : "bg-[#4FBEB0]/15"}`}>
                                          <Icon className={`h-[18px] w-[18px] ${warn ? "text-[#B7841A]" : "text-[#2E8E82]"}`} />
                                        </span>
                                        <p className="font-display text-2xl font-extrabold leading-none tabular-nums text-white max-sm:order-last max-sm:ml-auto sm:mt-2.5 sm:text-3xl">{value}</p>
                                        <p className="text-[11px] font-bold uppercase tracking-wide text-white/55 max-sm:flex-1 sm:mt-1">{label}</p>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-wrap gap-2 max-sm:!mt-14" role="group" aria-label={t("inventoryTabLabel")}>
                              {([
                                ["all", t("eventInventoryFilterAll"), items.length],
                                ["out", t("eventInventoryFilterOut"), items.length - doneItems],
                                ["done", t("eventInventoryFilterDone"), doneItems],
                              ] as const).map(([k, label, n]) => (
                                <button
                                  key={k}
                                  type="button"
                                  aria-pressed={invFilter === k}
                                  onClick={() => setInvFilter(k)}
                                  className={`rounded-full px-4 py-1.5 text-sm font-semibold transition max-sm:text-[13px] ${
                                    invFilter === k ? "flat-gray-phone bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm" : "dash-tile text-white/70 hover:text-white"
                                  }`}
                                >
                                  {label} <span className="ml-1 opacity-70">{n}</span>
                                </button>
                              ))}
                            </div>

                            <div className="dash-card divide-y divide-white/10 rounded-2xl px-4 sm:hidden">
                              {visible.length === 0 && <p className="py-4 text-[13px] text-white/60">{t("eventInventoryFilterEmpty")}</p>}
                              {visible.map((row) => (
                                <div key={row.inventory_item_id} className="py-3">
                                  <div className="flex items-center gap-3">
                                    {row.photo_url ? (
                                      <button type="button" onClick={() => setInvPhoto({ url: row.photo_url!, name: tc(row.name, language as any), urls: [row.photo_url!] })} className="h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-white/10">
                                        <img src={row.photo_url} alt={row.name} className="h-full w-full object-cover" />
                                      </button>
                                    ) : (
                                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/10"><Package className="h-5 w-5 text-white/70" /></span>
                                    )}
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate text-[14px] font-semibold text-white">{tc(row.name, language as any)}</p>
                                      <p className="text-[12px] text-white/60">{t("eventInventoryReturned")} {row.returned} / {row.total}</p>
                                    </div>
                                    <span className="shrink-0 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-white/80">
                                      {row.status === "returned" ? t("eventInventoryStatusReturned") : row.status === "settled" ? t("eventInventoryStatusSettled") : row.status === "partial" ? t("eventInventoryStatusPartial") : t("eventInventoryStatusBorrowed")}
                                    </span>
                                  </div>
                                  <p className="mt-2 text-[12px] text-white/70">
                                    {t("eventInventoryStillOut")} <span className="font-semibold text-white">{row.out}</span>
                                    {row.out > 0 ? ` (${BORROW_CONDITIONS.filter((c) => (row.out_units[c.label.replace("condition", "")] ?? 0) > 0).map((c) => `${row.out_units[c.label.replace("condition", "")]} ${t(c.label)}`).join(", ")})` : ""}
                                    <span className="mx-2 text-white/30">|</span>
                                    {t("eventInventoryReturned")} <span className="font-semibold text-white">{row.returned}</span>
                                  </p>
                                </div>
                              ))}
                            </div>

                            <div className="grid gap-4 max-sm:hidden xl:grid-cols-2">
                              {visible.length === 0 && (
                                <div className="dash-card rounded-[28px] p-6 text-center text-white/50 xl:col-span-2">
                                  {t("eventInventoryFilterEmpty")}
                                </div>
                              )}
                              {visible.map((row) => {
                                const pct = pctOf(row.returned, row.total);
                                const notBackPct = pctOf(row.lost, row.total);
                                return (
                                  <div key={row.inventory_item_id} className="dash-card rounded-[28px] p-5 sm:p-6">
                                    <div className="flex flex-wrap items-center gap-3">
                                      {row.photo_url ? (
                                        <button
                                          type="button"
                                          onClick={() => setInvPhoto({ url: row.photo_url!, name: tc(row.name, language as any), urls: [row.photo_url!] })}
                                          className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-white/10 transition hover:border-[#4FBEB0]/60"
                                        >
                                          <img src={row.photo_url} alt={row.name} className="h-full w-full object-cover" />
                                          <span className="absolute bottom-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur"><Eye className="h-3 w-3" /></span>
                                        </button>
                                      ) : (
                                        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-[#4FBEB0]/15">
                                          <Package className="h-6 w-6 text-[#7DD8CB]" />
                                        </span>
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <p className="truncate text-base font-bold text-white">{tc(row.name, language as any)}</p>
                                        <p className="text-xs text-white/50">
                                          {t("eventInventoryReturned")}: <span className="font-bold text-white">{row.returned}</span> / {row.total}
                                          <span className="ml-2 text-white/40">{pct}%</span>
                                        </p>
                                      </div>
                                      {(row.damaged ?? 0) > 0 && (
                                        <span className="rounded-full bg-amber-500/15 px-3 py-1 text-xs font-bold text-amber-300">
                                          {t("damagedSoFarChip").replace("{n}", String(row.damaged))}
                                        </span>
                                      )}
                                      {row.lost > 0 && (
                                        <span
                                          className="rounded-full bg-white/10 px-3 py-1 text-xs font-bold text-white/70"
                                          title={t("eventInventoryNotBackChip").replace("{n}", String(row.lost))}
                                        >
                                          {t("eventInventoryNotBackShort").replace("{n}", String(row.lost))}
                                        </span>
                                      )}
                                      <span className={`rounded-full px-3 py-1 text-xs font-bold ${
                                        row.status === "returned" ? "bg-[#4FBEB0]/15 text-[#7DD8CB]" : row.status === "settled" ? "bg-white/10 text-white/70" : row.status === "partial" ? "bg-gold-400/15 text-gold-300" : "bg-[#8A3D2C]/25 text-[#E2A088]"
                                      }`}>
                                        {row.status === "returned" ? t("eventInventoryStatusReturned") : row.status === "settled" ? t("eventInventoryStatusSettled") : row.status === "partial" ? t("eventInventoryStatusPartial") : t("eventInventoryStatusBorrowed")}
                                      </span>
                                    </div>


                                    <div className="mt-4 flex flex-wrap items-center gap-2.5">
                                      {([["out", t("eventInventoryStillOut"), Clock], ["returned", t("eventInventoryReturned"), CheckCircle2]] as const).map(([k, title, KIcon]) => {
                                        const units = k === "out" ? row.out_units : row.returned_units;
                                        const total = k === "out" ? row.out : row.returned;
                                        return (
                                          <div key={k} className="dash-tile inline-flex flex-wrap items-center gap-2 rounded-full py-1.5 pl-1.5 pr-4">
                                            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#4FBEB0]/15"><KIcon className="h-4 w-4 text-[#2E8E82]" /></span>
                                            <span className="text-xs font-bold uppercase tracking-wide text-white/55">{title}</span>
                                            <span className="font-display text-lg font-extrabold tabular-nums leading-none text-white">{total}</span>
                                            {total > 0 && BORROW_CONDITIONS.filter((c) => (units[c.label.replace("condition", "")] ?? 0) > 0).map((c) => (
                                              <span key={c.key} className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${c.chip}`}>
                                                {units[c.label.replace("condition", "")]} {t(c.label)}
                                              </span>
                                            ))}
                                          </div>
                                        );
                                      })}
                                    </div>

                                  </div>
                                );
                              })}
                            </div>
                          </>
                        );
                      })()}

                      {eventInventory.returns.length > 0 && (
                        <div className="dash-card rounded-[28px] p-5 sm:p-6 max-sm:rounded-2xl max-sm:px-4 max-sm:py-3">
                          <h3 className="mb-4 font-display text-xl font-extrabold text-white max-sm:mb-1 max-sm:font-sans max-sm:text-[14px] max-sm:font-semibold">{t("eventInventoryReturnLog")}</h3>
                          <div className="relative space-y-3 pl-7 max-sm:space-y-0 max-sm:divide-y max-sm:divide-white/10 max-sm:pl-0 max-sm:before:hidden before:absolute before:bottom-2 before:left-[9px] before:top-2 before:w-px before:bg-white/15">
                            {eventInventory.returns.map((r) => {
                              const photos = r.evidence_photo_urls ?? [];
                              const itemName = tc(r.name, language as any);
                              return (
                                <div key={r.id} className="dash-tile relative rounded-2xl p-4 flex items-start gap-4 max-sm:!rounded-none max-sm:!border-0 max-sm:!bg-transparent max-sm:!px-0 max-sm:!shadow-none">
                                  <span className="absolute -left-[26px] top-6 h-3 w-3 rounded-full border-2 border-white bg-[#2E8E82] shadow max-sm:hidden" />
                                  {r.photo_url ? (
                                    <button
                                      type="button"
                                      onClick={() => setInvPhoto({ url: r.photo_url!, name: itemName, urls: [r.photo_url!] })}
                                      className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-white/10 hover:border-[#4FBEB0]/60 transition"
                                    >
                                      <img src={r.photo_url} alt={r.name} className="h-full w-full object-cover" />
                                    <span className="absolute bottom-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur"><Eye className="h-3 w-3" /></span>
                                    </button>
                                  ) : (
                                    <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-[#4FBEB0]/15">
                                      <Package className="h-6 w-6 text-[#7DD8CB]" />
                                    </span>
                                  )}
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                                      <p className="text-base font-bold text-white truncate">{r.quantity}&times; {itemName}</p>
                                      <span className="text-xs text-white/45">
                                        {r.released_by ? `${r.released_by} \u00b7 ` : ""}{new Date(r.released_at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}
                                      </span>
                                    </div>
                                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                                      {BORROW_CONDITIONS.filter((c) => (r.units[c.label.replace("condition", "")] ?? 0) > 0).map((c) => (
                                        <span key={c.key} className={`rounded-full px-3 py-1 text-xs font-semibold ${c.chip}`}>
                                          {r.units[c.label.replace("condition", "")]} {t(c.label)}
                                        </span>
                                      ))}
                                    </div>
                                    <div className="mt-3">
                                      <p className="text-xs font-bold uppercase tracking-wide text-white/45 mb-1.5">{t("evidencePhotoLabel")}</p>
                                      {photos.length === 0 ? (
                                        <span className="text-sm text-white/40">{t("eventInventoryNoPhoto")}</span>
                                      ) : (
                                        <div className="relative inline-block shrink-0">
                                          <div className="h-11 w-11 rounded-full overflow-hidden border border-white/15">
                                            <img src={photos[0]} alt="" className="h-full w-full object-cover" />
                                          </div>
                                          {photos.length > 1 && (
                                            <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#4FBEB0] text-[#0A0E1A] text-[11px] font-bold flex items-center justify-center">
                                              {photos.length}
                                            </span>
                                          )}
                                          <button
                                            type="button"
                                            onClick={() => setInvPhoto({ url: photos[0], name: `${itemName} \u00b7 ${t("evidencePhotoLabel")}`, urls: photos })}
                                            title={t("viewPhotoLabel")}
                                            className="absolute -bottom-1 -right-1 h-4 w-4 rounded-full bg-[#0A0E1A] border border-white/20 text-white/60 hover:text-[#7DD8CB] hover:border-[#4FBEB0]/50 flex items-center justify-center transition"
                                          >
                                            <Eye className="h-2.5 w-2.5" />
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {detailTab === "budget" && (
                <div className="dash-card res-filter rounded-3xl p-5 sm:p-8">
                  <EventBudgetWorkspace
                    event={viewEv}
                    showHeader={false}
                    budgetViewOnly
                    onSummary={handleBudgetSummary}
                    reloadToken={String(viewEv.approvedBudget ?? "")}
                  />
                </div>
              )}

              {detailTab === "feedback" && (
                <div className="space-y-5">
                  <div className="dash-card mx-auto flex w-fit max-w-full items-center gap-1 rounded-full p-1.5 sm:mx-0">
                    {([
                      { key: "ratings", label: t("absTabRatings"), count: eventFeedback.length },
                      { key: "reasons", label: t("absTabReasons"), count: eventAbsences.length },
                    ] as const).map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setFeedbackSubTab(tab.key)}
                        className={`inline-flex items-center gap-2 whitespace-nowrap rounded-full px-4 py-2 text-[13px] font-bold transition sm:px-5 sm:text-sm ${
                          feedbackSubTab === tab.key ? "flat-gray-phone bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm" : "text-white/60 hover:bg-white/[0.08] hover:text-white"
                        }`}
                      >
                        {tab.label}
                        <span className={`rounded-full px-2 py-0.5 text-[11px] ${feedbackSubTab === tab.key ? "bg-white/20" : "bg-white/10"}`}>{tab.count}</span>
                      </button>
                    ))}
                  </div>
                  <div className={feedbackSubTab === "ratings" ? "space-y-5" : "hidden"}>
                  {feedbackLoading || detailSwitching ? (
                    <div className="dash-card rounded-[32px] p-6 flex flex-col items-center">
                      <Skeleton className="h-10 w-16" />
                      <Skeleton className="mt-2 h-3 w-28" />
                      <div className="mt-3 flex justify-center gap-1">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <Skeleton key={n} className="h-5 w-5 rounded-md" />
                        ))}
                      </div>
                      <Skeleton className="mt-2 h-3 w-20" />
                    </div>
                  ) : (
                    <div className="dash-card res-filter rounded-[32px] p-6 sm:p-8">
                      <div className="flex flex-col items-center gap-8 md:flex-row max-sm:gap-6">
                        <div className="shrink-0 text-center md:w-56">
                          <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#2E8E82]">{t("averageRatingLabel")}</p>
                          <p className="mt-2 font-display text-6xl font-extrabold leading-none text-white">{averageRating > 0 ? averageRating.toFixed(1) : "—"}</p>
                          <div className="mt-3 flex justify-center gap-1">
                            {[1, 2, 3, 4, 5].map((n) => {
                              // Whole, half or empty star (4.5 -> four and a half).
                              const rounded = Math.round(averageRating * 2) / 2;
                              const fill = Math.max(0, Math.min(1, rounded - (n - 1)));
                              return (
                                <span key={n} className="relative inline-block h-6 w-6">
                                  <Star className="absolute inset-0 h-6 w-6 text-white/15" />
                                  <span className="absolute inset-y-0 left-0 overflow-hidden" style={{ width: `${fill * 100}%` }}>
                                    <Star className="h-6 w-6 max-w-none text-amber-400 fill-amber-400" />
                                  </span>
                                </span>
                              );
                            })}
                          </div>
                          <p className="mt-2 text-xs text-white/50">{eventFeedback.length} {t("ratingsCountLabel")}</p>
                        </div>
                        <div className="w-full flex-1 space-y-2.5">
                          {[5, 4, 3, 2, 1].map((star) => {
                            const count = eventFeedback.filter((f) => Math.round(Number(f.rating)) === star).length;
                            const pctStar = eventFeedback.length ? Math.round((count / eventFeedback.length) * 100) : 0;
                            return (
                              <div key={star} className="flex items-center gap-3">
                                <span className="flex w-8 shrink-0 items-center gap-1 text-sm font-bold text-white">{star}<Star className="h-3.5 w-3.5 text-amber-400 fill-amber-400" /></span>
                                <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-white/10">
                                  <div className="h-full rounded-full bg-[#2E8E82] transition-all" style={{ width: `${pctStar}%` }} />
                                </div>
                                <span className="w-8 shrink-0 text-right text-xs font-semibold tabular-nums text-white/55">{count}</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}

                  {feedbackLoading || detailSwitching ? (
                    <div className="space-y-2">
                      {Array.from({ length: 4 }).map((_, i) => (
                        <div key={i} className="dash-card rounded-[24px] p-4 flex items-start gap-3">
                          <Skeleton className="h-10 w-10 rounded-full shrink-0" />
                          <div className="flex-1 space-y-2">
                            <Skeleton className="h-4 w-1/3" />
                            <Skeleton className="h-3 w-1/4" />
                            <Skeleton className="h-3 w-4/5" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : eventFeedback.length === 0 ? (
                    <p className="dash-card res-filter rounded-[28px] p-8 text-center text-sm italic text-white/50 max-sm:my-8 max-sm:text-[13px]">{t("noFeedbackYetLabel")}</p>
                  ) : (
                    <div className="space-y-2 max-sm:space-y-0 max-sm:divide-y max-sm:divide-white/10">
                      {paginatedFeedback.map((f) => {
                        const name = f.user ? `${f.user.first_name} ${f.user.last_name}` : t("unknownItemLabel");
                        const initials = f.user ? `${f.user.first_name?.charAt(0) ?? ""}${f.user.last_name?.charAt(0) ?? ""}` : "?";
                        return (
                          <div key={f.id} className="dash-card res-filter rounded-[24px] p-4 sm:p-5">
                            {/* <FeedbackComment
                              role="staff"
                              kind="rating"
                              item={f}
                              author={f.user ?? null}
                              comment={f.comment}
                              header={
                                <span className="flex items-center gap-0.5">
                                  {[1, 2, 3, 4, 5].map((n) => (
                                    <Star key={n} className={`h-3.5 w-3.5 ${n <= f.rating ? "text-amber-400 fill-amber-400" : "text-white/15"}`} />
                                  ))}
                                </span>
                              }
                              onChange={(patch) => setEventFeedback((prev) => prev.map((x) => (x.id === f.id ? { ...x, ...patch } : x)))}
                            /> */}
                            <div className="max-sm:py-3">
                            <FeedbackComment
                              entry={f}
                              role="staff"
                              member={f.user ?? null}
                              onChange={(patch) => setEventFeedback((prev) => prev.map((x) => (x.id === f.id ? { ...x, ...patch } : x)))}
                            />
                            </div>
                          </div>
                        );
                      })}

                      <p className="mt-2 text-xs text-white/40">
                        {t("pageOfLabel")} {feedbackCurrentPage} {t("ofPagesLabel")} {feedbackTotalPages} • {eventFeedback.length} {t("recordsShownLabel")}
                      </p>

                      {/* PAGINATION - ← 1 → STYLE (SINGLE NUMBER, RIGHT ALIGNED) */}
                      <div className="flex justify-end mt-4">
                        {feedbackTotalPages > 1 && (detailSwitching ? null : (
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => { flashDetail(); setFeedbackCurrentPage(p => Math.max(1, p - 1)); }}
                                disabled={feedbackCurrentPage === 1}
                                className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
                              >
                                ←
                              </button>
                              <span className="h-8 w-8 rounded-full bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm flex items-center justify-center text-sm font-bold">
                                {feedbackCurrentPage}
                              </span>
                              <button
                                onClick={() => { flashDetail(); setFeedbackCurrentPage(p => Math.min(feedbackTotalPages, p + 1)); }}
                                disabled={feedbackCurrentPage === feedbackTotalPages}
                                className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
                              >
                                →
                              </button>
                            </div>
                        ))}
                      </div>
                    </div>
                  )}
                  </div>

                  {feedbackSubTab === "reasons" && (
                    <div className="space-y-4">
                      {eventAbsences.length > 0 && (
                        <div className="dash-card res-filter rounded-[28px] p-5 sm:p-6">
                          <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#2E8E82]">{t("absSummary")}</p>
                          <div className="mt-3 flex flex-wrap gap-2">
                            {Object.entries(eventAbsences.reduce<Record<string, number>>((acc, r) => { acc[r.reason] = (acc[r.reason] ?? 0) + 1; return acc; }, {}))
                              .sort((a, b) => b[1] - a[1])
                              .map(([reason, n]) => (
                                <span key={reason} className="dash-tile inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-sm text-white">
                                  {t(`absReason_${reason}`)}
                                  <span className="rounded-full bg-[#4FBEB0]/20 px-2 py-0.5 text-xs font-bold text-[#7DD8CB]">{n}</span>
                                </span>
                              ))}
                          </div>
                        </div>
                      )}
                      {eventAbsences.length === 0 ? (
                        <p className="dash-card res-filter rounded-[28px] p-8 text-center text-sm italic text-white/50 max-sm:my-8 max-sm:text-[13px]">{t("absNoneYet")}</p>
                      ) : (
                        <div className="space-y-2 max-sm:space-y-0 max-sm:divide-y max-sm:divide-white/10">
                          {eventAbsences.map((r) => {
                            const name = r.user ? `${r.user.first_name} ${r.user.last_name}` : t("unknownItemLabel");
                            const initials = r.user ? `${r.user.first_name?.charAt(0) ?? ""}${r.user.last_name?.charAt(0) ?? ""}` : "?";
                            return (
                              <div key={r.id} className="dash-card res-filter rounded-[24px] p-4 sm:p-5">
                                {/* <FeedbackComment
                                  role="staff"
                                  kind="absence"
                                  item={r}
                                  author={r.user ?? null}
                                  comment={r.comment}
                                  header={<span className="inline-block rounded-full border border-gold-400/30 bg-gold-400/10 px-3 py-0.5 text-xs font-semibold text-gold-300">{t(`absReason_${r.reason}`)}</span>}
                                  onChange={(patch) => setEventAbsences((prev) => prev.map((x) => (x.id === r.id ? { ...x, ...patch } : x)))}
                                /> */}
                                <div className="max-sm:py-3">
                                <FeedbackComment
                                  entry={r}
                                  role="staff"
                                  member={r.user ?? null}
                                  onChange={(patch) => setEventAbsences((prev) => prev.map((x) => (x.id === r.id ? { ...x, ...patch } : x)))}
                                />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
            </div>
          );
        })()
      ) : (
        <>
          {/* Full-bleed dark navy wrapper -- matches the Dashboard/Residents/
              Households/Memberships background and palette. The Add/Edit
              Event modal further down stays in the original light theme,
              same scoping used on those pages. */}
          <div className="-m-3 sm:-m-6 min-h-[calc(100dvh-73px)] dash-canvas p-4 sm:p-8">
          {/* Phones: All / Today / Upcoming / Past as a tab row at the top (like Reports). "Has feedback" is in the filter. */}
          <MailBottomNav
            ariaLabel="Events"
            value={eventFilter === "upcoming" ? "upcoming" : eventFilter === "past" ? "past" : eventTab === "today" ? "today" : "all"}
            items={([
              { key: "all", label: t("tabAll"), icon: LayoutList, count: countsLoading ? 0 : statusCounts.all, tone: "quiet", tab: "all", status: "all" },
              { key: "today", label: t("tabToday"), icon: CalendarCheck, count: countsLoading ? 0 : eventTabCounts.today, tone: "quiet", tab: "today", status: "all" },
              { key: "upcoming", label: eventStatusLabel("Upcoming"), icon: Calendar, count: countsLoading ? 0 : statusCounts.upcoming, tone: "quiet", tab: "all", status: "upcoming" },
              { key: "past", label: eventStatusLabel("Past"), icon: Archive, count: countsLoading ? 0 : statusCounts.past, tone: "quiet", tab: "all", status: "past" },
            ] as const).map(({ tab, status: st, ...o }) => ({ ...o, onSelect: () => { setEventTab(tab); setEventFilter(st); setCurrentPage(1); } }))}
          />
          <div className="space-y-6">
          <div className="dash-card flex flex-col justify-between gap-4 rounded-[32px] p-5 max-sm:hidden sm:flex-row sm:items-center sm:p-6">
            <div>
              <h1
                className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl page-title-gradient page-title-short"
              >
                {t("events")}
              </h1>
              <p className="mt-1.5 text-sm text-white/50 max-w-xl">{t("eventsPageSubtitle")}</p>
            </div>
            <button
              type="button"
              onClick={openAddEventModal}
              disabled={openSkeleton || loading || pageSwitching}
              className="btn-live-navy group inline-flex max-sm:w-full max-sm:justify-between items-center gap-3 rounded-full border border-[#1E3A5F] bg-[#1E3A5F] pl-6 pr-2 py-2 text-base font-semibold text-white shadow-sm transition-all duration-500 ease-out hover:border-[#274A77] hover:bg-[#274A77] hover:shadow-md shrink-0 disabled:pointer-events-none disabled:opacity-50"
            >
              {t("postEvent")}
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15 transition-colors duration-500 ease-out group-hover:bg-white/25">
                <Plus className="h-5 w-5 text-white" />
              </span>
            </button>
          </div>

          {/* Phones: the post button floats (the title card is gone, like Residents). */}
          <button
            type="button"
            onClick={openAddEventModal}
            disabled={openSkeleton || loading || pageSwitching}
            aria-label={t("postEvent")}
            className="fab-phone btn-live-navy sm:hidden"
          >
            <Plus className="h-6 w-6 shrink-0 text-white" />
            <span className="fab-label">{t("fabPost")}</span>
          </button>

          <div className="grid items-stretch gap-5 max-sm:hidden lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            {(() => {
              const days: Record<string, number> = {};
              for (const ev of localEvents) {
                const st = parseEventDateTime(ev.event_start) ?? parseEventDateTime(ev.date) ?? parseEventDateTime(ev.startDate);
                if (!st) continue;
                const en = parseEventDateTime(ev.event_end) ?? parseEventDateTime(ev.endDate) ?? st;
                const cur = new Date(st.getFullYear(), st.getMonth(), st.getDate());
                const last = new Date(en.getFullYear(), en.getMonth(), en.getDate());
                for (let i = 0; i < 31 && cur <= last; i++) {
                  const k = dayKey(cur);
                  days[k] = (days[k] ?? 0) + 1;
                  cur.setDate(cur.getDate() + 1);
                }
              }
              return <WeekStrip days={days} selected={selectedDate} onSelect={setSelectedDate} locale={locale} />;
            })()}
            <div className="dash-card rounded-[32px] p-3">
            <div className="report-stagger grid grid-cols-1 gap-3 sm:grid-cols-2">
              {([
                { key: "ongoing", Key: "Ongoing", icon: Clock },
                { key: "upcoming", Key: "Upcoming", icon: Calendar },
                { key: "past", Key: "Past", icon: Archive },
              ] as const).map((c, i) => (
                <div key={c.key} className={i === 2 ? "sm:col-span-2" : ""}>
                <KpiCard
                  value={countsLoading ? 0 : statusCounts[c.key]}
                  label={eventStatusLabel(c.Key)}
                  description={t(STATUS_META[c.Key].hint)}
                  icon={c.icon}
                  gradient=""
                  delay={i * 70}
                  className="!shadow-[0_14px_34px_rgba(15,23,42,0.18)]"
                  onClick={() => { setEventFilter(c.key); setCurrentPage(1); }}
                />
                </div>
              ))}
            </div>
            </div>
          </div>
          <div className="space-y-6 res-nogap">
          <div className="res-filter dash-card space-y-4 rounded-[32px] p-4 max-sm:hidden sm:p-6">
            <SpeedDial
              value={eventTab}
              items={([
                { key: "all", label: t("tabAll"), icon: LayoutList, count: countsLoading ? 0 : eventTabCounts.all },
                { key: "today", label: t("tabToday"), icon: CalendarCheck, count: countsLoading ? 0 : eventTabCounts.today },
                { key: "week", label: t("tabThisWeek"), icon: CalendarRange, count: countsLoading ? 0 : eventTabCounts.week },
                { key: "feedback", label: t("tabNeedsFeedback"), icon: MessageSquareWarning, count: countsLoading ? 0 : eventTabCounts.feedback },
              ] as const).map((o) => ({ ...o, onSelect: () => setEventTab(o.key) }))}
            />
            <FilterBar
              tabsOnPhone={false}
              tabs={
                <QuickTabs
                  value={eventTab}
                  onChange={(k) => setEventTab(k as typeof eventTab)}
                  tabs={[
                    { key: "all", label: t("tabAll"), count: countsLoading ? 0 : eventTabCounts.all },
                    { key: "today", label: t("tabToday"), count: countsLoading ? 0 : eventTabCounts.today },
                    { key: "week", label: t("tabThisWeek"), count: countsLoading ? 0 : eventTabCounts.week },
                    { key: "feedback", label: t("tabNeedsFeedback"), count: countsLoading ? 0 : eventTabCounts.feedback },
                  ]}
                />
              }
              search={{ value: eventSearch, onChange: setEventSearch, placeholder: (typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches) ? t("searchEventsPlaceholderShort") : t("searchEventsPlaceholder") }}
              filters={[
                {
                  key: "status", label: t("statusColumn"), value: eventFilter, onChange: setEventFilter,
                  options: [
                    { value: "all", label: `${t("allEvents")} (${countsLoading ? 0 : statusCounts.all})` },
                    { value: "ongoing", label: `${t("ongoingEvents")} (${countsLoading ? 0 : statusCounts.ongoing})` },
                    { value: "upcoming", label: `${t("upcomingEvents")} (${countsLoading ? 0 : statusCounts.upcoming})` },
                    { value: "past", label: `${t("pastEvents")} (${countsLoading ? 0 : statusCounts.past})` },
                  ],
                },
                {
                  key: "membership", label: t("fltMembership"), value: membershipFilter, onChange: setMembershipFilter, searchable: true, minWidthClass: "min-w-[220px]",
                  icon: <Users className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#4FBEB0] pointer-events-none" />,
                  options: [
                    { value: "all", label: t("allMembershipsOption") },
                    ...memberships.slice().sort((a: any, b: any) => String(a.name).localeCompare(String(b.name))).map((m: any) => ({ value: String(m.id), label: m.name })),
                  ],
                },
              ]}
              sort={{
                value: eventSort, onChange: setEventSort,
                options: [
                  { value: "default", label: t("sortEventDefault") },
                  { value: "soonest", label: t("sortEventSoonest") },
                  { value: "latest", label: t("sortEventLatest") },
                  { value: "name-az", label: t("sortNameAZ") },
                ],
              }}
              count={{ shown: countsLoading ? 0 : eventMeta.total, total: countsLoading ? 0 : localEvents.length }}
              extraChips={[
                ...(eventTab !== "all" ? [{ key: "tab", label: eventTab === "today" ? t("tabToday") : eventTab === "week" ? t("tabThisWeek") : t("tabNeedsFeedback"), onRemove: () => setEventTab("all") }] : []),
                ...(selectedDate ? [{ key: "date", label: `${t("fltDateChip")}: ${new Date(selectedDate).toLocaleDateString(language === "tl" ? "fil-PH" : language === "ceb" ? "fil-PH" : "en-PH", { year: "numeric", month: "short", day: "numeric" })}`, onRemove: () => setSelectedDate("") }] : []),
              ] as ExtraChip[]}
              onClearExtras={() => { setSelectedDate(""); setEventTab("all"); }}
            >
              <div className="h-11 w-full shrink-0 sm:w-auto">
                <DatePicker value={selectedDate} onChange={setSelectedDate} className="h-11 pl-4 pr-4 py-2.5" dark />
              </div>
            </FilterBar>
          </div>

          {/* Phones: how many events, and the box / row switch (no pager). */}
          <div className="flex items-center justify-between gap-3 sm:hidden">
            <p className="text-[12px] text-white/50">{t("fltResults").replace("{n}", String(countsLoading ? 0 : eventMeta.total))}</p>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => pickEventView(true)} aria-label="Row view" aria-pressed={eventRowView} className={`flex h-10 w-12 items-center justify-center rounded-full transition ${eventRowView ? "bg-[#3B5B8F] text-white" : "bg-white/10 text-white/75"}`}>
                <ListIcon className="h-5 w-5" />
              </button>
              <button type="button" onClick={() => pickEventView(false)} aria-label="Box view" aria-pressed={!eventRowView} className={`flex h-10 w-12 items-center justify-center rounded-full transition ${!eventRowView ? "bg-[#3B5B8F] text-white" : "bg-white/10 text-white/75"}`}>
                <LayoutGrid className="h-5 w-5" />
              </button>
            </div>
          </div>

          <div className="flex min-h-8 flex-wrap items-center justify-between gap-3 max-sm:hidden">
            <p className="text-xs text-white/40">
              {t("showingPerPage").replace("{n}", String(itemsPerPage))}
            </p>
            {totalPages > 1 && ((openSkeleton || filterSwitching || loading) ? null : (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => goToPage(Math.max(1, currentPage - 1))}
                  disabled={currentPage === 1}
                  className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
                >
                  ←
                </button>
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-sm font-bold text-white shadow-sm">
                  {currentPage}
                </span>
                <button
                  onClick={() => goToPage(Math.min(totalPages, currentPage + 1))}
                  disabled={currentPage === totalPages}
                  className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
                >
                  →
                </button>
              </div>
            ))}
          </div>

          <span ref={listTopRef} className="block h-0 w-0 !m-0 scroll-mt-24" />
          {pageLoading || openSkeleton ? (
            <EventCardsSkeleton count={6} withImage cols="2xl:grid-cols-2" />
          ) : paginatedEvents.length === 0 ? (
            <div className="dash-card rounded-[32px] p-10 text-center text-sm text-white/50">
              {t("noEventsMatchStaff")}
            </div>
          ) : (
            <div className="space-y-8">
              {(["Ongoing", "Upcoming", "Past"] as const).map((sectionKey) => {
                const items = paginatedEvents.filter((ev) => getEventStatus(ev).label === sectionKey);
                if (items.length === 0) return null;
                const meta = STATUS_META[sectionKey];
                return (
                  <section key={sectionKey}>
                    <div className="mb-3 flex items-center gap-2.5">
                      <span className={`h-2 w-2 rounded-full ${meta.dot} ${sectionKey === "Ongoing" ? "animate-pulse" : ""}`} />
                      <h3 className={`text-xs font-bold uppercase tracking-wider ${meta.text} max-sm:!text-white`}>{eventStatusLabel(sectionKey)}</h3>
                      <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-white/70">{statusCounts[sectionKey.toLowerCase() as "ongoing" | "upcoming" | "past"]}</span>
                      <span className="h-px flex-1 bg-white/10" />
                      <span className="text-[11px] text-white/35">{t(meta.hint)}</span>
                    </div>
                    <div className="space-y-3">
                      {items.map((e) => {
                        const status = getEventStatus(e);
                        const eligibleMembers = getMembersForEvent(e);
                        const attendanceList = getFullAttendanceList(e.id, eligibleMembers);
                        const signedIn = attendanceList.filter((a: any) => a.timeIn || a.timeOut).length;
                        const startDt = parseEventDateTime(e.event_start) ?? parseEventDateTime(e.date) ?? parseEventDateTime(e.startDate);
                        const rel = relativeLabel(e, status.label);

                        return (
                          <React.Fragment key={e.id}>
                          {eventRowView && (
                            <div onClick={() => setViewEv(e)} className="dash-card flex cursor-pointer items-center gap-3 rounded-[24px] px-4 py-3 sm:hidden">
                              <div className="dash-tile flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl">
                                <span className="text-[9px] font-bold uppercase tracking-wider text-[#2E8E82]">{startDt ? startDt.toLocaleDateString(locale, { month: "short" }) : "—"}</span>
                                <span className="mt-0.5 text-[16px] font-bold leading-none text-white">{startDt ? startDt.getDate() : "—"}</span>
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-[14px] font-semibold text-white">{highlightText(tc(e.title, language as any), eventSearch)}</p>
                                <p className="truncate text-[12px] text-white/50">{formatTime12Hour(e.startTime)} · {tc(e.location, language as any)}</p>
                              </div>
                              <button
                                type="button"
                                onClick={async (ev) => {
                                  ev.stopPropagation();
                                  try {
                                    const res = await api.get(`/events/${e.id}/announcement-preview`);
                                    if (res.data?.announcement_preview) setAnnouncementPreview(res.data.announcement_preview);
                                  } catch (err) {
                                    setErrorMessage(apiErrorMessage(err, "Failed to load announcement preview."));
                                    setShowErrorModal(true);
                                  }
                                }}
                                aria-label="Announcement Preview"
                                className="dash-tile inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/70"
                              >
                                <Megaphone className="h-[18px] w-[18px]" />
                              </button>
                              <button
                                type="button"
                                onClick={(ev) => { ev.stopPropagation(); startEditEvent(e); }}
                                disabled={isSubmitting || status.label === "Past"}
                                aria-label={t("editTitle")}
                                className="btn-live-navy edit-flat-phone inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white disabled:opacity-40"
                              >
                                <Pencil className="h-[18px] w-[18px]" />
                              </button>
                            </div>
                          )}
                          <div
                            onClick={() => setViewEv(e)}
                            className={`${eventRowView ? "max-sm:hidden " : ""}dash-card group relative flex cursor-pointer flex-col gap-4 overflow-hidden rounded-[28px] py-5 pl-8 pr-5 max-sm:py-4 max-sm:pl-4 max-sm:pr-4 max-sm:grid max-sm:grid-cols-[auto_minmax(0,1fr)] max-sm:items-start max-sm:gap-x-3 max-sm:gap-y-3 transition-all duration-300 hover:border-[#4FBEB0]/50 hover:shadow-md sm:flex-row sm:items-center sm:gap-5`}
                          >
                            <span className={`absolute inset-y-0 left-0 w-2 max-sm:hidden ${meta.accent}`} />

                            <div className="dash-tile flex h-[76px] w-[76px] max-sm:h-16 max-sm:w-16 shrink-0 flex-col items-center justify-center rounded-2xl">
                              <span className="text-xs font-bold uppercase tracking-wider text-[#2E8E82]">
                                {startDt ? startDt.toLocaleDateString(locale, { month: "short" }) : "—"}
                              </span>
                              <span className="mt-0.5 font-display text-3xl max-sm:text-[22px] max-sm:font-bold font-extrabold leading-none text-white">{startDt ? startDt.getDate() : "—"}</span>
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2 max-sm:flex-nowrap max-sm:justify-between">
                                <h2 className="min-w-0 break-words font-sans text-[14px] font-semibold leading-snug text-white sm:font-display sm:text-[1.125rem] sm:font-extrabold">
                                  {highlightText(tc(e.title, language as any), eventSearch)}
                                </h2>
                                <span className="dash-tile inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold text-white/80">
                                  <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                                  {eventStatusLabel(chipKey(e, status.label))}
                                </span>
                              </div>
                              {rel && <p className={`mt-0.5 text-xs max-sm:text-[11px] font-semibold max-sm:font-normal max-sm:!text-white ${meta.text}`}>{rel}</p>}
                              <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm max-sm:text-[12px] text-white/55">
                                <span className="inline-flex min-w-0 items-center gap-2">
                                  <MapPin className="h-3.5 w-3.5 shrink-0 text-[#2E8E82] max-sm:text-current" />
                                  <span className="truncate">{highlightText(tc(e.location, language as any), eventSearch)}</span>
                                </span>
                                <span className="inline-flex min-w-0 items-center gap-2">
                                  <Clock className="h-3.5 w-3.5 shrink-0 text-[#2E8E82] max-sm:text-current" />
                                  <span className="truncate">
                                    {(e.startDate && e.endDate ? (e.startDate === e.endDate ? e.startDate : `${e.startDate} - ${e.endDate}`) : e.date || "")} · {formatTime12Hour(e.startTime)}{e.endTime ? ` – ${formatTime12Hour(e.endTime)}` : ""}
                                  </span>
                                </span>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center justify-between gap-4 border-t border-white/10 pt-3 max-sm:col-span-2 sm:flex-col sm:items-end sm:justify-center sm:gap-2 sm:border-0 sm:pt-0">
                              <div className="flex flex-col items-start gap-1 text-[13px] max-sm:text-[12px] text-white/55 sm:items-end">
                                <span className="inline-flex items-center gap-1.5 font-semibold max-sm:font-normal text-white/80"><Users className="h-4 w-4 text-[#2E8E82] max-sm:text-current" /> {signedIn} {t("attendeesCountLabel")}</span>
                                <span className="max-w-[200px] truncate font-medium" title={getCoverageLabel(e)}>{getCoverageLabel(e)}</span>
                              </div>
                             <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={async (ev) => {
                                    ev.stopPropagation();
                                    try {
                                      const res = await api.get(`/events/${e.id}/announcement-preview`);
                                      if (res.data?.announcement_preview) {
                                        setAnnouncementPreview(res.data.announcement_preview);
                                      }
                                    } catch (err) {
                                      setErrorMessage(apiErrorMessage(err, "Failed to load announcement preview."));
                                      setShowErrorModal(true);
                                    }
                                  }}
                                  title="Announcement Preview"
                                  aria-label="Announcement Preview"
                                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#4FBEB0]/40 bg-[#4FBEB0]/15 text-[#7DD8CB] mono-phone shadow-sm transition hover:bg-[#4FBEB0]/25 active:scale-95"
                                >
                                  <Megaphone className="h-4 w-4" />
                                </button>
                                <button
                                  onClick={(ev) => { ev.stopPropagation(); startEditEvent(e); }}
                                  disabled={isSubmitting || status.label === "Past"}
                                  title={status.label === "Past" ? t("pastEventLockedHint") : status.label === "Ongoing" ? t("editEquipmentHint") : t("editTitle")}
                                  className="btn-live-navy mono-phone flex h-10 w-10 items-center justify-center rounded-xl border border-[#1E3A5F] bg-[#1E3A5F] text-white shadow-sm transition hover:border-[#274A77] active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                  <Pencil className="h-4 w-4 text-white" />
                                </button>
                                <button
                                  onClick={(ev) => { ev.stopPropagation(); setEventToDelete(e.id); }}
                                  disabled={status.label === "Past"}
                                  title={status.label === "Past" ? t("pastEventLockedHint") : status.label === "Ongoing" ? t("cancelRunningEventHint") : t("cancelEventTitle")}
                                  aria-label={t("cancelEventTitle")}
                                  className="mono-phone flex h-10 w-10 items-center justify-center rounded-xl border border-red-600 bg-red-600 text-white shadow-sm transition hover:border-red-700 hover:bg-red-700 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                  <CalendarX className="h-4 w-4 text-white" />
                                </button>
                              </div>
                            </div>
                          </div>
                          </React.Fragment>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
          </div>
          </div>
          </div>
        </>
      )}

      {/* Phones: full-screen search + filters, opened by the header search icon (same sheet as Notifications and Reports). */}
      <MailSearchSheet
        open={phoneSearchOpen}
        onClose={() => setPhoneSearchOpen(false)}
        value={eventSearch}
        onChange={setEventSearch}
        placeholder={t("searchEventsPlaceholderShort")}
        recentKey="staff-events"
        chips={[
          { key: "feedback", label: t("fltFeedback"), value: eventTab === "feedback" ? "feedback" : "all", defaultValue: "all", onChange: (v: string) => setEventTab(v === "feedback" ? "feedback" : "all"), options: [
            { value: "all", label: t("tabAll") },
            { value: "feedback", label: t("tabNeedsFeedback") },
          ] },
          { key: "membership", label: t("fltMembership"), value: membershipFilter, defaultValue: "all", onChange: setMembershipFilter, options: [
            { value: "all", label: t("allMembershipsOption") },
            ...memberships.slice().sort((a: any, b: any) => String(a.name).localeCompare(String(b.name))).map((m: any) => ({ value: String(m.id), label: String(m.name) })),
          ] },
          { key: "sort", label: t("fltSortBy"), value: eventSort, defaultValue: "default", onChange: setEventSort, options: [
            { value: "default", label: t("sortEventDefault") },
            { value: "soonest", label: t("sortEventSoonest") },
            { value: "latest", label: t("sortEventLatest") },
            { value: "name-az", label: t("sortNameAZ") },
          ] },
        ] as MailChip[]}
        extra={(
          <div className="flex flex-col gap-4 pt-1">
            <div className="flex items-center gap-3">
              <span className="w-[5.5rem] shrink-0 text-[13px] font-semibold text-white/60">{t("fltDateChip")}</span>
              <div className="min-w-0 flex-1 [&>*]:w-full">
                <DatePicker value={selectedDate} onChange={setSelectedDate} className="h-11 pl-4 pr-4 py-2.5" dark />
              </div>
            </div>
            <span className="text-sm font-semibold text-white/70">{t("fltResults").replace("{n}", String(countsLoading ? 0 : eventMeta.total))}</span>
          </div>
        )}
        footer={(
          <button type="button" onClick={() => setPhoneSearchOpen(false)} className="flex h-12 w-full items-center justify-center rounded-full bg-[#2E8E82] text-base font-semibold !text-white active:brightness-95">
            {t("fltResults").replace("{n}", String(countsLoading ? 0 : eventMeta.total))}
          </button>
        )}
      />

      {/* Add / Edit Event Page -- right-anchored slide-over drawer, same
          mechanic as the Residents Profile slide-over (dimmed backdrop,
          slides in from the right edge, ~half the page wide) instead of a
          full content-area take-over. Same dark background + logo
          watermark, same title/back link treatment, same section header
          and input styling, same full-width Save button inside -- only the
          outer positioning/animation changed. Same fields, same handlers. */}
      {formOpen && createPortal(
        <>
          <style>{`
            @keyframes eventFormSlideIn {
              from { opacity: 0; }
              to { opacity: 1; }
            }
            .event-form-slide-in { animation: none; }
          `}</style>
          <SlideOutGhost />
          <div className="staff-drawer-backdrop bg-black/80 z-50" />
          <div className="resident-form-panel event-form-slide-in staff-drawer-panel fixed z-50 bg-[#0A0E1A] overflow-y-auto">
          <img
            src="/logo-removebg-preview.png"
            alt=""
            aria-hidden="true"
            className="pointer-events-none select-none fixed z-0 bottom-[-4rem] right-[-4rem] h-[28rem] w-[28rem] sm:h-[40rem] sm:w-[40rem] object-contain opacity-[0.06]"
          />

          <div className="relative z-10 mx-auto flex min-h-full w-full max-w-5xl flex-col px-6 pb-0 pt-10 sm:px-12 sm:pt-14">
            <button
              type="button"
              onClick={requestCloseEvent}
              disabled={isSubmitting}
              className="dash-tile inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold text-white/80 hover:text-white transition mb-8 disabled:opacity-50 max-sm:mb-5 max-sm:h-10 max-sm:w-10 max-sm:min-h-0 max-sm:justify-center max-sm:gap-0 max-sm:!p-0"
              aria-label={t("cancelLabel")}
            >
              <ChevronLeft className="h-4 w-4 max-sm:hidden" /><ArrowLeft className="hidden h-6 w-6 max-sm:block" aria-hidden="true" /><span className="max-sm:hidden">{t("cancelLabel")}</span>
            </button>

            <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-white text-center tracking-tight">
              {equipmentOnly ? t("editEquipmentTitle") : editingEvent ? t("editEventTitle") : t("createNewEvent")}
            </h1>
            <p className="mt-3 text-base text-white/60 text-center max-w-md mx-auto">
              {equipmentOnly ? t("editEquipmentSubtitle") : editingEvent ? t("editEventModalSubtitle") : t("newEventModalSubtitle")}
            </p>

            <form onSubmit={handleSaveEvent} noValidate className="mt-10 flex flex-1 flex-col space-y-10">
              <section inert={equipmentOnly} className={equipmentOnly ? "opacity-50" : undefined}>
                <h2 className="text-base font-bold uppercase tracking-wider text-white pb-3 border-b-2 border-white/40 mb-6">
                  {t("eventDetailsLabel")}
                </h2>
                <div className="space-y-4">
                  <div>
                    <label className="block text-base font-semibold text-white mb-1.5">{t("eventTitleRequired")}</label>
                    <input
                      type="text"
                      required
                      value={newEvent.title}
                      placeholder={t("eventTitlePlaceholder")}
                      onChange={(e) => setNewEvent({ ...newEvent, title: e.target.value })}
                      className="w-full rounded-full border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/40 focus:border-[#4FBEB0]/70"
                    />
                  </div>

                  <div>
                    <label className="block text-base font-semibold text-white mb-1.5">{t("dateRequired")}</label>
                    <DatePicker
                      value={newEvent.date}
                      onChange={(iso) => setNewEvent({ ...newEvent, date: iso })}
                      className="px-5 py-3.5"
                      min={getTodayString()}
                      required
                      dark
                    />
                  </div>

                 {/*LAST WORKING IMPLEMENTATION NOV 29, 2026 */}
                  {/* <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{t("startTimeRequired")}</label>
                      <TimePicker required value={newEvent.time} onChange={(v) => handleTimeFieldChange("time", v)} className="px-5 py-3.5" error={!!timeFieldErrors.time} dark />
                      {timeFieldErrors.time && <p className="mt-1 text-sm text-red-400">{timeFieldErrors.time}</p>}
                    </div>
                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{t("endTimeLabel")}</label>
                      <TimePicker required value={newEvent.endTime} onChange={(v) => handleTimeFieldChange("endTime", v)} className="px-5 py-3.5" error={!!timeFieldErrors.endTime} dark />
                      {timeFieldErrors.endTime && <p className="mt-1 text-sm text-red-400">{timeFieldErrors.endTime}</p>}
                    </div>
                  </div> */}

                  {/* Call time: sign-in/out attendance window, separate from the event's own start/end */}
                  {/* <div className="rounded-2xl border border-dashed border-white/20 bg-white/[0.02] p-4 space-y-3">
                    <p className="text-xs font-bold uppercase tracking-wide text-white/50">{t("callTimeSectionTitle")}</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-sm font-medium text-white/70 mb-1">{t("callTimeStartLabel")}</label>
                        <TimePicker required value={newEvent.callTimeStart} onChange={(v) => handleTimeFieldChange("callTimeStart", v)} className="px-5 py-3.5" error={!!timeFieldErrors.callTimeStart} dark />
                        {timeFieldErrors.callTimeStart && <p className="mt-1 text-sm text-red-400">{timeFieldErrors.callTimeStart}</p>}
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-white/70 mb-1">{t("callTimeEndLabel")}</label>
                        <TimePicker required value={newEvent.callTimeEnd} onChange={(v) => handleTimeFieldChange("callTimeEnd", v)} className="px-5 py-3.5" error={!!timeFieldErrors.callTimeEnd} disabled={!newEvent.endTime} title={!newEvent.endTime ? t("setEndTimeFirstHint") : undefined} dark />
                        {timeFieldErrors.callTimeEnd && <p className="mt-1 text-sm text-red-400">{timeFieldErrors.callTimeEnd}</p>}
                      </div>
                    </div>
                    <p className="text-sm text-white/50">{t("callTimeHint")}</p>
                  </div> */}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">Sign-In Time *</label>
                      <TimePicker required value={newEvent.time} onChange={(v) => handleTimeFieldChange("time", v)} className="px-5 py-3.5" error={!!timeFieldErrors.time} dark />
                      {timeFieldErrors.time && <p className="mt-1 text-sm text-red-400">{timeFieldErrors.time}</p>}
                    </div>
                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">Sign-Out Time *</label>
                      <TimePicker required value={newEvent.endTime} onChange={(v) => handleTimeFieldChange("endTime", v)} className="px-5 py-3.5" error={!!timeFieldErrors.endTime} dark />
                      {timeFieldErrors.endTime && <p className="mt-1 text-sm text-red-400">{timeFieldErrors.endTime}</p>}
                    </div>
                  </div>

                  <div>
                    <label className="block text-base font-semibold text-white mb-1.5">{t("locationRequired")}</label>
                    <input type="text" required value={newEvent.location} placeholder={t("locationPlaceholder")} onChange={(e) => setNewEvent({ ...newEvent, location: e.target.value })} className="w-full rounded-full border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/40 focus:border-[#4FBEB0]/70" />
                  
                    {venueConflict && (
                      <div role="alert" className="mt-2 flex items-start gap-2 rounded-2xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <div>
                          <p className="font-semibold">{t("venueBookedTitle")}</p>
                          <p>
                            {t("venueBookedBody")
                              .replace("{venue}", venueConflict.venue)
                              .replace("{event}", venueConflict.name)
                              .replace("{from}", formatTime12Hour(venueConflict.from))
                              .replace("{to}", formatTime12Hour(venueConflict.to))}
                          </p>
                        </div>
                      </div>
                    )}
</div>
                </div>
              </section>

              <section>
                <h2 className="text-base font-bold uppercase tracking-wider text-white pb-3 border-b-2 border-white/40 mb-6">
                  {t("notificationBudgetLabel")}
                </h2>
                <div className="space-y-4">
                  <div inert={equipmentOnly} className={`space-y-4 ${equipmentOnly ? "opacity-50" : ""}`}>
                  <div>
                    <label className="block text-base font-semibold text-white mb-1.5">{t("descriptionLabel")}</label>
                    <textarea value={newEvent.description} placeholder={t("descriptionPlaceholderEvent")} onChange={(e) => setNewEvent({ ...newEvent, description: e.target.value })} className="w-full rounded-3xl border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/40 focus:border-[#4FBEB0]/70 resize-none" rows={3} />
                  </div>
                  <div>
                    <label className="block text-base font-semibold text-white mb-1.5">{t("messageLabel")}</label>
                    <textarea value={newEvent.notificationMessage} placeholder={t("messagePlaceholder")} onChange={(e) => setNewEvent({ ...newEvent, notificationMessage: e.target.value })} className="w-full rounded-3xl border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/40 focus:border-[#4FBEB0]/70 resize-none" rows={2} />
                  </div>
                  <div>
                    <label className="block text-base font-semibold text-white mb-1.5">{t("targetMembersRequired")}</label>
                    <div className="relative">
                      <FormSelect
                        value={newEvent.targetMembership}
                        onChange={(e) => setNewEvent({ ...newEvent, targetMembership: e.target.value })}
                        className="w-full appearance-none rounded-full border border-white/25 px-5 py-3.5 pr-11 text-base bg-white/10 text-white font-sans focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/40 focus:border-[#4FBEB0]/70"
                      >
                        <option value="all" className="bg-[#0A0E1A] text-white">{t("allResidentsOption")}</option>
                        {memberships.map((m: any) => (<option key={m.id} value={String(m.id)} className="bg-[#0A0E1A] text-white">{m.name}</option>))}
                      </FormSelect>
                    </div>
                  </div>

                  </div>

                  {/* UC-8: Record Event Budget and Expenses (still editable while the event is running) */}
                  <div>
                    <label className="block text-base font-semibold text-white mb-1.5">{t("approvedBudgetOptional")}</label>
                    <NumberStepper
                      fullWidth
                      min={0}
                      max={99999999.99}
                      step={0.01}
                      value={newEvent.approvedBudget}
                      onChange={(v) => setNewEvent({ ...newEvent, approvedBudget: v })}
                      placeholder={t("approvedBudgetPlaceholder")}
                      className="w-full rounded-full border border-white/25 pl-5 pr-8 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/40 focus:border-[#4FBEB0]/70"
                    />
                    <p className="mt-1.5 text-sm text-white/60">{t("trackExpensesHint")}</p>
                  </div>

                  {/* Items borrowed from Inventory for this event -- excludes
                      Lost stock (see InventoryController::borrowable()),
                      and deducts the chosen quantity from Inventory on save. */}
                  <div className="rounded-2xl border border-dashed border-white/20 bg-white/[0.02] p-4 space-y-3">
                    <div className="flex items-center gap-1.5">
                      <Package className="h-4 w-4 text-white/50" />
                      <p className="text-xs font-bold uppercase tracking-wide text-white/50">{t("borrowedItemsSectionTitle")}</p>
                    </div>

                    {equipmentOnly && (
                      <div className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-[13px] font-medium ${borrowRules?.program_ended ? "border-gold-400/50 bg-gold-400/10 text-gold-300" : "border-[#4FBEB0]/40 bg-[#4FBEB0]/10 text-[#7DD8CB]"}`}>
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>
                          {borrowRules?.program_ended ? t("borrowRuleProgramEnded") : t("borrowRuleRunning")}
                          {Object.keys(borrowRules?.locked ?? {}).length > 0 && <> {t("borrowRuleLockedNote")}</>}
                          {" "}{t("borrowRulePhotosNote")}
                        </span>
                      </div>
                    )}


                    {newEvent.borrowedItems.length > 0 && (
                      <div className="space-y-2">
                        {newEvent.borrowedItems.map((row) => {
                          const total = Object.values(row.units).reduce((sum, v) => sum + (Number(v) || 0), 0);
                          const lockWhy = equipmentOnly ? borrowRules?.locked?.[row.inventoryItemId] : undefined;
                          return (
                            <div key={row.inventoryItemId} className="rounded-xl bg-white/[0.04] border border-white/10 px-3 py-2.5">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                                <span className="min-w-[8rem] flex-1 truncate text-sm font-semibold text-white">{getBorrowItemName(row.inventoryItemId)}</span>
                                {lockWhy && (() => {
                                  const TONES: Record<string, { box: string; Icon: typeof Lock; key: string }> = {
                                    returned: { box: "bg-[#4FBEB0]/15 text-[#7DD8CB]", Icon: CheckCircle2, key: "borrowLockedStatusReturned" },
                                    lost: { box: "bg-red-500/15 text-red-300", Icon: PackageX, key: "borrowLockedStatusLost" },
                                    damaged: { box: "bg-amber-500/15 text-amber-300", Icon: AlertTriangle, key: "borrowLockedStatusDamaged" },
                                  };
                                  const why = (borrowRules?.reasons?.[row.inventoryItemId]?.length ? borrowRules.reasons[row.inventoryItemId] : [lockWhy]).filter((r) => TONES[r]);
                                  return (
                                    <span title={t("borrowLockedHint")} className="inline-flex shrink-0 flex-wrap items-center overflow-hidden rounded-full border border-white/15 text-[11px] font-semibold">
                                      <span className="inline-flex items-center gap-1 bg-white/10 py-0.5 pl-2 pr-1.5 text-white/70"><Lock className="h-3 w-3" aria-hidden="true" />{t("borrowLockedLabel")}</span>
                                      {why.map((r) => {
                                        const tone = TONES[r];
                                        return <span key={r} className={`inline-flex items-center gap-1 px-2 py-0.5 ${tone.box}`}><tone.Icon className="h-3 w-3" aria-hidden="true" />{t(tone.key)}</span>;
                                      })}
                                    </span>
                                  );
                                })()}
                                {equipmentOnly && (() => {
                                  const n = (photoLog ?? []).filter((l) => String(l.inventory_item_id) === row.inventoryItemId).length;
                                  return n > 0 ? (
                                    <button
                                      type="button"
                                      onClick={() => setPhotoHistoryItem({ id: row.inventoryItemId, name: getBorrowItemName(row.inventoryItemId) })}
                                      title={t("expenseHistoryButton").replace("{n}", String(n))}
                                      aria-label={t("expenseHistoryButton").replace("{n}", String(n))}
                                      className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-white/60 transition hover:bg-white/10 hover:text-[#7DD8CB]"
                                    >
                                      <History className="h-3.5 w-3.5" />
                                      <span className="text-[11px] font-semibold">{n}</span>
                                    </button>
                                  ) : null;
                                })()}
                                <span className="shrink-0 text-xs text-white/60 [font-variant-numeric:tabular-nums]">
                                  {t("borrowTotalLabel")}: <span className="font-bold text-white">{total}</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => removeBorrowRow(row.inventoryItemId)}
                                  disabled={!!lockWhy}
                                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-red-500/40 bg-red-500/15 !text-red-500 transition hover:bg-red-500 hover:!text-white disabled:cursor-not-allowed disabled:opacity-30"
                                  title={t("removeLabel")}
                                  aria-label={t("removeLabel")}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                              {lockWhy && <p className="mt-2 flex items-start gap-1.5 text-[12px] text-white/55"><Lock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />{t("borrowLockedRowNote")}</p>}
                              <div className="mt-2 grid grid-cols-2 xl:grid-cols-4 gap-2">
                                {BORROW_CONDITIONS.map((c) => {
                                  const label = c.label.replace("condition", "");
                                  const max = availableUnitsFor(row.inventoryItemId, label);
                                  if (max <= 0) return null;
                                  return (
                                    <div key={c.key}>
                                      <span className={`mb-1 inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${c.chip}`}>{t(c.label)}</span>
                                      <div className="flex items-center gap-1.5">
                                        <NumberStepper
                                          min={lockWhy ? Math.min(max, ownUnitsFor(row.inventoryItemId, label)) : 0}
                                          max={max}
                                          value={row.units[label] ?? "0"}
                                          onChange={(raw) => updateBorrowUnits(row.inventoryItemId, label, raw)}
                                          className="w-16 rounded-full border border-white/20 bg-white/10 pl-2 pr-5 py-1 text-sm text-center text-white font-sans"
                                        />
                                        <span className="text-xs text-white/50 shrink-0">/ {max}</span>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                              <div className="mt-3 border-t border-white/10 pt-2.5">
                                <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-white/50">
                                  {t("borrowPhotosLabel")}
                                  {borrowRowNeedsPhotos(row) && <span className="ml-1 text-red-400" aria-hidden="true">*</span>}
                                </p>
                                <PhotoGallery
                                  compact
                                  items={row.photos}
                                  onChange={(next) => changeBorrowPhotos(row.inventoryItemId, next)}
                                  onPreview={(it) => setInvPhoto({ url: it.url, name: getBorrowItemName(row.inventoryItemId), urls: row.photos.map((p) => p.url).filter(Boolean) })}
                                  onError={(msg) => { setErrorMessage(msg); setShowErrorModal(true); }}
                                  emptyLabel={t("borrowPhotosEmpty")}
                                />
                                <p className="mt-1.5 text-xs text-white/40">{t("borrowPhotosHint")}</p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {!borrowableItemsLoading && borrowableItems.filter((it) => it.quantity > 0).length === 0 ? (
                      <p className="text-sm text-white/50 italic">{t("noBorrowableItemsLabel")}</p>
                    ) : (
                      <SearchableSelect
                        onSelect={addBorrowRow}
                        disabled={borrowableItemsLoading}
                        placeholder={borrowableItemsLoading ? t("loadingLabel") : t("addBorrowedItemPlaceholder")}
                        noResultsLabel={t("noMatchingBorrowItemsLabel")}
                        options={borrowableItems
                          .filter((it) => it.quantity > 0)
                          .filter((it) => !newEvent.borrowedItems.some((r) => r.inventoryItemId === String(it.id)))
                          .map((it) => ({
                            value: String(it.id),
                            label: it.name,
                            hint: (() => {
                              const parts = BORROW_CONDITIONS.filter((c) => Number(it[c.key] ?? 0) > 0).map((c) => `${it[c.key]} ${t(c.label)}`);
                              return parts.length > 1 ? `(${it.quantity} ${t("availableStockShortLabel")}: ${parts.join(" · ")})` : `(${it.quantity} ${t("availableStockShortLabel")}${parts.length ? ` · ${t(BORROW_CONDITIONS.find((c) => Number(it[c.key] ?? 0) > 0)!.label)}` : ""})`;
                            })(),
                          }))}
                        dark
                      />
                    )}
                    <p className="text-sm text-white/50">{t("borrowedItemsHint")}</p>
                  </div>

                  {!equipmentOnly && (
                    <div className="space-y-3 rounded-3xl border border-white/15 bg-white/[0.03] p-4 sm:p-5">
                      <div>
                        <p className="text-sm font-bold uppercase tracking-wider text-white/80">
                          Announcement Channels
                        </p>
                        <p className="text-xs text-white/50">
                          Choose where to publish once you save. Checked channels show a live preview below.
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-3">
                        <label className="inline-flex items-center gap-2.5 rounded-2xl border border-white/15 bg-white/5 px-3.5 py-2 text-sm cursor-pointer hover:bg-white/10">
                          <input
                            type="checkbox"
                            checked={newEvent.sendSms}
                            onChange={(e) => setNewEvent({ ...newEvent, sendSms: e.target.checked })}
                            className="h-4 w-4 accent-[#4FBEB0]"
                          />
                          <span className="font-medium text-white">Send SMS Broadcast</span>
                        </label>

                        <label className="inline-flex items-center gap-2.5 rounded-2xl border border-white/15 bg-white/5 px-3.5 py-2 text-sm cursor-pointer hover:bg-white/10">
                          <input
                            type="checkbox"
                            checked={newEvent.postToFacebook}
                            onChange={(e) => setNewEvent({ ...newEvent, postToFacebook: e.target.checked })}
                            className="h-4 w-4 accent-[#4FBEB0]"
                          />
                          <span className="font-medium text-white">{t("alsoPostToFacebook")}</span>
                        </label>
                      </div>

                      {newEvent.sendSms && (
                        <div className="space-y-1.5 rounded-2xl border border-[#4FBEB0]/30 bg-[#0B0F14]/80 p-3.5">
                          <div className="flex items-center justify-between text-xs text-[#7DD8CB]">
                            <span className="font-bold uppercase tracking-wide">Live SMS Preview</span>
                            <span>
                              {liveSmsPreview.length} chars · {Math.max(1, Math.ceil(liveSmsPreview.length / 160))} segment(s)
                            </span>
                          </div>
                          <p className="whitespace-pre-wrap text-sm text-white/90 leading-relaxed">
                            {liveSmsPreview}
                          </p>
                        </div>
                      )}

                      {newEvent.postToFacebook && (
                        <div className="space-y-1.5 rounded-2xl border border-sky-400/30 bg-[#0B0F14]/80 p-3.5">
                          <div className="flex items-center justify-between text-xs text-sky-300">
                            <span className="font-bold uppercase tracking-wide">Live Facebook Post Preview</span>
                            <span>Barangay Piao Page</span>
                          </div>
                          <p className="text-sm font-bold text-white">{liveFbTitle}</p>
                          <p className="whitespace-pre-wrap text-sm text-white/85 leading-relaxed">
                            {liveFbBody}
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </section>

              <div className="!mt-auto" />
              <div className="sticky bottom-0 z-10 -mx-6 border-t border-white/10 bg-[#0A0E1A] px-6 py-4 sm:-mx-12 sm:px-12">
                <button
                  type="submit"
                  disabled={isSubmitting || borrowUploads > 0 || isEventFormUnchanged || (!!venueConflict && !equipmentOnly)}
                  title={venueConflict && !equipmentOnly ? t("venueBookedTitle") : isEventFormUnchanged ? t("noChangesToSaveHint") : undefined}
                  className={`group w-full inline-flex items-center justify-center gap-3 rounded-full border pl-6 pr-2 py-2 text-base font-semibold uppercase tracking-wide shadow-sm transition-all duration-500 ease-out ${
                    !isSubmitting && borrowUploads === 0 && !isEventFormUnchanged && (!venueConflict || equipmentOnly)
                      ? "form-glass-btn text-white"
                      : "border-white/10 bg-white/[0.02] text-white/30 cursor-not-allowed"
                  }`}
                >
                  {isSubmitting ? t("savingLabel") : borrowUploads > 0 ? t("borrowPhotosUploading") : (editingEvent ? t("updateEvent") : t("postEvent"))}
                  <span
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors duration-500 ease-out ${
                      !isSubmitting && !isEventFormUnchanged ? "bg-white/20 group-hover:bg-white/30" : "bg-white/5"
                    }`}
                  >
                    <Save className={`h-5 w-5 ${!isSubmitting && !isEventFormUnchanged ? "text-white" : "text-white/20"}`} />
                  </span>
                </button>
              </div>
            </form>
          </div>
          </div>
        </>,
      document.body)}

      <ConfirmDialog
        open={showSaveConfirm}
        icon={editingEvent ? <Pencil size={32} /> : <Plus size={32} />}
        title={editingEvent ? t("confirmUpdateEventTitle") : t("confirmAddEventTitle")}
        body={editingEvent ? t("confirmUpdateEventBody") : t("confirmAddEventBody")}
        cancelLabel={t("cancelLabel")}
        confirmLabel={editingEvent ? t("yesUpdate") : t("yesAdd")}
        onCancel={() => setShowSaveConfirm(false)}
        onConfirm={performSaveEvent}
      />

     {/* Delete Event Confirm Modal */}
      <ArchiveReasonDialog
        open={eventToDelete !== null}
        mode="archive"
        module="event"
        busy={archivingEvent}
        subject={eventBeingCancelled?.title}
        z={10000}
        onCancel={() => {
          setArchiveSendSms(false);
          setArchivePostFb(false);
          cancelDelete();
        }}
        onConfirm={confirmDelete}
        extra={
          <div className="space-y-3">
            {eventBeingCancelled && programEnded(eventBeingCancelled) && (
              <div className="flex items-start gap-2 rounded-xl border border-gold-400/60 bg-gold-50 px-3 py-2 text-[13px] font-medium text-gold-700">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{t("cancelAfterProgramWarning")}</span>
              </div>
            )}
            <div className="space-y-2.5 rounded-2xl border border-white/15 bg-white/[0.03] p-3.5">
              <p className="text-xs font-bold uppercase tracking-wider text-white/75">
                Cancellation Broadcast (Optional)
              </p>
              <div className="flex flex-wrap gap-2.5">
                <label className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs cursor-pointer hover:bg-white/10">
                  <input
                    type="checkbox"
                    checked={archiveSendSms}
                    onChange={(e) => setArchiveSendSms(e.target.checked)}
                    className="h-4 w-4 accent-[#4FBEB0]"
                  />
                  <span className="font-medium text-white">Send SMS Broadcast</span>
                </label>

                <label className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs cursor-pointer hover:bg-white/10">
                  <input
                    type="checkbox"
                    checked={archivePostFb}
                    onChange={(e) => setArchivePostFb(e.target.checked)}
                    className="h-4 w-4 accent-[#4FBEB0]"
                  />
                  <span className="font-medium text-white">{t("alsoPostToFacebook")}</span>
                </label>
              </div>

              {archiveSendSms && (
                <div className="space-y-1 rounded-xl border border-[#4FBEB0]/30 bg-[#0B0F14]/80 p-3">
                  <div className="flex items-center justify-between text-[11px] text-[#7DD8CB]">
                    <span className="font-bold uppercase">Live SMS Preview</span>
                    <span>{liveArchiveSmsPreview.length} chars</span>
                  </div>
                  <p className="whitespace-pre-wrap text-xs text-white/90">{liveArchiveSmsPreview}</p>
                </div>
              )}

              {archivePostFb && (
                <div className="space-y-1 rounded-xl border border-sky-400/30 bg-[#0B0F14]/80 p-3">
                  <div className="flex items-center justify-between text-[11px] text-sky-300">
                    <span className="font-bold uppercase">Live Facebook Preview</span>
                    <span>Barangay Piao Page</span>
                  </div>
                  <p className="text-xs font-bold text-white">{liveArchiveFbTitle}</p>
                  <p className="whitespace-pre-wrap text-xs text-white/85">{liveArchiveFbBody}</p>
                </div>
              )}
            </div>
          </div>
        }
      />

      {/* Result popups -- every Add / Update / Delete lands on one of these. */}
      <ConfirmDialog
        open={confirmDiscardEvent}
        icon={<AlertTriangle size={36} />}
        title={t("unsavedChangesTitle")}
        body={t("unsavedChangesMessage")}
        cancelLabel={t("stayButton")}
        confirmLabel={t("discardCloseButton")}
        tone="warning"
        onCancel={() => setConfirmDiscardEvent(false)}
        onConfirm={() => { setConfirmDiscardEvent(false); closeEventModal(); }}
        z={10000}
      />

      {photoHistoryItem && (
        <FormDrawer
          z="z-[10001]"
          title={t("photoHistoryTitle")}
          subtitle={photoHistoryItem.name}
          onClose={() => setPhotoHistoryItem(null)}
          footer={<button type="button" onClick={() => setPhotoHistoryItem(null)} className="w-full rounded-full border border-white/15 bg-white/[0.06] px-6 py-3 text-[15px] font-semibold text-white transition hover:bg-white/10">{t("closeLabel")}</button>}
        >
          <p className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-white/60 max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent max-sm:px-0 max-sm:py-0">{t("photoHistoryHint")}</p>
          <ActivityLog
            defaultOpen
            entries={(photoLog ?? [])
              .filter((l) => String(l.inventory_item_id) === photoHistoryItem.id)
              .map((l): ActivityEntry => ({
                changes: [{ field: l.item, from: l.action === "added" || l.action === "original" ? null : t("photoHistoryPhoto"), to: t(l.action === "original" ? "photoHistoryOriginal" : l.action === "added" ? "photoHistoryAdded" : l.action === "removed" ? "photoHistoryRemoved" : "photoHistoryItemRemoved") }],
                photo_urls: l.action === "removed" || l.action === "item_removed" ? [l.url] : [],
                added_urls: l.action === "added" || l.action === "original" ? [l.url] : [],
                by: l.action === "original" ? null : l.by,
                at: l.at,
              }))
              .reverse()}
            onOpen={(url, urls) => setInvPhoto({ url, name: photoHistoryItem.name, urls })}
          />
        </FormDrawer>
      )}

      <StatusModal
        open={showSuccessModal}
        type="success"
        title={t("successTitle")}
        message={successMessage}
        okLabel={t("okLabel")}
        onClose={() => setShowSuccessModal(false)}
        z={9999}
      />
      <StatusModal
        open={showErrorModal}
        type="error"
        title={t("errorTitle")}
        message={errorMessage}
        okLabel={t("okLabel")}
        onClose={() => setShowErrorModal(false)}
        z={9999}
      />
      <StatusModal
        open={deleteErrorMessage !== null}
        type="error"
        title={t("errorTitle")}
        message={deleteErrorMessage ?? ""}
        okLabel={t("okLabel")}
        onClose={() => setDeleteErrorMessage(null)}
        z={9999}
      />
      <PhotoViewer
        url={invPhoto?.url ?? null}
        name={invPhoto ? invPhoto.name : ""}
        urls={invPhoto?.urls}
        onSelect={(u) => setInvPhoto((cur) => (cur ? { ...cur, url: u } : cur))}
        onClose={() => setInvPhoto(null)}
        z={10001}
      />
      <AnnouncementPreviewModal
        open={announcementPreview !== null}
        preview={announcementPreview}
        onClose={() => setAnnouncementPreview(null)}
      />
    </div>
  );
}
