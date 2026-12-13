import { highlightMatches } from "../../lib/highlight";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type { AnnouncementPreviewData } from "../../components/ui/AnnouncementPreviewModal";

// --- LAYOUT IMPORTS ---
import Sidebar, { NAV, HEAD_STAFF_NAV, SETTINGS_NAV, MEMBER_NAV } from "./components/Sidebar";
import TopHeader from "./components/TopHeader";
import { OPEN_SIDEBAR_EVENT } from "../../components/layout/PhoneChrome";
import MobileBrandBanner from "../../components/layout/MobileBrandBanner";

// --- VIEW IMPORTS ---
import DashboardView from "./views/DashboardView";
import ScanView from "./views/ScanView";
import ResidentsView from "./views/ResidentsView";
import HouseholdsView from "./views/HouseholdsView";
import QRCodesView from "./views/QRCodesView";
import { EventsView } from "./views/EventsView";
import NotificationsView from "./views/NotificationsView";
import ActivityLogsView from "./views/ActivityLogsView";
import ArchiveView from "./views/ArchiveView";
import ReportsView from "./views/ReportsView";
import InventoryView from "./views/InventoryView";
import ReturnsView from "./views/ReturnsView";
import BudgetView from "./views/BudgetView";
import IntegrationsView from "./views/IntegrationsView";
import FeedbackRulesView from "./views/FeedbackRulesView";
import ProfilingSettingsView from "./views/ProfilingSettingsView";
import MyAccountView from "./views/MyAccountView";
import StaffAccountsView from "./views/StaffAccountsView";

import MemberModules, { EmbeddedMemberOverview, MemberModuleTab } from "../members/components/MemberModules";

import OfflineBanner from "../../components/ui/OfflineBanner";
import api from "../../lib/api";
import { saveScanCache, loadScanCache, slimResident } from "../../lib/scanCache";
import { useLanguage } from "../../i18n/LanguageContext";
import { useThemeScope } from "../../lib/theme";
import { staffKeyFromPath, staffUrlFor } from "../../lib/staffRoutes";

const STAFF_TO_MEMBER_TAB: Record<string, MemberModuleTab> = {
  memberDashboard: "dashboard",
  memberQr: "qr",
  memberAttendance: "attendance",
  memberEvents: "events",
  memberNotify: "notify",
};

const MEMBER_TO_STAFF_KEY: Record<MemberModuleTab, string> = {
  dashboard: "memberDashboard",
  qr: "memberQr",
  attendance: "memberAttendance",
  events: "memberEvents",
  notify: "memberNotify",
};

// --- TYPES & MOCK DATA ---
export type Resident = { id: string; name: string; age: number; address: string; contact: string; };
export type Membership = { id: string; name: string; description: string; codeId?: string; note?: string; verified?: boolean; memberIds: string[]; };
export type Notification = { id: number; title: string; body: string; sentAt: string; };
export type AttendanceRecord = { id: number; eventTitle: string; eventDate: string; location: string; timeIn: string; timeOut: string; status: string; };
export type TrashedItem = {
  id: string | number;
  type: 'event' | 'resident' | 'membership' | 'notification';
  name: string;
  deletedAt: string;
  deletedBy: string;
};

export const highlightText = (text: string, query: string) => highlightMatches(text, query);

