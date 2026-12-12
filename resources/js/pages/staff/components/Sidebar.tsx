import { useStaffAlertsUnread, useSecurityUnread } from "../../../lib/staffAlertsStore";
import { matchesSearch } from "../../../lib/search";
import React, { useState, useEffect, useMemo, useRef } from "react";
import { SidebarProfileCard, SidebarLogoutButton, FOCUS_NAV_SEARCH_EVENT, OPEN_ACCOUNT_EVENT } from "../../../components/layout/PhoneChrome";
import useMyPhoto from "../../../hooks/useMyPhoto";
import {
  LayoutDashboard,
  ScanLine,
  Users,
  Home,
  Award,
  CalendarDays,
  Bell,
  Settings,
  LogOut,
  FileText,
  Archive,
  ChevronDown,
  ChevronUp,
  BarChart3,
  Package,
  Wallet,
  Link2,
  Tags,
  X as XIcon,
  IdCard,
  CalendarCheck,
  Boxes,
  Undo2,
  Search,
  SearchX,
  UserCog,
  ShieldCheck,
  MessageSquareText,
} from "lucide-react";
import { useLanguage } from "../../../i18n/LanguageContext";
import { staffPathFor } from "../../../lib/staffRoutes";
import { MEMBER_NAV_ITEMS } from "../../../components/layout/Sidebar";
import api from "../../../lib/api";

// --- NAVIGATION CONFIG ---
export const NAV = [
  { key: "dashboard", path: staffPathFor("dashboard"), label: "Overview", icon: LayoutDashboard },
  { key: "scan", path: staffPathFor("scan"), label: "QR Scanner", icon: ScanLine },
  { key: "residents", path: staffPathFor("residents"), label: "Residents", icon: Users },
  { key: "households", path: staffPathFor("households"), label: "Households", icon: Home },
  { key: "memberships", path: staffPathFor("memberships"), label: "Memberships", icon: Award },
  { key: "events", path: staffPathFor("events"), label: "Events & Attendance", icon: CalendarDays },
  { key: "notify", path: staffPathFor("notify"), label: "Notifications", icon: Bell },
  { key: "reports", path: staffPathFor("reports"), label: "Reports & Analytics", icon: BarChart3 },
  { key: "inventory", path: staffPathFor("inventory"), label: "Inventory", icon: Package },
  { key: "budget", path: staffPathFor("budget"), label: "Budget & Expenses", icon: Wallet },
  { key: "returns", path: staffPathFor("returns"), label: "Returns", icon: Undo2 },
];

export const HEAD_STAFF_NAV = [
  { key: "staffaccounts", path: staffPathFor("staffaccounts"), label: "Staff Accounts", icon: ShieldCheck },
  { key: "feedbackrules", path: staffPathFor("feedbackrules"), label: "Time Rules", icon: MessageSquareText },
];

export const SETTINGS_NAV = [
  // Account
  { key: "myaccount", section: "account", path: staffPathFor("myaccount"), label: "My Account", icon: UserCog },
  // Head Staff only (hidden for everyone else in the Sidebar below).
  //{ key: "staffaccounts", section: "account", path: staffPathFor("staffaccounts"), label: "Staff Accounts", icon: ShieldCheck },
  // Records & audit
  { key: "activitylogs", section: "records", path: staffPathFor("activitylogs"), label: "Activity Logs", icon: FileText },
  { key: "archive", section: "records", path: staffPathFor("archive"), label: "Trash / Archive", icon: Archive },
  // Configuration
  { key: "profiling", section: "config", path: staffPathFor("profiling"), label: "Age & Status Categories", icon: Tags },
  { key: "integrations", section: "config", path: staffPathFor("integrations"), label: "Integrations", icon: Link2 },
  { key: "feedbackrules", section: "config", path: staffPathFor("feedbackrules"), label: "Time Rules", icon: MessageSquareText },
];

