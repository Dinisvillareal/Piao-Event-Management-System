import KpiCard from "../../../components/ui/KpiCard";
import useFilterSwitching from "../../../hooks/useFilterSwitching";
import { matchesSearch } from "../../../lib/search";
import { highlightMatches } from "../../../lib/highlight";
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { RefreshCw, Filter, Search, Trash2, Layers, Clock, AlertTriangle, ChevronLeft, ChevronRight, Calendar, Users, Award, Bell, Heart, Briefcase, Package, Wallet, Home, MapPin } from 'lucide-react';
import PhonePageSearch from "../../../components/ui/PhonePageSearch";
import { HEADER_BACK_EVENT } from "../../../components/layout/PhoneChrome";
import GmailFilter from '../../../components/ui/GmailFilter';
import StatusModal from '../../../components/ui/StatusModal';
import AnnouncementPreviewModal, { type AnnouncementPreviewData } from '../../../components/ui/AnnouncementPreviewModal';
import { useLanguage } from "../../../i18n/LanguageContext";
import StatCardSkeleton, { usePageOpenSkeleton } from "../../../components/ui/StatCardSkeleton";
import PagerSkeleton from "../../../components/ui/PagerSkeleton";
import ArchiveReasonDialog from "../../../components/ui/ArchiveReasonDialog";
import LockableField from "../../../components/ui/LockableField";
import { ARCHIVE_MODULES, archiveModuleOf } from "../../../lib/archiveModules";
import DatePicker from "../../../components/ui/DatePicker";
import TimePicker from "../../../components/ui/TimePicker";
import { useCappedLoading } from "../../../hooks/useCappedLoading";
import { rs } from "../../../lib/redStar";

interface TrashedItem {
  id: string | number;
  type: 'event' | 'resident' | 'membership' | 'notification' | 'age_bracket' | 'civil_status' | 'current_status' | 'inventory_item' | 'expense' | 'household';
  name: string;
  deletedAt: string;
  deletedAtRaw: string;
  deletedBy: string;
  /** Why it was archived (written by the staff member who archived it). */
  reason?: string | null;
  originalData?: any;
}

// Date / time helpers for the schedule in the restore pop-up (local time, like the pickers).
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const addDaysIso = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  return isoDay(new Date(y, m - 1, d + n));
};
/** Whole calendar days from the day of a to the day of b (0 for a one-day event). */
const dayDiff = (a: Date, b: Date) => Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime() - new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime()) / 86400000);

const TYPE_LABEL_KEYS: Record<TrashedItem["type"], string> = {
  event: "events",
  resident: "residents",
  membership: "memberships",
  notification: "notify",
  age_bracket: "ageBracketsTitle",
  civil_status: "civilStatusesTitle",
  current_status: "currentStatusesTitle",
  inventory_item: "inventory",
  expense: "expenseTypeLabel",
  household: "households",
};

// Same three-family palette used across the redesigned pages -- teal for
// people/community records, gold for events & communications, and a
// neutral white-on-navy tone for operational/financial records -- same
// semantic mapping as the light styles they replace, recolored for the
// dark navy/gold/teal system used everywhere else.
const TYPE_BADGE_STYLES: Record<TrashedItem["type"], string> = {
  resident: "bg-[#A3C0BC]/15 text-[#A3C0BC] border border-[#A3C0BC]/30",
  household: "bg-[#A3C0BC]/15 text-[#A3C0BC] border border-[#A3C0BC]/30",
  membership: "bg-[#A3C0BC]/15 text-[#A3C0BC] border border-[#A3C0BC]/30",
  age_bracket: "bg-[#A3C0BC]/15 text-[#A3C0BC] border border-[#A3C0BC]/30",
  civil_status: "bg-[#A3C0BC]/15 text-[#A3C0BC] border border-[#A3C0BC]/30",
  current_status: "bg-[#A3C0BC]/15 text-[#A3C0BC] border border-[#A3C0BC]/30",
  event: "bg-gold-400/15 text-gold-300 border border-gold-400/30",
  notification: "bg-gold-400/15 text-gold-300 border border-gold-400/30",
  inventory_item: "bg-white/10 text-white/60 border border-white/15",
  expense: "bg-white/10 text-white/60 border border-white/15",
};

// Phone view (like the Samsung Recycle bin): first the kinds of records in the trash, then the items of the one you tap.
const TYPE_ICONS: Record<TrashedItem["type"], any> = {
  event: Calendar, resident: Users, membership: Award, notification: Bell, age_bracket: Layers,
  civil_status: Heart, current_status: Briefcase, inventory_item: Package, expense: Wallet, household: Home,
};

