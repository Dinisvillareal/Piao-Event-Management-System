// LAST WORKING IMPLEMENTATION
// import { useState, useMemo, useEffect, useRef } from "react";
// import { Filter } from "lucide-react";
// import SearchBar from "../../../components/ui/SearchBar";
// import FilterDropdown from "../../../components/ui/FilterDropdown";
// import Skeleton from "../../../components/ui/Skeleton";
// import { useLanguage } from "../../../i18n/LanguageContext";

// // ✅ Exported so Members.tsx can import and reuse it
// export interface AttendanceRecord {
//   id: number;
//   eventId?: number;
//   eventTitle: string;
//   eventDate: string;
//   location: string;
//   timeIn: string;
//   timeOut: string;
//   status: string;
// }

// // Minimal shape needed to resolve which membership(s) an attendance
// // record's underlying event belongs to -- Members.tsx's `allEvents`
// // carries a lot more than this, but this is all we read here.
// interface EventLite {
//   id: number;
//   membership_ids?: number[];
// }

// interface AttendanceViewProps {
//   attendanceRecords: AttendanceRecord[];
//   highlightText: (text: string, query: string) => React.ReactNode;
//   allEvents?: EventLite[];
//   userMemberships?: { id: number; name: string }[];
// }

// export default function AttendanceView({ attendanceRecords, highlightText, allEvents = [], userMemberships = [] }: AttendanceViewProps) {
//   const { t } = useLanguage();
//   const statusLabel = (status: string) => {
//     if (status === "complete") return t("statusComplete");
//     if (status === "incomplete") return t("statusIncomplete");
//     return t("statusMissed");
//   };

//   const [attendanceSearch, setAttendanceSearch] = useState("");
//   const [attendanceFilter, setAttendanceFilter] = useState("all");
//   const [membershipFilter, setMembershipFilter] = useState("all");
//   const [currentPage, setCurrentPage] = useState(1);
//   // Brief skeleton flash on every page switch, same as Activity Logs --
//   // this list paginates client-side so there's nothing to actually wait
//   // on, but the flash keeps page switches feeling consistent app-wide.
//   const [pageSwitching, setPageSwitching] = useState(false);
//   const pageSwitchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
//   const goToPage = (updater: number | ((p: number) => number)) => {
//     setCurrentPage(updater as any);
//     setPageSwitching(true);
//     if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current);
//     pageSwitchTimer.current = setTimeout(() => setPageSwitching(false), 0);
//   };
//   useEffect(() => () => { if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current); }, []);
//   const itemsPerPage = 10;

//   // Only show the membership filter when the member actually has more
//   // than one membership type -- with zero or exactly one, every record
//   // (or none) already belongs to the same membership, so the filter
//   // would have nothing meaningful to narrow down.
//   const showMembershipFilter = userMemberships.length > 1;

//   // ✅ Format the event datetime to "YYYY-MM-DD · H:MM AM/PM"
//   const formatEventDateTime = (datetimeStr: string): string => {
//     if (!datetimeStr) return "";
    
//     const date = new Date(datetimeStr);
//     if (isNaN(date.getTime())) return datetimeStr;
    
//     const year = date.getFullYear();
//     const month = String(date.getMonth() + 1).padStart(2, '0');
//     const day = String(date.getDate()).padStart(2, '0');
//     const formattedDate = `${year}-${month}-${day}`;
    
//     let hours = date.getHours();
//     const minutes = String(date.getMinutes()).padStart(2, '0');
//     const ampm = hours >= 12 ? 'PM' : 'AM';
//     hours = hours % 12;
//     if (hours === 0) hours = 12;
//     const formattedTime = `${hours}:${minutes} ${ampm}`;
    
//     return `${formattedDate} · ${formattedTime}`;
//   };

//   // ✅ Format time only (for timeIn/timeOut)
//   const formatTimeOnly = (datetimeStr: string): string => {
//     if (!datetimeStr) return "";
    
//     const date = new Date(datetimeStr);
//     if (isNaN(date.getTime())) return datetimeStr;
    
