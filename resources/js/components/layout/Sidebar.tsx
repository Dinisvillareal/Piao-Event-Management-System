import {
  Bell,
  CalendarDays,
  ClipboardCheck,
  LayoutDashboard,
  LogOut,
  QrCode,
  Search,
  Settings,
  X as XIcon,
} from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { matchesSearch } from "../../lib/search";
import { useLanguage } from "../../i18n/LanguageContext";
import { SidebarProfileCard, SidebarLogoutButton, FOCUS_NAV_SEARCH_EVENT, OPEN_ACCOUNT_EVENT } from "./PhoneChrome";
import useMyPhoto from "../../hooks/useMyPhoto";

interface SidebarProps {
  active: string;
  setActive: (page: string) => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  userName?: string;
  userRole?: string;
  /** Optional per-nav-key count shown as a badge (e.g. { notify: 3 } for unread notifications). */
  badges?: Record<string, number>;
}

// Same navy/gold/teal system, fixed width, and behavior as the staff
// portal's own Sidebar (pages/staff/components/Sidebar.tsx) -- same 340px
// width, header block, nav styling, and logout confirm. No quick-jump
// search box here: this portal's nav list is short enough (6 items) that a
// search input isn't needed the way it is for staff's larger, grouped nav.

  export const MEMBER_NAV_ITEMS = [
    { key: "dashboard", label: "Overview", icon: LayoutDashboard },
    { key: "qr", label: "My QR Code", icon: QrCode },
    { key: "attendance", label: "Attendance", icon: ClipboardCheck },
    { key: "events", label: "Events", icon: CalendarDays },
    { key: "notify", label: "Notifications", icon: Bell },
    { key: "settings", label: "Settings", icon: Settings },
  ];

