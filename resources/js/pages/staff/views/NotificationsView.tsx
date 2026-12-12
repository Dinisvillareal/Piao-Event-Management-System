import useFilterSwitching from "../../../hooks/useFilterSwitching";
import React, { useState, useEffect, useMemo, useRef, startTransition } from "react";
import { Filter, Users, User, Bell, X, Send, MapPin, Calendar, Clock, MessageSquare, FileText, Smartphone, Home } from "lucide-react";
import SearchBar from "../../../components/ui/SearchBar";
import FilterBar from "../../../components/ui/FilterBar";
import GmailFilter from "../../../components/ui/GmailFilter";
import Skeleton from "../../../components/ui/Skeleton";
import api from "../../../lib/api";
import { useLanguage } from "../../../i18n/LanguageContext";
import FeedbackAlertsPanel from "../components/FeedbackAlertsPanel";
import { useStaffAlertsUnread } from "../../../lib/staffAlertsStore";
import Portal from "../../../components/ui/Portal";
import { MailBottomNav, MailLabel, MailList, MailRow, MailSearchPill, MailSearchSheet, MailSentinel, mailDate } from "../../../components/ui/MailUI";
import { OPEN_PAGE_SEARCH_EVENT } from "../../../components/layout/PhoneChrome";
import type { MailChip } from "../../../components/ui/MailUI";
import { useCappedLoading } from "../../../hooks/useCappedLoading";


interface Membership {
   id: string | number;
   name: string;
   description: string;
}


interface Event {
   id: number;
   name: string;
   description?: string;
   event_start: string;
   event_end?: string;
   location?: string;
   membership_ids: number[];
}


interface Notification {
   id: number;
   title: string;
   message: string;
   created_at: string;
   is_updated: boolean;
   updated_at_notification: string | null;
   target_name: string;
   target_membership_id: number | null;
   recipient_count: number;
   read: boolean;
   event?: Event;
}


interface NotificationsViewProps {
   // Which tab to show (the bell's "See all" asks for "feedback"); nonce makes repeat requests count.
   initialTab?: { tab: "notifications" | "sms" | "feedback"; nonce: number } | null;
   memberships?: Membership[];
   highlightText: (text: string, query: string) => React.ReactNode;
}