//     let hours = date.getHours();
//     const minutes = String(date.getMinutes()).padStart(2, '0');
//     const ampm = hours >= 12 ? 'PM' : 'AM';
//     hours = hours % 12;
//     if (hours === 0) hours = 12;
    
//     return `${hours}:${minutes} ${ampm}`;
//   };

//   const filteredAttendance = useMemo(() => {
//     let result = attendanceRecords;

//     if (attendanceFilter !== "all") {
//       result = result.filter((rec) => rec.status === attendanceFilter);
//     }

//     if (showMembershipFilter && membershipFilter !== "all") {
//       const selectedId = Number(membershipFilter);
//       result = result.filter((rec) => {
//         const event = allEvents.find((e) => e.id === rec.eventId);
//         return event?.membership_ids?.includes(selectedId);
//       });
//     }

//     if (attendanceSearch.trim()) {
//       const q = attendanceSearch.toLowerCase();
//       result = result.filter((rec) =>
//         rec.eventTitle.toLowerCase().includes(q) ||
//         rec.eventDate.toLowerCase().includes(q) ||
//         rec.location.toLowerCase().includes(q) ||
//         rec.timeIn?.toLowerCase().includes(q) ||
//         rec.timeOut?.toLowerCase().includes(q)
//       );
//     }

//     result = [...result].sort((a, b) => new Date(b.eventDate).getTime() - new Date(a.eventDate).getTime());

//     return result;
//   }, [attendanceRecords, attendanceFilter, membershipFilter, showMembershipFilter, allEvents, attendanceSearch]);

//   // Pagination
//   const totalPages = Math.ceil(filteredAttendance.length / itemsPerPage);
//   const paginatedAttendance = useMemo(() => {
//     const startIndex = (currentPage - 1) * itemsPerPage;
//     return filteredAttendance.slice(startIndex, startIndex + itemsPerPage);
//   }, [filteredAttendance, currentPage, itemsPerPage]);

//   // Reset to page 1 when filters change
//   useEffect(() => {
//     setCurrentPage(1);
//   }, [attendanceSearch, attendanceFilter, membershipFilter]);

//   return (
//     <div className="-m-3 sm:-m-5 min-h-[calc(100dvh-73px)] bg-[#0A0E1A] p-4 sm:p-8">
//     <div className="space-y-6">
//       {/* Not sticky -- matches every other converted page (Inventory,
//           Budget, Returns, Activity Logs, Archive, Reports); a sticky
//           header here previously fought with this full-bleed dark wrapper. */}
//       <div className="pt-2 pb-4 px-1">
//         <div className="w-full pr-4">
//           <h1 className="text-4xl font-black text-white">{t("attendanceRecords")}</h1>
//           <p className="text-sm text-white/50 mt-1">{t("attendanceSubtitle")}</p>

//           <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.04] p-3">
//             <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3">
//               <div className="flex-1 min-w-[220px]">
//                 <SearchBar
//                   value={attendanceSearch}
//                   onChange={setAttendanceSearch}
//                   placeholder={t("searchAttendancePlaceholder")}
//                   dark
//                 />
//               </div>
//               <FilterDropdown
//                 value={attendanceFilter}
//                 onChange={setAttendanceFilter}
//                 options={[
//                   { value: "all", label: t("allRecords") },
//                   { value: "complete", label: t("completeInOut") },
//                   { value: "incomplete", label: t("incompleteInOut") },
//                   { value: "missed", label: t("missedNoRecord") },
//                 ]}
//                 className="h-11 pl-10 pr-8 shrink-0"
//                 icon={<Filter className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A3C0BC] pointer-events-none" />}
//                 dark
//               />

//               {showMembershipFilter && (
//                 <FilterDropdown
//                   value={membershipFilter}
//                   onChange={setMembershipFilter}
//                   options={[
//                     { value: "all", label: t("allMembershipsOption") },
//                     ...userMemberships.slice().sort((a, b) => a.name.localeCompare(b.name)).map((m) => ({ value: String(m.id), label: m.name })),
//                   ]}
//                   className="h-11 min-w-[220px] pl-10 pr-8 shrink-0"
//                   panelWidthPx={280}
//                   icon={<Filter className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A3C0BC] pointer-events-none" />}
//                   dark
//                   searchable
//                   searchPlaceholder={t("search")}
//                   noResultsLabel={t("noMatchesFoundLabel")}
//                 />
//               )}
//             </div>
//           </div>