const STAFF_MEMBER_KEY_MAP: Record<string, string> = {
  dashboard: "memberDashboard",
  qr: "memberQr",
  attendance: "memberAttendance",
  events: "memberEvents",
  notify: "memberNotify",
};

export const MEMBER_NAV = MEMBER_NAV_ITEMS
  .filter((item) => item.key in STAFF_MEMBER_KEY_MAP)
  .map((item) => {
    const staffKey = STAFF_MEMBER_KEY_MAP[item.key];
    return {
      key: staffKey,
      labelKey: item.key,
      path: staffPathFor(staffKey),
      label: item.label,
      icon: item.icon,
    };
  });

// Settings is split into labelled sections so related pages sit together.
export const SETTINGS_SECTIONS = [
  { id: "account", labelKey: "secSectionAccount" },
  { id: "records", labelKey: "secSectionRecords" },
  { id: "config", labelKey: "secSectionConfig" },
];

// --- MODULE GROUPING ---
// The nav used to be one long flat list. It's now organized the same way
// Settings already was: a handful of collapsible modules, each bundling
// related pages together. Dashboard and Reports & Analytics stay as
// standalone top-level links (each is its own single destination, not a
// category), same as Settings' own trigger button below.
const NAV_BY_KEY: Record<string, typeof NAV[number]> = Object.fromEntries(NAV.map((item) => [item.key, item]));

// Each group icon is deliberately different from every icon used by its
// own children below -- reusing a child's icon (e.g. the Events & Check-in
// group and the Events item both showing a calendar) reads as a visual
// duplicate.
const NAV_GROUP_DEFS: { key: string; labelKey: string; icon: any; itemKeys: string[] }[] = [
  { key: "membershipGroup", labelKey: "navGroupMembership", icon: IdCard, itemKeys: ["residents", "households", "memberships"] },
  { key: "eventsGroup", labelKey: "navGroupEvents", icon: CalendarCheck, itemKeys: ["events", "scan", "notify"] },
  { key: "resourcesGroup", labelKey: "navGroupResources", icon: Boxes, itemKeys: ["inventory", "budget", "returns"] },
];

export const NAV_GROUPS = NAV_GROUP_DEFS.map((g) => ({
  ...g,
  items: g.itemKeys.map((k) => NAV_BY_KEY[k]).filter(Boolean),
}));

const STANDALONE_NAV_KEYS = ["dashboard", "reports"];
export const STANDALONE_NAV = STANDALONE_NAV_KEYS.map((k) => NAV_BY_KEY[k]).filter(Boolean);

interface SidebarProps {
  active: string;
  setActive: (key: string, path?: string) => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  /** Signed-in staff member, shown in the account card above "Sign out". */
  userName?: string;
  userRole?: string;
  /** Only the Head Staff sees the Staff Accounts page. */
  isHeadStaff?: boolean;
}