// --------------------------
// MAIN COMPONENT
// --------------------------
export default function StaffDashboard() {
  const { t } = useLanguage();
  useThemeScope();
  const getInitialActive = () => staffKeyFromPath(window.location.pathname);

  const [active, setActiveState] = useState(getInitialActive());
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  // The phone Overview header (menu button) asks for the drawer through this event.
  useEffect(() => {
    const open = () => setMobileSidebarOpen(true);
    window.addEventListener(OPEN_SIDEBAR_EVENT, open);
    return () => window.removeEventListener(OPEN_SIDEBAR_EVENT, open);
  }, []);

  // Phones: the floating action button shows its text, folds to just the icon while scrolling down and shows the
  // text again when scrolling up (like Gmail). Any scrolling surface counts, so it is listened for in the capture phase.
  useEffect(() => {
    const last = new WeakMap<EventTarget, number>();
    const onScroll = (e: Event) => {
      const t = e.target as (HTMLElement | Document | null);
      if (!t) return;
      const el = (t === document ? document.scrollingElement : t) as HTMLElement | null;
      if (!el) return;
      const top = el.scrollTop;
      const prev = last.get(t) ?? top;
      if (top <= 8) document.body.classList.remove("fab-collapsed");
      else if (top - prev > 6) document.body.classList.add("fab-collapsed");
      else if (prev - top > 6) document.body.classList.remove("fab-collapsed");
      if (Math.abs(top - prev) > 6) last.set(t, top);
      else if (!last.has(t)) last.set(t, top);
    };
    document.addEventListener("scroll", onScroll, true);
    return () => { document.removeEventListener("scroll", onScroll, true); document.body.classList.remove("fab-collapsed"); };
  }, []);
  useEffect(() => { document.body.classList.remove("fab-collapsed"); }, [active]);

  // Slide-over forms start right under the top header so it stays visible. Keep the real header height in a CSS
  // variable (it changes with a wrapped title, the offline banner or zoom) for .staff-drawer-panel / -backdrop.
  useEffect(() => {
    const root = document.documentElement;
    const measure = () => {
      const el = document.getElementById("staff-content-scroll");
      if (el) root.style.setProperty("--staff-panel-top", `${Math.max(0, Math.round(el.getBoundingClientRect().top))}px`);
    };
    measure();
    const el = document.getElementById("staff-content-scroll");
    const ro = typeof ResizeObserver !== "undefined" && el ? new ResizeObserver(measure) : null;
    if (el) ro?.observe(el);
    window.addEventListener("resize", measure);
    const settle = window.setTimeout(measure, 350);
    return () => {
      ro?.disconnect();
      window.clearTimeout(settle);
      window.removeEventListener("resize", measure);
      root.style.removeProperty("--staff-panel-top");
    };
  }, []);
  // A bell notification asks to open an event on a given tab (e.g. its Feedback).
  const [notifyTabRequest, setNotifyTabRequest] = useState<{ tab: "notifications" | "sms" | "feedback"; nonce: number } | null>(null);
  const [openEventRequest, setOpenEventRequest] = useState<{ eventId: number; tab: string; sub?: string; nonce: number } | null>(null);

  const [eventsCount, setEventsCount] = useState(0);
  const [upcomingEventsList, setUpcomingEventsList] = useState<any[]>([]);
  const [pastEventsCount, setPastEventsCount] = useState(0);
  const [loadingEvents, setLoadingEvents] = useState(true);
  const [allResidents, setAllResidents] = useState<any[]>([]);
  // The Scan screen's resident list: loaded from the server, or from the copy saved on this
  // device when there is no connection. `ready` stays false until one of the two worked.
  const [residentsReady, setResidentsReady] = useState(false);
  const [residentsFromCache, setResidentsFromCache] = useState(false);

  // State for refreshing events
  const [refreshEventsTrigger, setRefreshEventsTrigger] = useState(0);

  // ✅ ADD THIS - State for current logged-in user
  const [currentUser, setCurrentUser] = useState<any>(null);

  // Phones: the whole page (header included) scrolls together, like the Overview. Dashboard has its own header and Notifications its own Gmail-style bars.
  const mainRef = useRef<HTMLElement | null>(null);
  const scrollAway = active !== "dashboard" && active !== "notify";
  useEffect(() => { mainRef.current?.scrollTo?.({ top: 0 }); }, [active]);

  const setActive = (page: string, path?: string) => {
    window.history.pushState({}, "", staffUrlFor(page));
    setActiveState(page);
  };

  useEffect(() => {
    const handlePopState = () => {
      setActiveState(getInitialActive());
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent).detail as { eventId?: number; tab?: string; sub?: string } | undefined;
      if (!d?.eventId) return;
      window.history.pushState({}, "", staffUrlFor("events"));
      setActiveState("events");
      setOpenEventRequest({ eventId: d.eventId, tab: d.tab ?? "overview", sub: d.sub, nonce: Date.now() });
    };
    const onNotify = (e: Event) => {
      const tab = ((e as CustomEvent).detail?.tab ?? "feedback") as "notifications" | "sms" | "feedback";
      window.history.pushState({}, "", staffUrlFor("notify"));
      setActiveState("notify");
      setNotifyTabRequest({ tab, nonce: Date.now() });
    };
    window.addEventListener("staff:open-event", onOpen);
    window.addEventListener("staff:open-notifications", onNotify);
    return () => {
      window.removeEventListener("staff:open-event", onOpen);
      window.removeEventListener("staff:open-notifications", onNotify);
    };
  }, []);

  const staff = { id: "STAFF-001", name: "Brgy. Captain", role: t("dashStaffAdminRole") };

  const [membershipOptions, setMembershipOptions] = useState<Membership[]>([]);
  const [allEvents, setAllEvents] = useState<any[]>([]);

  const getMembershipName = (id: string | number | null | undefined) => {
    if (!id) return "";
    const found = membershipOptions.find((m) => String(m.id) === String(id));
    return found?.name || "";
  };

  const fetchEventsCount = async () => {
    try {
      const response = await api.get('/events-data');
      const result = response.data;

      if (result.data) {
        const now = new Date();
        // Soonest first, so the Dashboard's "Upcoming Events" list opens with what is next
        // (the server sends newest-created first, which put the furthest-away events on top).
        const upcoming = result.data
          .filter((event: any) => new Date(event.event_start) >= now)
          .sort((a: any, b: any) => new Date(a.event_start).getTime() - new Date(b.event_start).getTime());
        const past = result.data.filter((event: any) => new Date(event.event_start) < now);

        setEventsCount(result.data.length);
        setUpcomingEventsList(upcoming);
        setPastEventsCount(past.length);
      }
    } catch (error) {
      console.error("Error fetching events count:", error);
      setEventsCount(0);
      setUpcomingEventsList([]);
      setPastEventsCount(0);
    } finally {
      setLoadingEvents(false);
    }
  };

  useEffect(() => {
    fetchEventsCount();
  }, []);

  // Keep-alive: while the person is really using the page (clicking, typing,
  // scrolling) tell the server, at most every 2 minutes. Background polling
  // doesn't count, so an unattended screen still signs out after the idle limit.
  useEffect(() => {
    let last = Date.now();
    const ping = () => {
      const now = Date.now();
      if (now - last < 120000) return;
      last = now;
      api.post("/session/keepalive").catch(() => {});
    };
    const evts = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    evts.forEach((e) => window.addEventListener(e, ping, { passive: true }));
    return () => evts.forEach((e) => window.removeEventListener(e, ping));
  }, []);

  // ✅ ADD THIS - Fetch current logged-in user
  useEffect(() => {
    const fetchCurrentUser = async () => {
      try {
        const response = await api.get('/me');
        setCurrentUser(response.data);
      } catch (error) {
        console.error('Error fetching current user:', error);
      }
    };

    fetchCurrentUser();
  }, []);

  useEffect(() => {
  // Staff Accounts is Head Staff only. Time Rules stays open to every staff member (read only unless Head Staff).
  if (currentUser && !currentUser.is_head_staff && active === "staffaccounts") {
    setActive("dashboard");
  }
}, [currentUser, active]);

  useEffect(() => {
    const fetchMemberships = async () => {
      try {
        const response = await api.get('/api/memberships');
        const data = response.data;
        setMembershipOptions(data?.data ?? data ?? []);
      } catch (error) {
        console.error('Failed to fetch memberships:', error);
        setMembershipOptions([]);
      }
    };

    fetchMemberships();
  }, []);

  const loadResidents = React.useCallback(async () => {
    try {
      const response = await api.get('/membership-residents');
      const rows = Array.isArray(response.data) ? response.data : [];
      setAllResidents(rows);
      setResidentsReady(true);
      setResidentsFromCache(false);
      saveScanCache("residents", rows.map(slimResident));
      return true;
    } catch (error) {
      console.error('Error fetching real residents:', error);
      // No connection (or a failed request): fall back to the copy saved on this device.
      const saved = loadScanCache<any[]>("residents");
      if (saved && saved.length > 0) {
        setAllResidents((prev) => (prev.length > 0 ? prev : saved));
        setResidentsReady(true);
        setResidentsFromCache(true);
      }
      return false;
    }
  }, []);

  // Load once at start, retry every 20 s until it works, and refresh when the connection returns
  // or when the Scan screen is opened (so a resident added a minute ago is found too).
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = async () => {
      const ok = await loadResidents();
      if (!ok && !cancelled) timer = setTimeout(attempt, 20000);
    };
    attempt();
    const onOnline = () => { clearTimeout(timer); attempt(); setRefreshEventsTrigger((n) => n + 1); };
    window.addEventListener('online', onOnline);
    return () => { cancelled = true; clearTimeout(timer); window.removeEventListener('online', onOnline); };
  }, [loadResidents]);

  // useEffect(() => {
  //   if (active === "scan") loadResidents();
  // }, [active, loadResidents]);

  useEffect(() => {
    if (active === "scan") {
      loadResidents();
      setRefreshEventsTrigger((n) => n + 1);
      fetchEventsCount();
    }
  }, [active, loadResidents]);

  // Listen for refreshEvents from Archive
  useEffect(() => {
    const handleRefreshEvents = () => {
      console.log("🔄 Received refreshEvents - forcing events reload");
      setRefreshEventsTrigger(prev => prev + 1);
    };

    window.addEventListener('refreshEvents', handleRefreshEvents);

    return () => {
      window.removeEventListener('refreshEvents', handleRefreshEvents);
    };
  }, []);

  // Modified - Added refreshEventsTrigger to dependencies
  useEffect(() => {
    const fetchRealEvents = async () => {
      try {
        const response = await api.get('/events-data');
        const result = response.data;

        if (result.data) {
          const formattedEvents = result.data.map((dbEvent: any) => {
            let membershipIds: any[] = [];
          if (Array.isArray(dbEvent.membership_ids)) {
            membershipIds = dbEvent.membership_ids;
          } else if (typeof dbEvent.membership_ids === 'string' && dbEvent.membership_ids.startsWith('[')) {
            try { membershipIds = JSON.parse(dbEvent.membership_ids); } catch(e) {}
          } else if (dbEvent.membership_id) {
            membershipIds = [dbEvent.membership_id]; // Fallback to your old column
          }
            const membershipNames = membershipIds
              .map((id: any) => getMembershipName(id))
              .filter(Boolean);
            const startDate = dbEvent.event_start?.split(' ')[0] ?? '';
            const endDate = dbEvent.event_end?.split(' ')[0] ?? startDate;
            const startTime = dbEvent.event_start?.split(' ')[1]?.slice(0, 5) ?? '';
            const endTime = dbEvent.event_end?.split(' ')[1]?.slice(0, 5) ?? '';
            const callStartTime = dbEvent.call_time_start?.split(' ')[1]?.slice(0, 5) ?? '';
            const callEndTime = dbEvent.call_time_end?.split(' ')[1]?.slice(0, 5) ?? '';

            return {
              id: dbEvent.id,
              title: dbEvent.name,
              date: dbEvent.event_start,
              event_start: dbEvent.event_start,
              // Previously dropped here -- ScanView's "is this event still
              // scannable" check (and the Events page's Upcoming/Ongoing/
              // Past status) both need the event's real end and call-time
              // window, not just its start.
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
              membershipIds,
              membershipName: membershipNames.length > 0 ? membershipNames.join(', ') : 'Open to all',
            };
          });

          setAllEvents(formattedEvents);
          saveScanCache("events", formattedEvents);
        }
      } catch (error) {
        console.error("Error fetching events from database:", error);
        // Offline: keep the last events saved on this device so an event can still be picked at the gate.
        const saved = loadScanCache<any[]>("events");
        if (saved && saved.length > 0) setAllEvents((prev) => (prev.length > 0 ? prev : saved));
      }
    };

    fetchRealEvents();
  }, [membershipOptions, refreshEventsTrigger]);

  // EventsView already shows its own confirm dialog before calling this,
  // and its own success/error popups after -- this just does the request
  // and lets EventsView's confirmDelete() catch failures, so there's no
  // second (native, jarring) confirm()/alert() stacked on top of it.
 
  const handleDeleteEvent = async (
    id: string | number,
    reason: string
  ): Promise<{ itemsStillOut: number; announcementPreview: AnnouncementPreviewData | null }> => {
    const res = await api.delete(`/events/${id}`, { data: { reason } });

    setAllEvents((prev) => prev.filter((e) => String(e.id) !== String(id)));
    setEventsCount(prev => Math.max(0, prev - 1));
    return {
      itemsStillOut: Number(res?.data?.items_still_out ?? 0),
      announcementPreview: res?.data?.announcement_preview ?? null,
    };
  };

  // ✅ Get the display name from currentUser or fallback to staff.name
  const displayName = currentUser
    ? `${currentUser.first_name} ${currentUser.last_name}`
    : staff.name;

  return (
    <div className="staff-shell flex min-h-screen bg-white text-gray-900 print:min-h-0">
      <Sidebar
        active={active}
        setActive={setActive}
        userName={displayName}
        userRole={staff.role}
        isHeadStaff={!!currentUser?.is_head_staff}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />

      <main ref={mainRef} className={`flex-1 min-w-0 flex flex-col h-[100dvh] print:!block print:!h-auto${scrollAway ? " phone-scrollaway" : ""}`}>
        <TopHeader
          memberName={displayName}
          role={staff.role}
          onMenuClick={() => setMobileSidebarOpen(true)}
          userId={currentUser?.id}
          userCode={currentUser?.user_code}
          isHeadStaff={!!currentUser?.is_head_staff}
          onNavigate={(k) => setActive(k as any)}
          inMemberArea={active in STAFF_TO_MEMBER_TAB}
          hideOnPhone={active === "dashboard"}
          facebookLink={active === "notify" || active === "memberNotify"}
          pageSearch={["reports", "memberships", "events", "notify", "inventory", "returns", "budget", "activitylogs", "archive", "scan", "memberAttendance", "memberEvents", "memberNotify", "staffaccounts"].includes(String(active))}
          hideSearch={active === "residents" || active === "households" || active === "myaccount" || active === "notify" || active === "memberNotify"}
          title={(() => {
            // Name of the page that is open, shown in the phone header (same wording as the side menu).
            const key = String(active);
            if (NAV.some((n) => n.key === key) || HEAD_STAFF_NAV.some((n) => n.key === key) || SETTINGS_NAV.some((n) => n.key === key)) return t(key);
            const member = MEMBER_NAV.find((n) => n.key === key);
            return member ? t(member.labelKey) : undefined;
          })()}
        />
        {/* The brand card shows for a few seconds on every page (again each time you open a page), then fades away and the page moves up. */}
        {active !== "dashboard" && <MobileBrandBanner key={String(active)} autoHideMs={1000} />}
        <OfflineBanner />

        <div id="staff-content-scroll" className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-6 smooth-scroll print:!h-auto print:!overflow-visible print:!p-0">
          {active === "dashboard" && (
            <DashboardView
              membershipsCount={membershipOptions.length}
              eventsCount={eventsCount}
              upcomingEvents={upcomingEventsList}
              pastEventsCount={pastEventsCount}
              setActive={setActive}
            />
          )}
         {active === "scan" && <ScanView events={allEvents} residents={allResidents} memberships={membershipOptions} loading={loadingEvents} residentsReady={residentsReady} residentsFromCache={residentsFromCache} />}
          {active === "residents" && <ResidentsView isHeadStaff={!!currentUser?.is_head_staff} />}
          {active === "households" && <HouseholdsView />}
          {active === "memberships" && <QRCodesView highlightText={highlightText} />}
          {active === "events" && <EventsView allEvents={allEvents} onDeleteEvent={handleDeleteEvent} highlightText={highlightText} memberships={membershipOptions} loading={loadingEvents} openRequest={openEventRequest} onOpenRequestHandled={() => setOpenEventRequest(null)} />}
          {active === "notify" && <NotificationsView memberships={membershipOptions} highlightText={highlightText} initialTab={notifyTabRequest} />}
          {active === "reports" && <ReportsView memberships={membershipOptions} events={allEvents} />}
          {active === "inventory" && <InventoryView />}
          {active === "returns" && <ReturnsView />}
          {active === "budget" && <BudgetView allEvents={allEvents} />}
          {active === "activitylogs" && <ActivityLogsView />}
          {active === "archive" && <ArchiveView/>}
          {active === "integrations" && <IntegrationsView />}
          {active === "feedbackrules" && <FeedbackRulesView isHeadStaff={!!currentUser?.is_head_staff} />}
          {active === "profiling" && <ProfilingSettingsView />}
          {active === "myaccount" && <MyAccountView />}
          {active === "staffaccounts" && <StaffAccountsView />}
          {active === "member-dashboard" && currentUser && (
            <MemberModules
              active="dashboard"
              onNavigate={(tab) => setActive(MEMBER_TO_STAFF_KEY[tab])}
              member={{
                id: String(currentUser.id),
                name: displayName,
                first_name: currentUser.first_name || "",
                last_name: currentUser.last_name || "",
                user_code: currentUser.user_code || "",
              }}
              allEvents={allEvents}
              allMemberships={membershipOptions}
              embedded
            />
          )}
         {active in STAFF_TO_MEMBER_TAB && currentUser && (
            <MemberModules
              active={STAFF_TO_MEMBER_TAB[active]}
              onNavigate={(tab) => setActive(MEMBER_TO_STAFF_KEY[tab])}
              member={{
                id: String(currentUser.id),
                name: displayName,
                first_name: currentUser.first_name || "",
                last_name: currentUser.last_name || "",
                user_code: currentUser.user_code || "",
              }}
              allEvents={allEvents}
              allMemberships={membershipOptions}
              embedded
            />
          )}
        </div>
      </main>

      <style>{`
        .smooth-scroll { scroll-behavior: smooth !important; -webkit-overflow-scrolling: touch; }
        .smooth-scroll::-webkit-scrollbar { width: 6px; height: 6px; }
        .smooth-scroll::-webkit-scrollbar-track { background: #f1f1f1; border-radius: 10px; }
        .smooth-scroll::-webkit-scrollbar-thumb { background: #ccc; border-radius: 10px; }
      `}</style>
    </div>
  );
}