export default function NotificationsView({ memberships = [], highlightText, initialTab = null }: NotificationsViewProps) {
                       const { t, locale } = useLanguage();
   const [allNotifications, setAllNotifications] = useState<Notification[]>([]);
   const [loading, setLoading] = useCappedLoading(true);
   const [searchQuery, setSearchQuery] = useState<string>("");
   const [dateFilter, setDateFilter] = useState<string>("all");
   const [targetFilter, setTargetFilter] = useState<string>("all-residents");
   const [currentPage, setCurrentPage] = useState<number>(1);
   // Brief skeleton flash on every page switch, same as Activity Logs --
   // this list paginates client-side so there's nothing to actually wait
   // on, but the flash keeps page switches feeling consistent app-wide.
   const [pageSwitchingRaw, setPageSwitching] = useState(false);
   const filterSwitching = useFilterSwitching([searchQuery, dateFilter, targetFilter]);
   const pageSwitching = pageSwitchingRaw || filterSwitching;
   const pageSwitchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
   const goToPage = (updater: number | ((p: number) => number)) => {
       setCurrentPage(updater as any);
       setPageSwitching(true);
       if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current);
       pageSwitchTimer.current = setTimeout(() => setPageSwitching(false), 0);
   };
   useEffect(() => () => { if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current); }, []);
   const [selectedNotification, setSelectedNotification] = useState<Notification | null>(null);
   // Phones: the Gmail-style full-screen search (the filter chips live only there).
   const [mailSearchOpen, setMailSearchOpen] = useState(false);
   useEffect(() => {
     const open = () => setMailSearchOpen(true);
     window.addEventListener(OPEN_PAGE_SEARCH_EVENT, open);
     return () => window.removeEventListener(OPEN_PAGE_SEARCH_EVENT, open);
   }, []);
   const itemsPerPage = 50;


   // Search, date, audience and paging are all done by the server (NotificationController::staffNotifications).
   const [totalMatching, setTotalMatching] = useState<number>(0);
   const [lastPage, setLastPage] = useState<number>(1);
   const [allTotal, setAllTotal] = useState<number>(0);
   // Phones grow the list as you scroll (no page buttons); the extra pages are appended.
   const [pillSlot, setPillSlot] = useState<HTMLElement | null>(null);
   const isPhone = () => typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches;

   // Gmail-style: scrolling down hides the top bar + search bar, scrolling up (even a little) shows them again.
   const [barsHidden, setBarsHidden] = useState(false);
   const barsRef = useRef(false);
   const lastTop = useRef(0);
   const lockUntil = useRef(0);
   const setBars = (hidden: boolean) => {
       if (barsRef.current === hidden) return;
       barsRef.current = hidden;
       lockUntil.current = Date.now() + 260; // the page resizes while the bars move; ignore the scroll events that causes
       setBarsHidden(hidden);
   };
   const onListScroll = (e: React.UIEvent<HTMLDivElement>) => {
       if (!isPhone()) return;
       const top = e.currentTarget.scrollTop;
       if (Date.now() < lockUntil.current) { lastTop.current = top; return; }
       const delta = top - lastTop.current;
       if (top <= 4) setBars(false);
       else if (delta > 3 && top > 32) setBars(true);
       else if (delta < -2) setBars(false);
       lastTop.current = top;
   };
   useEffect(() => {
       const root = document.documentElement;
       if (barsHidden) root.setAttribute("data-hide-header", "1"); else root.removeAttribute("data-hide-header");
       return () => root.removeAttribute("data-hide-header");
   }, [barsHidden]);
   const [loadingMore, setLoadingMore] = useState(false);
   const loadBusy = useRef(false);
   const notifSeq = useRef(0);
   const firstNotifLoad = useRef(true);
   const fetchNotifications = async (): Promise<void> => {
       const seq = ++notifSeq.current;
       const append = currentPage > 1 && isPhone();
       if (append) setLoadingMore(true); else setLoading(true);
       try {
           const response = await api.get('/notifications/staff', {
               params: {
                   search: searchQuery.trim() || undefined,
                   date_filter: dateFilter,
                   target_membership_id: targetFilter,
                   page: currentPage,
                   per_page: itemsPerPage,
               },
           });
           if (seq !== notifSeq.current) return;
           const data = response.data;
           if ((data.last_page ?? 1) < currentPage) {
               setCurrentPage(Math.max(1, data.last_page));
               return;
           }
           const incoming: Notification[] = Array.isArray(data) ? data : (data.data || []);
           setAllNotifications((prev) => (append ? [...prev, ...incoming.filter((r) => !prev.some((p) => p.id === r.id))] : incoming));
           setTotalMatching(data.total ?? 0);
           setLastPage(data.last_page ?? 1);
           setAllTotal(data.all_total ?? data.total ?? 0);
       } catch (error) {
           if (seq === notifSeq.current) console.error('Error fetching notifications:', error);
       } finally {
           if (seq === notifSeq.current) { setLoading(false); setLoadingMore(false); loadBusy.current = false; }
       }
   };

   // A new search / filter starts again from page 1.
   const notifFilterKey = `${searchQuery}|${dateFilter}|${targetFilter}`;
   const prevNotifFilterKey = useRef(notifFilterKey);
   useEffect(() => {
       if (prevNotifFilterKey.current !== notifFilterKey) {
           prevNotifFilterKey.current = notifFilterKey;
           if (currentPage !== 1) { setCurrentPage(1); return; }
       }
       // First load starts straight away (same moment as the SMS list); only later search / filter changes wait.
       const timer = setTimeout(fetchNotifications, firstNotifLoad.current ? 0 : 120);
       firstNotifLoad.current = false;
       return () => clearTimeout(timer);
       // eslint-disable-next-line react-hooks/exhaustive-deps
   }, [notifFilterKey, currentPage]);

   // Adviser recommendation: "Notify by household — head of household — SMS
   // contact number per household" — a staff-facing view of what was sent.
   const [smsLogs, setSmsLogs] = useState<any[]>([]);
   const [smsLoading, setSmsLoading] = useCappedLoading(true);
   const [smsPage, setSmsPage] = useState<number>(1);
   const [smsLastPage, setSmsLastPage] = useState<number>(1);
   const [smsTotal, setSmsTotal] = useState<number>(0);
   const smsPerPage = 50;
   // Search + status filter are applied on the server (the list is paginated).
   const [smsSearch, setSmsSearch] = useState("");
   const [smsSearchApplied, setSmsSearchApplied] = useState("");
   const [smsStatus, setSmsStatus] = useState("all");
   const [smsAllTotal, setSmsAllTotal] = useState<number>(0);
   const smsReq = useRef(0);
   const [smsLoadingMore, setSmsLoadingMore] = useState(false);
   const smsBusy = useRef(false);
   // Notifications | Household SMS -- same pill switcher as Returns.
   const [activeTab, setActiveTab] = useState<"notifications" | "sms" | "feedback">(initialTab?.tab ?? "notifications");
   const feedbackUnread = useStaffAlertsUnread();
   useEffect(() => { if (initialTab) setActiveTab(initialTab.tab); }, [initialTab?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
   // Switching tabs flashes the skeleton briefly, same as a page switch.
   // The pill highlights at once (urgent update); the heavy list/toolbar swap
   // happens as a low-priority transition so it can't hold the click back.
   const [pillTab, setPillTab] = useState<"notifications" | "sms" | "feedback">(initialTab?.tab ?? "notifications");
   useEffect(() => { setPillTab(activeTab); }, [activeTab]);
   useEffect(() => { setBars(false); lastTop.current = 0; }, [activeTab]);
   const switchTab = (tab: "notifications" | "sms" | "feedback") => {
       if (tab === pillTab) return;
       setPillTab(tab);
       startTransition(() => setActiveTab(tab));
       setPageSwitching(true);
       if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current);
       // Long enough to actually be seen (a 0ms flash is invisible).
       pageSwitchTimer.current = setTimeout(() => setPageSwitching(false), 450);
   };

   // Server-paginated: each page is its own request, so the skeleton shows
   // while the next page loads.
   const fetchSmsLogs = async (page: number): Promise<void> => {
       const req = ++smsReq.current;
       const append = page > 1 && isPhone();
       if (append) setSmsLoadingMore(true); else setSmsLoading(true);
       try {
           const params: Record<string, string | number> = { per_page: smsPerPage, page };
           if (smsSearchApplied) params.search = smsSearchApplied;
           if (smsStatus !== "all") params.status = smsStatus;
           const response = await api.get('/notifications/sms-logs', { params });
           if (req !== smsReq.current) return; // a newer request superseded this one
           const data = response.data;
           const total = Array.isArray(data) ? data.length : (typeof data.total === 'number' ? data.total : (data.data || []).length);
           const incoming: any[] = Array.isArray(data) ? data : (data.data || []);
           setSmsLogs((prev) => (append ? [...prev, ...incoming.filter((r) => !prev.some((p) => p.id === r.id))] : incoming));
           setSmsLastPage(Array.isArray(data) ? 1 : (data.last_page || 1));
           setSmsTotal(total);
           if (!smsSearchApplied && smsStatus === "all") setSmsAllTotal(total);
       } catch (error) {
           console.error('Error fetching SMS logs:', error);
       } finally {
           if (req === smsReq.current) { setSmsLoading(false); setSmsLoadingMore(false); smsBusy.current = false; }
       }
   };

   // Typing waits a moment before asking the server; any change goes back to page 1.
   useEffect(() => {
       const id = setTimeout(() => setSmsSearchApplied(smsSearch.trim()), 300);
       return () => clearTimeout(id);
   }, [smsSearch]);
   useEffect(() => { setSmsPage(1); }, [smsSearchApplied, smsStatus]);

   useEffect(() => {
       fetchSmsLogs(smsPage);
   }, [smsPage, smsSearchApplied, smsStatus]); // eslint-disable-line react-hooks/exhaustive-deps


   // Both tab counts show together: held back until the first load of each list has finished.
   const [countsReady, setCountsReady] = useState(false);
   useEffect(() => { if (!loading && !smsLoading) setCountsReady(true); }, [loading, smsLoading]);

   const filteredNotifications = { length: totalMatching };
   const totalPages = lastPage;
   const paginatedNotifications = allNotifications;


   // For card view: DD/MM/YYYY
   const formatDateCard = (dateStr: string): string => {
       const d = new Date(dateStr);
       const day = String(d.getDate()).padStart(2, '0');
       const month = String(d.getMonth() + 1).padStart(2, '0');
       const year = d.getFullYear();
       return `${day}/${month}/${year}`;
   };


   // For modal view: DD MMM YYYY, HH:MM am/pm
   const formatDateModalParts = (dateStr: string): { date: string; time: string } => {
       const d = new Date(dateStr);
       const day = String(d.getDate()).padStart(2, '0');
       const month = d.toLocaleString(locale, { month: 'short' });
       const year = d.getFullYear();
       const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: true });
       return { date: `${day} ${month} ${year}`, time };
   };
   const formatDateModal = (dateStr: string): string => {
       const { date, time } = formatDateModalParts(dateStr);
       return `${date}, ${time}`;
   };


   // Format event date for modal display (without time)
   const formatEventDate = (dateStr: string): string => {
       const d = new Date(dateStr);
       const day = String(d.getDate()).padStart(2, '0');
       const month = d.toLocaleString(locale, { month: 'short' });
       const year = d.getFullYear();
       return `${day} ${month} ${year}`;
   };


   // Format event time for modal display
   const formatEventTime = (dateStr: string): string => {
       const d = new Date(dateStr);
       return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: true });
   };


   const parseMessage = (notification: Notification): { title: string; actualMessage: string } => {
       const message = notification.message;


       const parts = message.split(' • ');
       if (parts.length >= 2) {
           const rest = parts.slice(1).join(' • ');


           if (rest.includes(' — ')) {
               const restParts = rest.split(' — ');
               const title = restParts[0];
               const actualMessage = restParts.slice(1).join(' — ');
               return { title, actualMessage };
           }
           return { title: rest, actualMessage: '' };
       }
       return { title: message, actualMessage: '' };
   };


   // Phones: every row reads the same way -- "who/what" on top, the message under it, "To: ..." last --
   // without the "Staff: Name" lead-in some older messages carry.
   const phoneParts = (notification: Notification): { title: string; actualMessage: string } => {
       const raw = (notification.message || "").trim();
       let { title, actualMessage } = parseMessage({ ...notification, message: raw });
       if (!raw.includes(" • ")) {
           // "Staff: Name - Event - message" (no bullet): drop the lead-in, then split what is left.
           const rest = raw.replace(/^Staff:\s*.+?\s-\s/, "");
           title = rest;
           actualMessage = "";
       }
       if (!actualMessage) {
           const cut = title.search(/\s[-—]\s/);
           if (cut > 0) {
               const head = title.slice(0, cut).trim();
               const tail = title.slice(cut).replace(/^\s[-—]\s/, "").trim();
               if (head && tail) { title = head; actualMessage = tail; }
           }
       }
       return { title: title.replace(/^Staff:\s*[^•]*•\s*/, "").trim(), actualMessage: actualMessage.trim() };
   };

   const dateFilterOptions = [
       { value: "all", label: t("allNotifications") },
       { value: "upcoming", label: t("upcomingOption") },
       { value: "past", label: t("pastOption") },
   ];

   const targetFilterOptions = useMemo(() => [
       { value: "all-residents", label: t("allResidentsOption") },
       ...memberships
           .slice()
           .sort((a: Membership, b: Membership) => a.name.localeCompare(b.name))
           .map((m: Membership) => ({ value: String(m.id), label: m.name })),
   ], [memberships, t]);

   // ---- Phones: Gmail-style rows, filters only inside the full-screen search ----
   const mailChips: MailChip[] = activeTab === "sms"
       ? [{
           key: "sms-status", label: t("statusColumn"), value: smsStatus, defaultValue: "all", onChange: setSmsStatus,
           options: [
               { value: "all", label: t("smsStatusAll") },
               { value: "sent", label: t("smsStatusSent") },
               { value: "failed", label: t("smsStatusFailed") },
               { value: "simulated", label: t("smsStatusLogged") },
           ],
       }]
       : [
           { key: "when", label: t("fltWhen"), value: dateFilter, defaultValue: "all", onChange: setDateFilter, options: dateFilterOptions },
           { key: "to", label: t("toColon").replace(":", ""), value: targetFilter, defaultValue: "all-residents", onChange: setTargetFilter, options: targetFilterOptions },
       ];

   const phoneSkeleton = (
       <div className="mt-3 flex flex-col gap-0.5 overflow-hidden rounded-[28px]">
           {Array.from({ length: 6 }).map((_, i) => (
               <div key={i} className="dash-tile !rounded-[6px] !border-0 flex items-start gap-4 py-3.5 pl-4 pr-4 first:!rounded-t-[28px] last:!rounded-b-[28px]">
                   <Skeleton className="mt-0.5 h-10 w-10 shrink-0 rounded-full" />
                   <div className="flex-1 space-y-2"><Skeleton className="h-4 w-2/5 rounded-md" /><Skeleton className="h-3.5 w-4/5 rounded-md" /><Skeleton className="h-3.5 w-3/5 rounded-md" /></div>
               </div>
           ))}
       </div>
   );

   const renderPhoneNotifications = () => {
       if (pageSwitching || loading) return phoneSkeleton;
       if (paginatedNotifications.length === 0) {
           return (
               <div className="mt-6 px-6 py-10 text-center text-white/50">
                   <Bell size={40} className="mx-auto mb-3 text-white/20" />
                   <p className="italic">{t("noNotificationsMatch")}</p>
               </div>
           );
       }
       return (
           <>
               <MailList>
                   {paginatedNotifications.map((n) => {
                       const parsed = phoneParts(n);
                       const cancelledName = (n as any).type === 'event_deleted' ? ((n.title || '').split(/Event Cancelled:\s*/i)[1] || '').trim() : '';
                       const title = cancelledName || parsed.title;
                       const cancelReason = (/(?:Reason|Dahilan|Rason):\s*(.+?)\.\s*(?:We apologize|Humihingi|Mangayo)/s.exec((n as any).message || "")?.[1] || "").trim();
                       const body = cancelledName ? [t("notifCancelledMsg"), cancelReason ? t("notifCancelledReason").replace("{reason}", cancelReason) : ""].filter(Boolean).join(" ") : parsed.actualMessage;
                       const target = `${t("toColon")} ${n.target_name || t("allResidentsOption")}`;
                       return (
                           <MailRow
                               key={n.id}
                               name={title}
                               subject={body || undefined}
                               preview={target}
                               plainSubject
                               date={mailDate(n.created_at, locale)}
                               onClick={() => { setMailSearchOpen(false); setSelectedNotification(n); }}
                           />
                       );
                   })}
               </MailList>
               {currentPage < totalPages && <MailSentinel loading={loadingMore} onVisible={() => { if (loadBusy.current || loading) return; loadBusy.current = true; setCurrentPage((p) => p + 1); }} />}
           </>
       );
   };

   const renderPhoneSms = () => {
       if (smsLoading || pageSwitching) return phoneSkeleton;
       if (smsLogs.length === 0) {
           return (
               <div className="mt-6 px-6 py-10 text-center text-white/50">
                   <Smartphone size={40} className="mx-auto mb-3 text-white/20" />
                   <p>{smsSearchApplied || smsStatus !== "all" ? t("smsNoMatch") : t("noSmsSentYet")}</p>
               </div>
           );
       }
       return (
           <>
               <MailList>
                   {smsLogs.map((log: any) => (
                       <MailRow
                           key={log.id}
                           name={log.user ? `${log.user.first_name} ${log.user.last_name}` : log.to_number}
                           subject={log.event?.name ?? "—"}
                           preview={`${log.to_number} · ${log.status === 'simulated' ? t("loggedNoGateway") : log.status}`}
                           date={mailDate(log.created_at, locale)}
                       />
                   ))}
               </MailList>
               {smsPage < smsLastPage && <MailSentinel loading={smsLoadingMore} onVisible={() => { if (smsBusy.current || smsLoading) return; smsBusy.current = true; setSmsPage((p) => p + 1); }} />}
           </>
       );
   };

   return (
       <div className="notify-root mail-canvas -m-3 sm:-m-6 h-[calc(100dvh-73px)] dash-canvas p-4 max-sm:px-2.5 sm:p-8 flex flex-col relative overflow-y-auto max-sm:overflow-hidden lg:overflow-visible">
           {/* Phones: Gmail-style bottom bar to switch between Notifications / Household SMS / Feedback. */}
           <MailBottomNav
               value={pillTab}
               hidden={barsHidden}
               items={[
                   { key: "notifications", label: t("notify"), icon: Bell, count: countsReady ? allTotal : 0, tone: "quiet", onSelect: () => switchTab("notifications") },
                   { key: "sms", label: t("householdSmsDeliveries"), icon: Smartphone, count: countsReady ? smsAllTotal : 0, tone: "quiet", onSelect: () => switchTab("sms") },
                   { key: "feedback", label: t("alertsTabLabel"), icon: MessageSquare, count: feedbackUnread, tone: "alert", onSelect: () => switchTab("feedback") },
               ]}
           />
           {/* Phones: the search bar (with the filter icon beside it) sits at the top like Gmail. It slides away when you
               scroll down and comes back when you scroll up a little. The Feedback tab draws its own into this slot. */}
           <div
               ref={setPillSlot}
               className={`flex-shrink-0 pb-2 transition-[margin,opacity] duration-200 ease-out sm:hidden ${barsHidden ? "-mt-[64px] pointer-events-none opacity-0" : ""}`}
           >
               {activeTab !== "feedback" && (
                   <MailSearchPill
                       flush
                       chips={mailChips}
                       value={activeTab === "notifications" ? searchQuery : smsSearch}
                       placeholder={activeTab === "notifications" ? t("mailSearchNotifications") : t("mailSearchSms")}
                       onOpen={() => setMailSearchOpen(true)}
                       onClear={() => (activeTab === "notifications" ? setSearchQuery("") : setSmsSearch(""))}
                   />
               )}
           </div>
           {/* Phones: everything below the search bar scrolls here. From tablet up the wrapper disappears. */}
           <div onScroll={onListScroll} className="max-sm:min-h-0 max-sm:flex-1 max-sm:overflow-y-auto max-sm:pb-14 sm:contents">
           {/* Fixed Header - Never scrolls */}
           <div className="flex-shrink-0 pb-6 shadow-b-sm max-sm:flex max-sm:flex-col max-sm:pb-3">
               <div className="dash-card rep-plain flex items-center justify-between rounded-[32px] p-5 sm:p-6 max-sm:hidden">
                   <div>
                       <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl page-title-gradient page-title-fit">{t("notificationsAndAnnouncements")}</h1>
                       <p className="mt-1.5 text-sm text-white/50 max-w-xl">{t("staffNotificationsSubtitle")}</p>
                   </div>
               </div>


               {/* Phones: the "Inbox"-style heading (the search bar and chips stay pinned above). */}
               {activeTab !== "feedback" && (
                   <div className="sm:hidden">
                       <MailLabel
                           action={mailChips.some((c) => c.value !== c.defaultValue) ? (
                               <button type="button" onClick={() => mailChips.forEach((c) => c.onChange(c.defaultValue))} className="text-sm font-semibold text-[#A3C0BC]">{t("mailClearFilters")}</button>
                           ) : undefined}
                       >
                           {activeTab === "notifications" ? t("notify") : t("householdSmsDeliveries")}
                       </MailLabel>
                   </div>
               )}

               <div className="mt-4 flex flex-wrap items-center gap-2.5 max-sm:hidden">
                   <button
                       type="button"
                       onClick={() => switchTab("notifications")}
                       title={t("notify")}
                       aria-label={t("notify")}
                       className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-medium transition max-sm:gap-2 max-sm:px-5 max-sm:py-3 ${
                           pillTab === "notifications"
                               ? "mail-tab-on"
                               : "text-white hover:bg-white/10"
                       }`}
                   >
                       <Bell className="h-4 w-4 max-sm:h-5 max-sm:w-5" />
                       <span className="max-sm:hidden">{t("notify")}</span>
                       <span className={`mail-pill inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full px-1.5 text-[11px] font-bold`}>
                           {countsReady ? allTotal : 0}
                       </span>
                   </button>
                   <button
                       type="button"
                       onClick={() => switchTab("sms")}
                       title={t("householdSmsDeliveries")}
                       aria-label={t("householdSmsDeliveries")}
                       className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-medium transition max-sm:gap-2 max-sm:px-5 max-sm:py-3 ${
                           pillTab === "sms"
                               ? "mail-tab-on"
                               : "text-white hover:bg-white/10"
                       }`}
                   >
                       <Smartphone className="h-4 w-4 max-sm:h-5 max-sm:w-5" />
                       <span className="max-sm:hidden">{t("householdSmsDeliveries")}</span>
                       <span className={`mail-pill inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full px-1.5 text-[11px] font-bold`}>
                           {countsReady ? smsAllTotal : 0}
                       </span>
                   </button>
                   <button
                       type="button"
                       onClick={() => switchTab("feedback")}
                       title={t("alertsTabLabel")}
                       aria-label={t("alertsTabLabel")}
                       className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-medium transition max-sm:gap-2 max-sm:px-5 max-sm:py-3 ${
                           pillTab === "feedback"
                               ? "mail-tab-on"
                               : "text-white hover:bg-white/10"
                       }`}
                   >
                       <MessageSquare className="h-4 w-4 max-sm:h-5 max-sm:w-5" />
                       <span className="max-sm:hidden">{t("alertsTabLabel")}</span>
                       {feedbackUnread > 0 && (
                           <span className={`mail-pill inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full px-1.5 text-[11px] font-bold`}>
                               {feedbackUnread > 99 ? "99+" : feedbackUnread}
                           </span>
                       )}
                   </button>
               </div>

               {activeTab === "feedback" ? null : activeTab === "notifications" ? (<>
               <div className="mt-4 max-sm:hidden">
                   <GmailFilter
                       ariaLabel={t("mailFilters")}
                       search={searchQuery}
                       onSearch={setSearchQuery}
                       placeholder={t("searchNotificationsPlaceholder")}
                       summary={[dateFilter !== "all" ? String(dateFilterOptions.find((o) => o.value === dateFilter)?.label ?? "") : "", targetFilter !== "all-residents" ? String(targetFilterOptions.find((o) => o.value === targetFilter)?.label ?? "") : ""].filter(Boolean).join(" · ")}
                       clearLabel={t("clearLabel")}
                       applyLabel={t("applyLabel")}
                       onReset={() => { setDateFilter("all"); setTargetFilter("all-residents"); }}
                       rows={[
                           { key: "when", label: t("fltWhen"), kind: "select" as const, value: dateFilter, onChange: (v: string) => setDateFilter(v as any), options: dateFilterOptions.map((o) => ({ value: String(o.value), label: String(o.label) })) },
                           { key: "to", label: t("toColon").replace(":", ""), kind: "select" as const, value: targetFilter, onChange: (v: string) => setTargetFilter(v as any), options: targetFilterOptions.map((o) => ({ value: String(o.value), label: String(o.label) })) },
                       ]}
                   />
               </div>

               <p className="mt-2 text-xs text-white/40 max-sm:hidden">{t("showingPerPage").replace("{n}", String(itemsPerPage))}</p>

               <div className="flex justify-end mt-4 max-sm:hidden">
                   {totalPages > 1 && ((pageSwitching || loading) ? null : (
                       <div className="flex items-center gap-2">
                           <button
                               onClick={() => goToPage(p => Math.max(1, p - 1))}
                               disabled={currentPage === 1}
                               className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
                           >
                               ←
                           </button>

                           <span className="h-8 w-8 rounded-full bg-[#3B5B8F] text-white flex items-center justify-center text-sm font-semibold">
                               {currentPage}
                           </span>

                           <button
                               onClick={() => goToPage(p => Math.min(totalPages, p + 1))}
                               disabled={currentPage === totalPages}
                               className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
                           >
                               →
                           </button>
                       </div>
                   ))}
               </div>
               </>) : (<>
               <div className="mt-4 max-sm:hidden">
                   <GmailFilter
                       ariaLabel={t("mailFilters")}
                       search={smsSearch}
                       onSearch={setSmsSearch}
                       placeholder={t("smsSearchPlaceholder")}
                       summary={smsStatus !== "all" ? String([{ value: "all", label: t("smsStatusAll") }, { value: "sent", label: t("smsStatusSent") }, { value: "failed", label: t("smsStatusFailed") }, { value: "simulated", label: t("smsStatusLogged") }].find((o) => o.value === smsStatus)?.label ?? "") : ""}
                       clearLabel={t("clearLabel")}
                       applyLabel={t("applyLabel")}
                       onReset={() => setSmsStatus("all")}
                       rows={[{ key: "sms-status", label: t("statusColumn"), kind: "select" as const, value: smsStatus, onChange: (v: string) => setSmsStatus(v as any), options: [{ value: "all", label: t("smsStatusAll") }, { value: "sent", label: t("smsStatusSent") }, { value: "failed", label: t("smsStatusFailed") }, { value: "simulated", label: t("smsStatusLogged") }] }]}
                   />
               </div>

               {/* PAGINATION - ← 1 → STYLE (SINGLE NUMBER, RIGHT ALIGNED) */}
               <p className="mt-4 text-xs text-white/40 max-sm:hidden">{t("showingPerPage").replace("{n}", String(smsPerPage))}</p>
               <div className="flex justify-end mt-4 max-sm:hidden">
                   {smsLastPage > 1 && ((smsLoading || pageSwitching) ? null : (
                       <div className="flex items-center gap-2">
                           <button
                               onClick={() => setSmsPage(p => Math.max(1, p - 1))}
                               disabled={smsPage === 1}
                               className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
                           >
                               ←
                           </button>
                           <span className="h-8 w-8 rounded-full bg-[#3B5B8F] text-white flex items-center justify-center text-sm font-semibold">
                               {smsPage}
                           </span>
                           <button
                               onClick={() => setSmsPage(p => Math.min(smsLastPage, p + 1))}
                               disabled={smsPage === smsLastPage}
                               className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
                           >
                               →
                           </button>
                       </div>
                   ))}
               </div>
               </>)}
           </div>


           {/* Scrollable content area - only the list scrolls */}
           {activeTab === "feedback" ? (
           <div className="lg:flex-1 lg:min-h-0 lg:overflow-hidden">
               <FeedbackAlertsPanel forceSkeleton={pageSwitchingRaw} pillSlot={pillSlot} />
           </div>
           ) : activeTab === "notifications" ? (
           <div className="lg:flex-1 lg:overflow-y-auto pb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
               <div className="sm:hidden">{renderPhoneNotifications()}</div>
               <div className="max-sm:hidden">
               {pageSwitching || loading ? (
                   <div className="space-y-3">
                       {Array.from({ length: 4 }).map((_, i) => (
                           <Skeleton key={i} className="h-20 rounded-2xl sm:rounded-3xl" />
                       ))}
                   </div>
               ) : filteredNotifications.length === 0 ? (
                   <div className="dash-tile !border-0 !bg-transparent rounded-[28px] p-10 text-center text-white/50 max-sm:!border-0 max-sm:!bg-transparent max-sm:!p-1 max-sm:!text-left">
                       <Bell size={40} className="mx-auto mb-3 text-white/20 max-sm:hidden" />
                       <p className="italic max-sm:text-sm max-sm:text-white/60">{t("noNotificationsMatch")}</p>
                   </div>
               ) : (
                   <div>
                       {paginatedNotifications.map((n) => {
                           const parsed = parseMessage(n);
                           const cancelledName = (n as any).type === 'event_deleted' ? ((n.title || '').split(/Event Cancelled:\s*/i)[1] || '').trim() : '';
                           const title = cancelledName || parsed.title;
                           const cancelReason = (/(?:Reason|Dahilan|Rason):\s*(.+?)\.\s*(?:We apologize|Humihingi|Mangayo)/s.exec((n as any).message || "")?.[1] || "").trim();
                           const actualMessage = cancelledName ? [t("notifCancelledMsg"), cancelReason ? t("notifCancelledReason").replace("{reason}", cancelReason) : ""].filter(Boolean).join(" ") : parsed.actualMessage;
                           const targetText = n.target_name || t("allResidentsOption");


                           return (
                               <div
                                   key={n.id}
                                   onClick={() => setSelectedNotification(n)}
                                   className="nt-row cursor-pointer relative dash-card rep-plain rounded-none py-5 transition hover:bg-white/[0.04]"
                               >
                                   <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 w-full">
                                       <div className="flex-1 min-w-0">
                                           <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-sm">
                                               <div className="flex items-center gap-2 flex-wrap max-sm:pr-24">
                                                   <span className="font-normal text-white shrink-0 text-sm">{t("toColon")}</span>
                                                   <span className="text-white/70 break-words text-sm">
                                                       {highlightText(targetText, searchQuery)}
                                                   </span>
                                               </div>
                                               <span className="text-white/30 hidden sm:block">•</span>
                                               <div className="flex-1 mt-1.5 sm:mt-0 min-w-0">
                                                   <div className="flex flex-wrap items-center gap-1.5 max-sm:block max-sm:truncate">
                                                       <span className="font-normal text-white text-sm">
                                                           {highlightText(title, searchQuery)}
                                                       </span>
                                                       {actualMessage && (
                                                           <>
                                                               <span className="text-white/30 max-sm:mx-1.5">—</span>
                                                               <span className="text-white/60 break-words text-sm">
                                                                   {highlightText(actualMessage, searchQuery)}
                                                               </span>
                                                           </>
                                                       )}
                                                   </div>
                                               </div>
                                           </div>
                                       </div>
                                       {/* Card date: DD/MM/YYYY */}
                                       <div className="shrink-0 text-xs text-white/40 whitespace-nowrap max-sm:absolute max-sm:right-5 max-sm:top-5">
                                           {formatDateCard(n.created_at)}
                                       </div>
                                   </div>
                               </div>
                           );
                       })}
                   </div>
               )}
               </div>
           </div>
           ) : (
           <div className="lg:flex-1 lg:overflow-y-auto pb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
               <div className="sm:hidden">{renderPhoneSms()}</div>
               <div className="max-sm:hidden">
               {smsLoading || pageSwitching ? (
                   <div className="space-y-2">
                       {Array.from({ length: 6 }).map((_, i) => (
                           <div key={i} className="dash-card flex items-center justify-between gap-3 rounded-2xl px-4 py-3">
                               <div className="flex items-center gap-3 min-w-0 flex-1">
                                   <Skeleton className="h-4 w-4 rounded-full shrink-0" />
                                   <div className="space-y-2 flex-1">
                                       <Skeleton className="h-4 w-1/3 rounded-md" />
                                       <Skeleton className="h-3 w-1/5 rounded-md" />
                                   </div>
                               </div>
                               <Skeleton className="h-6 w-28 rounded-full shrink-0" />
                           </div>
                       ))}
                   </div>
               ) : smsLogs.length === 0 ? (
                   <div className="dash-tile !border-0 !bg-transparent rounded-[28px] p-10 text-center text-white/50">
                       <Smartphone size={40} className="mx-auto mb-3 text-white/20" />
                       <p>{smsSearchApplied || smsStatus !== "all" ? t("smsNoMatch") : t("noSmsSentYet")}</p>
                   </div>
               ) : (
                   <div>
                       {smsLogs.map((log: any) => (
                               <div key={log.id} className="nt-row relative flex items-center justify-between gap-4 dash-card rep-plain rounded-none py-5">
                                   <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm">
                                       <span className="font-normal text-white shrink-0">{t("toColon")}</span>
                                       {log.user?.is_household_head && <span title={t("householdHeadTitle")}><Home className="h-4 w-4 text-white/70 shrink-0" /></span>}
                                       <span className="text-white/70 break-words">
                                           {log.user ? `${log.user.first_name} ${log.user.last_name}` : log.to_number} · {log.to_number}
                                       </span>
                                       <span className="text-white/30 hidden sm:block">•</span>
                                       <span className="font-normal text-white break-words">{log.event?.name ?? "—"}</span>
                                   </div>
                                   <span className={`px-3 py-1.5 rounded-full text-xs font-normal shrink-0 ${
                                       log.status === 'sent' ? 'bg-white/10 text-white'
                                       : log.status === 'failed' ? 'bg-red-500/15 text-red-400'
                                       : 'bg-white/10 text-white/50'
                                   }`}>
                                       {log.status === 'simulated' ? t("loggedNoGateway") : log.status}
                                   </span>
                               </div>
                           ))}
                   </div>
               )}
               </div>
           </div>
           )}

           </div>


           {/* Phones: the full-screen search, where the filter chips live. */}
           {activeTab !== "feedback" && (
               <MailSearchSheet
                   open={mailSearchOpen}
                   onClose={() => setMailSearchOpen(false)}
                   value={activeTab === "notifications" ? searchQuery : smsSearch}
                   onChange={activeTab === "notifications" ? setSearchQuery : setSmsSearch}
                   placeholder={activeTab === "notifications" ? t("mailSearchNotifications") : t("mailSearchSms")}
                   chips={mailChips}
                   recentKey={activeTab === "notifications" ? "staff-notifications" : "staff-sms"}
               >
                   {activeTab === "notifications" ? renderPhoneNotifications() : renderPhoneSms()}
               </MailSearchSheet>
           )}

           {/* Notification Detail Modal — dark navy card matching the rest of
               the app's popups (StatusModal / ConfirmDialog) instead of the
               white card this used to be. */}
           {selectedNotification && (
               <Portal><div className="notif-overlay fixed inset-0 z-[90] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
                   <style>{`
                       @keyframes notif-overlay-in { from { opacity: 0 } to { opacity: 1 } }
                       @keyframes notif-pop-in { from { opacity: 0; transform: translateY(18px) scale(0.94) } to { opacity: 1; transform: translateY(0) scale(1) } }
                       .notif-overlay { animation: notif-overlay-in 180ms ease-out both }
                       .notif-pop { animation: notif-pop-in 280ms cubic-bezier(0.22, 1, 0.36, 1) both }
                       @media (prefers-reduced-motion: reduce) { .notif-overlay, .notif-pop { animation: none } }
                   `}</style>
                   <div className="notif-pop bg-[#0A0E1A] border border-white/10 rounded-[24px] sm:rounded-[30px] w-full max-w-2xl max-h-[85vh] sm:max-h-[90vh] overflow-y-auto transform transition-all">
                       <div className="sticky top-0 bg-[#0A0E1A] px-6 py-5 sm:px-8 sm:py-6 border-b border-white/10 flex items-center justify-between rounded-t-[24px] sm:rounded-t-[30px] z-10">
                           <h3 className="text-xl sm:text-2xl font-normal text-white">{t("notificationDetails")}</h3>
                           <button
                               onClick={() => setSelectedNotification(null)}
                               className="p-2 sm:p-2.5 rounded-full hover:bg-white/10 transition-colors"
                           >
                               <X size={22} className="text-white/50" />
                           </button>
                       </div>


                       <div className="px-6 py-6 sm:px-8 sm:py-7 space-y-5">
                           {/* Recipient / sender on the left, date / time on the right: one text size, row by row.
                               (The staff name is stored at the front of the message: "Staff: Name • ..." / "Staff: Name - ...") */}
                           {(() => {
                               const dt = formatDateModalParts(selectedNotification.created_at);
                               const sender = /^Staff:\s*(.+?)\s*(?:•|\s-\s)/.exec((selectedNotification.message || "").trim())?.[1]?.trim();
                               const txt = "text-sm sm:text-[15px] leading-5 font-medium";
                               return (
                                   <div className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2">
                                       <div className={`flex min-w-0 items-center gap-2 text-white/80 ${txt}`}>
                                           <Users size={18} className="shrink-0 text-[#A3C0BC] max-sm:text-white" />
                                           <span className="min-w-0">{t("recipientColon")} {selectedNotification.target_name || t("allResidentsOption")}</span>
                                       </div>
                                       <div className={`flex items-center gap-2 text-white/50 ${txt}`}>
                                           <Send size={18} className="shrink-0 text-[#A3C0BC] max-sm:text-white" />
                                           <span>{dt.date}<span className="max-sm:hidden">, {dt.time}</span></span>
                                       </div>
                                       {sender ? (
                                           <div className={`flex min-w-0 items-center gap-2 text-white/80 ${txt}`}>
                                               <User size={18} className="shrink-0 text-[#A3C0BC] max-sm:text-white" />
                                               <span className="min-w-0">{t("sentByColon")} Staff {sender}</span>
                                           </div>
                                       ) : <span />}
                                       <span className={`pl-[26px] text-white/50 sm:hidden ${txt}`}>{dt.time}</span>
                                   </div>
                               );
                           })()}


                           {/* Event Details */}
                           {selectedNotification.event && (
                               <div className="space-y-4 pt-5 border-t border-white/10">
                                   <div className="flex items-start gap-3.5 sm:gap-4 text-white/70">
                                       <Calendar size={20} className="text-[#A3C0BC] max-sm:text-white mt-0.5 flex-shrink-0" />
                                       <div className="text-[15px] sm:text-base leading-relaxed">
                                           <span className="font-medium text-white">{t("dateColon")}</span>{' '}
                                           <span>{formatEventDate(selectedNotification.event.event_start)}</span>
                                       </div>
                                   </div>

                                   <div className="flex items-start gap-3.5 sm:gap-4 text-white/70">
                                       <Clock size={20} className="text-[#A3C0BC] max-sm:text-white mt-0.5 flex-shrink-0" />
                                       <div className="text-[15px] sm:text-base leading-relaxed">
                                           <span className="font-medium text-white">{t("timeColon")}</span>{' '}
                                           <span>{formatEventTime(selectedNotification.event.event_start)}</span>
                                       </div>
                                   </div>

                                   {selectedNotification.event.location && (
                                       <div className="flex items-start gap-3.5 sm:gap-4 text-white/70">
                                           <MapPin size={20} className="text-[#A3C0BC] max-sm:text-white mt-0.5 flex-shrink-0" />
                                           <div className="text-[15px] sm:text-base leading-relaxed">
                                               <span className="font-medium text-white">{t("locationColon")}</span>{' '}
                                               <span>{selectedNotification.event.location}</span>
                                           </div>
                                       </div>
                                   )}

                                   {selectedNotification.event.description && (
                                       <div className="flex items-start gap-3.5 sm:gap-4 text-white/70">
                                           <FileText size={20} className="text-[#A3C0BC] max-sm:text-white mt-0.5 flex-shrink-0" />
                                           <div className="text-[15px] sm:text-base leading-relaxed">
                                               <span className="font-medium text-white">{t("eventDetailsColon")}</span>
                                               <p className="text-white/55 mt-1">{selectedNotification.event.description}</p>
                                           </div>
                                       </div>
                                   )}
                               </div>
                           )}


                           {/* Message Content */}
                           <div className="space-y-2 pt-5 border-t border-white/10">
                               <div className="flex items-start gap-3.5 sm:gap-4 text-white/70">
                                   <MessageSquare size={20} className="text-[#A3C0BC] max-sm:text-white mt-0.5 flex-shrink-0" />
                                   <div className="text-[15px] sm:text-base leading-relaxed">
                                       <span className="font-medium text-white">{t("messageColon")}</span>
                                       <p className="text-white/70 mt-1">
                                           {parseMessage(selectedNotification).actualMessage ||
                                            (selectedNotification.event?.name && selectedNotification.event.name)}
                                       </p>
                                   </div>
                               </div>
                           </div>
                       </div>
                   </div>
               </div></Portal>
           )}
       </div>
   );
}