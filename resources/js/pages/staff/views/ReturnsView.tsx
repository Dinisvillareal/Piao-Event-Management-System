import KpiCard from "../../../components/ui/KpiCard";
import { scrollListIntoView } from "../../../lib/scrollToList";
import SaveButton from "../../../components/ui/SaveButton";
import FormDrawer, { FormSection } from "../../../components/ui/FormDrawer";
import useFilterSwitching from "../../../hooks/useFilterSwitching";
import { highlightMatches } from "../../../lib/highlight";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Undo2, CheckCircle2, PackageX, X, RotateCcw, Pencil, Search, Package, Clock, History, Camera, Eye, ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { createPortal } from "react-dom";
import api, { apiErrorMessage } from "../../../lib/api";
import DatePicker from "../../../components/ui/DatePicker";
import PhonePageSearch from "../../../components/ui/PhonePageSearch";
import FilterBar from "../../../components/ui/FilterBar";
import { MailBottomNav } from "../../../components/ui/MailUI";
import NumberStepper from "../../../components/ui/NumberStepper";
import FormSelect from "../../../components/ui/FormSelect";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import PhotoGallery, { PhotoItem, photoItemsFromUrls, appendPhotoFields, photoItemsChanged } from "../../../components/ui/PhotoGallery";
import StatusModal from "../../../components/ui/StatusModal";
import Skeleton from "../../../components/ui/Skeleton";
import { useLanguage } from "../../../i18n/LanguageContext";
import StatCardSkeleton, { usePageOpenSkeleton } from "../../../components/ui/StatCardSkeleton";

import { tc } from "../../../lib/contentTranslations";
import PagerSkeleton from "../../../components/ui/PagerSkeleton";
import PhotoViewer from "../../../components/ui/PhotoViewer";
import ActivityLog, { type ActivityEntry } from "../../../components/ui/ActivityLog";
import { useCappedLoading } from "../../../hooks/useCappedLoading";
interface OverdueEventItem {
  id: number;
  name: string;
  quantity: number;
  // Units already reported lost from this event's loan.
  lost_quantity?: number;
  // Units that came back broken and are waiting for a repair in Inventory.
  damaged_quantity?: number;
  damaged_elsewhere?: number;
  // Photos taken when the item was handed out, to compare with how it comes back.
  lend_photo_urls?: string[];
  // Units still out, per condition (New / Good / Fair / Poor).
  units?: Record<string, number>;
}

// Conditions a returned unit can come back in -- staff pick how many of each.
const RETURN_CONDITIONS = [
  { label: "New", key: "conditionNew", chip: "bg-[#4FBEB0]/20 text-[#7DD8CB]" },
  { label: "Good", key: "conditionGood", chip: "bg-[#4FBEB0]/10 text-[#7DD8CB]" },
  { label: "Fair", key: "conditionFair", chip: "bg-gold-400/15 text-gold-300" },
  { label: "Poor", key: "conditionPoor", chip: "bg-[#8A3D2C]/25 text-[#E2A088]" },
] as const;

const sumUnits = (u: Record<string, number>) => Object.values(u).reduce((a, b) => a + (Number(b) || 0), 0);

// What is still out after `returned` came back: the same conditions first,
// then the largest remaining one -- mirrors HasConditionUnits::takeOutMatching.
const remainingAfterReturn = (out: Record<string, number>, returned: Record<string, number>): Record<string, number> => {
  const now: Record<string, number> = { ...out };
  let left = 0;
  Object.entries(returned).forEach(([label, n]) => {
    const cut = Math.min(Number(n) || 0, now[label] ?? 0);
    now[label] = (now[label] ?? 0) - cut;
    left += (Number(n) || 0) - cut;
  });
  Object.keys(now).sort((a, b) => now[b] - now[a]).forEach((label) => {
    if (left <= 0) return;
    const cut = Math.min(left, now[label]);
    now[label] -= cut;
    left -= cut;
  });
  return now;
};

interface OverdueEvent {
  id: number;
  name: string;
  ended_at: string;
  // True while the event is still running (its last day is not over): items coming back early.
  ongoing?: boolean;
  cancelled?: boolean;
  items: OverdueEventItem[];
}

interface RecentRelease {
  id: number;
  event_id: number;
  event_name: string;
  item_name: string;
  quantity: number;
  // Condition each returned unit came back in.
  units?: Record<string, number>;
  // Most this release can be raised to: already released + still borrowed.
  max_quantity: number;
  // Most of each condition this return can hold: already returned + still out.
  max_units?: Record<string, number>;
  released_by: string | null;
  released_at: string;
  evidence_photo_url: string | null;
  // Every evidence photo, cover first.
  evidence_photo_urls: string[];
  // Edit trail: what changed, who, when (replaced photos are kept, never deleted).
  activity?: ActivityEntry[];
}

const IS_PHONE = () => typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches;
const ITEMS_PER_PAGE = 6;
const RELEASES_PER_PAGE = 5;