//           <p className="mt-2 text-xs text-white/40">
//             {filteredAttendance.length} of {attendanceRecords.length} {t("recordsMatchCount")} — {t("showingLabel")} {itemsPerPage} {t("perPage")}
//           </p>

//           {/* PAGINATION - ← 1 → RIGHT SIDE */}
//           {totalPages > 1 && (
//             <div className="flex justify-end mt-4">
//               <div className="flex items-center gap-2">
//                 <button
//                   onClick={() => goToPage(p => Math.max(1, p - 1))}
//                   disabled={currentPage === 1}
//                   className="h-8 w-8 rounded-full border border-white/10 bg-white/[0.04] text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
//                 >
//                   ←
//                 </button>

//                 <span className="h-8 w-8 rounded-full bg-gold-400 text-[#08130F] shadow-sm flex items-center justify-center text-sm font-bold">
//                   {currentPage}
//                 </span>

//                 <button
//                   onClick={() => goToPage(p => Math.min(totalPages, p + 1))}
//                   disabled={currentPage === totalPages}
//                   className="h-8 w-8 rounded-full border border-white/10 bg-white/[0.04] text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
//                 >
//                   →
//                 </button>
//               </div>
//             </div>
//           )}
//         </div>
//       </div>

//       {/* ATTENDANCE LIST */}
//       <div className="pl-1 space-y-3">
//         {pageSwitching ? (
//           Array.from({ length: 4 }).map((_, i) => (
//             <div key={i} className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-5 py-4">
//               <div className="min-w-0 flex-1 space-y-1.5">
//                 <Skeleton className="h-3.5 w-40" />
//                 <Skeleton className="h-3 w-28" />
//               </div>
//               <Skeleton className="h-6 w-20 rounded-full shrink-0" />
//             </div>
//           ))
//         ) : filteredAttendance.length === 0 ? (
//           <p className="text-white/40 italic">{t("noAttendanceMatch")}</p>
//         ) : (
//           <>
//             {paginatedAttendance.map((rec) => {
//               const formattedEventDateTime = formatEventDateTime(rec.eventDate);
//               const formattedTimeIn = formatTimeOnly(rec.timeIn);
//               const formattedTimeOut = formatTimeOnly(rec.timeOut);

//               return (
//                 <div
//                   key={rec.id}
//                   className="rounded-3xl border-l-4 border-gold-400 border-y border-r border-white/10 bg-white/[0.04] px-6 py-4 hover:bg-white/[0.06] transition-all duration-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
//                 >
//                   <div className="flex-1">
//                     <h3 className="text-base font-bold text-white">{highlightText(rec.eventTitle, attendanceSearch)}</h3>
//                     <p className="text-[13px] text-white/40 mt-1">
//                       {formattedEventDateTime} · {rec.location}
//                     </p>
//                   </div>

//                   <div className="flex items-center gap-6">
//                     <div className="text-right">
//                       <span className="text-[13px] text-white/40">{t("timeInLabel")}</span>
//                       <span className={`ml-1.5 text-[13px] font-medium px-2 py-0.5 rounded-full ${
//                         rec.timeIn ? 'text-[#A3C0BC] bg-[#A3C0BC]/15' : 'text-white/30 bg-white/[0.05] italic'
//                       }`}>
//                         {formattedTimeIn || '—'}
//                       </span>
//                     </div>
//                     <div className="text-right">
//                       <span className="text-[13px] text-white/40">{t("timeOutLabel")}</span>
//                       <span className={`ml-1.5 text-[13px] font-medium px-2 py-0.5 rounded-full ${
//                         rec.timeOut ? 'text-gold-300 bg-gold-400/15' : 'text-white/30 bg-white/[0.05] italic'
//                       }`}>
//                         {formattedTimeOut || '—'}
//                       </span>
//                     </div>
//                     <span className={`text-xs font-semibold px-3 py-1 rounded-full ${
//                       rec.status === 'complete'
//                         ? 'bg-[#A3C0BC]/15 text-[#A3C0BC]'
//                         : rec.status === 'incomplete'
//                         ? 'bg-gold-400/15 text-gold-300'
//                         : 'bg-red-500/15 text-red-400'
//                     }`}>
//                       {statusLabel(rec.status)}
//                     </span>
//                   </div>
//                 </div>
//               );
//             })}
//           </>
//         )}
//       </div>
//     </div>
//     </div>
//   );
// }

