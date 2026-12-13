import { useEffect, useRef, useState } from "react";
import { OPEN_ACCOUNT_EVENT, OPEN_SIDEBAR_EVENT, FOCUS_NAV_SEARCH_EVENT, OPEN_PAGE_SEARCH_EVENT, HEADER_BACK_EVENT } from "../../../components/layout/PhoneChrome";
import { SquareMenu, Menu, ArrowLeft, Settings, LogOut, ChevronDown, Crown, Bell, Search } from "lucide-react";
import AnchoredMenu from "../../../components/ui/AnchoredMenu";
import MobileAccountScreen from "../../../components/ui/MobileAccountScreen";
import HeaderPreferences from "../../../components/ui/HeaderPreferences";
import UserAvatar from "../../../components/ui/UserAvatar";
import useMyPhoto from "../../../hooks/useMyPhoto";
import NotificationBell from "./NotificationBell";
import FacebookLinkButton from "../../../components/ui/FacebookLinkButton";
import { useLanguage } from "../../../i18n/LanguageContext";
import { useSecurityUnread, useStaffAlertsUnread } from "../../../lib/staffAlertsStore";

interface TopHeaderProps {
  memberName: string;
  role: string;
  onMenuClick?: () => void;
  userId?: string | number;
  userCode?: string;
  isHeadStaff?: boolean;
  onNavigate?: (key: string) => void;
  /** True while a Member Area page is open: the header then says Member instead of Staff. */
  inMemberArea?: boolean;
  /** Name of the open page. On phones it replaces the small STAFF / MEMBER label. */
  title?: string;
  /** Phones: the Overview page brings its own Facebook-style header, so this bar is hidden there. */
  hideOnPhone?: boolean;
  /** True on a page that searches its own content: the phone search icon then opens that page's search instead of the menu. */
  pageSearch?: boolean;
  /** Phones: this page has its own search box, so the header shows no search icon. */
  hideSearch?: boolean;
  /** Phones: show the Facebook button (Notifications page). */
  facebookLink?: boolean;
}