// Events that have already ended but still hold borrowed inventory --
// nothing in the system releases these on its own (see
// EventController::overdueBorrows / releaseBorrowedItem). This page is
// the dedicated home for that queue; the Dashboard only shows a short
// summary that links back here.
export default function ReturnsView() {
  const { t, locale, language } = useLanguage();
  // One page of the Pending Returns queue (search, ended date and paging are done by the server).
  const [events, setEvents] = useState<OverdueEvent[]>([]);
  const [overdueMeta, setOverdueMeta] = useState({ total: 0, last_page: 1 });
  const [queueStats, setQueueStats] = useState({ totalEvents: 0, totalUnits: 0, distinctItems: 0, oldestDays: 0 });
  const [loading, setLoading] = useCappedLoading(true);
  // Page-open skeleton for the KPI strip (first load only -- never returns on polls).
  const statsLoading = usePageOpenSkeleton(loading);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [endedDate, setEndedDate] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  // Page switches are server requests, so the table and the pager show their
  // skeleton from the click until the new page arrives (see goToPage below and
  // the reload effect further down).
  const [pageSwitchingRaw, setPageSwitching] = useState(false);
  const filterSwitching = useFilterSwitching([search, endedDate]);
  const pageSwitching = pageSwitchingRaw || filterSwitching;
  const pageSwitchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listTopRef = useRef<HTMLSpanElement | null>(null);
  const goToPage = (updater: number | ((p: number) => number)) => {
    const next = typeof updater === "function" ? updater(currentPage) : updater;
    if (next === currentPage) return;
    setCurrentPage(next);
    // Skeleton right away, until the page has loaded.
    setLoading(true);
    scrollListIntoView(listTopRef.current);
    setPageSwitching(true);
    if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current);
    pageSwitchTimer.current = setTimeout(() => setPageSwitching(false), 0);
  };
  useEffect(() => () => { if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current); }, []);
  // Which of the two panels is showing. They are two stages of ONE flow:
  // Pending Returns (borrowed items still out) -> Release (with evidence
  // photo) -> Recently Released (logged as returned to Inventory). A wrong entry
  // is fixed right there with Edit (quantity / replace photo); lowering the
  // quantity sends the difference straight back to Pending.
  const [activeTab, setActiveTab] = useState<"pending" | "released">("pending");
  // Switching panels flashes the skeleton briefly, same as a page switch.
  const switchTab = (tab: "pending" | "released") => {
    if (tab === activeTab) return;
    setActiveTab(tab);
    // Load the panel being opened for real (not a fake delay): its table shows the
    // skeleton until fresh rows arrive, so Pending <-> Recently Released never shows
    // stale rows or an empty frame.
    if (tab === "released") fetchRecentReleasesRef.current(undefined, false);
    else fetchOverdueRef.current(false);
  };
  // Highlights for the "where did it go?" moment after a release / undo:
  // newly logged releases glow in Recently Released, and the event that
  // just received items back glows in Pending Returns.
  const [flashReleaseIds, setFlashReleaseIds] = useState<number[]>([]);
  const [flashEventIds, setFlashEventIds] = useState<number[]>([]);
  const [jumpToEventId, setJumpToEventId] = useState<number | null>(null);
  const knownReleaseIdsRef = useRef<Set<number>>(new Set());
  // Result popup shown after a release / edit, with a one-click jump to the
  // other half of the flow.
  const [flowToast, setFlowToast] = useState<{
    title: string;
    message: string;
    // Where the extra button jumps to; none when there is nothing to show there (e.g. lost units).
    target?: "pending" | "released";
    tone: "ok" | "warn";
  } | null>(null);
  // How many units to release per item, keyed by borrow-record id --
  // staff can give back fewer than the full borrowed quantity.
  // Per item: how many units come back in each condition (starts from what
  // was borrowed, so a plain return gives everything back as it went out).
  const [releaseUnits, setReleaseUnits] = useState<Record<number, Record<string, number>>>({});

  const [selectedEventId, setSelectedEventId] = useState<number | null>(null);
  const [releasingItemId, setReleasingItemId] = useState<number | null>(null);
  const [confirmRelease, setConfirmRelease] = useState<{ eventId: number; item: OverdueEventItem; qty: number } | null>(null);

  // Bulk release -- a checkbox per item (checked by default) plus one
  // "Release Selected" action, instead of making staff click "Release"
  // once per line for an event with many borrowed item types. Unchecking
  // an item leaves it out of the batch entirely (still borrowed, released
  // individually later) rather than forcing an all-or-nothing release.
  const [selectedItemIds, setSelectedItemIds] = useState<Record<number, boolean>>({});
  const [confirmReleaseAll, setConfirmReleaseAll] = useState(false);
  // Which item card is open in the Release Items screen (null = the first one).
  const [openItemId, setOpenItemId] = useState<number | string | null>(null);

  // Lost units are reported on their own (not part of a release): per item,
  // how many of each condition never came back. No photo, not logged as a return.
  const [lostDraft, setLostDraft] = useState<Record<number, Record<string, number>>>({});
  const [confirmLost, setConfirmLost] = useState<{ eventId: number; item: OverdueEventItem } | null>(null);
  const [reportingLostId, setReportingLostId] = useState<number | null>(null);
  // Why it was lost + the staff's written statement (+ optional photos of a paper document/report).
  const [lostInfo, setLostInfo] = useState<Record<number, { reason: string; statement: string; files: File[] }>>({});
  const lostInfoFor = (item: OverdueEventItem) => lostInfo[item.id] ?? { reason: "", statement: "", files: [] };
  const setLostInfoField = (item: OverdueEventItem, patch: Partial<{ reason: string; statement: string; files: File[] }>) =>
    setLostInfo((prev) => ({ ...prev, [item.id]: { ...lostInfoFor(item), ...patch } }));
  // Broken units: leave the loan but wait in Inventory as damaged. Statement + at least one photo are required.
  const [damagedDraft, setDamagedDraft] = useState<Record<number, Record<string, number>>>({});
  const [confirmDamaged, setConfirmDamaged] = useState<{ eventId: number; item: OverdueEventItem } | null>(null);
  const [reportingDamagedId, setReportingDamagedId] = useState<number | null>(null);
  // Which problem form is open per item (null = collapsed, undefined = open on its own once a draft exists).
  const [problemKind, setProblemKind] = useState<Record<number, "damaged" | "lost" | null>>({});
  const [damagedInfo, setDamagedInfo] = useState<Record<number, { statement: string; photos: PhotoItem[] }>>({});
  const damagedInfoFor = (item: OverdueEventItem) => damagedInfo[item.id] ?? { statement: "", photos: [] };
  const setDamagedInfoField = (item: OverdueEventItem, patch: Partial<{ statement: string; photos: PhotoItem[] }>) =>
    setDamagedInfo((prev) => ({ ...prev, [item.id]: { ...damagedInfoFor(item), ...patch } }));
  const lostReady = (item: OverdueEventItem) => lostTotalFor(item) > 0 && lostInfoFor(item).reason !== "" && lostInfoFor(item).statement.trim().length >= 10;
  const [bulkReleasing, setBulkReleasing] = useState(false);

  // Evidence photo attached per borrowed item before it can be released --
  // required proof the item physically came back, same "required photo"
  // rule as Inventory items. Keyed by borrow-record id so Release Selected
  // (which releases several items in one batch) still needs one photo per
  // item, not one shared photo for the whole batch.
  // Evidence photos per borrowed item (up to 5 each), keyed by borrow row id.
  const [releasePhotos, setReleasePhotos] = useState<Record<number, PhotoItem[]>>({});
  // Full-size view of a photo -- either a freshly-chosen evidence photo or
  // an already-saved one from a past release/undo -- same modal (and same
  // "VIEW PHOTO" badge + card + gold Close button) as Inventory's own photo
  // viewer, for a consistent look across the app.
  const [viewingPhoto, setViewingPhoto] = useState<{ url: string; name: string; urls?: string[] } | null>(null);

  // Recent releases -- lets staff catch and fix a mis-entered quantity
  // ("I meant to release 2, not 3") without touching Inventory's raw
  // stock count by hand. See EventController::recentReleases()/undoRelease().
  const [recentReleases, setRecentReleases] = useState<RecentRelease[]>([]);
  const [recentReleasesLoading, setRecentReleasesLoading] = useCappedLoading(true);
  const [recentReleasesPage, setRecentReleasesPage] = useState(1);
  const [recentReleasesTotalPages, setRecentReleasesTotalPages] = useState(1);
  const [recentReleasesTotal, setRecentReleasesTotal] = useState(0);
  // The release being edited in the Edit Return modal -- fix the quantity
  // and/or replace the saved evidence photo in place.
  const [editTarget, setEditTarget] = useState<RecentRelease | null>(null);
  const [confirmEditSave, setConfirmEditSave] = useState(false);
  // Brief "saved" note inside the Edit Return drawer (it stays open after Save).
  const [confirmDiscardEdit, setConfirmDiscardEdit] = useState(false);
  const [confirmDiscardRelease, setConfirmDiscardRelease] = useState(false);
  const [editUnits, setEditUnits] = useState<Record<string, number>>({ New: 0, Good: 0, Fair: 0, Poor: 0 });
  // A replacement photo, only when one was picked; otherwise the saved
  // photo is kept as-is (no new photo is ever demanded for an edit).
  const [editPhotos, setEditPhotos] = useState<PhotoItem[]>([]);
  const [savingEdit, setSavingEdit] = useState(false);
  // "Move all back to Pending" -- reverses the whole release, no photo.
  const [confirmMoveBack, setConfirmMoveBack] = useState<RecentRelease | null>(null);

  // Real-time refresh -- the overdue-borrows queue can change any time
  // another staff member releases an item, so this polls quietly in the
  // background rather than relying on a manual refresh. `background`
  // skips the full-page spinner so the table doesn't flash/reset scroll
  // position every 20s; it's only shown on the very first load.
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // The latest filters/page, read by fetchOverdue so the 20 s poll never uses stale ones.
  const overdueQueryRef = useRef({ search: "", endedDate: "", page: 1 });
  overdueQueryRef.current = { search, endedDate, page: currentPage };
  const overdueSeq = useRef(0);

  const fetchOverdue = async (background = false, focusEventId?: number) => {
    const seq = ++overdueSeq.current;
    if (!background) setLoading(true);
    try {
      const q = overdueQueryRef.current;
      const response = await api.get("/events/overdue-borrows", {
        params: {
          paged: 1,
          include_ongoing: 1,
          search: q.search.trim() || undefined,
          ended_date: q.endedDate || undefined,
          page: q.page,
          per_page: IS_PHONE() ? 100 : ITEMS_PER_PAGE,
          focus: focusEventId,
        },
      });
      if (seq !== overdueSeq.current) return;
      const body = response.data;
      // A page past the end (the last event of a page was just cleared): step back.
      if (!focusEventId && body.meta.last_page < q.page) {
        setCurrentPage(Math.max(1, body.meta.last_page));
        return;
      }
      if (focusEventId) setCurrentPage(body.meta.page);
      setEvents(Array.isArray(body.data) ? body.data : []);
      setOverdueMeta({ total: body.meta.total, last_page: body.meta.last_page });
      setQueueStats({
        totalEvents: body.stats?.total_events ?? 0,
        totalUnits: body.stats?.total_units ?? 0,
        distinctItems: body.stats?.distinct_items ?? 0,
        oldestDays: body.stats?.oldest_days ?? 0,
      });
      setLastUpdated(new Date());
    } catch {
      if (!background) setError(t("loadReturnsFailed"));
    } finally {
      if (seq === overdueSeq.current) setLoading(false);
    }
  };

  const fetchRecentReleases = async (page = recentReleasesPage, background = false, searchTerm = search, highlightNew = false) => {
    if (!background) setRecentReleasesLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page) });
      if (IS_PHONE()) params.set("per_page", "100");
      if (searchTerm.trim()) params.set("search", searchTerm.trim());
      const response = await api.get(`/events/borrowed-items/releases/recent?${params.toString()}`);
      const payload = response.data;
      const rows: RecentRelease[] = Array.isArray(payload?.data) ? payload.data : [];
      if (highlightNew) {
        const fresh = rows.filter((r) => !knownReleaseIdsRef.current.has(r.id)).map((r) => r.id);
        if (fresh.length > 0) setFlashReleaseIds(fresh);
      }
      rows.forEach((r) => knownReleaseIdsRef.current.add(r.id));
      setRecentReleases(rows);
      setRecentReleasesPage(payload?.current_page ?? 1);
      setRecentReleasesTotalPages(Math.max(1, payload?.last_page ?? 1));
      setRecentReleasesTotal(payload?.total ?? 0);
      return rows;
    } catch {
      // Silent -- this panel is a convenience, not the page's core data;
      // a failed refresh just leaves the previous list showing.
      return null;
    } finally {
      if (!background) setRecentReleasesLoading(false);
    }
  };

  const fetchOverdueRef = useRef(fetchOverdue);
  fetchOverdueRef.current = fetchOverdue;
  const fetchRecentReleasesRef = useRef(fetchRecentReleases);
  fetchRecentReleasesRef.current = fetchRecentReleases;

  // The background poll needs to know, on every tick, whether a modal is
  // currently open (so it can skip refreshing under someone's feet) and
  // which release-panel page is showing -- but reading those directly
  // would mean re-running this whole effect (and its foreground,
  // spinner-showing fetches) every time the modal opens or closes, which
  // is exactly the "loading flashes every time I open/close the modal"
  // annoyance this replaced. A ref sidesteps that: it's kept up to date
  // every render without ever forcing the effect below to re-subscribe.
  const pollGateRef = useRef({ selectedEventId, confirmRelease, editTarget, confirmMoveBack, recentReleasesPage, search });
  useEffect(() => {
    pollGateRef.current = { selectedEventId, confirmRelease, editTarget, confirmMoveBack, recentReleasesPage, search };
  });

  useEffect(() => {
    // Foreground (spinner-showing) fetch -- intentionally only ever runs
    // once, on mount, not on every modal open/close. The Recently Released
    // panel's own first load is handled by the
    // debounced search effect below (it fires on mount too, since `search`
    // starts out defined).
    fetchOverdue();
    const poll = setInterval(() => {
      const gate = pollGateRef.current;
      if (gate.selectedEventId === null && gate.confirmRelease === null && gate.editTarget === null && gate.confirmMoveBack === null) {
        fetchOverdue(true);
        fetchRecentReleases(gate.recentReleasesPage, true, gate.search);
      }
    }, 20000);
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

  // Portfolio-wide KPIs across every overdue event currently queued --
  // gives staff the scale of the backlog before drilling into any one
  // event's line items.
  const stats = queueStats;

  const daysOverdue = (endedAt: string) => {
    const ended = new Date(endedAt).getTime();
    if (isNaN(ended)) return 0;
    return Math.max(0, Math.floor((Date.now() - ended) / (1000 * 60 * 60 * 24)));
  };

  const filteredEvents = { length: overdueMeta.total };
  const totalPages = Math.max(1, overdueMeta.last_page);
  const safePage = Math.min(currentPage, totalPages);
  const paginatedEvents = events;

  useEffect(() => {
    setCurrentPage(1);
  }, [search, endedDate]);

  // Search / ended date / page changes reload the queue from the server (the first load is the mount effect).
  const firstOverdueLoad = useRef(true);
  useEffect(() => {
    if (firstOverdueLoad.current) { firstOverdueLoad.current = false; return; }
    // Not a background load: the table and pager show their skeleton until the page arrives.
    const timer = setTimeout(() => fetchOverdue(false), 120);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, endedDate, currentPage]);

  // The same search box also searches Recently Released
  // (by event or item name), same as it does for the table above --
  // debounced so typing doesn't fire a request per keystroke, and since
  // that panel is fetched page-by-page from the server (unlike the
  // table's in-memory filter), a new search always jumps back to page 1.
  useEffect(() => {
    const timer = setTimeout(() => {
      fetchRecentReleases(1, false, search);
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  // After items move back to Pending, bring the event that just got its items back into view
  // (it may sit on another page of Pending Returns) -- the server tells which page that is.
  useEffect(() => {
    if (jumpToEventId === null) return;
    const id = jumpToEventId;
    setJumpToEventId(null);
    fetchOverdue(true, id);
  }, [jumpToEventId]);

  // Highlights only start fading once the person is actually looking at
  // the tab they point to.
  useEffect(() => {
    if (activeTab !== "released" || flashReleaseIds.length === 0) return;
    const timer = setTimeout(() => setFlashReleaseIds([]), 4500);
    return () => clearTimeout(timer);
  }, [activeTab, flashReleaseIds]);
  useEffect(() => {
    if (activeTab !== "pending" || flashEventIds.length === 0) return;
    const timer = setTimeout(() => setFlashEventIds([]), 4500);
    return () => clearTimeout(timer);
  }, [activeTab, flashEventIds]);
  const goToToastTarget = () => {
    if (!flowToast?.target) return;
    setSelectedEventId(null);
    switchTab(flowToast.target);
    setFlowToast(null);
  };

  // From a Recently Released row: jump to that event's remaining items.
  const focusEventInPending = (eventId: number) => {
    setFlashEventIds([eventId]);
    setJumpToEventId(eventId);
    switchTab("pending");
  };

  const modalEvent = events.find((ev) => ev.id === selectedEventId) ?? null;

  const defaultUnits = (item: OverdueEventItem): Record<string, number> =>
    item.units && sumUnits(item.units) === item.quantity ? { New: 0, Good: 0, Fair: 0, Poor: 0, ...item.units } : { New: 0, Good: item.quantity, Fair: 0, Poor: 0 };
  const unitsFor = (item: OverdueEventItem) => releaseUnits[item.id] ?? defaultUnits(item);
  const qtyFor = (item: OverdueEventItem) => sumUnits(unitsFor(item));

  // Each condition is capped so the total never exceeds what is still out.
  const setUnitFor = (item: OverdueEventItem, label: string, value: number) => {
    const current = unitsFor(item);
    const others = sumUnits(current) - (current[label] ?? 0);
    const clamped = Math.max(0, Math.min(item.quantity - others, Math.floor(value) || 0));
    setReleaseUnits((prev) => ({ ...prev, [item.id]: { ...current, [label]: clamped } }));
  };

  // Nothing is ticked when the dialog opens -- staff choose what to release
  // (or press Select All) so a bulk release is always deliberate.
  // A single-item event is ticked automatically -- there is nothing to choose.
  const isItemSelected = (item: OverdueEventItem) => selectedItemIds[item.id] ?? (modalEvent?.items.length === 1);
  // Fresh, unticked list every time a release dialog opens or closes.
  useEffect(() => { setSelectedItemIds({}); }, [selectedEventId]);

  const toggleItemSelected = (item: OverdueEventItem) => {
    setSelectedItemIds((prev) => ({ ...prev, [item.id]: !isItemSelected(item) }));
  };

  // Closing the Release Items screen with ticked items or a half-filled lost report asks first.
  const releaseDirty =
    Object.values(selectedItemIds).some(Boolean) ||
    Object.values(lostDraft).some((d) => Object.values(d).some((n) => Number(n) > 0)) ||
    Object.values(lostInfo).some((i) => i.reason !== "" || i.statement.trim() !== "" || i.files.length > 0) ||
    Object.values(damagedDraft).some((d) => Object.values(d).some((n) => Number(n) > 0)) ||
    Object.values(damagedInfo).some((i) => i.statement.trim() !== "" || i.photos.length > 0);
  const requestCloseRelease = () => {
    if (bulkReleasing) return;
    if (releaseDirty) setConfirmDiscardRelease(true);
    else setSelectedEventId(null);
  };

  const selectedCount = modalEvent ? modalEvent.items.filter(isItemSelected).length : 0;
  const allItemsSelected = modalEvent ? modalEvent.items.length > 0 && modalEvent.items.every(isItemSelected) : false;
  // Every selected item needs its own evidence photo before a bulk release
  // can go through -- see the evidence photo strip on each row below.
  const selectedMissingPhoto = modalEvent
    ? modalEvent.items.filter(isItemSelected).some((it) => !(releasePhotos[it.id]?.length))
    : false;

  const toggleSelectAll = () => {
    if (!modalEvent) return;
    const next = !allItemsSelected;
    setSelectedItemIds((prev) => {
      const copy = { ...prev };
      modalEvent.items.forEach((it) => {
        copy[it.id] = next;
      });
      return copy;
    });
  };

  const setReleasePhotosFor = (itemId: number, items: PhotoItem[]) =>
    setReleasePhotos((prev) => ({ ...prev, [itemId]: items }));

  // Clears an item's evidence photos once its release went through.
  const removeReleasePhoto = (itemId: number) => {
    setReleasePhotos((prev) => {
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  };

  const lostDraftFor = (item: OverdueEventItem): Record<string, number> => lostDraft[item.id] ?? { New: 0, Good: 0, Fair: 0, Poor: 0 };
  const lostTotalFor = (item: OverdueEventItem) => sumUnits(lostDraftFor(item));
  // Each condition is capped by how many of that condition are out on this loan.
  const setLostDraftUnit = (item: OverdueEventItem, label: string, value: number) => {
    const out = defaultUnits(item)[label] ?? 0;
    const clamped = Math.max(0, Math.min(out, Math.floor(value) || 0));
    setLostDraft((prev) => ({ ...prev, [item.id]: { ...lostDraftFor(item), [label]: clamped } }));
  };

  const damagedDraftFor = (item: OverdueEventItem): Record<string, number> => damagedDraft[item.id] ?? { New: 0, Good: 0, Fair: 0, Poor: 0 };
  const damagedTotalFor = (item: OverdueEventItem) => sumUnits(damagedDraftFor(item));
  const damagedReady = (item: OverdueEventItem) =>
    damagedTotalFor(item) > 0 && damagedInfoFor(item).statement.trim().length >= 10 && damagedInfoFor(item).photos.some((p) => p.file);
  const setDamagedDraftUnit = (item: OverdueEventItem, label: string, value: number) => {
    const out = defaultUnits(item)[label] ?? 0;
    const clamped = Math.max(0, Math.min(out, Math.floor(value) || 0));
    setDamagedDraft((prev) => ({ ...prev, [item.id]: { ...damagedDraftFor(item), [label]: clamped } }));
  };

  const reportDamagedItem = async (eventId: number, item: OverdueEventItem) => {
    const damagedUnits = damagedDraftFor(item);
    const damaged = sumUnits(damagedUnits);
    setConfirmDamaged(null);
    if (damaged <= 0 || !damagedReady(item)) return;
    setReportingDamagedId(item.id);
    try {
      const fd = new FormData();
      Object.entries(damagedUnits).forEach(([label, n]) => { if (n > 0) fd.append(`damaged_units[${label}]`, String(n)); });
      const info = damagedInfoFor(item);
      fd.append("statement", info.statement.trim());
      info.photos.filter((p) => p.file).slice(0, 5).forEach((p) => fd.append("photos[]", p.file as File));
      await api.post(`/events/${eventId}/borrowed-items/${item.id}/damaged`, fd);
      setEvents((prev) =>
        prev
          .map((ev) =>
            ev.id === eventId
              ? {
                  ...ev,
                  items: ev.items
                    .map((it) => {
                      if (it.id !== item.id) return it;
                      const left = defaultUnits(it);
                      Object.keys(left).forEach((label) => { left[label] = Math.max(0, left[label] - (damagedUnits[label] ?? 0)); });
                      return { ...it, quantity: it.quantity - damaged, damaged_quantity: (it.damaged_quantity ?? 0) + damaged, units: left };
                    })
                    .filter((it) => it.quantity > 0),
                }
              : ev
          )
          .filter((ev) => ev.items.length > 0)
      );
      info.photos.forEach((p) => { if (p.file) URL.revokeObjectURL(p.url); });
      setDamagedDraft((prev) => { const next = { ...prev }; delete next[item.id]; return next; });
      setDamagedInfo((prev) => { const next = { ...prev }; delete next[item.id]; return next; });
      setReleaseUnits((prev) => { const next = { ...prev }; delete next[item.id]; return next; });
      setFlowToast({
        title: t("damagedReportedTitle"),
        message: t("damagedReportedMessage").replace("{n}", String(damaged)).replace("{item}", tc(item.name, language as any)),
        tone: "ok",
      });
      fetchOverdue(true);
    } catch (err) {
      setError(apiErrorMessage(err, t("damagedReportFailed")));
    } finally {
      setReportingDamagedId(null);
    }
  };

  const reportLostItem = async (eventId: number, item: OverdueEventItem) => {
    const lostUnits = lostDraftFor(item);
    const lost = sumUnits(lostUnits);
    setConfirmLost(null);
    if (lost <= 0 || !lostReady(item)) return;
    setReportingLostId(item.id);
    try {
      const fd = new FormData();
      Object.entries(lostUnits).forEach(([label, n]) => { if (n > 0) fd.append(`lost_units[${label}]`, String(n)); });
      const info = lostInfoFor(item);
      fd.append("reason", info.reason);
      fd.append("statement", info.statement.trim());
      info.files.slice(0, 3).forEach((f) => fd.append("photos[]", f));
      await api.post(`/events/${eventId}/borrowed-items/${item.id}/lost`, fd);
      setEvents((prev) =>
        prev
          .map((ev) =>
            ev.id === eventId
              ? {
                  ...ev,
                  items: ev.items
                    .map((it) => {
                      if (it.id !== item.id) return it;
                      const left = defaultUnits(it);
                      Object.keys(left).forEach((label) => { left[label] = Math.max(0, left[label] - (lostUnits[label] ?? 0)); });
                      return { ...it, quantity: it.quantity - lost, lost_quantity: (it.lost_quantity ?? 0) + lost, units: left };
                    })
                    .filter((it) => it.quantity > 0),
                }
              : ev
          )
          .filter((ev) => ev.items.length > 0)
      );
      setLostDraft((prev) => { const next = { ...prev }; delete next[item.id]; return next; });
      setLostInfo((prev) => { const next = { ...prev }; delete next[item.id]; return next; });
      setReleaseUnits((prev) => { const next = { ...prev }; delete next[item.id]; return next; });
      setFlowToast({
        title: t("lostReportedTitle"),
        message: t("lostReportedMessage").replace("{n}", String(lost)).replace("{item}", tc(item.name, language as any)),
        tone: "ok",
      });
      fetchOverdue(true);
    } catch (err) {
      setError(apiErrorMessage(err, t("lostReportFailed")));
    } finally {
      setReportingLostId(null);
    }
  };

  const releaseOneItem = async (eventId: number, item: OverdueEventItem, qty: number) => {
    const photos = (releasePhotos[item.id] ?? []).filter((p) => p.file);
    if (photos.length === 0 || qty <= 0) return;
    const returned = unitsFor(item);
    setConfirmRelease(null);
    setReleasingItemId(item.id);
    try {
      const fd = new FormData();
      fd.append("quantity", String(qty));
      Object.entries(returned).forEach(([label, n]) => fd.append(`conditions[${label}]`, String(n)));
      photos.forEach((p) => fd.append("photos[]", p.file as File));
      await api.post(`/events/${eventId}/borrowed-items/${item.id}/release`, fd);
      removeReleasePhoto(item.id);
      setEvents((prev) =>
        prev
          .map((ev) =>
            ev.id === eventId
              ? {
                  ...ev,
                  items: ev.items
                    .map((it) =>
                      it.id === item.id
                        ? { ...it, quantity: it.quantity - qty, units: remainingAfterReturn(defaultUnits(it), returned) }
                        : it
                    )
                    .filter((it) => it.quantity > 0),
                }
              : ev
          )
          .filter((ev) => ev.items.length > 0)
      );
      setReleaseUnits((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setFlowToast({
        title: t("returnSuccessTitle"),
        message: t("returnSuccessMessage").replace("{qty}", String(qty)).replace("{item}", tc(item.name, language as any)),
        target: "released",
        tone: "ok",
      });
      // The new release is always the newest, so it belongs on page 1
      // regardless of which page of the panel was showing before.
      fetchRecentReleases(1, true, search, true);
    } catch {
      setError(t("releaseItemsFailed"));
    } finally {
      setReleasingItemId(null);
    }
  };

  const releaseSelectedItems = async (event: OverdueEvent) => {
    setConfirmReleaseAll(false);
    // Snapshot which items are checked, their current Qty-field values, and
    // their attached evidence photo up front -- the in-flight requests
    // below will progressively mutate `events` (and therefore
    // modalEvent.items) as each one resolves. An item missing its photo is
    // left out entirely (the button above is disabled while any selected
    // item lacks one, so this is just a safety net).
    const jobs = event.items
      .filter(isItemSelected)
      .map((item) => ({ item, qty: qtyFor(item), returned: unitsFor(item), photos: (releasePhotos[item.id] ?? []).filter((p) => p.file) }))
      .filter((job) => job.photos.length > 0 && job.qty > 0);
    if (jobs.length === 0) return;
    setBulkReleasing(true);
    try {
      const results = await Promise.allSettled(
        jobs.map(({ item, qty, returned, photos }) => {
          const fd = new FormData();
          fd.append("quantity", String(qty));
          Object.entries(returned).forEach(([label, n]) => fd.append(`conditions[${label}]`, String(n)));
          photos.forEach((p) => fd.append("photos[]", p.file as File));
          return api.post(`/events/${event.id}/borrowed-items/${item.id}/release`, fd);
        })
      );
      const succeededIds = new Set(jobs.filter((_, i) => results[i].status === "fulfilled").map(({ item }) => item.id));
      const anyFailed = results.some((r) => r.status === "rejected");
      succeededIds.forEach((id) => removeReleasePhoto(id));

      setEvents((prev) =>
        prev
          .map((ev) =>
            ev.id === event.id
              ? {
                  ...ev,
                  items: ev.items
                    .map((it) => {
                      const job = jobs.find((j) => j.item.id === it.id);
                      return job && succeededIds.has(it.id)
                        ? { ...it, quantity: it.quantity - job.qty, units: remainingAfterReturn(defaultUnits(it), job.returned) }
                        : it;
                    })
                    .filter((it) => it.quantity > 0),
                }
              : ev
          )
          .filter((ev) => ev.items.length > 0)
      );
      setReleaseUnits((prev) => {
        const next = { ...prev };
        succeededIds.forEach((id) => delete next[id]);
        return next;
      });
      setSelectedItemIds((prev) => {
        const next = { ...prev };
        succeededIds.forEach((id) => delete next[id]);
        return next;
      });

      if (succeededIds.size > 0) {
        setFlowToast({
          title: t("bulkReleaseSuccessTitle"),
          message: anyFailed
            ? t("bulkReleasePartialFailureMessage")
            : t("bulkReleaseSuccessMessage").replace("{event}", tc(event.name, language as any)),
          target: "released",
          tone: anyFailed ? "warn" : "ok",
        });
        fetchRecentReleases(1, true, search, true);
      } else {
        setError(t("releaseItemsFailed"));
      }
    } catch {
      setError(t("releaseItemsFailed"));
    } finally {
      setBulkReleasing(false);
    }
  };

  const openEdit = (release: RecentRelease) => {
    setError(null);
    setEditUnits(unitsOfRelease(release));
    setEditPhotos(photoItemsFromUrls(release.evidence_photo_urls?.length ? release.evidence_photo_urls : release.evidence_photo_url ? [release.evidence_photo_url] : []));
    setEditTarget(release);
  };

  const closeEdit = () => {
    if (savingEdit) return;
    setConfirmDiscardEdit(false);
    setEditTarget(null);
    setEditPhotos([]);
  };

  // Closing with unsaved edits asks first; closing with none just closes.
  const requestCloseEdit = () => {
    if (savingEdit || !editTarget) return;
    const hasChanges =
      unitsChanged(editTarget, editUnits) ||
      photoItemsChanged(editPhotos, editTarget.evidence_photo_urls?.length ?? (editTarget.evidence_photo_url ? 1 : 0));
    if (hasChanges) setConfirmDiscardEdit(true);
    else closeEdit();
  };

  const unitsOfRelease = (release: RecentRelease): Record<string, number> =>
    release.units && sumUnits(release.units) === release.quantity
      ? { New: 0, Good: 0, Fair: 0, Poor: 0, ...release.units }
      : { New: 0, Good: release.quantity, Fair: 0, Poor: 0 };

  const unitsChanged = (release: RecentRelease, units: Record<string, number>) => {
    const base = unitsOfRelease(release);
    return RETURN_CONDITIONS.some((c) => (units[c.label] ?? 0) !== (base[c.label] ?? 0));
  };

  // Each condition is capped by what that condition can hold, and the total
  // never goes past what the event actually borrowed.
  const setEditUnit = (release: RecentRelease, label: string, value: number) => {
    const others = sumUnits(editUnits) - (editUnits[label] ?? 0);
    const cap = Math.min(release.max_units?.[label] ?? release.max_quantity, release.max_quantity - others);
    const clamped = Math.max(0, Math.min(cap, Math.floor(value) || 0));
    setEditUnits((prev) => ({ ...prev, [label]: clamped }));
  };

  // Where the change lands, so the hand-off is honest: lowering the quantity
  // sends items back to Pending Returns; anything else stays in the log.
  const saveEdit = async () => {
    setConfirmEditSave(false);
    if (!editTarget) return;
    const release = editTarget;
    const qty = sumUnits(editUnits);
    if (qty < 1) return;
    setSavingEdit(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("quantity", String(qty));
      RETURN_CONDITIONS.forEach((c) => fd.append(`conditions[${c.label}]`, String(editUnits[c.label] ?? 0)));
      appendPhotoFields(fd, editPhotos);
      await api.post(`/events/borrowed-items/releases/${release.id}/update`, fd);
      // The drawer stays open: reload this return and show its saved values,
      // photos and the new Activity entry in place. No result popup.
      fetchOverdue(true);
      const rows = await fetchRecentReleases(recentReleasesPage, true);
      const fresh = rows?.find((r) => r.id === release.id);
      if (fresh) {
        setEditUnits(unitsOfRelease(fresh));
        setEditPhotos(photoItemsFromUrls(fresh.evidence_photo_urls?.length ? fresh.evidence_photo_urls : fresh.evidence_photo_url ? [fresh.evidence_photo_url] : []));
        setEditTarget(fresh);
        // Same success popup as every other Returns action (shows over the open drawer).
        setFlowToast({
          title: t("editReturnSuccessTitle"),
          message: t("editReturnSavedMessage").replace("{item}", tc(release.item_name, language as any)).replace("{event}", tc(release.event_name, language as any)),
          tone: "ok",
        });
      } else {
        // Not on the refreshed page (for example a search filter): fall back to closing with the usual message.
        setEditTarget(null);
        setEditPhotos([]);
        setFlowToast({
          title: t("editReturnSuccessTitle"),
          message: t("editReturnSuccessMessage").replace("{item}", tc(release.item_name, language as any)).replace("{event}", tc(release.event_name, language as any)),
          target: "released",
          tone: "ok",
        });
      }
    } catch (err) {
      setError(apiErrorMessage(err, t("editReturnFailedMessage")));
    } finally {
      setSavingEdit(false);
    }
  };

  // Full reversal -- the whole release goes back to Pending Returns. No new
  // photo: the release's own evidence stays on record.
  const moveAllBack = async (release: RecentRelease) => {
    setConfirmMoveBack(null);
    setSavingEdit(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("quantity", String(release.quantity));
      await api.post(`/events/borrowed-items/releases/${release.id}/undo`, fd);
      setEditTarget(null);
      setEditPhotos([]);
      setFlowToast({
        title: t("undoReleaseSuccessTitle"),
        message: t("editMovedBackMessage").replace("{qty}", String(release.quantity)).replace("{item}", release.item_name),
        target: "pending",
        tone: "ok",
      });
      setFlashEventIds([release.event_id]);
      setJumpToEventId(release.event_id);
      fetchOverdue(true);
      const nextPage = recentReleases.length <= 1 && recentReleasesPage > 1 ? recentReleasesPage - 1 : recentReleasesPage;
      fetchRecentReleases(nextPage, true);
    } catch (err) {
      setError(apiErrorMessage(err, t("undoReleaseFailedMessage")));
    } finally {
      setSavingEdit(false);
    }
  };

  const formatEndedAt = (value: string) => {
    try {
      return new Date(value).toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" });
    } catch {
      return value;
    }
  };

  const relativeTimeLabel = (dateString?: string) => {
    if (!dateString) return "--";
    const then = new Date(dateString).getTime();
    if (isNaN(then)) return "--";
    const diffSec = Math.max(0, Math.floor((nowTick - then) / 1000));
    if (diffSec < 60) return t("justNowLabel");
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return t("minutesAgoShortLabel").replace("{n}", String(diffMin));
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return t("hoursAgoShortLabel").replace("{n}", String(diffHr));
    const diffDay = Math.floor(diffHr / 24);
    return t("daysAgoShortLabel").replace("{n}", String(diffDay));
  };

  const statCards = [
    {
      key: "overdue",
      label: t("overdueEventsStatLabel"),
      desc: t("overdueEventsStatDesc"),
      value: stats.totalEvents,
      icon: PackageX,
      gradient: "from-sage-400 to-sage-700",
    },
    {
      key: "units",
      label: t("itemsStillOutStatLabel"),
      desc: t("itemsStillOutStatDesc"),
      value: stats.totalUnits,
      icon: Package,
      gradient: "from-sage-400 to-sage-700",
    },
    {
      key: "types",
      label: t("distinctItemTypesStatLabel"),
      desc: t("distinctItemTypesStatDesc"),
      value: stats.distinctItems,
      icon: Undo2,
      gradient: "from-sage-400 to-sage-700",
    },
    {
      key: "oldest",
      label: t("oldestOverdueStatLabel"),
      desc: t("oldestOverdueStatDesc"),
      value: stats.oldestDays,
      icon: Clock,
      gradient: "from-sage-400 to-sage-700",
    },
  ];

  return (
    <>
    {/* Full-bleed dark navy page -- same technique and palette as the
        Dashboard/Residents/Households/Memberships/Events/Budget pages, so
        Returns reads as part of the same system instead of the old light
        "paper" page. The Release Items modal is darkened along with the
        page (it's this page's core action, same treatment as the
        Households/Inventory/Budget Edit modals); the confirm and success
        modals further below stay on their original light theme, same
        scoping used everywhere else. */}
    <div className="-m-3 sm:-m-6 min-h-[calc(100dvh-73px)] dash-canvas p-4 sm:p-8">
    {/* Phones: Pending / Released as a tab row at the top (like Events and Reports). */}
    <MailBottomNav
      ariaLabel="Returns"
      value={activeTab}
      items={[
        { key: "pending", label: t("pendingReturnsTitle"), icon: PackageX, count: filteredEvents.length, tone: "quiet" as const, onSelect: () => switchTab("pending") },
        { key: "released", label: t("recentlyReleasedTitle"), icon: History, count: recentReleasesTotal, tone: "quiet" as const, onSelect: () => switchTab("released") },
      ]}
    />
    <div className="space-y-6">
      <div className="dash-card flex flex-wrap items-center justify-between gap-3 rounded-[32px] p-5 sm:p-6 max-sm:hidden">
        <div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl page-title-gradient page-title-fit">{t("returnsTitle")}</h1>
          <p className="mt-1.5 text-sm text-white/50 max-w-xl">{t("returnsSubtitle")}</p>
        </div>
        <div className="dash-tile dash-mint flex items-center gap-2 rounded-full px-3.5 py-2 shrink-0 max-sm:hidden">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#4FBEB0] opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-[#4FBEB0]" />
          </span>
          <span className="text-xs font-bold uppercase tracking-wide text-[#7DD8CB]">{t("liveLabel")}</span>
          {lastUpdatedLabel && <span className="text-xs text-white/40">&bull; {lastUpdatedLabel}</span>}
        </div>
      </div>

      <div className="report-stagger grid grid-cols-2 lg:grid-cols-4 gap-3 max-sm:hidden sm:gap-4">
        {statCards.map((card, idx) =>
          statsLoading ? (
            <StatCardSkeleton key={card.key} />
          ) : (
            <KpiCard key={card.key} value={card.value} label={card.label} description={card.desc} icon={card.icon} gradient={card.gradient} delay={idx * 70} />
          )
        )}
      </div>

      <div className="kpi-strip grid grid-cols-2 gap-3 sm:hidden">
        {statCards.map((card) => (
          <div key={card.key} className="dash-card min-w-0 rounded-[22px] p-4 text-white">
            <card.icon className="h-5 w-5 text-white" />
            {statsLoading ? <Skeleton className="mt-2 h-6 w-16" /> : (
              <h2 className="mt-2 whitespace-nowrap text-xl font-black tabular-nums text-white">{card.value}</h2>
            )}
            <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-white/70">{card.label}</p>
          </div>
        ))}
      </div>

      <PhonePageSearch
        value={search}
        onChange={setSearch}
        placeholder={t("searchReturnsPlaceholder")}
        recentKey="staff-returns"
        extra={(
          <div className="flex items-center justify-between gap-3">
            <span className="text-[14px] font-semibold text-white/70">{t("filterEndedDateLabel").replace(/:\s*$/, "")}</span>
            <div className="h-11">
              <DatePicker value={endedDate} onChange={(v: string) => { setEndedDate(v); goToPage(1); }} className="h-11 px-4" dark />
            </div>
          </div>
        )}
      />
      <div className="dash-card rounded-[32px] p-4 sm:p-5 max-sm:hidden">
        <FilterBar
          search={{ value: search, onChange: setSearch, placeholder: t("searchReturnsPlaceholder") }}
          extraChips={endedDate ? [{ key: "ended", label: `${t("filterEndedDateLabel").replace(/:\s*$/, "")}: ${new Date(endedDate).toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" })}`, onRemove: () => { setEndedDate(""); goToPage(1); } }] : []}
          onClearExtras={() => { setEndedDate(""); goToPage(1); }}
          childrenLabel={t("filterEndedDateLabel").replace(/:\s*$/, "")}
          panelExtra={
            <div className="grid grid-cols-2 gap-3">
              {statCards.map((card, i) => (
                <div key={card.key} className="dash-tile min-w-0 rounded-[18px] p-3">
                  <div className="flex items-center gap-1.5 text-white/50">
                    <card.icon className="h-3.5 w-3.5 shrink-0 text-[#2E8E82]" />
                    <span className="truncate text-[11px] font-bold uppercase tracking-wide">{card.label}</span>
                  </div>
                  {statsLoading ? <Skeleton className="mt-2 h-6 w-12" /> : (
                    <p className="mt-1.5 font-display text-xl font-extrabold tabular-nums text-white">{card.value}</p>
                  )}
                </div>
              ))}
            </div>
          }
        >
          <div className="flex shrink-0 items-center gap-2">
            <span className="whitespace-nowrap text-xs font-semibold text-white/50 max-sm:hidden">{t("filterEndedDateLabel")}</span>
            <div className="h-11">
              <DatePicker value={endedDate} onChange={(v: string) => { setEndedDate(v); goToPage(1); }} className="h-11 px-4" dark />
            </div>
          </div>
        </FilterBar>
      </div>

      {error && (
        <div className="rounded-2xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-sm text-red-400">{error}</div>
      )}

      {/* Flow switcher -- Pending Returns and Recently Released are the two
          stages of one return process (Pending -> Release -> Released ->
          Undo -> back to Pending), so both pills always show a live count
          and an arrow between them makes the direction of travel obvious. */}
      <div className="flex flex-wrap items-center gap-2.5 max-sm:hidden">
        <button
          type="button"
          onClick={() => switchTab("pending")}
          className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-bold transition ${
            activeTab === "pending"
              ? "bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm"
              : "dash-card text-white/60 hover:text-white"
          }`}
        >
          <PackageX className="h-4 w-4" />
          {t("pendingReturnsTitle")}
          <span
            className={`inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full px-1.5 text-[11px] font-bold ${
              activeTab === "pending" ? "bg-white/20 text-white" : "bg-white/10 text-white/70"
            }`}
          >
            {filteredEvents.length}
          </span>
        </button>
        <ArrowRight className="h-4 w-4 text-white/25 hidden sm:block" />
        <button
          type="button"
          onClick={() => switchTab("released")}
          className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-bold transition ${
            activeTab === "released"
              ? "bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm"
              : "dash-card text-white/60 hover:text-white"
          }`}
        >
          <History className="h-4 w-4" />
          {t("recentlyReleasedTitle")}
          <span
            className={`inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full px-1.5 text-[11px] font-bold ${
              activeTab === "released" ? "bg-white/20 text-white" : "bg-white/10 text-white/70"
            }`}
          >
            {recentReleasesTotal}
          </span>
        </button>
      </div>

      {/* Pending Returns -- its own bordered card with a persistent header
          (icon + title + hint), only rendered while its pill button above
          is the active one. */}
      {activeTab === "pending" && (
      <div className="dash-card phone-flat overflow-hidden rounded-[32px]">
        <div className="px-4 sm:px-6 py-4 border-b border-white/10 flex items-center gap-3 max-sm:hidden">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#2E8E82]"><PackageX className="h-5 w-5 text-white" /></span>
          <div>
            <p className="font-display text-lg font-extrabold text-white">{t("pendingReturnsTitle")}</p>
            <p className="text-[13px] text-white/55">{t("pendingReturnsHint")}</p>
          </div>
        </div>

        <span ref={listTopRef} className="block h-0 w-0 !m-0 scroll-mt-24" />
        {loading || pageSwitching ? (
          <div className="divide-y divide-white/[0.06]">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-3.5">
                <Skeleton className="h-9 w-9 shrink-0 rounded-full" />
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-4 w-20 ml-auto hidden sm:block" />
                <Skeleton className="h-6 w-20 rounded-full" />
                <Skeleton className="h-8 w-20 rounded-full" />
              </div>
            ))}
          </div>
        ) : events.length === 0 ? (
          <div className="p-12 text-center">
            <CheckCircle2 className="h-10 w-10 mx-auto text-[#4FBEB0] mb-3" />
            <p className="text-white font-semibold">{t("noOverdueReturns")}</p>
            <p className="text-sm text-white/45 mt-1">{t("noOverdueReturnsHint")}</p>
          </div>
        ) : filteredEvents.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-white font-semibold">{t("noResultsForFilterLabel")}</p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="rtable w-full text-[15px]">
                <thead>
                  <tr className="border-b border-white/10">
                    <th className="py-3.5 px-5 text-left text-[11px] font-bold uppercase tracking-wider text-white/55">{t("eventColumnLabel")}</th>
                    <th className="py-3.5 px-5 text-left text-[11px] font-bold uppercase tracking-wider text-white/55">{t("endedOnColumnLabel")}</th>
                    <th className="py-3.5 px-5 text-left text-[11px] font-bold uppercase tracking-wider text-white/55">{t("daysOverdueColumnLabel")}</th>
                    <th className="py-3.5 px-5 text-left text-[11px] font-bold uppercase tracking-wider text-white/55">{t("itemsColumnLabel")}</th>
                    <th className="py-3.5 px-5 text-right text-[11px] font-bold uppercase tracking-wider text-white/55">{t("actionColumnLabel")}</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedEvents.map((ev) => {
                    const days = ev.ongoing ? 0 : daysOverdue(ev.ended_at);
                    return (
                      <tr
                        key={ev.id}
                        className={`border-b border-white/[0.06] last:border-0 transition-colors duration-700 ${
                          flashEventIds.includes(ev.id) ? "bg-[#4FBEB0]/15 shadow-[inset_3px_0_0_#4FBEB0]" : "hover:bg-[#4FBEB0]/[0.06]"
                        }`}
                      >
                        <td className="py-4 px-5">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#8A3D2C]/25 shrink-0">
                              <PackageX className="h-5 w-5 text-[#E2A088]" />
                            </div>
                            <div className="min-w-0">
                              <p className="font-semibold text-white truncate">{highlightMatches(tc(ev.name, language as any), search)}</p>
                              {flashEventIds.includes(ev.id) && (
                                <p className="text-[11px] font-bold uppercase tracking-wide text-[#7DD8CB] mt-0.5">{t("backInPendingChipLabel")}</p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-4 px-5 text-white/60 whitespace-nowrap">{formatEndedAt(ev.ended_at)}</td>
                        <td className="py-4 px-5">
                          {ev.ongoing ? (
                            <span className="inline-flex items-center rounded-full bg-gold-400/15 text-gold-300 border border-gold-400/30 px-3 py-1 text-[13px] font-bold">
                              {t("returnsOngoingBadge")}
                            </span>
                          ) : ev.cancelled && days === 0 ? (
                            <span className="inline-flex items-center rounded-full bg-red-500/15 text-red-300 border border-red-400/30 px-3 py-1 text-[13px] font-bold">
                              {t("returnsCancelledBadge")}
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-full bg-[#8A3D2C]/25 text-[#E2A088] border border-[#8A3D2C]/40 px-3 py-1 text-[13px] font-bold">
                              {t("daysOverdueBadge").replace("{n}", String(days))}
                            </span>
                          )}
                        </td>
                        <td className="py-4 px-5 text-white/50">
                          <ul className="space-y-0.5">
                            {ev.items.map((it) => (
                              <li key={it.id} className="text-[13px]">
                                {it.quantity}&times; {tc(it.name, language as any)}
                                {(it.lost_quantity ?? 0) > 0 && (
                                  <span className="ml-1.5 rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] font-semibold text-red-300">{t("lostSoFarChip").replace("{n}", String(it.lost_quantity))}</span>
                                )}
                                {((it.damaged_quantity ?? 0) + (it.damaged_elsewhere ?? 0)) > 0 && (
                                  <span className="ml-1.5 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300">{t("damagedSoFarChip").replace("{n}", String((it.damaged_quantity ?? 0) + (it.damaged_elsewhere ?? 0)))}</span>
                                )}
                              </li>
                            ))}
                          </ul>
                        </td>
                        <td className="py-4 px-5 text-right">
                          <button
                            onClick={() => setSelectedEventId(ev.id)}
                            className="btn-live-navy edit-flat-phone inline-flex items-center gap-1.5 rounded-full border border-[#1E3A5F] bg-[#1E3A5F] px-5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-[#274A77] transition-colors"
                          >
                            <Undo2 className="h-4 w-4" />
                            {t("reviewLabel")}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && ((pageSwitching || loading) ? <PagerSkeleton withLabel className="px-4 sm:px-5 py-3.5 border-t border-white/10 max-sm:hidden" /> : (
              <div className="flex flex-col sm:flex-row gap-3 justify-between items-center px-4 sm:px-5 py-3.5 border-t border-white/10 max-sm:hidden">
                <p className="text-sm text-white/45 text-center sm:text-left">
                  {t("pageOfLabel")} {safePage} {t("ofPagesLabel")} {totalPages} &bull; {loading || pageSwitching ? 0 : filteredEvents.length} {t("recordsShownLabel")}
                </p>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => goToPage((p) => Math.max(1, p - 1))}
                    disabled={safePage === 1}
                    className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
                  >
                    &larr;
                  </button>
                  <span className="h-8 w-8 rounded-full bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm flex items-center justify-center text-sm font-bold">
                    {safePage}
                  </span>
                  <button
                    onClick={() => goToPage((p) => Math.min(totalPages, p + 1))}
                    disabled={safePage === totalPages}
                    className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
                  >
                    &rarr;
                  </button>
                </div>
              </div>
            ))}
          </>
        )}
      </div>
      )}

      {/* Recently Released -- the return log, and where a mis-entered
          quantity or wrong photo is corrected (Edit).
          Shown regardless of whether the source event still has other
          items outstanding (an event that's fully released drops off the
          table above entirely, so this can't live nested inside that
          event's own modal -- it has to stand on its own). Only rendered
          while its pill button above is the active one, same as Pending
          Returns, so the two never appear stacked together. */}
      {activeTab === "released" && (
      <div className="dash-card phone-flat overflow-hidden rounded-[32px]">
        <div className="px-4 sm:px-6 py-4 border-b border-white/10 flex items-center gap-3 max-sm:hidden">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#2E8E82]"><History className="h-5 w-5 text-white" /></span>
          <div>
            <p className="font-display text-lg font-extrabold text-white">{t("recentlyReleasedTitle")}</p>
            <p className="text-[13px] text-white/55">{t("recentlyReleasedHint")}</p>
          </div>
        </div>
        {recentReleasesLoading || pageSwitching ? (
          <div className="divide-y divide-white/[0.06]">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 px-4 sm:px-5 py-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-3/5" />
                  <Skeleton className="h-3 w-2/5" />
                </div>
                <Skeleton className="h-8 w-20 rounded-full shrink-0" />
              </div>
            ))}
          </div>
        ) : recentReleases.length === 0 ? (
          <p className="px-5 py-6 text-sm text-white/40 text-center">
            {search.trim() ? t("noResultsForFilterLabel") : t("noRecentReleasesLabel")}
          </p>
        ) : (
          <>
            <ul className="divide-y divide-white/[0.06] max-sm:divide-y-0 max-sm:space-y-3">
              {recentReleases.map((r) => (
                <li
                  key={r.id}
                  className={`flex items-center justify-between gap-3 px-4 sm:px-6 py-4 flex-wrap transition-colors duration-700 max-sm:dash-card max-sm:rounded-[22px] ${
                    flashReleaseIds.includes(r.id) ? "bg-[#4FBEB0]/15 shadow-[inset_3px_0_0_#4FBEB0]" : ""
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {/* Thumbnail of the evidence photo taken when this item
                        was released, if one was attached -- click to view
                        it full-size before deciding whether to edit. */}
                    {r.evidence_photo_url ? (
                      // Same two-layer structure as Inventory's table thumbnail:
                      // the circle is just a static photo frame (its own
                      // overflow-hidden so the photo doesn't spill past it), and
                      // the "view" eye badge is a sibling positioned over its
                      // corner, not a clipped child -- nesting it inside the
                      // overflow-hidden circle cut the badge in half.
                      <div className="relative shrink-0">
                        <div className="h-11 w-11 rounded-full overflow-hidden border border-white/15">
                          <img src={r.evidence_photo_url} alt="" className="h-full w-full object-cover" />
                        </div>
                        {r.evidence_photo_urls?.length > 1 && (
                          <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#4FBEB0] text-[#0A0E1A] text-[11px] font-bold flex items-center justify-center">
                            {r.evidence_photo_urls.length}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setViewingPhoto({ url: r.evidence_photo_url as string, name: r.item_name, urls: r.evidence_photo_urls })}
                          title={t("viewEvidenceLabel")}
                          className="absolute -bottom-1 -right-1 h-4 w-4 rounded-full bg-[#0A0E1A] border border-white/20 text-white/60 hover:text-[#7DD8CB] hover:border-[#4FBEB0]/50 flex items-center justify-center transition"
                        >
                          <Eye className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="shrink-0 h-11 w-11 rounded-full border border-white/10 bg-white/[0.03] flex items-center justify-center text-white/20">
                        <Eye className="h-[18px] w-[18px]" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-[15px] text-white truncate">
                        {r.quantity}&times; {highlightMatches(tc(r.item_name, language as any), search)} <span className="text-white/40">&bull;</span> {highlightMatches(tc(r.event_name, language as any), search)}
                      </p>
                      <p className="text-[13px] text-white/40 mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1">
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#4FBEB0]/15 text-[#7DD8CB] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {t("returnedChipLabel")}
                        </span>
                        {RETURN_CONDITIONS.filter((c) => (r.units?.[c.label] ?? 0) > 0).map((c) => (
                          <span key={c.label} className={`rounded-full px-2 py-0.5 text-[11px] font-semibold [font-variant-numeric:tabular-nums] ${c.chip}`}>
                            {r.units?.[c.label]} {t(c.key)}
                          </span>
                        ))}
                        <span>
                          {relativeTimeLabel(r.released_at)}
                          {r.released_by && <> &bull; {t("releasedByPrefixLabel")} {r.released_by}</>}
                        </span>
                        {events.some((ev) => ev.id === r.event_id) && (
                          <button
                            type="button"
                            onClick={() => focusEventInPending(r.event_id)}
                            className="inline-flex items-center gap-1 text-[#E2A088] hover:text-white font-semibold transition"
                          >
                            &bull; {t("eventStillPendingLabel")}
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => openEdit(r)}
                    className="btn-live-navy edit-flat-phone ml-auto shrink-0 inline-flex items-center gap-1.5 rounded-full border border-[#1E3A5F] bg-[#1E3A5F] hover:bg-[#274A77] text-white text-sm font-semibold px-5 py-2 shadow-sm transition"
                  >
                    <Pencil className="h-4 w-4" />
                    {t("editLabel")}
                  </button>
                </li>
              ))}
            </ul>
            {recentReleasesTotalPages > 1 && ((recentReleasesLoading || pageSwitching) ? <PagerSkeleton withLabel className="px-4 sm:px-5 py-3.5 border-t border-white/10 max-sm:hidden" /> : (
              <div className="flex flex-col sm:flex-row gap-3 justify-between items-center px-4 sm:px-5 py-3.5 border-t border-white/10 max-sm:hidden">
                <p className="text-sm text-white/45 text-center sm:text-left">
                  {t("pageOfLabel")} {recentReleasesPage} {t("ofPagesLabel")} {recentReleasesTotalPages} &bull; {recentReleasesLoading || pageSwitching ? 0 : recentReleasesTotal} {t("recordsShownLabel")}
                </p>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => fetchRecentReleases(Math.max(1, recentReleasesPage - 1))}
                    disabled={recentReleasesPage === 1}
                    className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
                  >
                    &larr;
                  </button>
                  <span className="h-8 w-8 rounded-full bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm flex items-center justify-center text-sm font-bold">
                    {recentReleasesPage}
                  </span>
                  <button
                    onClick={() => fetchRecentReleases(Math.min(recentReleasesTotalPages, recentReleasesPage + 1))}
                    disabled={recentReleasesPage === recentReleasesTotalPages}
                    className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
                  >
                    &rarr;
                  </button>
                </div>
              </div>
            ))}
          </>
        )}
      </div>
      )}

      </div>
      </div>

      {/* Release Items modal -- dark navy card, same treatment as the
          Households/Inventory/Budget core edit modals, since releasing
          items is this page's main action rather than a peripheral
          confirm/success alert. */}
      {modalEvent && createPortal(
        <FormDrawer
          wide
          smallTitleOnPhone
          z="z-[9999]"
          title={tc(modalEvent.name, language as any)}
          subtitle={modalEvent.ongoing
            ? <span className="text-gold-300">{t("returnsOngoingNote")}</span>
            : modalEvent.cancelled
            ? <span className="text-red-300">{t("returnsCancelledNote")} {formatEndedAt(modalEvent.ended_at)}</span>
            : <span className="text-[#E2A088]">{t("endedOnLabel")} {formatEndedAt(modalEvent.ended_at)}</span>}
          onClose={requestCloseRelease}
          footer={
            <div className="space-y-2">
              <SaveButton
                type="button"
                icon={Undo2}
                className="w-full"
                onClick={() => setConfirmReleaseAll(true)}
                active={!(selectedCount === 0 || bulkReleasing || selectedMissingPhoto)}
              >
                {bulkReleasing ? t("releasingSelectedLabel") : `${t("releaseSelectedLabel")} (${selectedCount})`}
              </SaveButton>
              {selectedCount > 0 && selectedMissingPhoto && (
                <p className="text-center text-xs text-gold-300/80">{t("releaseEvidenceHint")}</p>
              )}
            </div>
          }
        >
          {(() => {
            const totalItems = modalEvent.items.length;
            const totalUnits = modalEvent.items.reduce((n, it) => n + (Number(it.quantity) || 0), 0);
            const pickedUnits = modalEvent.items.filter((it) => isItemSelected(it)).reduce((n, it) => n + qtyFor(it), 0);
            const R = 54;
            const C = 2 * Math.PI * R;
            const pickedPct = totalItems ? Math.round((selectedCount / totalItems) * 100) : 0;
            return (
          <div className="rel-flat grid items-start gap-6 xl:grid-cols-[320px_minmax(0,1fr)]">
            {/* Left: a calm summary that follows you while you work through the items. */}
            <aside className="space-y-4 xl:sticky xl:top-0">
              <div className="dash-card rounded-[32px] p-6 text-center !shadow-[0_14px_34px_rgba(15,23,42,0.18)] max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:gap-x-4 max-sm:gap-y-3 max-sm:rounded-[22px] max-sm:p-4 max-sm:text-left max-sm:!shadow-none">
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#2E8E82] max-sm:w-full max-sm:text-white/70">{t("secItemsToRelease")}</p>
                <div className="relative mx-auto mt-4 flex h-36 w-36 items-center justify-center max-sm:mx-0 max-sm:mt-0 max-sm:h-24 max-sm:w-24 max-sm:shrink-0">
                  <svg viewBox="0 0 128 128" className="absolute inset-0 -rotate-90">
                    <circle cx="64" cy="64" r={R} fill="none" stroke="rgba(46,142,130,0.18)" strokeWidth="11" />
                    <circle cx="64" cy="64" r={R} fill="none" stroke="#2E8E82" strokeWidth="11" strokeLinecap="round" strokeDasharray={`${C * pickedPct / 100} ${C}`} />
                  </svg>
                  <div>
                    <p className="font-display text-4xl font-extrabold leading-none text-white max-sm:text-3xl">{selectedCount}<span className="text-xl text-white/50">/{totalItems}</span></p>
                    <p className="mt-1 text-[11px] font-bold uppercase tracking-wide text-white/55 max-sm:hidden">{t("selectAllLabel")}</p>
                  </div>
                </div>
                <div className="mt-5 grid grid-cols-2 gap-3 text-left max-sm:mt-0 max-sm:min-w-0 max-sm:flex-1 max-sm:grid-cols-1 max-sm:gap-2">
                  <div className="rel-stat dash-card !shadow-none rounded-2xl p-3 max-sm:flex max-sm:flex-row-reverse max-sm:items-center max-sm:justify-between max-sm:px-3.5 max-sm:py-2.5">
                    <p className="font-display text-2xl font-extrabold text-white tabular-nums max-sm:text-xl">{pickedUnits}</p>
                    <p className="text-[11px] font-bold uppercase tracking-wide text-white/55">{t("borrowTotalLabel")}</p>
                  </div>
                  <div className="rel-stat dash-card !shadow-none rounded-2xl p-3 max-sm:flex max-sm:flex-row-reverse max-sm:items-center max-sm:justify-between max-sm:px-3.5 max-sm:py-2.5">
                    <p className="font-display text-2xl font-extrabold text-white tabular-nums max-sm:text-xl">{totalUnits}</p>
                    <p className="text-[11px] font-bold uppercase tracking-wide text-white/55">{t("itemsColumnLabel")}</p>
                  </div>
                </div>
                {modalEvent.items.length > 1 && (
                  <label className="dash-card !shadow-none mt-4 flex cursor-pointer select-none items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold text-white max-sm:mt-0 max-sm:w-full">
                    <input type="checkbox" checked={allItemsSelected} onChange={toggleSelectAll} className="h-4 w-4 accent-[#2E8E82]" />
                    {t("selectAllLabel")}
                  </label>
                )}
              </div>
              <div className="dash-card !shadow-none rounded-[24px] p-4 max-sm:!border-0 max-sm:!bg-transparent max-sm:!p-0 max-sm:px-1">
                <p className="text-sm font-semibold text-white max-sm:text-[13px] max-sm:font-medium max-sm:text-white/80">{t("releaseEachItemHint")}</p>
                <p className="mt-2 text-sm font-medium text-[#B7841A] max-sm:mt-1 max-sm:text-[13px] max-sm:!text-white/55">{t("releaseEvidenceHint")}</p>
              </div>
            </aside>

            {/* Right: one compact card per item -- condition on the left, photo on the right. */}
            <div className="min-w-0 space-y-5 max-sm:space-y-3">
              {modalEvent.items.map((it) => {
                const photoCount = (releasePhotos[it.id] ?? []).length;
                const ready = photoCount > 0;
                return (
                <div key={it.id} className={`rel-item dash-card rounded-[32px] p-5 sm:p-6 max-sm:rounded-[22px] max-sm:p-4 max-sm:!shadow-none ${isItemSelected(it) ? "" : "opacity-75"}`}>
                  <div className="flex flex-wrap items-center gap-3 border-b border-white/10 pb-4 max-sm:pb-3">
                    <input
                      type="checkbox"
                      checked={isItemSelected(it)}
                      onChange={() => toggleItemSelected(it)}
                      className="h-5 w-5 shrink-0 rounded accent-[#2E8E82]"
                      aria-label={tc(it.name, language as any)}
                    />
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#2E8E82] max-sm:bg-white/10"><Package className="h-5 w-5 text-white" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="font-display text-lg font-extrabold text-white sm:truncate max-sm:text-base max-sm:leading-snug">{tc(it.name, language as any)}</p>
                      <p className="text-sm text-white/60">
                        {t("borrowTotalLabel")}: <span className="font-bold text-white [font-variant-numeric:tabular-nums]">{qtyFor(it)}</span> / {it.quantity}
                        {(it.lost_quantity ?? 0) > 0 && <span className="ml-2 rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] font-semibold text-red-500">{t("lostSoFarChip").replace("{n}", String(it.lost_quantity))}</span>}
                        {((it.damaged_quantity ?? 0) + (it.damaged_elsewhere ?? 0)) > 0 && <span className="ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-600">{t("damagedSoFarChip").replace("{n}", String((it.damaged_quantity ?? 0) + (it.damaged_elsewhere ?? 0)))}</span>}
                      </p>
                      {(it.lend_photo_urls ?? []).length > 0 && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <span className="mr-1 text-[11px] font-bold uppercase tracking-wide text-white/45">{t("returnLentPhotosLabel")}</span>
                          {(it.lend_photo_urls ?? []).map((u) => (
                            <button
                              key={u}
                              type="button"
                              onClick={() => setViewingPhoto({ url: u, name: `${it.name} \u00b7 ${t("returnLentPhotosLabel")}`, urls: it.lend_photo_urls })}
                              className="group relative h-10 w-10 overflow-hidden rounded-lg border border-white/15"
                              aria-label={t("viewPhotoLabel")}
                            >
                              <img src={u} alt="" className="h-full w-full object-cover" />
                              <span className="absolute bottom-0.5 right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur"><Eye className="h-2.5 w-2.5" /></span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <span className={`rel-plain inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold max-sm:hidden max-sm:w-full max-sm:justify-center max-sm:py-2 max-sm:text-[13px] ${ready ? "bg-[#4FBEB0]/20 text-[#2E8E82]" : "bg-[#F5C451]/25 text-[#9A6B00] max-sm:!bg-white/10 max-sm:!text-white/70"}`}>
                      {ready ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />}
                      {ready ? `${photoCount} · ${t("evidencePhotoLabel")}` : t("evidencePhotoLabel")}
                    </span>
                  </div>

                  <div className={`mt-5 space-y-6 max-sm:mt-4 max-sm:space-y-5 ${isItemSelected(it) ? "" : "max-sm:hidden"}`}>
                    <div>
                      <p className="mb-3 text-[15px] font-bold text-white max-sm:mb-2 max-sm:text-[14px]"><span className="mr-2 text-white/40 sm:hidden">1.</span>{t("returnConditionLabel")}</p>
                      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                        {RETURN_CONDITIONS.map((c) => (
                          <div key={c.label} className="dash-card !shadow-none min-w-0 rounded-2xl p-3 max-sm:!border-0 max-sm:!bg-transparent max-sm:!p-0">
                            <span className={`mb-2 inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${c.chip}`}>{t(c.key)}</span>
                            <NumberStepper
                              min={0}
                              max={it.quantity}
                              fullWidth
                              value={String(unitsFor(it)[c.label] ?? 0)}
                              onChange={(v) => setUnitFor(it, c.label, Number(v))}
                              className="dash-card !shadow-[0_8px_20px_rgba(15,23,42,0.16)] max-sm:!shadow-none w-full rounded-full pl-4 pr-7 py-2.5 text-base font-sans text-white [font-variant-numeric:tabular-nums] focus:border-[#4FBEB0]/60 focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/20"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                    <div>
                      <p className="mb-3 text-[15px] font-bold text-white max-sm:mb-2 max-sm:text-[14px]"><span className="mr-2 text-white/40 sm:hidden">2.</span>{t("evidencePhotoLabel")} <span className="text-red-500">*</span>{ready && <span className="ml-2 text-xs font-semibold text-[#4FBEB0] sm:hidden">&bull; {photoCount} {t("evidencePhotoLabel")}</span>}</p>
                      <PhotoGallery
                        compact
                        items={releasePhotos[it.id] ?? []}
                        onChange={(items) => setReleasePhotosFor(it.id, items)}
                        onPreview={(photo) => setViewingPhoto({ url: photo.url, name: it.name, urls: (releasePhotos[it.id] ?? []).map((x) => x.url) })}
                        onError={setError}
                        emptyLabel={t("attachEvidenceLabel")}
                      />
                      <p className="mt-2 text-[12px] leading-snug text-white/45 sm:hidden">{t("fileHintPhotos")}</p>
                    </div>
                  </div>

<div className={`rel-plain mt-5 rounded-2xl border border-white/10 bg-white/[0.03] ${isItemSelected(it) ? "" : "max-sm:hidden"}`}>
                    {(() => {
                      const dTotal = damagedTotalFor(it);
                      const lTotal = lostTotalFor(it);
                      const kind: "damaged" | "lost" | null = problemKind[it.id] !== undefined ? problemKind[it.id] : dTotal > 0 ? "damaged" : lTotal > 0 ? "lost" : null;
                      const tabs = [
                        { id: "damaged" as const, label: t("problemTabDamaged"), total: dTotal, Icon: AlertTriangle, on: "border-amber-400/60 bg-amber-500/15 text-white", dot: "bg-amber-500", ico: "text-amber-500" },
                        { id: "lost" as const, label: t("problemTabLost"), total: lTotal, Icon: PackageX, on: "border-red-400/60 bg-red-500/15 text-white", dot: "bg-red-500", ico: "text-red-500" },
                      ];
                      return (
                        <>
                          <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                            <p className="text-sm font-bold text-white max-sm:text-[14px]"><span className="mr-2 text-white/40 sm:hidden">3.</span>{t("reportProblemTitle")}</p>
                            <div role="tablist" aria-label={t("reportProblemTitle")} className="grid grid-cols-2 gap-2 sm:w-[26rem]">
                              {tabs.map((tab) => (
                                <button
                                  key={tab.id}
                                  type="button"
                                  role="tab"
                                  aria-selected={kind === tab.id}
                                  onClick={() => setProblemKind((s) => ({ ...s, [it.id]: kind === tab.id ? null : tab.id }))}
                                  className={`inline-flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold transition ${kind === tab.id ? tab.on : "border-white/10 text-white/70 hover:border-white/25 hover:text-white"}`}
                                >
                                  <tab.Icon className={`h-4 w-4 ${tab.ico}`} />
                                  {tab.label}
                                  {tab.total > 0 && <span className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold text-white ${tab.dot}`}>{tab.total}</span>}
                                </button>
                              ))}
                            </div>
                          </div>
                          {kind && (
                            <div className="border-t border-white/10 px-4 pb-4 pt-3">
                              <p className="mb-3 text-sm text-white/60">{kind === "damaged" ? t("returnDamagedHint") : t("returnLostHint")}</p>
                              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                                {RETURN_CONDITIONS.map((c) => {
                                  const outHere = defaultUnits(it)[c.label] ?? 0;
                                  return (
                                    <div key={c.label} className={`dash-card !shadow-none min-w-0 rounded-2xl p-3 ${outHere === 0 ? "opacity-60" : ""}`}>
                                      <span className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                                        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${c.chip}`}>{t(c.key)}</span>
                                        <span className="whitespace-nowrap text-xs text-white/60">{t("lostOutOfN").replace("{n}", String(outHere))}</span>
                                      </span>
                                      <NumberStepper
                                        min={0}
                                        max={outHere}
                                        disabled={outHere === 0}
                                        fullWidth
                                        value={String((kind === "damaged" ? damagedDraftFor(it) : lostDraftFor(it))[c.label] ?? 0)}
                                        onChange={(v) => (kind === "damaged" ? setDamagedDraftUnit(it, c.label, Number(v)) : setLostDraftUnit(it, c.label, Number(v)))}
                                        className={`dash-card !shadow-[0_8px_20px_rgba(15,23,42,0.16)] w-full rounded-full pl-4 pr-7 py-2.5 text-base font-sans text-white [font-variant-numeric:tabular-nums] ${kind === "damaged" ? "focus:border-amber-400/60 focus:outline-none focus:ring-2 focus:ring-amber-400/20" : "focus:border-red-400/60 focus:outline-none focus:ring-2 focus:ring-red-400/20"}`}
                                      />
                                    </div>
                                  );
                                })}
                              </div>
                              {kind === "damaged" ? (
                                <>
                                  {damagedTotalFor(it) > 0 && (
                        <div className="mt-4 space-y-3 rounded-2xl border border-amber-400/25 p-3">
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-white/70">{t("damagedStatementLabel")} *</label>
                            <textarea
                              rows={3}
                              maxLength={500}
                              value={damagedInfoFor(it).statement}
                              onChange={(e) => setDamagedInfoField(it, { statement: e.target.value })}
                              placeholder={t("damagedStatementPlaceholder")}
                              className="dash-card !shadow-none w-full resize-none rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-white/40 focus:border-amber-400/60 focus:outline-none focus:ring-2 focus:ring-amber-400/20"
                            />
                            <p className="mt-1 text-[11px] text-white/50">{damagedInfoFor(it).statement.trim().length}/500 · {t("lostStatementMin")}</p>
                          </div>
                          <div>
                            <p className="mb-2 text-xs font-semibold text-white/70">{t("damagedPhotoLabel")} <span className="text-red-500">*</span></p>
                            <PhotoGallery
                              compact
                              items={damagedInfoFor(it).photos}
                              onChange={(items) => setDamagedInfoField(it, { photos: items })}
                              onPreview={(photo) => setViewingPhoto({ url: photo.url, name: it.name, urls: damagedInfoFor(it).photos.map((x) => x.url) })}
                              onError={setError}
                              emptyLabel={t("damagedPhotoHint")}
                            />
                          </div>
                        </div>
                      )}
                                  <button
                        type="button"
                        onClick={() => setConfirmDamaged({ eventId: modalEvent.id, item: it })}
                        disabled={!damagedReady(it) || reportingDamagedId === it.id}
                        className="mt-4 inline-flex items-center gap-2 rounded-full bg-amber-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <AlertTriangle className="h-4 w-4" />
                        {reportingDamagedId === it.id ? t("savingLabel") : damagedTotalFor(it) > 0 ? t("reportDamagedN").replace("{n}", String(damagedTotalFor(it))) : t("reportDamagedButton")}
                      </button>
                                </>
                              ) : (
                                <>
                                  {lostTotalFor(it) > 0 && (
                        <div className="mt-4 space-y-3 rounded-2xl border border-red-400/25 p-3">
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-white/70">{t("lostReasonLabel")} *</label>
                            <FormSelect
                              value={lostInfoFor(it).reason}
                              onChange={(e) => setLostInfoField(it, { reason: e.target.value })}
                            >
                              <option value="" disabled hidden>{t("lostReasonPlaceholder")}</option>
                              {(["not_returned", "damaged", "stolen", "unknown"] as const).map((r) => (
                                <option key={r} value={r}>{t(`lostReason_${r}`)}</option>
                              ))}
                            </FormSelect>
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-white/70">{t("lostStatementLabel")} *</label>
                            <textarea
                              rows={3}
                              maxLength={500}
                              value={lostInfoFor(it).statement}
                              onChange={(e) => setLostInfoField(it, { statement: e.target.value })}
                              placeholder={t("lostStatementPlaceholder")}
                              className="dash-card !shadow-none w-full resize-none rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-white/40 focus:border-red-400/60 focus:outline-none focus:ring-2 focus:ring-red-400/20"
                            />
                            <p className="mt-1 text-[11px] text-white/50">{lostInfoFor(it).statement.trim().length}/500 · {t("lostStatementMin")}</p>
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-white/70">{t("lostDocLabel")}</label>
                            <input
                              type="file"
                              accept="image/*"
                              multiple
                              onChange={(e) => setLostInfoField(it, { files: Array.from(e.target.files ?? []).slice(0, 3) })}
                              className="block w-full text-xs text-white/70 file:mr-3 file:rounded-full file:border-0 file:bg-white/10 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
                            />
                            <p className="mt-1 text-[11px] text-white/50">{t("lostDocHint")}</p>
                          </div>
                        </div>
                      )}
                                  <button
                        type="button"
                        onClick={() => setConfirmLost({ eventId: modalEvent.id, item: it })}
                        disabled={!lostReady(it) || reportingLostId === it.id}
                        className="mt-4 inline-flex items-center gap-2 rounded-full bg-red-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <PackageX className="h-4 w-4" />
                        {reportingLostId === it.id ? t("savingLabel") : lostTotalFor(it) > 0 ? t("reportLostN").replace("{n}", String(lostTotalFor(it))) : t("reportLostButton")}
                      </button>
                                </>
                              )}
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>
                );
              })}
              <p className="text-sm text-white/55 max-sm:hidden">{t("evidencePhotoLabel")}: {t("fileHintPhotos")}</p>
            </div>
          </div>
            );
          })()}
        </FormDrawer>,
        document.body
      )}

      <ConfirmDialog
        open={confirmEditSave}
        icon={<Pencil size={32} />}
        title={t("confirmUpdateReturnTitle")}
        body={t("confirmUpdateReturnBody")}
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("yesUpdate")}
        onCancel={() => setConfirmEditSave(false)}
        onConfirm={saveEdit}
        z={10001}
      />

      <ConfirmDialog
        open={confirmRelease !== null}
        icon={<Undo2 size={32} />}
        title={t("confirmReturnTitle")}
        body={
          confirmRelease
            ? t("confirmReturnBody").replace("{qty}", String(confirmRelease.qty)).replace("{item}", tc(confirmRelease.item.name, language as any))
            : ""
        }
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("confirmReturnLabel")}
        onCancel={() => setConfirmRelease(null)}
        onConfirm={() => confirmRelease && releaseOneItem(confirmRelease.eventId, confirmRelease.item, confirmRelease.qty)}
        tone="danger"
        z={10000}
      />

      <ConfirmDialog
        open={confirmDamaged !== null}
        icon={<AlertTriangle size={32} />}
        title={t("confirmDamagedTitle")}
        body={confirmDamaged ? t("confirmDamagedBody").replace("{n}", String(damagedTotalFor(confirmDamaged.item))).replace("{item}", tc(confirmDamaged.item.name, language as any)) : ""}
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("confirmDamagedLabel")}
        onCancel={() => setConfirmDamaged(null)}
        onConfirm={() => confirmDamaged && reportDamagedItem(confirmDamaged.eventId, confirmDamaged.item)}
        tone="warning"
        z={10000}
      />

      <ConfirmDialog
        open={confirmLost !== null}
        icon={<PackageX size={32} />}
        title={t("confirmLostTitle")}
        body={confirmLost ? t("confirmLostBody").replace("{n}", String(lostTotalFor(confirmLost.item))).replace("{item}", tc(confirmLost.item.name, language as any)) : ""}
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("confirmLostLabel")}
        onCancel={() => setConfirmLost(null)}
        onConfirm={() => confirmLost && reportLostItem(confirmLost.eventId, confirmLost.item)}
        tone="danger"
        z={10000}
      />

      <ConfirmDialog
        open={confirmReleaseAll}
        icon={<Undo2 size={32} />}
        title={t("confirmReleaseSelectedTitle")}
        body={
          modalEvent
            ? t("confirmReleaseSelectedBody").replace("{n}", String(selectedCount)).replace("{event}", tc(modalEvent.name, language as any))
            : ""
        }
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("confirmReleaseSelectedLabel")}
        onCancel={() => setConfirmReleaseAll(false)}
        onConfirm={() => modalEvent && releaseSelectedItems(modalEvent)}
        tone="danger"
        z={10000}
      />

      {/* Edit Return modal -- correct a return right where it's logged:
          change how many came back, or swap the evidence photo. Nothing is
          undone and no second photo is required; lowering the quantity just
          sends the difference back to Pending Returns. */}
      {editTarget && (() => {
        const qty = sumUnits(editUnits);
        const changed = unitsChanged(editTarget, editUnits) || photoItemsChanged(editPhotos, editTarget.evidence_photo_urls?.length ?? (editTarget.evidence_photo_url ? 1 : 0));
        const delta = qty - editTarget.quantity;
        // Same sizing and card style as the Release Items modal, so both
        // return dialogs feel like one family.
        return createPortal(
          <FormDrawer
            wide
            z="z-[9999]"
            title={t("editReturnTitle")}
            subtitle={<span className="text-[#7DD8CB]">{editTarget.item_name} &bull; {editTarget.event_name}</span>}
            onClose={() => !savingEdit && requestCloseEdit()}
            footer={
              <div className="space-y-3">
                <SaveButton type="button" className="w-full" onClick={() => setConfirmEditSave(true)} active={!(savingEdit || !changed || editPhotos.length === 0 || qty < 1)}>
                  {savingEdit ? t("savingLabel") : t("saveChangesLabel")}
                </SaveButton>
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setConfirmMoveBack(editTarget)}
                    disabled={savingEdit}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#E2A088] hover:text-white disabled:opacity-50 transition"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {t("moveBackToPendingLabel")}
                  </button>
                </div>
              </div>
            }
          >
            <div className="grid items-start gap-6 xl:grid-cols-[320px_minmax(0,1fr)]">
              {/* Left: what is being edited, and how the change affects Inventory. */}
              <aside className="space-y-4 xl:sticky xl:top-0">
                <div className="dash-card rounded-[32px] p-6 text-center !shadow-[0_14px_34px_rgba(15,23,42,0.18)]">
                  <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[#2E8E82]"><Package className="h-5 w-5 text-white" /></span>
                  <p className="mt-3 font-display text-lg font-extrabold leading-tight text-white">{editTarget.item_name}</p>
                  <p className="mt-0.5 text-sm text-white/60">{editTarget.event_name}</p>
                  {(() => {
                    const R = 54;
                    const C = 2 * Math.PI * R;
                    // The ring shows the units returned in this record out of the most it could hold (what was returned plus what is still out).
                    const maxQ = Math.max(Number(editTarget.max_quantity) || 0, qty, 1);
                    const pctQ = Math.min(100, Math.round((qty / maxQ) * 100));
                    return (
                      <div className="relative mx-auto mt-5 flex h-36 w-36 items-center justify-center">
                        <svg viewBox="0 0 128 128" className="absolute inset-0 -rotate-90">
                          <circle cx="64" cy="64" r={R} fill="none" stroke="rgba(46,142,130,0.18)" strokeWidth="11" />
                          <circle cx="64" cy="64" r={R} fill="none" stroke="#2E8E82" strokeWidth="11" strokeLinecap="round" strokeDasharray={`${C * pctQ / 100} ${C}`} />
                        </svg>
                        <div>
                          <p className="font-display text-4xl font-extrabold leading-none text-white">{qty}<span className="text-xl text-white/50">/{maxQ}</span></p>
                          <p className="mt-1 text-[11px] font-bold uppercase tracking-wide text-white/55">{t("borrowTotalLabel")}</p>
                        </div>
                      </div>
                    );
                  })()}
                  {delta !== 0 && (
                    <p className={`mt-4 flex items-center justify-center gap-2 rounded-2xl px-3 py-2 text-sm font-semibold ${delta < 0 ? "bg-red-500/10 text-red-500" : "bg-[#4FBEB0]/15 text-[#2E8E82]"}`}>
                      <ArrowRight className="h-4 w-4 shrink-0" />
                      {delta < 0
                        ? t("editMovesBackHint").replace("{n}", String(-delta))
                        : t("editReleasesMoreHint").replace("{n}", String(delta))}
                    </p>
                  )}
                </div>
                <div className="dash-card !shadow-none rounded-[24px] p-4">
                  <p className="text-sm font-semibold text-white">{t("editReturnHint")}</p>
                </div>
              </aside>

              {/* Right: condition tiles, then the evidence photo, then the history. */}
              <div className="min-w-0 space-y-5">
                <div className="dash-card rounded-[32px] p-5 sm:p-6">
                  <p className="mb-3 text-[15px] font-bold text-white">{t("returnConditionLabel")}</p>
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    {RETURN_CONDITIONS.map((c) => {
                      const cap = Math.min(editTarget.max_units?.[c.label] ?? editTarget.max_quantity, editTarget.max_quantity);
                      return (
                        <div key={c.label} className="dash-card !shadow-none min-w-0 rounded-2xl p-3">
                          <span className="mb-2 flex items-center justify-between gap-2">
                            <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${c.chip}`}>{t(c.key)}</span>
                            {(() => { const pend = cap - (editTarget.units?.[c.label] ?? 0); return pend > 0 ? <span className="text-xs text-white/60">{t("returnTilePending").replace("{n}", String(pend))}</span> : null; })()}
                          </span>
                          <NumberStepper
                            min={0}
                            max={cap}
                            fullWidth
                            value={String(editUnits[c.label] ?? 0)}
                            onChange={(v) => setEditUnit(editTarget, c.label, Number(v))}
                            className="dash-card !shadow-[0_8px_20px_rgba(15,23,42,0.16)] max-sm:!shadow-none w-full rounded-full pl-4 pr-7 py-2.5 text-base text-white [font-variant-numeric:tabular-nums] focus:border-[#4FBEB0]/60 focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/20"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="dash-card rounded-[32px] p-5 sm:p-6 space-y-3">
                  <p className="text-[15px] font-bold text-white">{t("evidencePhotoLabel")} <span className="text-red-500">*</span></p>
                  <PhotoGallery
                    items={editPhotos}
                    onChange={setEditPhotos}
                    onPreview={(photo) => setViewingPhoto({ url: photo.url, name: editTarget.item_name, urls: editPhotos.map((x) => x.url) })}
                    onError={setError}
                  />
                  {editPhotos.length === 0 && (
                    <p className="text-sm font-medium text-[#B7841A]">{t("returnNeedsPhotoHint")}</p>
                  )}
                  <p className="text-sm text-white/60">{t("keepPhotoHint")}</p>
                  <p className="text-sm text-white/60">{t("fileHintPhotos")}</p>
                  {error && (
                    <div className="rounded-2xl border border-red-500/25 bg-red-500/10 px-4 py-2.5 text-sm text-red-500">{error}</div>
                  )}
                </div>

                <ActivityLog
                  entries={editTarget.activity}
                  onOpen={(url, urls) => setViewingPhoto({ url, name: editTarget.item_name, urls })}
                />
              </div>
            </div>
          </FormDrawer>,
          document.body
        );
      })()}

      <ConfirmDialog
        open={confirmDiscardRelease}
        icon={<AlertTriangle size={36} />}
        title={t("unsavedChangesTitle")}
        body={t("unsavedChangesMessage")}
        cancelLabel={t("stayButton")}
        confirmLabel={t("discardCloseButton")}
        tone="warning"
        onCancel={() => setConfirmDiscardRelease(false)}
        onConfirm={() => { setConfirmDiscardRelease(false); setLostDraft({}); setLostInfo({}); setDamagedDraft({}); setDamagedInfo({}); setSelectedEventId(null); }}
        z={10000}
      />

      <ConfirmDialog
        open={confirmDiscardEdit}
        icon={<AlertTriangle size={36} />}
        title={t("unsavedChangesTitle")}
        body={t("unsavedChangesMessage")}
        cancelLabel={t("stayButton")}
        confirmLabel={t("discardCloseButton")}
        tone="warning"
        onCancel={() => setConfirmDiscardEdit(false)}
        onConfirm={closeEdit}
        z={10000}
      />

      <ConfirmDialog
        open={confirmMoveBack !== null}
        icon={<RotateCcw size={32} />}
        title={t("moveBackConfirmTitle")}
        body={
          confirmMoveBack
            ? t("moveBackConfirmBody")
                .replace("{qty}", String(confirmMoveBack.quantity))
                .replace("{item}", confirmMoveBack.item_name)
                .replace("{event}", confirmMoveBack.event_name)
            : ""
        }
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("moveBackConfirmLabel")}
        onCancel={() => setConfirmMoveBack(null)}
        onConfirm={() => confirmMoveBack && moveAllBack(confirmMoveBack)}
        tone="danger"
        z={10000}
      />

      {/* Result popup -- same success modal used everywhere else in the app,
          with a second button that jumps to the other half of the flow
          (e.g. straight to Recently Released after a release). Sits above
          the Release Items / Edit Return modals so it shows over them. */}
      <StatusModal
        open={flowToast !== null}
        type={flowToast?.tone === "warn" ? "warning" : "success"}
        title={flowToast?.title ?? ""}
        message={flowToast?.message ?? ""}
        okLabel={t("okLabel")}
        onClose={() => setFlowToast(null)}
        secondaryLabel={flowToast?.target === "released" ? t("viewInReleasedLabel") : flowToast?.target === "pending" ? t("viewInPendingLabel") : undefined}
        onSecondary={goToToastTarget}
        z={10002}
      />

      {/* Full-size evidence photo viewer -- an already-saved photo from a
          past release (Recently Released's
          thumbnail) or a photo just picked for a release / edit. Same card, "VIEW PHOTO" badge, and gold Close button
          as Inventory's own photo viewer (InventoryView.tsx), so viewing a
          photo looks and behaves the same everywhere in the app. z above
          the Release Items modal (9999) and the confirm/success dialogs
          (10000) so it can be opened from either. */}
      <PhotoViewer
        url={viewingPhoto?.url ?? null}
        name={viewingPhoto ? viewingPhoto.name : ""}
        urls={viewingPhoto?.urls}
        onSelect={(u) => setViewingPhoto((cur) => (cur ? { ...cur, url: u } : cur))}
        onClose={() => setViewingPhoto(null)}
        z={10001}
      />
    </>
  );
}