export default function Sidebar({ active, setActive, mobileOpen = false, onCloseMobile, userName, userRole, isHeadStaff = false }: SidebarProps) {
  const { t } = useLanguage();
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [navQuery, setNavQuery] = useState("");
  const photo = useMyPhoto();
  const navSearchRef = useRef<HTMLInputElement>(null);
  // The search button in the phone header opens this drawer and asks for the search box to be focused.
  useEffect(() => {
    const focus = () => navSearchRef.current?.focus();
    window.addEventListener(FOCUS_NAV_SEARCH_EVENT, focus);
    return () => window.removeEventListener(FOCUS_NAV_SEARCH_EVENT, focus);
  }, []);
  // Count of households with no head of household -- red badge on
  // Households (and its group) so staff notice a head must be added.
  const [householdAlerts, setHouseholdAlerts] = useState(0);
  // Unread feedback alerts (shared with the top-bar bell).
  const feedbackUnread = useStaffAlertsUnread();
  // Unread security alerts -- badge on My Account.
  const securityUnread = useSecurityUnread();
  //const settingsNav = useMemo(() => SETTINGS_NAV.filter((i) => (i.key !== "staffaccounts" && i.key !== "feedbackrules") || isHeadStaff), [isHeadStaff]);
  const headStaffNav = useMemo(() => (isHeadStaff ? HEAD_STAFF_NAV : []), [isHeadStaff]);
  // Time Rules shows once: in the Head Staff block for the Head Staff, in Configuration for the other staff.
  const settingsNav = useMemo(() => SETTINGS_NAV.filter((i) => !(i.key === "feedbackrules" && isHeadStaff)), [isHeadStaff]);
  // Phones: Staff Accounts and Time Rules live inside Settings for the Head Staff. On bigger screens the separate Head Staff block is kept,
  // so those two entries are marked hideOnDesktop (sm:hidden) and nothing changes there.
  const phoneSettingsNav = useMemo(() => {
    const base: any[] = SETTINGS_NAV.map((i) => ({ ...i, hideOnDesktop: i.key === "feedbackrules" && isHeadStaff }));
    if (isHeadStaff) {
      const at = base.findIndex((i) => i.key === "myaccount");
      base.splice(at + 1, 0, { key: "staffaccounts", section: "account", path: staffPathFor("staffaccounts"), label: "Staff Accounts", icon: ShieldCheck, hideOnDesktop: true });
    }
    return base;
  }, [isHeadStaff]);
  useEffect(() => {
    let cancelled = false;
    api.get("/households/alerts")
      .then((r) => { if (!cancelled) setHouseholdAlerts(Array.isArray(r.data) ? r.data.length : 0); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [active]);
  useEffect(() => {
    const onChange = (e: Event) => setHouseholdAlerts(Number((e as CustomEvent).detail) || 0);
    window.addEventListener("household-alerts", onChange);
    return () => window.removeEventListener("household-alerts", onChange);
  }, []);
  const accountName = (userName ?? "").trim();
  const accountInitials = accountName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "S";

  // Every real destination in the sidebar, flattened once, so the search
  // box below can filter across standalone links, every module's items,
  // and Settings' submenu all at the same time -- a real quick-jump, not
  // a decorative input that does nothing.
  
  const allNavItems = useMemo(
    () => [
      ...headStaffNav,
      ...STANDALONE_NAV,
      ...NAV_GROUPS.flatMap((g) => g.items),
      ...settingsNav,
      ...MEMBER_NAV.map((m) => ({ ...m, searchLabelKey: m.labelKey })),
    ],
    [headStaffNav, settingsNav]
  );
  const trimmedQuery = navQuery.trim().toLowerCase();
  const searchResults = trimmedQuery
    ? allNavItems.filter((item: any) => matchesSearch(navQuery, t(item.searchLabelKey ?? item.key), item.label))
    : [];

  // Which module the currently active page lives under -- "settings" is
  // its own pseudo-group key here, matching the group SETTINGS_NAV renders
  // into below.
  const findGroupKeyForActive = (activeKey: string): string | null => {
    const group = NAV_GROUPS.find((g) => g.items.some((i) => i.key === activeKey));
    if (group) return group.key;
    if (SETTINGS_NAV.some((i) => i.key === activeKey)) return "settings";
    // On phones the Head Staff pages sit inside Settings, so Settings opens for them too.
    if (isHeadStaff && HEAD_STAFF_NAV.some((i) => i.key === activeKey) && typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches) return "settings";
    return null;
  };

  const isHeadStaffRoute = (key: string) => HEAD_STAFF_NAV.some((i) => i.key === key);
  const isMemberRoute = (key: string) => MEMBER_NAV.some((i) => i.key === key);
  const isStaffRoute = (key: string) =>
    STANDALONE_NAV.some((i) => i.key === key) ||
    NAV_GROUPS.some((g) => g.items.some((i) => i.key === key)) ||
    SETTINGS_NAV.some((i) => i.key === key);

  // Head Staff + Member: Head Staff Console open, Staff & Member Consoles closed.
  // Staff + Member: Staff Console open, Member Console closed.
  const [headStaffOpen, setHeadStaffOpen] = useState<boolean>(() => isHeadStaff);
  const [staffOpen, setStaffOpen] = useState<boolean>(() => !isHeadStaff);
  const [memberOpen, setMemberOpen] = useState<boolean>(() => isMemberRoute(active));

  const initializedRoleRef = useRef(false);
  useEffect(() => {
    if (isHeadStaff && !initializedRoleRef.current) {
      initializedRoleRef.current = true;
      setHeadStaffOpen(true);
      setStaffOpen(false);
      setMemberOpen(isMemberRoute(active));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHeadStaff]);

  const toggleConsole = (target: "headStaff" | "staff" | "member") => {
    const nextOpen =
      target === "headStaff" ? !headStaffOpen :
      target === "staff" ? !staffOpen :
      !memberOpen;

    setHeadStaffOpen(target === "headStaff" && nextOpen);
    setStaffOpen(target === "staff" && nextOpen);
    setMemberOpen(target === "member" && nextOpen);
  };

  const prevActiveRef = useRef(active);
  useEffect(() => {
    if (prevActiveRef.current === active) return;
    prevActiveRef.current = active;
    if (isHeadStaff && isHeadStaffRoute(active)) {
      setHeadStaffOpen(true);
      setStaffOpen(false);
      setMemberOpen(false);
    } else if (isMemberRoute(active)) {
      setHeadStaffOpen(false);
      setStaffOpen(false);
      setMemberOpen(true);
    } else if (isStaffRoute(active)) {
      setHeadStaffOpen(false);
      setStaffOpen(true);
      setMemberOpen(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, isHeadStaff]);

  // Collapsible modules, same interaction as the pre-existing Settings
  // submenu -- closed by default, but whichever module the current page
  // belongs to starts open so navigating here directly doesn't hide it.
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    const activeGroup = findGroupKeyForActive(active);
    if (activeGroup) initial[activeGroup] = true;
    return initial;
  });

  useEffect(() => {
    const activeGroup = findGroupKeyForActive(active);
    if (activeGroup) {
      setOpenGroups((prev) => (prev[activeGroup] ? prev : { ...prev, [activeGroup]: true }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const toggleGroup = (key: string) => setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));

  // Bolds + golds the matched substring inside a nav label while typing in
  // the search box (e.g. "das" in "Dashboard"), rather than just filtering
  // the list with no visual cue about what matched.
  const highlightMatch = (label: string, query: string) => {
    if (!query) return label;
    const idx = label.toLowerCase().indexOf(query.toLowerCase());
    if (idx === -1) return label;
    return (
      <>
        {label.slice(0, idx)}
        <span className="font-bold text-gold-400">{label.slice(idx, idx + query.length)}</span>
        {label.slice(idx + query.length)}
      </>
    );
  };

  const handleNavClick = (key: string, path?: string) => {
    setActive(key, path);
    setNavQuery("");
    onCloseMobile?.();
  };

  // The profile menu in the top bar asks for the same confirm dialog.
  useEffect(() => {
    const open = () => setShowLogoutConfirm(true);
    window.addEventListener("staff:request-logout", open);
    return () => window.removeEventListener("staff:request-logout", open);
  }, []);

  const doLogout = async () => {
    setLoggingOut(true);
    console.log('Logging out...');
    try {
      const token = document.cookie
        .split('; ')
        .find(row => row.startsWith('XSRF-TOKEN='))
        ?.split('=')[1];

      const decodedToken = token ? decodeURIComponent(token) : '';

      await fetch('/logout', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          'X-XSRF-TOKEN': decodedToken
        }
      });

      localStorage.clear();
      sessionStorage.clear();
      window.location.href = '/';

    } catch (err) {
      console.error('Logout error:', err);
      localStorage.clear();
      sessionStorage.clear();
      window.location.href = '/';
    }
  };

  const inactiveNav = "text-white/55 hover:bg-white/[0.06] hover:text-white border border-transparent active:scale-[0.97] active:bg-white/[0.12]";
  const activeNav = "bg-white/10 text-white font-semibold border border-white/40 active:scale-[0.97]";

  return (
    <>
      {mobileOpen && (
        <div className="print:hidden fixed inset-0 bg-black/55 z-[96] xl:hidden" onClick={onCloseMobile} aria-hidden="true" />
      )}

      <aside
        className={`phone-aside print:hidden w-[300px] sm:w-[320px] xl:w-[300px] 2xl:w-[340px] max-w-[88vw] max-sm:w-[89vw] max-sm:max-w-[89vw] flex-col transition-transform duration-300 ease-out overscroll-contain bg-[#0A0E1A] h-[100dvh] fixed xl:sticky top-0 z-[97] xl:z-40 flex overflow-hidden ${
          mobileOpen ? "translate-x-0" : "-translate-x-full xl:translate-x-0"
        }`}
      >
        <button
          onClick={onCloseMobile}
          className="xl:hidden max-sm:hidden absolute top-3 right-3 z-10 inline-flex h-10 w-10 items-center justify-center rounded-full text-white/50 hover:bg-white/10 hover:text-white"
        >
          <XIcon size={20} />
        </button>
        {/* Phones: your profile card heads the drawer (Facebook style); tapping it opens the account screen. */}
        <div className="shrink-0 px-3 pb-1 pt-4 sm:hidden">
          <SidebarProfileCard
            name={accountName || "—"}
            role={userRole}
            photo={photo}
            onOpen={() => { onCloseMobile?.(); window.dispatchEvent(new Event(OPEN_ACCOUNT_EVENT)); }}
          />
        </div>
        <div className="max-sm:hidden border-b border-white/10 px-4 h-[73px] box-border shrink-0 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 border border-white/15 font-black shrink-0 overflow-hidden">
            <img
              src="/logo-removebg-preview.png"
              alt={t("dashLogoAlt")}
              className="w-full h-full object-contain"
            />
          </div>
          <div>
            <h1 className="font-display text-lg font-extrabold text-white whitespace-nowrap leading-tight">Piao<span className="text-white/40">Connect</span></h1>
          </div>
        </div>

        {/* Quick-jump search -- filters every real nav destination
            (standalone links, module items, and Settings' submenu) as you
            type, rather than sitting there decoratively. */}
        <div className="px-3 pt-4 shrink-0">
          <div className="relative">
            <Search className="nav-search-icon pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/35 max-sm:h-5 max-sm:w-5" />
            <input
              ref={navSearchRef}
              type="text"
              value={navQuery}
              onChange={(e) => setNavQuery(e.target.value)}
              placeholder={t("search")}
              className="w-full rounded-xl border border-white/10 bg-white/[0.05] py-2.5 pl-10 pr-[4.5rem] text-[13.5px] text-white placeholder-white/35 transition focus:outline-none focus:border-[#4FBEB0] focus:ring-2 focus:ring-[#4FBEB0]/20"
            />
            {navQuery && (
              <button
                type="button"
                onClick={() => setNavQuery("")}
                aria-label={t("clearSearchAria")}
                title={t("clearLabel")}
                className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center justify-center rounded-full border border-white/10 bg-[#0A0E1A] px-3 py-1 text-xs font-bold text-white shadow-sm transition hover:bg-[#161C2E]"
              >
                {t("clearLabel")}
              </button>
            )}
          </div>
        </div>

        <div className="phone-nav flex-1 px-3 py-5 overflow-y-auto smooth-scroll">
          {trimmedQuery ? (
            <>
              <p className="nav-heading mb-3 px-3 text-[11px] font-bold uppercase tracking-[0.12em] text-white/35">
                {searchResults.length > 0 ? t("dashSearchResults") : t("dashNoMatches")}
              </p>
              {searchResults.length > 0 ? (
                <div className="space-y-1.5">
                  {searchResults.map((item) => (
                    <button
                      key={item.key}
                      onClick={() => handleNavClick(item.key, item.path)}
                      className={`flex items-center w-full rounded-xl px-4 py-3 gap-3 text-[13.5px] transition-all duration-200 group border ${
                        active === item.key
                          ? "bg-white/10 text-white font-semibold border-white/40"
                          : "text-white/55 hover:bg-white/[0.06] hover:text-white border-white/10"
                      }`}
                    >
                      <item.icon className="h-5 w-5 shrink-0" />
                      <span className="truncate flex-1 min-w-0 text-left">{highlightMatch(t((item as any).searchLabelKey ?? item.key), trimmedQuery)}</span>
                      {item.key === "notify" && feedbackUnread > 0 && (
                        <span className="ml-auto inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold leading-none text-white" aria-label={`${feedbackUnread} unread`}>{feedbackUnread > 99 ? "99+" : feedbackUnread}</span>
                      )}
                      {item.key === "myaccount" && securityUnread > 0 && (
                        <span className="ml-auto inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold leading-none text-white" aria-label={`${securityUnread} unread`}>{securityUnread > 99 ? "99+" : securityUnread}</span>
                      )}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-white/35">
                  <SearchX className="h-6 w-6" />
                  <p className="text-[13px]">{t("dashNothingMatches").replace("{query}", navQuery)}</p>
                </div>
              )}
            </>
          ) : (
            <>

            {isHeadStaff && (
                <div className="mb-5 border-b border-white/10 pb-4 max-sm:hidden">
                  <button
                    type="button"
                    onClick={() => toggleConsole("headStaff")}
                    aria-expanded={headStaffOpen}
                    className="mb-2 flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[11px] font-bold uppercase tracking-[0.12em] text-white/45 transition hover:bg-white/[0.06] hover:text-white"
                  >
                    <span>{t("headStaffConsole")}</span>
                    {headStaffOpen ? <ChevronUp size={15} className="text-white/40" /> : <ChevronDown size={15} className="text-white/40" />}
                  </button>
                  {headStaffOpen && (
                    <div className="space-y-1.5">
                      {HEAD_STAFF_NAV.map((item) => (
                        <button
                          key={item.key}
                          onClick={() => handleNavClick(item.key, item.path)}
                          className={`flex items-center w-full rounded-xl px-4 py-3 gap-3 text-[13.5px] transition-all duration-200 group ${
                            active === item.key ? activeNav : inactiveNav
                          }`}
                        >
                          <item.icon className="h-5 w-5 shrink-0" />
                          <span className="truncate flex-1 min-w-0 text-left">{t(item.key)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => toggleConsole("staff")}
                aria-expanded={staffOpen}
                className="mb-2 flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[11px] font-bold uppercase tracking-[0.12em] text-white/45 transition hover:bg-white/[0.06] hover:text-white"
              >
                <span>
                  <span className="max-sm:hidden">{t("staffConsole")}</span>
                  <span className="sm:hidden">{isHeadStaff ? t("headStaffConsole") : t("staffConsole")}</span>
                </span>
                {staffOpen ? <ChevronUp size={15} className="text-white/40" /> : <ChevronDown size={15} className="text-white/40" />}
              </button>
              {staffOpen && (
              <div className="space-y-1.5">
                {/* STANDALONE LINKS -- Dashboard and Reports each go straight
                    to one page, so they stay flat instead of being wrapped in
                    a one-item module. */}
                {STANDALONE_NAV.map((item) => (
                  <button key={item.key} onClick={() => handleNavClick(item.key, item.path)} className={`flex items-center w-full rounded-xl px-4 py-3 gap-3 text-[13.5px] transition-all duration-200 group ${active === item.key ? activeNav : inactiveNav}`}>
                    <item.icon className="h-5 w-5 shrink-0" />
                    <span className="truncate flex-1 min-w-0 text-left">{t(item.key)}</span>
                  </button>
                ))}

                {/* MODULES -- same collapsible pattern as Settings below, just
                    generalized to every related group of pages. */}
                {NAV_GROUPS.map((group) => (
                  <div key={group.key} className="space-y-1">
                    <button
                      onClick={() => toggleGroup(group.key)}
                      className={`flex items-center w-full rounded-xl px-4 py-3 gap-3 text-[13.5px] transition-all duration-200 group ${inactiveNav}`}
                    >
                      <group.icon className="h-5 w-5 shrink-0" />
                      <span className="truncate flex-1 min-w-0 text-left">{t(group.labelKey)}</span>
                      {group.key === "membershipGroup" && householdAlerts > 0 && !openGroups[group.key] && (
                        <span className="inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold leading-none text-white" title={t("hhAlertBannerTitle").replace("{count}", String(householdAlerts))}>{householdAlerts > 99 ? "99+" : householdAlerts}</span>
                      )}
                      {group.key === "eventsGroup" && feedbackUnread > 0 && !openGroups[group.key] && (
                        <span className="inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold leading-none text-white" aria-label={`${feedbackUnread} unread`}>{feedbackUnread > 99 ? "99+" : feedbackUnread}</span>
                      )}
                      {openGroups[group.key] ? <ChevronUp size={16} className="text-white/35" /> : <ChevronDown size={16} className="text-white/35" />}
                    </button>

                    {openGroups[group.key] && (
                      <div className="pl-6 space-y-1 mt-1">
                        {group.items.map((item) => (
                          <button
                            key={item.key}
                            onClick={() => handleNavClick(item.key, item.path)}
                            className={`flex items-center w-full rounded-xl px-4 py-3 gap-3 text-[13.5px] transition-all duration-200 group ${active === item.key ? activeNav : inactiveNav}`}
                          >
                            <item.icon className="h-5 w-5 shrink-0" />
                            <span className="truncate flex-1 min-w-0 text-left">{t(item.key)}</span>
                            {item.key === "notify" && feedbackUnread > 0 && (
                              <span className="ml-auto inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold leading-none text-white" aria-label={`${feedbackUnread} unread`}>{feedbackUnread > 99 ? "99+" : feedbackUnread}</span>
                            )}
                            {item.key === "households" && householdAlerts > 0 && (
                              <span className="ml-auto inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold leading-none text-white" title={t("hhAlertBannerTitle").replace("{count}", String(householdAlerts))}>{householdAlerts > 99 ? "99+" : householdAlerts}</span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}

                {/* SETTINGS WITH SUBMENU */}
                <div className="space-y-1">
                  <button
                    onClick={() => toggleGroup("settings")}
                    className={`flex items-center w-full rounded-xl px-4 py-3 gap-3 text-[13.5px] transition-all duration-200 group ${inactiveNav}`}
                  >
                    <Settings className="h-5 w-5 shrink-0" />
                    <span className="truncate flex-1 min-w-0 text-left">{t("settings")}</span>
                    {securityUnread > 0 && !openGroups["settings"] && (
                      <span className="inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold leading-none text-white" aria-label={`${securityUnread} unread`}>{securityUnread > 99 ? "99+" : securityUnread}</span>
                    )}
                    {openGroups["settings"] ? <ChevronUp size={16} className="text-white/35" /> : <ChevronDown size={16} className="text-white/35" />}
                  </button>

                  {/* SUB NAVIGATION */}
                  {openGroups["settings"] && (
                    <div className="pl-6 space-y-1 mt-1">
                      {SETTINGS_SECTIONS.filter((sec) => phoneSettingsNav.some((i) => i.section === sec.id)).map((sec, idx) => (
                        <div key={sec.id} className={idx === 0 ? "" : "mt-3"}>
                          <p className="nav-heading px-4 pb-1.5 pt-1 text-[11px] font-bold uppercase tracking-[0.14em] text-white/35">{t(sec.labelKey)}</p>
                          <div className="space-y-1">
                          {phoneSettingsNav.filter((i) => i.section === sec.id).map((item) => (
                            <button
                              key={item.key}
                              onClick={() => handleNavClick(item.key, item.path)}
                              className={`flex items-center w-full rounded-xl px-4 py-3 gap-3 text-[13.5px] transition-all duration-200 group ${item.hideOnDesktop ? "sm:hidden " : ""}${active === item.key ? activeNav : inactiveNav}`}
                            >
                              <item.icon className="h-5 w-5 shrink-0" />
                              <span className="truncate flex-1 min-w-0 text-left">{t(item.key)}</span>
                              {item.key === "myaccount" && securityUnread > 0 && (
                                <span className="ml-auto inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold leading-none text-white" aria-label={`${securityUnread} unread`}>{securityUnread > 99 ? "99+" : securityUnread}</span>
                              )}
                            </button>
                          ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              )}
            </>
          )}
          
          {!trimmedQuery && (
          <div className="mt-5 border-t border-white/10 pt-4">
                <button
                  type="button"
                  onClick={() => toggleConsole("member")}
                  aria-expanded={memberOpen}
                  className="mb-2 flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[11px] font-bold uppercase tracking-[0.12em] text-white/45 transition hover:bg-white/[0.06] hover:text-white max-sm:px-4 max-sm:py-2.5 max-sm:text-sm max-sm:normal-case max-sm:tracking-normal max-sm:font-semibold max-sm:text-white"
                >
                  <span>{t("memberConsole")}</span>
                  {memberOpen ? <ChevronUp size={15} className="text-white/40 max-sm:h-5 max-sm:w-5" /> : <ChevronDown size={15} className="text-white/40 max-sm:h-5 max-sm:w-5" />}
                </button>
                {memberOpen && (
                  <div className="space-y-1.5">
                    {MEMBER_NAV.map((item) => (
                      <button
                        key={item.key}
                        onClick={() => handleNavClick(item.key, item.path)}
                        className={`flex items-center w-full rounded-xl px-4 py-3 gap-3 text-[13.5px] transition-all duration-200 group ${
                          active === item.key ? activeNav : inactiveNav
                        }`}
                      >
                        <item.icon className="h-5 w-5 shrink-0" />
                        <span className="truncate flex-1 min-w-0 text-left">{t(item.labelKey)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
          )}
              
          {/* Phones: at the very end of the menu, like Facebook's Log Out. It scrolls with the menu, it is not pinned. */}
          <SidebarLogoutButton onClick={() => { setShowLogoutConfirm(true); }} />
        </div>
      </aside>

      {/* Templated confirm modal, same pattern used for every delete action
          in the app -- logout is destructive to the current session so it
          gets the same "are you sure" treatment instead of firing instantly. */}
      {showLogoutConfirm && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-[90] px-4">
          <div className="w-full max-w-md rounded-[30px] border border-white/10 bg-[#0A0E1A] p-6 text-center shadow-2xl">
            <div className="mb-4 flex justify-center text-[#4FBEB0]"><LogOut size={40} /></div>
            <h3 className="font-display text-xl font-bold text-white mb-3">{t("confirmLogoutTitle")}</h3>
            <p className="text-[15px] text-white/55 mb-5">{t("confirmLogoutMessage")}</p>
            <div className="flex justify-center gap-4">
              <button onClick={() => setShowLogoutConfirm(false)} disabled={loggingOut} className="px-5 py-2.5 rounded-full border border-white/15 text-white/70 hover:bg-white/5 transition disabled:opacity-60">{t("cancel")}</button>
              <button onClick={doLogout} disabled={loggingOut} className="px-5 py-2.5 rounded-full btn-live-navy border border-[#1E3A5F] !text-white font-bold hover:opacity-90 transition disabled:opacity-60">{t("yesLogoutButton")}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