export default function TopHeader({ memberName, role, onMenuClick, userId, userCode, isHeadStaff, onNavigate, inMemberArea = false, title, hideOnPhone = false, pageSearch = false, hideSearch = false, facebookLink = false }: TopHeaderProps) {
  const { t } = useLanguage();
  const photo = useMyPhoto();
  const securityUnread = useSecurityUnread();
  const feedbackUnread = useStaffAlertsUnread();
  const [open, setOpen] = useState(false);
  // A click anywhere (inside the menu or outside it) closes the menu.
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const timer = window.setTimeout(() => document.addEventListener("click", close), 0);
    return () => { window.clearTimeout(timer); document.removeEventListener("click", close); };
  }, [open]);
  // Phones get a full account screen (like Gmail's); tablet and desktop keep the dropdown.
  const [screen, setScreen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // A detail screen (e.g. one event) puts a back arrow here instead of the menu button.
  const [backFn, setBackFn] = useState<(() => void) | null>(null);
  const [searchFn, setSearchFn] = useState<(() => void) | null>(null);
  const [backLabel, setBackLabel] = useState("");
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent).detail; const fn = d?.onBack; setBackFn(typeof fn === "function" ? () => fn : null); setBackLabel(typeof d?.label === "string" ? d.label : ""); const sf = d?.onSearch; setSearchFn(typeof sf === "function" ? () => sf : null); };
    window.addEventListener(HEADER_BACK_EVENT, on);
    return () => window.removeEventListener(HEADER_BACK_EVENT, on);
  }, []);
  // The profile card at the top of the phone drawer asks for the account screen through this event.
  useEffect(() => {
    const open = () => setScreen(true);
    window.addEventListener(OPEN_ACCOUNT_EVENT, open);
    return () => window.removeEventListener(OPEN_ACCOUNT_EVENT, open);
  }, []);


  const go = (key: string) => { setOpen(false); onNavigate?.(key); };
  const item = "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-white/85 transition hover:bg-white/10";

  return (
    <div className={`staff-top-header print:hidden ${hideOnPhone ? "max-sm:hidden" : ""} flex items-center justify-between border-b border-white/10 bg-[#0A0E1A] px-3 sm:px-6 h-[73px] box-border gap-2`}>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {backFn && (<button type="button" onClick={() => backFn()} aria-label={t("cancel")} className={`sm:hidden shrink-0 -ml-2 inline-flex h-11 items-center justify-center gap-1 rounded-full text-white active:bg-white/10 ${backLabel ? "pl-2 pr-3" : "w-11"}`}><ArrowLeft className="h-7 w-7" strokeWidth={2} />{backLabel && <span className="text-base font-semibold">{backLabel}</span>}</button>)}
        <button onClick={onMenuClick} aria-label={t("openMenuAria")} className={`xl:hidden shrink-0 -ml-2 inline-flex h-10 w-10 items-center justify-center rounded-full text-white/60 hover:bg-white/10 max-sm:h-11 max-sm:w-11 max-sm:text-white max-sm:hover:bg-transparent max-sm:active:bg-white/10${backFn ? " max-sm:hidden" : ""}`}>
          <Menu className="h-5 w-5 max-sm:h-8 max-sm:w-8" strokeWidth={2} />
        </button>
        <SquareMenu className="h-5 w-5 shrink-0 text-[#A3C0BC] max-sm:hidden" />
        {title ? (
          <p className={`m-0 min-w-0 truncate text-base font-semibold leading-snug text-white sm:hidden${backFn ? " max-sm:hidden" : ""}`}>{title}</p>
        ) : (
          <p className={`m-0 min-w-0 truncate text-xs font-semibold uppercase leading-snug tracking-[0.12em] text-white/60 sm:hidden${backFn ? " max-sm:hidden" : ""}`}>{t(inMemberArea ? "portalMemberShort" : "portalStaffShort")}</p>
        )}
        <p className="m-0 hidden min-w-0 truncate text-[11px] uppercase leading-snug tracking-[0.12em] text-white/40 sm:block lg:tracking-[0.2em]">{t(inMemberArea ? "memberPortal" : "staffPortal")}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2.5 sm:gap-3 lg:gap-4">
        {/* Phones: language and theme live on the account screen instead. */}
        <div className="max-sm:hidden"><HeaderPreferences userId={userId} /></div>
        <div className="sm:ml-1 max-sm:hidden"><NotificationBell /></div>
        {facebookLink && <FacebookLinkButton />}
        {/* Phones: the search icon (same as the Overview) opens the menu with its search box ready. */}
        <button
          type="button"
          onClick={() => {
            if (searchFn) { searchFn(); return; }
            if (pageSearch) { window.dispatchEvent(new Event(OPEN_PAGE_SEARCH_EVENT)); return; }
            window.dispatchEvent(new Event(OPEN_SIDEBAR_EVENT)); window.setTimeout(() => window.dispatchEvent(new Event(FOCUS_NAV_SEARCH_EVENT)), 350);
          }}
          aria-label={t("search")}
          className={`-mr-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white transition active:bg-white/10 sm:hidden${hideSearch && !searchFn ? " max-sm:!hidden" : ""}`}
        >
          <Search className="h-7 w-7" strokeWidth={2} />
        </button>
        <div ref={ref} className="relative">
          <button
            type="button"
            onClick={() => { if (window.matchMedia("(max-width: 639px)").matches) setScreen(true); else setOpen((v) => !v); }}
            aria-haspopup="menu"
            aria-expanded={open}
            className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-1.5 transition hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/40 sm:pr-3 max-sm:hidden"
          >
            <span className="relative">
              <UserAvatar src={photo} className="h-8 w-8" title={memberName} />
              {(securityUnread > 0 || feedbackUnread > 0) && <span className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-[#0A0E1A] ${securityUnread > 0 ? "" : "sm:hidden"}`} />}
            </span>
            <div className="hidden text-left leading-tight sm:block">
              <p className="text-xs text-white/40">{t("signedInAs")}</p>
              <p className="text-sm font-bold text-white">{memberName}</p>
            </div>
            <ChevronDown className={`hidden h-4 w-4 text-white/50 transition-transform sm:block ${open ? "rotate-180" : ""}`} />
          </button>

          <AnchoredMenu open={open} anchorRef={ref} onClose={() => setOpen(false)} className="w-72 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-white/15 bg-[#0A0E1A] p-2 shadow-2xl">
              <div className="flex items-center gap-3 px-3 py-3">
                <UserAvatar src={photo} className="h-11 w-11" title={memberName} />
                <div className="min-w-0">
                  <p className="truncate text-base font-bold text-white">{memberName}</p>
                  {userCode && <p className="text-sm font-semibold text-[#A3C0BC]">{userCode}</p>}
                  {isHeadStaff ? (
                    <p className="mt-0.5"><span className="inline-flex items-center gap-1 rounded-full bg-gold-400/20 px-2 py-0.5 text-[11px] font-bold text-gold-300"><Crown className="h-3 w-3" /> {t("secHeadStaff")}</span></p>
                  ) : (
                    <p className="text-sm capitalize text-white/50">{role}</p>
                  )}
                </div>
              </div>
              <div className="my-1 border-t border-white/10" />
              <button role="menuitem" className={`${item} sm:hidden`} onClick={() => go("notify")}>
                <Bell className="h-4 w-4 shrink-0" />
                <span className="flex-1">{t("notify")}</span>
                {feedbackUnread > 0 && <span className="rounded-full bg-red-500 px-2 py-0.5 text-[11px] font-bold text-white" aria-label={`${feedbackUnread} unread`}>{feedbackUnread > 99 ? "99+" : feedbackUnread}</span>}
              </button>
              <button role="menuitem" className={item} onClick={() => go("myaccount")}>
                <Settings className="h-4 w-4 shrink-0" />
                <span className="flex-1">{t("secManageAccount")}</span>
                {securityUnread > 0 && <span className="rounded-full bg-red-500 px-2 py-0.5 text-[11px] font-bold text-white">{securityUnread}</span>}
              </button>
              <div className="my-1 border-t border-white/10" />
              <button role="menuitem" className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-red-400 transition hover:bg-red-500/10" onClick={() => { setOpen(false); window.dispatchEvent(new Event("staff:request-logout")); }}>
                <LogOut className="h-4 w-4 shrink-0" />
                <span className="flex-1">{t("signOut")}</span>
              </button>
          </AnchoredMenu>

          <MobileAccountScreen
            userId={userId}
            open={screen}
            onClose={() => setScreen(false)}
            photo={photo}
            name={memberName}
            subtitle={(
              <>
                {userCode && <p className="font-semibold text-[#A3C0BC]">{userCode}</p>}
                {isHeadStaff ? <p>{t("secHeadStaff")}</p> : <p className="capitalize">{role}</p>}
              </>
            )}
            onManage={() => { setScreen(false); onNavigate?.("myaccount"); }}
            manageBadge={securityUnread}
            items={[
              { key: "notify", label: t("notify"), icon: Bell, badge: feedbackUnread, onClick: () => { setScreen(false); onNavigate?.("notify"); } },
              { key: "logout", label: t("signOut"), icon: LogOut, danger: true, onClick: () => { setScreen(false); window.dispatchEvent(new Event("staff:request-logout")); } },
            ]}
          />
        </div>
      </div>
    </div>
  );
}