export default function Sidebar({ active, setActive, mobileOpen = false, onCloseMobile, userName, userRole, badges }: SidebarProps) {
  const { t } = useLanguage();
  const photo = useMyPhoto();
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [navQuery, setNavQuery] = useState("");
  const navSearchRef = useRef<HTMLInputElement>(null);
  // The search icon in the phone header opens this menu and asks for the search box to be focused.
  useEffect(() => {
    const focus = () => navSearchRef.current?.focus();
    window.addEventListener(FOCUS_NAV_SEARCH_EVENT, focus);
    return () => window.removeEventListener(FOCUS_NAV_SEARCH_EVENT, focus);
  }, []);
  const [loggingOut, setLoggingOut] = useState(false);

  // The profile menu in the top bar asks for sign-out through this event.
  useEffect(() => {
    const open = () => setShowLogoutConfirm(true);
    window.addEventListener("member:request-logout", open);
    return () => window.removeEventListener("member:request-logout", open);
  }, []);

  // const navItems = [
  //   { key: "dashboard", label: "Overview", icon: LayoutDashboard },
  //   { key: "qr", label: "My QR Code", icon: QrCode },
  //   { key: "attendance", label: "Attendance", icon: ClipboardCheck },
  //   { key: "events", label: "Events", icon: CalendarDays },
  //   { key: "notify", label: "Notifications", icon: Bell },
  //   { key: "settings", label: "Settings", icon: Settings },
  // ];

  const handleNavClick = (page: string) => {
    setActive(page);
    onCloseMobile?.();
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      const csrfToken = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content');

      await fetch('/logout', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          ...(csrfToken && { 'X-CSRF-TOKEN': csrfToken })
        }
      });
    } catch (err) {
      console.error('Logout error:', err);
    } finally {
      // Clear ALL storage (safe because user is logging out)
      localStorage.clear();
      sessionStorage.clear();

      // Redirect to login page
      window.location.href = '/';
    }
  };

  // Same active/inactive nav classes as the staff Sidebar, so a highlighted
  // nav item looks identical in both portals.
  const inactiveNav = "text-white/55 hover:bg-white/[0.06] hover:text-white border border-transparent active:scale-[0.97] active:bg-white/[0.12]";
  const activeNav = "bg-white/10 text-white font-semibold border border-white/40 active:scale-[0.97]";

  return (
    <>
      {mobileOpen && (
        <div className="fixed inset-0 bg-black/55 z-[96] xl:hidden" onClick={onCloseMobile} aria-hidden="true" />
      )}

      <aside
        className={`phone-aside w-[300px] sm:w-[320px] xl:w-[300px] 2xl:w-[340px] max-w-[88vw] max-sm:w-[89vw] max-sm:max-w-[89vw] flex-col transition-transform duration-300 ease-out overscroll-contain bg-[#0A0E1A] h-[100dvh] fixed xl:sticky top-0 z-[97] xl:z-40 flex overflow-hidden ${
          mobileOpen ? "translate-x-0" : "-translate-x-full xl:translate-x-0"
        }`}
      >
        <button onClick={onCloseMobile} className="xl:hidden max-sm:hidden absolute top-3 right-3 z-10 inline-flex h-10 w-10 items-center justify-center rounded-full text-white/50 hover:bg-white/10 hover:text-white">
          <XIcon size={20} />
        </button>

        {/* Phones: your profile card heads the drawer (Facebook style); tapping it opens the account screen. */}
        <div className="shrink-0 px-3 pb-1 pt-4 sm:hidden">
          <SidebarProfileCard
            name={userName ?? ""}
            role={t("memberRole")}
            photo={photo}
            onOpen={() => { onCloseMobile?.(); window.dispatchEvent(new Event(OPEN_ACCOUNT_EVENT)); }}
          />
        </div>

        {/* Sidebar Header -- same block as the staff Sidebar's own. */}
        <div className="max-sm:hidden border-b border-white/10 px-4 h-[73px] box-border shrink-0 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 border border-white/15 shrink-0 overflow-hidden">
            <img
              src="/logo-removebg-preview.png"
              alt={t("dashLogoAlt")}
              className="w-full h-full object-contain"
            />
          </div>
          <div>
            <h1 className="font-display text-2xl font-extrabold text-white whitespace-nowrap leading-tight">
              Piao<span>Connect</span>
            </h1>
          </div>
        </div>

        {/* Phones: quick-jump search over the menu pages (the header search icon focuses it). */}
        <div className="px-3 pt-3 shrink-0 sm:hidden">
          <div className="relative">
            <Search className="nav-search-icon pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-white/35" />
            <input
              ref={navSearchRef}
              type="text"
              value={navQuery}
              onChange={(e) => setNavQuery(e.target.value)}
              placeholder={t("search")}
              className="w-full rounded-xl border border-white/10 bg-white/[0.05] py-2.5 pl-10 pr-[4.5rem] text-[13.5px] text-white placeholder-white/35 transition focus:outline-none focus:border-white/30"
            />
            {navQuery && (
              <button
                type="button"
                onClick={() => setNavQuery("")}
                aria-label={t("clearSearchAria")}
                title={t("clearLabel")}
                className="file-btn absolute right-2 top-1/2 -translate-y-1/2 flex items-center justify-center rounded-full px-3 py-1 text-xs font-semibold"
              >
                {t("clearLabel")}
              </button>
            )}
          </div>
        </div>

        {/* Navigation Menu */}
        <div className="phone-nav flex-1 px-3 py-5 overflow-y-auto smooth-scroll nav-fill max-sm:flex max-sm:flex-col">
          <p className="nav-heading mb-3 px-3 text-[11px] font-bold uppercase tracking-[0.12em] text-white/35">
            {t("memberConsole")}
          </p>
          <div className="space-y-1.5">
            {MEMBER_NAV_ITEMS.filter((item) => !navQuery.trim() || matchesSearch(navQuery, t(item.key), item.label)).map((item) => {
              const isActive = active === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => handleNavClick(item.key)}
                  className={`flex items-center w-full rounded-xl px-4 py-3 gap-3 text-[13.5px] transition-all duration-200 group ${isActive ? activeNav : inactiveNav}`}
                >
                  <item.icon className="h-5 w-5 shrink-0" />
                  <span className="truncate flex-1 min-w-0 text-left">{t(item.key)}</span>
                  {(badges?.[item.key] ?? 0) > 0 && (
                    <span
                      className="ml-auto inline-flex h-6 min-w-[1.5rem] shrink-0 items-center justify-center rounded-full bg-red-500 px-2 text-xs font-bold text-white shadow-sm"
                      aria-label={`${badges![item.key]} unread`}
                    >
                      {badges![item.key] > 99 ? "99+" : badges![item.key]}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Phones: at the very end of the menu, like Facebook's Log Out. It scrolls with the menu, it is not pinned. */}
          <SidebarLogoutButton atBottom onClick={() => setShowLogoutConfirm(true)} />
        </div>
      </aside>

      {/* Same dark "are you sure" confirm used by the staff Sidebar's own
          logout -- ending the session gets a deliberate, prominent step
          instead of the light peripheral-alert treatment. */}
      {showLogoutConfirm && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-[10100] px-4">
          <div className="w-full max-w-md rounded-[30px] border border-white/10 bg-[#0A0E1A] p-6 text-center shadow-2xl">
            <div className="mb-4 flex justify-center text-[#A3C0BC]"><LogOut size={40} /></div>
            <h3 className="font-display text-xl font-bold text-white mb-3">{t("confirmLogoutTitle")}</h3>
            <p className="text-[15px] text-white/55 mb-5">{t("confirmLogoutMessage")}</p>
            <div className="flex justify-center gap-4">
              <button onClick={() => setShowLogoutConfirm(false)} disabled={loggingOut} className="px-5 py-2.5 rounded-full border border-white/15 text-white/70 hover:bg-white/5 transition disabled:opacity-60">{t("cancel")}</button>
              <button onClick={handleLogout} disabled={loggingOut} className="px-5 py-2.5 rounded-full btn-live-navy ev-flat-blue border border-[#3B5B8F] bg-[#3B5B8F] !text-white font-bold transition disabled:opacity-60">{t("yesLogoutButton")}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