export default function ArchiveView() {
  const { t } = useLanguage();
  // One page of archived records, already filtered/sorted by the server, and the archive's own figures.
  const [allTrashedItems, setAllTrashedItems] = useState<TrashedItem[]>([]);
  const [archiveMeta, setArchiveMeta] = useState({ total: 0, last_page: 1 });
  const [archiveStats, setArchiveStats] = useState({ total: 0, distinct_types: 0, newest_at: null as string | null, oldest_days: 0 });
  const [loading, setLoading] = useCappedLoading(true);
  // Page-open skeleton for the KPI strip (first load only -- never returns on polls).
  const statsLoading = usePageOpenSkeleton(loading);
  const [restoringId, setRestoringId] = useState<string | number | null>(null);
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [currentPage, setCurrentPage] = useState(1);
  // Brief skeleton flash on every page switch, same as Activity Logs --
  // this list paginates client-side so there's nothing to actually wait
  // on, but the flash keeps page switches feeling consistent app-wide.
  const [pageSwitchingRaw, setPageSwitching] = useState(false);
  const [archiveSort, setArchiveSort] = useState('recent');
  const [isPhone, setIsPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const on = () => setIsPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  // How many trashed records of each kind (phone category list).
  const [typeCounts, setTypeCounts] = useState<Record<string, number> | null>(null);
  const filterSwitching = useFilterSwitching([typeFilter, searchQuery, archiveSort]);
  const pageSwitching = pageSwitchingRaw || filterSwitching;
  const pageSwitchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Anchor at the very top of the page -- scrolled into view on every
  // pagination click, same as Activity Logs, so switching pages always
  // lands back at the top instead of staying wherever the list had been
  // scrolled to.
  const topRef = useRef<HTMLDivElement>(null);
  const goToPage = (updater: number | ((p: number) => number)) => {
    setCurrentPage(updater as any);
    setPageSwitching(true);
    if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current);
    pageSwitchTimer.current = setTimeout(() => setPageSwitching(false), 0);
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  useEffect(() => () => { if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current); }, []);
  const itemsPerPage = isPhone ? 100 : 50;

  //LAST WORKING IMPLEMENTATION DEC 2, 2026
  // // State for modals
  // const [restoreItem, setRestoreItem] = useState<TrashedItem | null>(null);
  // const [showSuccessModal, setShowSuccessModal] = useState(false);
  // const [showErrorModal, setShowErrorModal] = useState(false);
  // const [errorMessage, setErrorMessage] = useState('');

  // State for modals
  const [restoreItem, setRestoreItem] = useState<TrashedItem | null>(null);
  const [rescheduleForm, setRescheduleForm] = useState({
    startDate: "",
    startTime: "",
    endDate: "",
    endTime: "",
  });
  const [rescheduleError, setRescheduleError] = useState("");
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [successMessage, setSuccessMessage] = useState("");
  const [announcementPreview, setAnnouncementPreview] = useState<AnnouncementPreviewData | null>(null);
  const [restoreSendSms, setRestoreSendSms] = useState(false);
  const [restorePostFb, setRestorePostFb] = useState(false);
  const [showErrorModal, setShowErrorModal] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const restoreEventDetails = useMemo(() => {
    if (!restoreItem || (restoreItem.type !== "event" && restoreItem.type !== "notification")) return null;
    
    //LAST WORKING IMPLEMENTATION
    {/*const d = restoreItem.originalData?.details || restoreItem.originalData || {};*/}
    const d = { ...(restoreItem.originalData || {}), ...(restoreItem.originalData?.details || {}) };
    const startMs = d.event_start ? new Date(d.event_start).getTime() : null;
    const hasStarted = typeof d.has_started === "boolean" ? d.has_started : (startMs !== null && startMs <= Date.now());
    const hasAttendance = Boolean(d.has_attendance || (typeof d.attendance_count === "number" && d.attendance_count > 0));
    return {
      hasStarted,
      hasAttendance,
      attendanceCount: Number(d.attendance_count || 0),
      needsReschedule: hasStarted || hasAttendance,
      oldStart: d.event_start ? new Date(d.event_start) : null,
      oldEnd: d.event_end ? new Date(d.event_end) : null,
      location: d.location || "",
      description: d.description || "",
      notificationMessage: d.notification_message || "",
    };
  }, [restoreItem]);

  // The venue, the message to members and the description: shown as saved and locked until Edit is pressed.
  // Only a field that was edited (and really differs) goes to the server.
  type DetailKey = "location" | "notification_message" | "description";
  const [detailEdit, setDetailEdit] = useState<Record<DetailKey, boolean>>({ location: false, notification_message: false, description: false });
  const [detailValue, setDetailValue] = useState<Record<DetailKey, string>>({ location: "", notification_message: "", description: "" });
  const detailOriginal: Record<DetailKey, string> = {
    location: restoreEventDetails?.location ?? "",
    notification_message: restoreEventDetails?.notificationMessage ?? "",
    description: restoreEventDetails?.description ?? "",
  };
  useEffect(() => {
    setDetailEdit({ location: false, notification_message: false, description: false });
    setDetailValue({ ...detailOriginal });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restoreItem]);
  const detailError: Partial<Record<DetailKey, string>> = {
    ...(detailEdit.location && detailValue.location.trim() === "" ? { location: t("arcDetVenueRequired") } : {}),
    ...(detailEdit.description && detailValue.description.trim() === "" ? { description: t("arcDetDescriptionRequired") } : {}),
  };
  const detailsReady = Object.keys(detailError).length === 0;

  // useEffect(() => {
  //   if (restoreItem) {
  //     setRescheduleForm({ startDate: "", startTime: "", endDate: "", endTime: "" });
  //     setRescheduleError("");
  //   }
  // }, [restoreItem]);

  // The schedule: when the old one has passed (or has sign-ins) a new one is required. Otherwise it is shown as saved
  // and locked until Edit is pressed; only a changed schedule is sent. A multi-day event keeps its number of days.
  const [scheduleUnlocked, setScheduleUnlocked] = useState(false);
  const originalSchedule = useMemo(() => {
    const o = restoreEventDetails?.oldStart;
    const e = restoreEventDetails?.oldEnd;
    return {
      startDate: o ? isoDay(o) : "",
      startTime: o ? hhmm(o) : "",
      endTime: e ? hhmm(e) : "",
      daySpan: o && e ? Math.max(0, dayDiff(o, e)) : 0,
    };
  }, [restoreEventDetails]);
  const scheduleOpen = !!restoreEventDetails && (restoreEventDetails.needsReschedule || scheduleUnlocked);
  const scheduleChanged = !!restoreEventDetails && (
    restoreEventDetails.needsReschedule ||
    rescheduleForm.startDate !== originalSchedule.startDate ||
    rescheduleForm.startTime !== originalSchedule.startTime ||
    rescheduleForm.endTime !== originalSchedule.endTime
  );
  const resetSchedule = () => {
    setScheduleUnlocked(false);
    setRescheduleError("");
    setRescheduleForm({ startDate: originalSchedule.startDate, startTime: originalSchedule.startTime, endDate: "", endTime: originalSchedule.endTime });
  };

  useEffect(() => {
    if (restoreItem) {
      setScheduleUnlocked(false);
      setRescheduleError("");
      // Needs a new schedule: start empty. Otherwise show the saved one, locked.
      setRescheduleForm(restoreEventDetails && !restoreEventDetails.needsReschedule
        ? { startDate: originalSchedule.startDate, startTime: originalSchedule.startTime, endDate: "", endTime: originalSchedule.endTime }
        : { startDate: "", startTime: "", endDate: "", endTime: "" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restoreItem]);

  /** Start and end of the typed schedule, or null while a field is missing. End = start day + the event's day span. */
  const typedSchedule = () => {
    const { startDate, startTime, endTime } = rescheduleForm;
    if (!startDate || !startTime || !endTime) return null;
    const endDate = addDaysIso(startDate, originalSchedule.daySpan);
    return {
      startStr: `${startDate} ${startTime}:00`,
      endStr: `${endDate} ${endTime}:00`,
      start: new Date(`${startDate}T${startTime}:00`),
      end: new Date(`${endDate}T${endTime}:00`),
    };
  };

  const rescheduleReady = useMemo(() => {
    if (!scheduleOpen || !scheduleChanged) return true;   // nothing is sent, so nothing to check
    const v = typedSchedule();
    if (!v || Number.isNaN(v.start.getTime()) || Number.isNaN(v.end.getTime())) return false;
    return v.start.getTime() > Date.now() && v.end.getTime() > v.start.getTime();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheduleOpen, scheduleChanged, rescheduleForm, originalSchedule]);

  // Real-time refresh -- other staff can delete or restore records any
  // time, so this polls quietly in the background rather than relying on
  // a manual refresh. `background` skips the loading spinner so the table
  // doesn't flash/reset scroll position every 20s, and polling pauses
  // while any restore modal is open so the list doesn't shift under it.
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const formatTimeOnly = (dateTimeStr?: string) => {
    if (!dateTimeStr) return '';
    const match = dateTimeStr.match(/^(.*?)(\d{1,2}:\d{2}(:\d{2})?)(.*)$/);
    if (!match) return dateTimeStr;
    const [, beforeTime, timePart, , afterTime] = match;
    const [h, m, s = '00'] = timePart.split(':');
    let hours = parseInt(h, 10);
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    const newTime = `${hours}:${m}:${s} ${ampm}`;
    return `${beforeTime}${newTime}${afterTime}`;
  };

  const fetchArchivedItems = async (background = false) => {
    if (!background) setLoading(true);
    try {
      const qs = new URLSearchParams({ paged: '1', sort: archiveSort, page: String(currentPage), per_page: String(itemsPerPage) });
      if (typeFilter !== 'all') qs.set('type', typeFilter);
      if (searchQuery.trim()) qs.set('search', searchQuery.trim());
      const response = await fetch(`/api/archived?${qs}`, {
        credentials: 'include',
        headers: {
          'Accept': 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        }
      });

      if (response.ok) {
        const body = await response.json();
        // A page past the end (e.g. after the last record of a page was restored): go back.
        if (body.meta.last_page < currentPage) {
          setCurrentPage(Math.max(1, body.meta.last_page));
          return;
        }
        setArchiveMeta({ total: body.meta.total, last_page: body.meta.last_page });
        setArchiveStats(body.stats);
        const normalized = (body.data as any[]).map((item: any) => {
          const raw = item.deleted_at || item.deletedAt || '';
          return {
            id: item.id,
            type: item.type === 'user' ? 'resident' : item.type,
            name: item.name || item.title || t("opsUnnamed"),
            deletedAt: formatTimeOnly(raw),
            deletedAtRaw: raw,
            deletedBy: item.deleted_by || item.deletedBy,
            reason: item.reason ?? null,
            originalData: item.original_data || item
          };
        });
        setAllTrashedItems(normalized);
        setLastUpdated(new Date());
      }
    } catch (error) {
      console.error('Error fetching archived items:', error);
    } finally {
      if (!background) setLoading(false);
    }
  };

  //LAST WORKING IMPLEMENTATION DEC 2, 2026
  // const handleRestoreConfirm = async (reason: string) => {
  //   if (!restoreItem || restoringId !== null) return;   // one restore at a time

  //   setRestoringId(restoreItem.id);
  //   try {
  //     const token = document.cookie
  //       .split('; ')
  //       .find(row => row.startsWith('XSRF-TOKEN='))
  //       ?.split('=')[1];
  //     const decodedToken = token ? decodeURIComponent(token) : '';

  //     const restoreType = restoreItem.type === 'notification' ? 'event' : restoreItem.type;

  //     const response = await fetch('/api/archive/restore', {
  //       method: 'POST',
  //       credentials: 'include',
  //       headers: {
  //         'Accept': 'application/json',
  //         'Content-Type': 'application/json',
  //         'X-Requested-With': 'XMLHttpRequest',
  //         'X-XSRF-TOKEN': decodedToken
  //       },
  //       body: JSON.stringify({
  //         type: restoreType,
  //         id: restoreItem.id,
  //         reason,
  //       })
  //     });

  //     if (response.ok) {
  //       fetchArchivedItems();
  //       // Show success modal instead of alert
  //       setShowSuccessModal(true);
  //     } else {
  //       const result = await response.json();
  //       setErrorMessage(result.message || t("restoreItemFailedDefault"));
  //       setShowErrorModal(true);
  //     }
  //   } catch (error) {
  //     console.error('Error restoring:', error);
  //     setErrorMessage(t("restoreErrorOccurred"));
  //     setShowErrorModal(true);
  //   } finally {
  //     setRestoringId(null);
  //     setRestoreItem(null); // Close confirmation modal
  //   }
  // };

  const isEventRestore = restoreItem?.type === "event" || restoreItem?.type === "notification";
  const isRestoreRescheduled = Boolean(
    isEventRestore &&
    (restoreEventDetails?.needsReschedule || scheduleUnlocked) &&
    rescheduleForm.startDate &&
    rescheduleForm.startTime
  );
  const restoreSubjectName = (restoreItem?.name || "Event").trim();
  const restoreVenue = (detailValue.location || detailOriginal.location || "Barangay Piao").trim();
  const restoreNote = (detailValue.notification_message || detailOriginal.notification_message || "").trim();
  const restoreScheduleText = isRestoreRescheduled
    ? `${rescheduleForm.startDate} ${rescheduleForm.startTime}${rescheduleForm.endTime ? ` - ${rescheduleForm.endTime}` : ""}`
    : (restoreEventDetails?.oldStart ? restoreEventDetails.oldStart.toLocaleDateString([], { dateStyle: "medium" }) : "Original schedule");

  const liveRestoreSmsPreview = isRestoreRescheduled
    ? `RESCHEDULED: ${restoreSubjectName} moved to ${restoreScheduleText} @ ${restoreVenue}.${restoreNote ? ` ${restoreNote}` : ""}`
    : `RE-OPENED: ${restoreSubjectName} - This event has been re-opened (${restoreScheduleText}).${restoreNote ? ` ${restoreNote}` : ""}`;

  const liveRestoreFbTitle = isRestoreRescheduled
    ? `Event Rescheduled: ${restoreSubjectName}`
    : `Event Re-opened: ${restoreSubjectName}`;

  const liveRestoreFbBody = isRestoreRescheduled
    ? `${restoreNote || "This event has been postponed and rescheduled."}\n\nNew Schedule: ${restoreScheduleText}\nLocation: ${restoreVenue}`
    : `${restoreNote || "This event has been re-opened and is active again."}\n\nSchedule: ${restoreScheduleText}\nLocation: ${restoreVenue}`;

  const handleRestoreConfirm = async (reason: string) => {
    if (!restoreItem || restoringId !== null) return;   // one restore at a time

    const payload: Record<string, any> = {
      type: restoreItem.type === 'notification' ? 'event' : restoreItem.type,
      id: restoreItem.id,
      reason,
    };

    // The saved start may have passed while this pop-up was open: then a new schedule is needed after all.
    if (restoreEventDetails && !restoreEventDetails.needsReschedule && restoreEventDetails.oldStart
        && restoreEventDetails.oldStart.getTime() <= Date.now()) {
      setScheduleUnlocked(true);
      setRescheduleForm({ startDate: "", startTime: "", endDate: "", endTime: "" });
      setRescheduleError(t("arcSchedExpired"));
      return;
    }

    if (restoreEventDetails && scheduleOpen && scheduleChanged) {
      const v = typedSchedule();
      if (!v) {
        setRescheduleError(t("rescheduleNeedAllTimes"));
        return;
      }
      if (Number.isNaN(v.start.getTime()) || v.start.getTime() <= Date.now()) {
        setRescheduleError(t("rescheduleMustBeFuture"));
        return;
      }
      if (Number.isNaN(v.end.getTime()) || v.end.getTime() <= v.start.getTime()) {
        setRescheduleError(t("rescheduleOutAfterIn"));
        return;
      }
      setRescheduleError("");
      payload.event_start = v.startStr;
      payload.event_end = v.endStr;
      if (restoreEventDetails.hasAttendance) {
        payload.duplicate_as_new = true;
      }
    }

    // Only the details that were unlocked and really changed are sent.
    if (restoreEventDetails) {
      (["location", "notification_message", "description"] as DetailKey[]).forEach((k) => {
        if (detailEdit[k] && detailValue[k].trim() !== detailOriginal[k].trim()) payload[k] = detailValue[k].trim();
      });
    }

    const shouldSms = (restoreItem.type === 'event' || restoreItem.type === 'notification') && restoreSendSms;
    const shouldFb = (restoreItem.type === 'event' || restoreItem.type === 'notification') && restorePostFb;

    setRestoringId(restoreItem.id);
    try {
      const token = document.cookie
        .split('; ')
        .find(row => row.startsWith('XSRF-TOKEN='))
        ?.split('=')[1];
      const decodedToken = token ? decodeURIComponent(token) : '';

      const response = await fetch('/api/archive/restore', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          'X-XSRF-TOKEN': decodedToken
        },
        body: JSON.stringify(payload)
      });

      const result = await response.json().catch(() => ({}));

      if (response.ok) {
        const targetEventId = result?.event?.id || result?.announcement_preview?.event_id || restoreItem.id;
        const confirmedSms = result?.announcement_preview?.sms_text || liveRestoreSmsPreview;
        const confirmedFbTitle = result?.announcement_preview?.facebook_title || liveRestoreFbTitle;
        const confirmedFbBody = result?.announcement_preview?.facebook_body || liveRestoreFbBody;

        const channelNotes: string[] = [];
        if (shouldSms && targetEventId) {
          try {
            const smsRes = await fetch(`/events/${targetEventId}/dispatch-sms`, {
              method: 'POST',
              credentials: 'include',
              headers: {
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
                'X-XSRF-TOKEN': decodedToken,
              },
              body: JSON.stringify({ message: confirmedSms }),
            });
            const smsJson = await smsRes.json().catch(() => ({}));
            channelNotes.push(smsRes.ok ? (smsJson.message || 'SMS broadcast sent.') : `SMS failed: ${smsJson.message || 'check SMS gateway'}`);
          } catch {
            channelNotes.push('SMS failed: check SMS gateway');
          }
        }
        if (shouldFb && targetEventId) {
          try {
            const fbRes = await fetch(`/events/${targetEventId}/dispatch-facebook`, {
              method: 'POST',
              credentials: 'include',
              headers: {
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
                'X-XSRF-TOKEN': decodedToken,
              },
              body: JSON.stringify({ title: confirmedFbTitle, message: confirmedFbBody }),
            });
            const fbJson = await fbRes.json().catch(() => ({}));
            channelNotes.push(fbRes.ok ? (fbJson.message || 'Posted to Facebook Page.') : `Facebook failed: ${fbJson.message || 'check Page token'}`);
          } catch {
            channelNotes.push('Facebook failed: check Page token');
          }
        }

        setRestoreSendSms(false);
        setRestorePostFb(false);
        fetchArchivedItems();
        const baseRestoreMsg =
          result.duplicated
            ? t("arcEventDuplicated")
            : restoreItem.type === 'event' || restoreItem.type === 'notification'
            ? `${t(payload.event_start ? "arcEventRescheduled" : "arcEventRestored")} ${t("arcEventItemsNote")}`
            : (() => {
                // "The resident was restored successfully!" -- worded for the module, not a generic "item".
                const m = archiveModuleOf(restoreItem.type);
                return m ? t("arcRestoredTpl").replace("{noun}", t(ARCHIVE_MODULES[m].noun)) : t("itemRestoredSuccess");
              })();
        setSuccessMessage(channelNotes.length > 0 ? `${baseRestoreMsg} (${channelNotes.join(' · ')})` : baseRestoreMsg);
        setShowSuccessModal(true);
      } else {
        setErrorMessage(result.message || t("restoreItemFailedDefault"));
        setShowErrorModal(true);
      }
    } catch (error) {
      console.error('Error restoring:', error);
      setErrorMessage(t("restoreErrorOccurred"));
      setShowErrorModal(true);
    } finally {
      setRestoringId(null);
      setRestoreItem(null); // Close confirmation modal
    }
  };

  const showCategories = isPhone && typeFilter === 'all' && !searchQuery.trim();
  // Phones: inside one type, the top bar shows a back arrow that returns to the list of types.
  const inTypeView = isPhone && typeFilter !== 'all';
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(HEADER_BACK_EVENT, { detail: { onBack: inTypeView ? () => setTypeFilter('all') : null } }));
    return () => { window.dispatchEvent(new CustomEvent(HEADER_BACK_EVENT, { detail: { onBack: null, onSearch: null } })); };
  }, [inTypeView]);
  useEffect(() => {
    if (!showCategories) return;
    let cancelled = false;
    // Cancelled-event notices are not listed on their own: the event is the one record (restoring it brings them back).
    const kinds = Object.keys(TYPE_LABEL_KEYS).filter((k) => k !== 'notification');
    Promise.all(kinds.map(async (k) => {
      try {
        const r = await fetch(`/api/archived?${new URLSearchParams({ paged: '1', type: k, page: '1', per_page: '1' })}`, {
          credentials: 'include', headers: { 'Accept': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        });
        if (!r.ok) return [k, 0] as const;
        const b = await r.json();
        return [k, Number(b?.meta?.total ?? 0)] as const;
      } catch { return [k, 0] as const; }
    })).then((pairs) => { if (!cancelled) setTypeCounts(Object.fromEntries(pairs)); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showCategories, lastUpdated]);

  const totalPages = Math.max(1, archiveMeta.last_page);
  const paginatedItems = allTrashedItems;

  // The background poll must refresh with the filters of the moment, not those of an older render.
  const fetchRef = useRef(fetchArchivedItems);
  fetchRef.current = fetchArchivedItems;

  // Any filter change starts again from page 1; every change (or page) asks the server.
  useEffect(() => { setCurrentPage(1); }, [typeFilter, searchQuery, archiveSort]);
  useEffect(() => {
    const timer = setTimeout(() => fetchArchivedItems(), 120);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typeFilter, searchQuery, archiveSort, currentPage]);

  // Quiet background poll -- paused while a restore/success/error modal is
  // open so the list doesn't reshuffle under the staff member's cursor.
  useEffect(() => {
    const poll = setInterval(() => {
      if (!restoreItem && !showSuccessModal && !showErrorModal) fetchRef.current(true);
    }, 20000);
    return () => clearInterval(poll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restoreItem, showSuccessModal, showErrorModal]);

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

  // Portfolio-wide KPIs across every trashed record (from the server), independent of
  // the current search/type filter.
  const stats = {
    totalItems: archiveStats.total,
    distinctTypes: archiveStats.distinct_types,
    newestAt: archiveStats.newest_at ? new Date(archiveStats.newest_at).getTime() : null,
    oldestDays: archiveStats.oldest_days,
  };

  const relativeTimeLabel = (timestamp: number | null) => {
    if (!timestamp) return "--";
    const diffSec = Math.max(0, Math.floor((nowTick - timestamp) / 1000));
    if (diffSec < 60) return t("justNowLabel");
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return t("minutesAgoShortLabel").replace("{n}", String(diffMin));
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return t("hoursAgoShortLabel").replace("{n}", String(diffHr));
    const diffDay = Math.floor(diffHr / 24);
    return t("daysAgoShortLabel").replace("{n}", String(diffDay));
  };

  const typeOptions = [
    { value: 'all', label: t('allTypes') },
    { value: 'age_bracket', label: t('ageBracketsTitle') },
    { value: 'civil_status', label: t('civilStatusesTitle') },
    { value: 'current_status', label: t('currentStatusesTitle') },
    { value: 'event', label: t('events') },
    { value: 'expense', label: t('expenseTypeLabel') },
    { value: 'household', label: t('households') },
    { value: 'inventory_item', label: t('inventory') },
    { value: 'membership', label: t('memberships') },
    { value: 'resident', label: t('residents') },
  ];

  const statCards = [
    {
      key: "total",
      label: t("itemsInTrashStatLabel"),
      desc: t("itemsInTrashStatDesc"),
      value: stats.totalItems,
      icon: Trash2,
      gradient: "from-sage-400 to-sage-700",
      isText: false,
    },
    {
      key: "types",
      label: t("distinctRecordTypesStatLabel"),
      desc: t("distinctRecordTypesStatDesc"),
      value: stats.distinctTypes,
      icon: Layers,
      gradient: "from-sage-400 to-sage-700",
      isText: false,
    },
    {
      key: "recent",
      label: t("mostRecentDeletionStatLabel"),
      desc: t("mostRecentDeletionStatDesc"),
      value: relativeTimeLabel(stats.newestAt),
      icon: Clock,
      gradient: "from-sage-400 to-sage-700",
      isText: true,
    },
    {
      key: "oldest",
      label: t("oldestInTrashStatLabel"),
      desc: t("oldestInTrashStatDesc"),
      value: stats.oldestDays,
      icon: AlertTriangle,
      gradient: "from-sage-400 to-sage-700",
      isText: false,
    },
  ];

  const SkeletonRow = () => (
    <tr className="border-b border-white/[0.06] last:border-0">
      <td className="p-3"><div className="h-5 bg-white/10 rounded-full w-20 animate-pulse" /></td>
      <td className="p-3"><div className="h-3.5 bg-white/10 rounded w-32 animate-pulse" /></td>
      <td className="p-3"><div className="h-3.5 bg-white/10 rounded w-40 animate-pulse" /></td>
      <td className="p-3"><div className="h-3.5 bg-white/10 rounded w-24 animate-pulse" /></td>
      <td className="p-3"><div className="h-6 w-6 bg-white/10 rounded-full animate-pulse" /></td>
    </tr>
  );

  return (
    <>
    {/* Full-bleed dark navy page -- same technique and palette as the
        Dashboard/Residents/Households/Memberships/Events/Budget/Returns/
        Activity Logs pages, so Archive reads as part of the same system
        instead of the old light "paper" page. The confirm/success/error
        modals further below stay on their original light theme, same
        scoping used everywhere else -- there's no core edit form on this
        page to darken along with it. */}
    <div ref={topRef} className="-m-3 sm:-m-6 min-h-[calc(100dvh-73px)] dash-canvas p-4 max-sm:pt-2 sm:p-8">
    <div className="space-y-6">
      <div className="dash-card rep-plain flex flex-wrap items-center justify-between gap-3 rounded-[32px] p-5 sm:p-6 max-sm:hidden">
        <div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl page-title-gradient page-title-fit">{t("archive")}</h1>
          <p className="mt-1.5 text-sm text-white/55 max-w-xl">{t("archiveSubtitle")}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0 max-sm:hidden">
          <span className="text-xs font-normal uppercase tracking-wide text-white/70">{t("liveLabel")}</span>
          {lastUpdatedLabel && <span className="text-xs text-white/60">&bull; {lastUpdatedLabel}</span>}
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

      <PhonePageSearch
        value={searchQuery}
        onChange={setSearchQuery}
        placeholder={t("searchArchivePlaceholder")}
        recentKey="staff-archive"
        resultCount={loading ? undefined : archiveMeta.total}
        chips={[
          { key: "type", label: t("typeColumn"), value: typeFilter, defaultValue: "all", onChange: setTypeFilter, options: typeOptions },
          { key: "sort", label: t("fltSortBy"), value: archiveSort, defaultValue: "recent", onChange: setArchiveSort, options: [
            { value: 'recent', label: t("sortRecentlyDeleted") },
            { value: 'oldest', label: t("sortOldest") },
            { value: 'name-az', label: t("sortNameAZ") },
          ] },
        ]}
      />
      <div className="dash-card rep-plain res-filter space-y-3 rounded-[32px] p-4 sm:p-5 max-sm:hidden">
        <GmailFilter
          ariaLabel={t("mailFilters")}
          search={searchQuery}
          onSearch={setSearchQuery}
          placeholder={t("searchArchivePlaceholder")}
          summary={[
            typeFilter !== "all" ? String((typeOptions as any[]).find((o: any) => o.value === typeFilter)?.label ?? "") : "",
            archiveSort !== "recent" ? String([{ value: "oldest", label: t("sortOldest") }, { value: "name-az", label: t("sortNameAZ") }].find((o) => o.value === archiveSort)?.label ?? "") : "",
          ].filter(Boolean).join(" · ")}
          clearLabel={t("clearLabel")}
          applyLabel={t("applyLabel")}
          onReset={() => { setTypeFilter("all"); setArchiveSort("recent"); }}
          rows={[
            { key: "type", label: t("typeColumn"), kind: "select" as const, value: typeFilter, onChange: setTypeFilter, options: typeOptions as any },
            { key: "sort", label: t("fltSortBy"), kind: "select" as const, value: archiveSort, onChange: setArchiveSort, options: [
              { value: "recent", label: t("sortRecentlyDeleted") },
              { value: "oldest", label: t("sortOldest") },
              { value: "name-az", label: t("sortNameAZ") },
            ] },
          ]}
        />
        {!loading && <p className="px-1 text-xs text-white/60">{t("fltShowing").replace("{shown}", String(archiveMeta.total)).replace("{total}", String(archiveStats.total))}</p>}
      </div>

      {showCategories && (
        <p className="res-nogap text-[13px] leading-snug text-white/55 sm:hidden">{t("archiveSubtitle")}</p>
      )}
      {showCategories ? (
        <div className="dash-card group-outline-phone overflow-hidden rounded-[28px]">
          {typeCounts === null ? (
            Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center gap-4 border-b border-white/10 px-5 py-4 last:border-0">
                <div className="h-11 w-11 shrink-0 animate-pulse rounded-full bg-white/10" />
                <div className="flex-1 space-y-2"><div className="h-4 w-1/2 animate-pulse rounded bg-white/10" /><div className="h-3 w-1/4 animate-pulse rounded bg-white/10" /></div>
              </div>
            ))
          ) : Object.keys(TYPE_LABEL_KEYS).filter((k) => (typeCounts[k] ?? 0) > 0).length === 0 ? (
            <div className="p-10 text-center text-white/45 italic">{t("noDeletedItems")}</div>
          ) : (
            (Object.keys(TYPE_LABEL_KEYS) as TrashedItem["type"][]).filter((k) => (typeCounts[k] ?? 0) > 0).map((k) => {
              const Icon = TYPE_ICONS[k];
              const n = typeCounts[k] ?? 0;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTypeFilter(k)}
                  className="flex w-full items-center gap-4 border-b border-white/10 px-5 py-4 text-left transition last:border-0 active:bg-white/[0.05]"
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#A3C0BC]/15 text-[#A3C0BC] max-sm:bg-white/10 max-sm:text-white">
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[17px] font-semibold text-white max-sm:text-[15px] max-sm:font-medium">{t(TYPE_LABEL_KEYS[k])}</span>
                    <span className="block text-sm text-white/55">{n === 1 ? t("archiveOneItem") : t("archiveNItems").replace("{n}", String(n))}</span>
                  </span>
                  <ChevronRight className="h-5 w-5 shrink-0 text-white/35" />
                </button>
              );
            })
          )}
        </div>
      ) : (
      <>
      {isPhone && typeFilter !== 'all' && (
        <button
          type="button"
          onClick={() => setTypeFilter('all')}
          className="res-nogap flex items-center gap-2 text-left"
          aria-label={t("archiveBackToTypes")}
        >
          <span className="text-xl font-semibold text-white">{t(TYPE_LABEL_KEYS[typeFilter as TrashedItem["type"]] ?? "allTypes")}</span>
          <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-bold !text-white neutral-label">{archiveMeta.total}</span>
        </button>
      )}
      <p className="text-xs text-white/45 max-sm:hidden">{t("showingPerPage").replace("{n}", String(itemsPerPage))}</p>

      {allTrashedItems.length === 0 && !loading ? (
        <div className="dash-card phone-flat rounded-[32px] p-12 text-center text-white/45 max-sm:!py-10">
          <svg className="max-sm:hidden w-16 h-16 mx-auto mb-4 text-white/20" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" />
          </svg>
          <p className="italic">{t("noDeletedItems")}</p>
        </div>
      ) : (
        <>
        {isPhone && (
          <div className="group-outline-phone space-y-4 max-sm:space-y-0">
            {loading || pageSwitching ? (
              Array.from({ length: 3 }).map((_, i) => <div key={i} className="dash-card h-40 animate-pulse rounded-[28px]" />)
            ) : paginatedItems.map((item, index) => {
              const d = item.originalData?.details;
              const start = d?.event_start ? new Date(d.event_start) : null;
              const end = d?.event_end ? new Date(d.event_end) : null;
              const hm = (x: Date) => x.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
              const Icon = TYPE_ICONS[item.type] ?? Layers;
              return (
                <div key={`${item.type}-${item.id}-${index}`} className="plain-row-phone dash-card flex items-start gap-3 rounded-[28px] p-5">
                  <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-white"><Icon className="h-5 w-5" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-[15px] font-medium text-white">{highlightMatches(item.name, searchQuery)}</p>
                    <p className="text-[13px] text-white/55">{t(TYPE_LABEL_KEYS[item.type])}</p>
                    {item.type === 'event' && d?.location && (
                      <p className="mt-1 flex items-center gap-1.5 text-[13px] text-white/55"><MapPin className="h-3.5 w-3.5 shrink-0" />{d.location}</p>
                    )}
                    {item.type === 'event' && start && (
                      <p className="mt-0.5 flex items-center gap-1.5 text-[13px] text-white/55"><Clock className="h-3.5 w-3.5 shrink-0" />{start.toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' })} &middot; {hm(start)}{end ? ` \u2013 ${hm(end)}` : ''}</p>
                    )}
                    {item.type === 'event' && d && (
                      <p className="mt-0.5 flex items-center gap-1.5 text-[13px] text-white/55"><Users className="h-3.5 w-3.5 shrink-0" />{d.coverage && d.coverage.length > 0 ? d.coverage.join(', ') : t("allResidentsCoverageLabel")}</p>
                    )}
                    <div className="mt-2 space-y-0.5 border-t border-white/10 pt-2 text-[13px] text-white/55">
                      <p><span className="text-white/40">{t("deletedAtColumn")}:</span> <span className="text-white/80">{item.deletedAt}</span></p>
                      <p className="truncate"><span className="text-white/40">{t("deletedByColumn")}:</span> <span className="text-white/80">{item.deletedBy}</span></p>
                      {item.reason && <p className="line-clamp-2"><span className="text-white/40">{t("arcReasonColumn")}:</span> {item.reason}</p>}
                    </div>
                  </div>
                  <button
                    onClick={() => setRestoreItem(item)}
                    disabled={restoringId === item.id}
                    title={t("restoreTitle")}
                    aria-label={t("restoreTitle")}
                    className="btn-live-navy edit-flat-phone inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#1E3A5F] bg-[#1E3A5F] !text-white shadow-sm transition hover:bg-[#274A77] disabled:opacity-60"
                  >
                    {restoringId === item.id ? <div className="h-4 w-4 animate-spin rounded-full border-b-2 border-[#A3C0BC]" /> : <RefreshCw size={18} />}
                  </button>
                </div>
              );
            })}
          </div>
        )}
        <div className="dash-card rep-plain inv-cards overflow-hidden rounded-[32px] max-sm:hidden">
          <div className="overflow-x-auto">
            <table className="rtable w-full text-sm">
              <thead>
                <tr className="border-b border-white/10">
                  <th className="py-3 px-4 text-left text-[11px] font-normal uppercase tracking-wide text-white">{t("typeColumn")}</th>
                  <th className="py-3 px-4 text-left text-[11px] font-normal uppercase tracking-wide text-white">{t("nameTitleColumn")}</th>
                  <th className="py-3 px-4 text-left text-[11px] font-normal uppercase tracking-wide text-white">{t("deletedAtColumn")}</th>
                  <th className="py-3 px-4 text-left text-[11px] font-normal uppercase tracking-wide text-white">{t("deletedByColumn")}</th>
                  <th className="py-3 px-4 text-left text-[11px] font-normal uppercase tracking-wide text-white">{t("arcReasonColumn")}</th>
                  <th className="py-3 px-4 text-left text-[11px] font-normal uppercase tracking-wide text-white">{t("actionsColumn")}</th>
                </tr>
              </thead>
              <tbody>
                {loading || pageSwitching ? (
                  Array(8).fill(0).map((_, i) => <SkeletonRow key={i} />)
                ) : (
                  paginatedItems.map((item, index) => (
                    <tr key={`${item.type}-${item.id}-${index}`} className="border-b border-white/[0.06] last:border-0 transition-colors">
                      <td className="py-3.5 px-4">
                        <span className={`inline-flex items-center rounded-full bg-white/10 px-2.5 py-1 text-xs font-normal text-white`}>
                          {highlightMatches(t(TYPE_LABEL_KEYS[item.type]), searchQuery)}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-normal text-white">{highlightMatches(item.name, searchQuery)}</td>
                      <td className="py-3.5 px-4 text-white/60 whitespace-nowrap">{item.deletedAt}</td>
                      <td className="py-3.5 px-4 text-white/45">{highlightMatches(item.deletedBy, searchQuery)}</td>
                      <td className="max-w-[18rem] py-3.5 px-4 text-white/60" title={item.reason || undefined}>{item.reason ? <span className="line-clamp-2">{item.reason}</span> : <span className="text-white/25">—</span>}</td>
                      <td className="py-3.5 px-4">
                        <button
                          onClick={() => setRestoreItem(item)}
                          disabled={restoringId === item.id}
                          className="btn-live-navy ev-flat-blue inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#1E3A5F] bg-[#1E3A5F] text-white transition hover:bg-[#274A77] active:scale-95 disabled:opacity-50"
                          title={t("restoreTitle")}
                        >
                          {restoringId === item.id ? (
                            <div className="animate-spin rounded-full h-3.5 w-3.5 border-b-2 border-[#A3C0BC]"></div>
                          ) : (
                            <RefreshCw size={16} />
                          )}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
        </>
      )}

      {totalPages > 1 && ((pageSwitching || loading) ? <PagerSkeleton withLabel /> : (
        <div className="flex justify-end max-sm:hidden">
          <div className="flex items-center gap-2">
            <button
              onClick={() => goToPage(p => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed transition-all active:scale-95"
            >←</button>
            <span className="h-8 w-8 rounded-full bg-[#3B5B8F] text-white flex items-center justify-center text-sm font-normal">
              {currentPage}
            </span>
            <button
              onClick={() => goToPage(p => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed transition-all active:scale-95"
            >→</button>
          </div>
        </div>
      ))}
      </>
      )}
      </div>
      </div>

      {/**LAST WORKING IMPLEMENTATION */}
      {/* Restoring asks for a written reason too (kept in the Activity Log).
      <ArchiveReasonDialog
        open={!!restoreItem}
        mode="restore"
        subject={restoreItem?.name}
        busy={restoringId !== null}
        z={10000}
        onCancel={() => setRestoreItem(null)}
        onConfirm={handleRestoreConfirm}
      />

      <StatusModal open={showSuccessModal} type="success" title={t("successTitle")} message={t("itemRestoredSuccess")} okLabel={t("okLabel")} onClose={() => setShowSuccessModal(false)} /> */}

      {/* Restoring asks for a written reason too (kept in the Activity Log). */}
      <ArchiveReasonDialog
        open={!!restoreItem}
        mode="restore"
        module={restoreItem ? archiveModuleOf(restoreItem.type) : undefined}
        subject={restoreItem?.name}
        busy={restoringId !== null}
        z={9000}
       onCancel={() => {
          setRestoreSendSms(false);
          setRestorePostFb(false);
          setRestoreItem(null);
        }}
        onConfirm={handleRestoreConfirm}
        size={restoreEventDetails ? "xl" : "lg"}
        extraReady={rescheduleReady && detailsReady}
        extraDirty={!!restoreEventDetails && (
          (restoreEventDetails.needsReschedule ? Boolean(rescheduleForm.startDate || rescheduleForm.startTime || rescheduleForm.endTime) : scheduleUnlocked && scheduleChanged)
          || (Object.keys(detailEdit) as DetailKey[]).some((k) => detailEdit[k])
        )}
        extra={isEventRestore ? (<div className="space-y-4">
          {restoreEventDetails && (<div className="grid items-start gap-4 lg:grid-cols-2">
          <div className={`space-y-4 rounded-2xl border p-4 ${restoreEventDetails.needsReschedule ? "border-[#A3C0BC]/30 bg-white/[0.04]" : "border-white/10 bg-white/[0.03]"}`}>
            {restoreEventDetails.needsReschedule ? (
            <div className="flex items-start gap-2.5 text-sm text-white/85">
              <AlertTriangle size={18} className="mt-0.5 shrink-0 text-gold-300" />
              <div>
                <p className="font-semibold text-white">
                  {restoreEventDetails.hasAttendance ? t("arcSchedDupTitle") : t("arcSchedNewTitle")}
                </p>
                <p className="mt-0.5 text-xs text-white/65">
                  {restoreEventDetails.hasAttendance
                    ? t("arcSchedDupBody").replace("{1}", String(restoreEventDetails.attendanceCount))
                    : t("arcSchedNewBody")}
                </p>
              </div>
            </div>
            ) : (
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold uppercase tracking-wide text-white/60">{t("arcSchedTitle")}</p>
                <p className="mt-0.5 text-xs text-white/50">{scheduleUnlocked ? t("arcSchedHintEdit") : t("arcSchedHint")}</p>
              </div>
              <button
                type="button"
                onClick={() => (scheduleUnlocked ? resetSchedule() : setScheduleUnlocked(true))}
                className="shrink-0 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-semibold text-white/80 transition hover:bg-white/10"
              >
                {scheduleUnlocked ? t("arcDetReset") : t("arcDetEdit")}
              </button>
            </div>
            )}

            {restoreEventDetails.needsReschedule && restoreEventDetails.oldStart && (
              <p className="text-xs text-white/45">
                {t("arcSchedPrevious")}: {restoreEventDetails.oldStart.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
                {restoreEventDetails.oldEnd ? ` – ${restoreEventDetails.oldEnd.toLocaleTimeString([], { timeStyle: "short" })}` : ""}
              </p>
            )}

            {scheduleOpen ? (
            <div className="space-y-4">
              <div>
                <label className="block text-base font-semibold text-white mb-1.5">{rs(t("dateRequired"))}</label>
                <DatePicker
                  value={rescheduleForm.startDate}
                  min={isoDay(new Date())}
                  className="px-5 py-3.5"
                  required
                  dark
                  onChange={(iso) => {
                    setRescheduleError("");
                    setRescheduleForm((p) => ({ ...p, startDate: iso, endDate: iso }));
                  }}
                />
                {originalSchedule.daySpan > 0 && rescheduleForm.startDate && (
                  <p className="mt-1 text-xs text-white/50">
                    {t("arcSchedSpan").replace("{1}", String(originalSchedule.daySpan + 1)).replace("{2}", addDaysIso(rescheduleForm.startDate, originalSchedule.daySpan))}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-base font-semibold text-white mb-1.5 whitespace-nowrap">{t("arcSchedSignIn")} <span className="req-star">*</span></label>
                  <TimePicker
                    required
                    value={rescheduleForm.startTime}
                    className="px-5 py-3.5"
                    dark
                    onChange={(val) => {
                      setRescheduleError("");
                      setRescheduleForm((p) => ({ ...p, startTime: val }));
                    }}
                  />
                </div>
                <div>
                  <label className="block text-base font-semibold text-white mb-1.5 whitespace-nowrap">{t("arcSchedSignOut")} <span className="req-star">*</span></label>
                  <TimePicker
                    required
                    value={rescheduleForm.endTime}
                    className="px-5 py-3.5"
                    dark
                    onChange={(val) => {
                      setRescheduleError("");
                      setRescheduleForm((p) => ({ ...p, endTime: val }));
                    }}
                  />
                </div>
              </div>
            </div>
            ) : (
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {([
                [t("arcSchedDate"), restoreEventDetails.oldStart ? restoreEventDetails.oldStart.toLocaleDateString([], { dateStyle: "medium" }) : "—"],
                [t("arcSchedSignIn"), restoreEventDetails.oldStart ? restoreEventDetails.oldStart.toLocaleTimeString([], { timeStyle: "short" }) : "—"],
                [t("arcSchedSignOut"), restoreEventDetails.oldEnd ? restoreEventDetails.oldEnd.toLocaleTimeString([], { timeStyle: "short" }) : "—"],
              ] as const).map(([label, val]) => (
                <div key={label} className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5">
                  <dt className="text-xs font-semibold text-white/50 whitespace-nowrap">{label}</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-white/85">{val}</dd>
                </div>
              ))}
            </dl>
            )}
            {!scheduleOpen && <p className="text-xs text-white/45">{t("arcDetLocked")}</p>}
            {rescheduleError && (
              <p className="text-xs font-semibold text-gold-300">{rescheduleError}</p>
            )}
          </div>

          <div className={`grid gap-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4`}>
            <div className="md:col-span-2">
              <p className="text-sm font-semibold uppercase tracking-wide text-white/60">{t("arcDetTitle")}</p>
              <p className="mt-0.5 text-xs text-white/50">{t("arcDetHint")}</p>
            </div>
            {([
              { k: "location", id: "restore-venue", label: t("arcDetVenue"), max: 100, required: true, multiline: false },
              { k: "notification_message", id: "restore-message", label: t("arcDetMessage"), max: 500, optional: true, multiline: true },
              { k: "description", id: "restore-description", label: t("arcDetDescription"), max: 2000, required: true, multiline: true },
            ] as const).map((f) => (
              <LockableField
                key={f.k}
                id={f.id}
                label={f.label}
                value={detailValue[f.k]}
                original={detailOriginal[f.k]}
                unlocked={detailEdit[f.k]}
                multiline={f.multiline}
                rows={f.k === "description" ? 3 : 2}
                className={f.k === "description" ? "md:col-span-2" : ""}
                maxLength={f.max}
                required={"required" in f && f.required}
                optional={"optional" in f && f.optional}
                optionalLabel={t("arcDetOptional")}
                placeholder={f.k === "notification_message" ? t("arcDetMessagePlaceholder") : undefined}
                emptyText={f.k === "notification_message" ? t("arcDetNoMessage") : undefined}
                error={detailError[f.k]}
                editLabel={t("arcDetEdit")}
                resetLabel={t("arcDetReset")}
                lockedLabel={t("arcDetLocked")}
                onUnlock={() => setDetailEdit((p) => ({ ...p, [f.k]: true }))}
                onChange={(v) => setDetailValue((p) => ({ ...p, [f.k]: v }))}
               onReset={() => { setDetailValue((p) => ({ ...p, [f.k]: detailOriginal[f.k] })); setDetailEdit((p) => ({ ...p, [f.k]: false })); }}
              />
            ))}
          </div>
        </div>)}

          <div className="space-y-2.5 rounded-2xl border border-white/15 bg-white/[0.03] p-3.5">
            <p className="text-xs font-bold uppercase tracking-wider text-white/75">
              Announcement Channels (Optional)
            </p>
            <div className="flex flex-wrap gap-2.5">
              <label className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs cursor-pointer hover:bg-white/10">
                <input
                  type="checkbox"
                  checked={restoreSendSms}
                  onChange={(e) => setRestoreSendSms(e.target.checked)}
                  className="h-4 w-4 accent-[#A3C0BC]"
                />
                <span className="font-medium text-white">{t("sendSmsBroadcast")}</span>
              </label>

              <label className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs cursor-pointer hover:bg-white/10">
                <input
                  type="checkbox"
                  checked={restorePostFb}
                  onChange={(e) => setRestorePostFb(e.target.checked)}
                  className="h-4 w-4 accent-[#A3C0BC]"
                />
                <span className="font-medium text-white">{t("alsoPostToFacebook")}</span>
              </label>
            </div>

            {restoreSendSms && (
              <div className="space-y-1 rounded-xl border dash-tile border-[#A3C0BC]/30 p-3">
                <div className="flex items-center justify-between text-[11px] text-[#A3C0BC]">
                  <span className="font-bold uppercase">{t("liveSmsPreview")}</span>
                  <span>{liveRestoreSmsPreview.length} chars</span>
                </div>
                <p className="whitespace-pre-wrap text-xs text-white/90">{liveRestoreSmsPreview}</p>
              </div>
            )}

            {restorePostFb && (
              <div className="space-y-1 rounded-xl border dash-tile border-sky-400/30 p-3">
                <div className="flex items-center justify-between text-[11px] text-sky-300">
                  <span className="font-bold uppercase">{t("liveFacebookPreview")}</span>
                  <span>Barangay Piao Page</span>
                </div>
                <p className="text-xs font-bold text-white">{liveRestoreFbTitle}</p>
                <p className="whitespace-pre-wrap text-xs text-white/85">{liveRestoreFbBody}</p>
              </div>
            )}
          </div>
        </div>) : undefined}
      />

     <StatusModal open={showSuccessModal} type="success" title={t("successTitle")} message={successMessage || t("itemRestoredSuccess")} okLabel={t("okLabel")} onClose={() => setShowSuccessModal(false)} />
      <StatusModal open={showErrorModal} type="error" title={t("restoreFailedTitle")} message={errorMessage} okLabel={t("okLabel")} onClose={() => setShowErrorModal(false)} />
      <AnnouncementPreviewModal
        open={announcementPreview !== null}
        preview={announcementPreview}
        onClose={() => setAnnouncementPreview(null)}
      />
    </>
  );
}