import { scrollListIntoView } from "../../../lib/scrollToList";
import useFilterSwitching from "../../../hooks/useFilterSwitching";
import { useState, useMemo, useEffect, useRef } from "react";
import { Filter, CalendarDays, MapPin, CheckCircle2, Clock3, XCircle, Hourglass, LogIn, LogOut } from "lucide-react";
import SearchBar from "../../../components/ui/SearchBar";
import DatePicker from "../../../components/ui/DatePicker";
import FilterDropdown from "../../../components/ui/FilterDropdown";
import PhonePageSearch from "../../../components/ui/PhonePageSearch";
import { type MailChip } from "../../../components/ui/MailUI";
import GmailFilter from "../../../components/ui/GmailFilter";
import Skeleton from "../../../components/ui/Skeleton";
import { useLanguage } from "../../../i18n/LanguageContext";
import { tc } from "../../../lib/contentTranslations";
import api from "../../../lib/api";
import { attendanceStatus, weekFirstOrder } from "../../../lib/attendanceStatus";
import { useCappedLoading } from "../../../hooks/useCappedLoading";


export interface AttendanceRecord {
  id: number;
  eventId?: number;
  eventTitle: string;
  eventDate: string;
  eventEnd?: string;
  location: string;
  timeIn: string;
  timeOut: string;
  status: string;
}

interface EventLite {
  id: number;
  membership_ids?: number[];
}

interface AttendanceViewProps {
  attendanceRecords: AttendanceRecord[];
  highlightText: (text: string, query: string) => React.ReactNode;
  allEvents?: EventLite[];
  userMemberships?: { id: number; name: string }[];
  /** True until the first attendance fetch lands -- shows the skeleton list. */
  loading?: boolean;
  /** The signed-in member; the list is fetched page by page for this id. */
  memberId?: string | number;
  /** Show the loading skeleton regardless of the data (used when a tab is opened inside the staff Member Area). */
  forceSkeleton?: boolean;
}

// "2026-12-10" in the viewer's own time zone, whether the server sent "2026-12-10 05:00:00" or an ISO "...T21:00:00Z" string.
const plainDate = (v: string): string => {
  const d = new Date(String(v).includes("T") ? v : String(v).replace(" ", "T"));
  if (isNaN(d.getTime())) return String(v).split(/[ T]/)[0];
  const p2 = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
};

export default function AttendanceView({ attendanceRecords, highlightText, allEvents = [], userMemberships = [], loading: parentLoading = false, memberId, forceSkeleton = false }: AttendanceViewProps) {
  const { t, language, locale } = useLanguage();
  const statusLabel = (status: string) => {
    if (status === "complete") return t("statusComplete");
    if (status === "incomplete") return t("statusIncomplete");
    if (status === "upcoming") return t("upcomingBadge");
    if (status === "ongoing") return t("ongoingBadge");
    return t("statusMissed");
  };

  const [attendanceSearch, setAttendanceSearch] = useState("");
  const [attendanceFilter, setAttendanceFilter] = useState("all");
  const [membershipFilter, setMembershipFilter] = useState("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedDate, setSelectedDate] = useState("");
  const [pageSwitchingRaw, setPageSwitching] = useState(false);
  const filterSwitching = useFilterSwitching([attendanceSearch, attendanceFilter, membershipFilter, selectedDate]);
  const pageSwitching = pageSwitchingRaw || filterSwitching || forceSkeleton;
  const pageSwitchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listTopRef = useRef<HTMLSpanElement | null>(null);
  const goToPage = (updater: number | ((p: number) => number)) => {
    setCurrentPage(updater as any);
    scrollListIntoView(listTopRef.current);
    setPageSwitching(true);
    if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current);
    pageSwitchTimer.current = setTimeout(() => setPageSwitching(false), 0);
  };
  useEffect(() => () => { if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current); }, []);
  const itemsPerPage = 10;

  const showMembershipFilter = userMemberships.length > 1;
  const statusOptions = [
    { value: "all", label: t("allRecords") },
    { value: "complete", label: t("completeInOut") },
    { value: "incomplete", label: t("incompleteInOut") },
    { value: "missed", label: t("missedNoRecord") },
  ];

  // " – 3:00 PM" tail for the event's end time (empty when none is set).
  const formatEndTime = (datetimeStr?: string): string => {
    if (!datetimeStr) return "";
    const date = new Date(datetimeStr);
    if (isNaN(date.getTime())) return "";
    let hours = date.getHours();
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    if (hours === 0) hours = 12;
    return ` – ${hours}:${minutes} ${ampm}`;
  };

  const formatEventDateTime = (datetimeStr: string): string => {
    if (!datetimeStr) return "";
    const date = new Date(datetimeStr);
    if (isNaN(date.getTime())) return datetimeStr;
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    let hours = date.getHours();
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    if (hours === 0) hours = 12;
    return `${year}-${month}-${day} · ${hours}:${minutes} ${ampm}`;
  };

  const formatTimeOnly = (datetimeStr: string): string => {
    if (!datetimeStr) return "";
    const date = new Date(datetimeStr);
    if (isNaN(date.getTime())) return datetimeStr;
    let hours = date.getHours();
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    if (hours === 0) hours = 12;
    return `${hours}:${minutes} ${ampm}`;
  };

  // Status, membership, date, search, order and paging are all done by the server
  // (EventAttendanceController::getMemberHistory, paged=1).
  const [pageRecords, setPageRecords] = useState<AttendanceRecord[]>([]);
  const [meta, setMeta] = useState({ total: 0, last_page: 1 });
  const [allTotal, setAllTotal] = useState(0);
  const [pageLoading, setPageLoading] = useCappedLoading(true);
  const pageSeq = useRef(0);
  const fetchPage = async (silent = false) => {
    if (!memberId) return;
    const seq = ++pageSeq.current;
    if (!silent) setPageLoading(true);
    try {
      const res = await api.get(`/attendance/${memberId}`, {
        params: {
          paged: 1,
          search: attendanceSearch.trim() || undefined,
          status: attendanceFilter,
          membership: showMembershipFilter && membershipFilter !== "all" ? membershipFilter : undefined,
          date: selectedDate || undefined,
          page: currentPage,
          per_page: itemsPerPage,
        },
      });
      if (seq !== pageSeq.current) return;
      const body = res.data;
      if (body.meta.last_page < currentPage) {
        setCurrentPage(Math.max(1, body.meta.last_page));
        return;
      }
      setPageRecords((body.data ?? []).filter((item: any) => !item.isEventDeleted).map((item: any) => ({
        id: item.id,
        eventId: item.eventId,
        eventTitle: item.eventTitle || (item.isEventDeleted ? t("eventRemovedLabel") : '—'),
        eventDate: item.eventDate ?? '',
        eventEnd: item.eventEnd ?? '',
        location: item.location ?? '—',
        timeIn: item.timeIn ?? '',
        timeOut: item.timeOut ?? '',
        status: (!item.timeIn && !item.timeOut) ? 'missed' : (item.status?.toLowerCase() ?? 'incomplete'),
      })));
      setMeta({ total: body.meta.total, last_page: body.meta.last_page });
      setAllTotal(body.all_total ?? body.meta.total);
    } catch (err) {
      if (seq === pageSeq.current) console.error('Failed to fetch attendance page:', err);
    } finally {
      if (seq === pageSeq.current) setPageLoading(false);
    }
  };
  const fetchPageRef = useRef(fetchPage);
  fetchPageRef.current = fetchPage;

  // A new search / filter starts again from page 1.
  const filterKey = `${attendanceSearch}|${attendanceFilter}|${membershipFilter}|${selectedDate}`;
  const prevFilterKey = useRef(filterKey);
  useEffect(() => {
    if (prevFilterKey.current !== filterKey) {
      prevFilterKey.current = filterKey;
      if (currentPage !== 1) { setCurrentPage(1); return; }
    }
    const timer = setTimeout(() => fetchPageRef.current(), 120);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, currentPage, memberId]);

  // The page's quiet 20 s refresh brings new records in; mirror it for the list.
  const firstRecordsRun = useRef(true);
  useEffect(() => {
    if (firstRecordsRun.current) { firstRecordsRun.current = false; return; }
    fetchPageRef.current(true);
  }, [attendanceRecords]);

  const loading = parentLoading && pageRecords.length === 0 ? true : pageLoading && pageRecords.length === 0;
  const filteredAttendance = { length: meta.total };
  const totalPages = Math.max(1, meta.last_page);
  const paginatedAttendance = pageRecords;

  return (
    // h-full inherits from Members.tsx's h-full wrapper; flex flex-col
    // lets the header stay fixed and the list scroll independently.
    // <div className="h-full bg-[#0A0E1A] p-4 sm:p-8 flex flex-col"> if dili mugana ang right ubos ani ibalik ni
    <div className="slim-side h-[calc(100dvh-73px)] dash-canvas p-4 max-sm:px-4 sm:p-8 flex flex-col overflow-y-auto overflow-x-hidden lg:overflow-hidden max-sm:!pt-[calc(76px+1rem)]">
      {/* Fixed Header */}
      <div className="flex-shrink-0 pb-6 max-sm:pb-3">
        <div className="w-full">
          <div className="dash-card rep-plain rounded-[32px] p-5 sm:p-6 max-sm:hidden">
            <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl page-title-gradient page-title-fit">{t("attendanceRecords")}</h1>
            <p className="mt-1.5 text-sm text-white/55 max-w-xl">{t("attendanceSubtitle")}</p>
          </div>

          <p className="mb-2 text-sm leading-relaxed text-white/55 sm:hidden">{t("attendanceSubtitle")}</p>
          {/* Phones: the header search icon opens this (search, status, membership and date), same as the staff attendance roster. */}
          <PhonePageSearch
            value={attendanceSearch}
            onChange={setAttendanceSearch}
            placeholder={t("searchAttendancePlaceholder")}
            recentKey="member-attendance"
            resultCount={pageSwitching ? 0 : meta.total}
            chips={[
              {
                key: "status", label: t("statusColumn"), value: attendanceFilter, defaultValue: "all", onChange: setAttendanceFilter,
                options: [
                  { value: "all", label: t("allRecords") },
                  { value: "complete", label: t("completeInOut") },
                  { value: "incomplete", label: t("incompleteInOut") },
                  { value: "missed", label: t("missedNoRecord") },
                ],
              },
              ...(showMembershipFilter ? [{
                key: "membership", label: t("fltMembership"), value: membershipFilter, defaultValue: "all", onChange: setMembershipFilter,
                options: [
                  { value: "all", label: t("allMembershipsOption") },
                  ...userMemberships.slice().sort((a, b) => a.name.localeCompare(b.name)).map((m) => ({ value: String(m.id), label: m.name })),
                ],
              }] : []),
            ] as MailChip[]}
            extra={<DatePicker value={selectedDate} onChange={setSelectedDate} className="h-11 pl-4 pr-4 py-2.5" dark />}
          />
          <div className="dash-card rep-plain res-filter tight-after mt-4 space-y-3 rounded-[32px] p-4 sm:p-5 max-sm:hidden">
            <GmailFilter
              ariaLabel={t("mailFilters")}
              search={attendanceSearch}
              onSearch={setAttendanceSearch}
              placeholder={t("searchAttendancePlaceholder")}
              summary={[
                attendanceFilter !== "all" ? String(statusOptions.find((o) => o.value === attendanceFilter)?.label ?? "") : "",
                membershipFilter !== "all" ? String(userMemberships.find((m) => String(m.id) === membershipFilter)?.name ?? "") : "",
                selectedDate ? new Date(selectedDate).toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" }) : "",
              ].filter(Boolean).join(" · ")}
              clearLabel={t("clearLabel")}
              applyLabel={t("applyLabel")}
              onReset={() => { setAttendanceFilter("all"); setMembershipFilter("all"); setSelectedDate(""); }}
              rows={[
                { key: "status", label: t("statusColumn"), kind: "select" as const, value: attendanceFilter, onChange: setAttendanceFilter, options: statusOptions },
                ...(showMembershipFilter ? [{
                  key: "membership", label: t("fltMembership"), kind: "select" as const, value: membershipFilter, onChange: setMembershipFilter,
                  options: [
                    { value: "all", label: t("allMembershipsOption") },
                    ...userMemberships.slice().sort((a, b) => a.name.localeCompare(b.name)).map((m) => ({ value: String(m.id), label: m.name })),
                  ],
                }] : []),
                { key: "date", label: t("fltDateChip"), kind: "node" as const, node: (
                  <DatePicker value={selectedDate} onChange={setSelectedDate} className="h-9 px-3" dark align="right" />
                ) },
              ]}
            />
            {!(loading || pageSwitching) && <p className="px-1 text-xs text-white/60">{t("fltShowing").replace("{shown}", String(meta.total)).replace("{total}", String(allTotal))}</p>}
          </div>

          {/* PAGINATION - ← 1 → STYLE (SINGLE NUMBER, RIGHT ALIGNED) */}
          <div className="flex justify-end mt-4 max-lg:mt-0">
            {totalPages > 1 && (loading ? null : (
              <div className="flex items-center gap-2 max-lg:fixed max-lg:bottom-5 max-lg:right-5 max-sm:right-auto max-sm:left-4 max-lg:z-40 max-lg:rounded-full max-lg:border max-lg:border-white/15 max-lg:bg-[#0A0E1A]/95 max-lg:px-3 max-lg:py-2 max-lg:shadow-2xl max-lg:backdrop-blur">
                <button
                  onClick={() => goToPage(p => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                  className="h-8 w-8 dash-tile rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed transition-all active:scale-95"
                >
                  ←
                </button>

                <span className="h-8 w-8 rounded-full bg-[#3B5B8F] !text-white flex items-center justify-center text-sm font-bold">
                  {currentPage}
                </span>

                <button
                  onClick={() => goToPage(p => Math.min(totalPages, p + 1))}
                  disabled={currentPage === totalPages}
                  className="h-8 w-8 dash-tile rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed transition-all active:scale-95"
                >
                  →
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Scrollable body — min-h-0 makes overflow-y-auto actually work inside flex-col */}
      <div className="lg:flex-1 lg:overflow-y-auto lg:min-h-0 pb-24 lg:pb-4">
        <div className="space-y-3">
          <span ref={listTopRef} className="block h-0 w-0 !m-0 scroll-mt-24" />
          {pageSwitching || loading || pageLoading ? (
            Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center justify-between gap-3 dash-tile rounded-2xl px-5 py-4">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Skeleton className="h-3.5 w-40" />
                  <Skeleton className="h-3 w-28" />
                </div>
                <Skeleton className="h-6 w-20 rounded-full shrink-0" />
              </div>
            ))
          ) : filteredAttendance.length === 0 ? (
            <div className="flex flex-col items-start px-1 py-2 text-left"><p className="text-white/50 text-[13px] font-light">{t("noAttendanceMatch")}</p></div>
          ) : (
            paginatedAttendance.map((rec) => {
              const st = attendanceStatus(rec);
              const tone = st === 'complete' || st === 'ongoing'
                ? { icon: <CheckCircle2 className="h-5 w-5" />, ring: 'bg-[#A3C0BC]/15 text-[#A3C0BC] border-[#A3C0BC]/30' }
                : st === 'incomplete'
                ? { icon: <Clock3 className="h-5 w-5" />, ring: 'bg-[#F5C451]/20 text-[#B8860B] border-[#F5C451]/40' }
                : st === 'upcoming'
                ? { icon: <Hourglass className="h-5 w-5" />, ring: 'bg-[#6BA8FF]/15 text-[#3B82F6] border-[#6BA8FF]/35' }
                : { icon: <XCircle className="h-5 w-5" />, ring: 'bg-red-500/15 text-red-500 border-red-500/30' };
              const title = tc(rec.eventTitle, language as any);
              const where = tc(rec.location, language as any);
              return (
              <div key={rec.id}
                className="dash-row dash-row-white relative rounded-[18px] px-4 sm:px-5 py-2.5 transition-all duration-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4 max-sm:gap-0">
                <div className="flex flex-1 min-w-0 items-start gap-3.5">
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border hidden ${tone.ring}`}>{tone.icon}</span>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-[14px] font-bold text-white break-words pr-20">{title ? highlightText(title, attendanceSearch) : '—'}</h3>
                    <p className="mt-1 flex flex-col items-start gap-y-0 text-[13px] text-white/50">
                      {rec.eventDate && <span className="hidden"><CalendarDays className="h-3.5 w-3.5 shrink-0" />{formatEventDateTime(rec.eventDate)}{formatEndTime(rec.eventEnd)}</span>}
                      {rec.eventDate && <span>{plainDate(rec.eventDate)}</span>}
                      <span>{t("timeInLabel")} {formatTimeOnly(rec.timeIn) || "—"} · {t("timeOutLabel")} {formatTimeOnly(rec.timeOut) || "—"}</span>
                      {where && <span className="hidden"><MapPin className="h-3.5 w-3.5 shrink-0" />{where}</span>}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 lg:pl-0 max-lg:grid max-lg:grid-cols-2 max-lg:gap-2 max-lg:border-t max-lg:border-white/10 max-lg:pt-3 max-sm:border-0 max-sm:p-0 max-sm:block">
                  <div className="whitespace-nowrap max-lg:flex max-lg:items-center max-lg:justify-start max-lg:gap-1 max-lg:rounded-xl max-lg:bg-white/[0.04] max-lg:px-3 max-lg:py-2 hidden">
                    <span className="text-[13px] text-white/50 max-sm:text-xs">{t("timeInLabel")}</span>
                    <span className={`ml-1.5 inline-block whitespace-nowrap text-[13px] max-sm:text-[11px] font-semibold px-2.5 max-sm:px-2 py-0.5 rounded-full border ${rec.timeIn ? '!text-white bg-gradient-to-r from-[#0B0F14] to-[#18212B] border-transparent' : 'text-white/30 bg-white/[0.05] border-white/10 italic'}`}>
                      {formatTimeOnly(rec.timeIn) || '—'}
                    </span>
                  </div>
                  <div className="whitespace-nowrap max-lg:flex max-lg:items-center max-lg:justify-start max-lg:gap-1 max-lg:rounded-xl max-lg:bg-white/[0.04] max-lg:px-3 max-lg:py-2 hidden">
                    <span className="text-[13px] text-white/50 max-sm:text-xs">{t("timeOutLabel")}</span>
                    <span className={`ml-1.5 inline-block whitespace-nowrap text-[13px] max-sm:text-[11px] font-semibold px-2.5 max-sm:px-2 py-0.5 rounded-full border ${rec.timeOut ? '!text-white bg-gradient-to-r from-[#0B0F14] to-[#18212B] border-transparent' : 'text-white/30 bg-white/[0.05] border-white/10 italic'}`}>
                      {formatTimeOnly(rec.timeOut) || '—'}
                    </span>
                  </div>
                  <span className={`whitespace-nowrap text-[12.5px] max-sm:text-[11px] font-semibold px-3 max-sm:px-2.5 py-1 max-sm:py-0.5 rounded-full border absolute right-4 top-3.5 ${
                    st === 'complete' ? 'bg-[#A3C0BC]/15 text-[#A3C0BC] border-[#A3C0BC]/30'
                    : st === 'incomplete' ? 'bg-[#F5C451]/20 text-[#B8860B] border-[#F5C451]/40'
                    : st === 'upcoming' ? 'bg-[#6BA8FF]/15 text-[#3B82F6] border-[#6BA8FF]/35'
                    : st === 'ongoing' ? 'bg-[#A3C0BC]/15 text-[#A3C0BC] border-[#A3C0BC]/30'
                    : 'bg-red-500/15 text-red-500 border-red-500/30'}`}>
                    {statusLabel(st)}
                  </span>
                </div>
              </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}