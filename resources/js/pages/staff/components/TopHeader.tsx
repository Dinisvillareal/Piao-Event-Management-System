import { useRef, useState } from "react";
import { SquareMenu, Menu, Settings, LogOut, ChevronDown, Crown, Bell } from "lucide-react";
import AnchoredMenu from "../../../components/ui/AnchoredMenu";
import MobileAccountScreen from "../../../components/ui/MobileAccountScreen";
import HeaderPreferences from "../../../components/ui/HeaderPreferences";
import UserAvatar from "../../../components/ui/UserAvatar";
import useMyPhoto from "../../../hooks/useMyPhoto";
import NotificationBell from "./NotificationBell";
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
}

export default function TopHeader({ memberName, role, onMenuClick, userId, userCode, isHeadStaff, onNavigate, inMemberArea = false }: TopHeaderProps) {
  const { t } = useLanguage();
  const photo = useMyPhoto();
  const securityUnread = useSecurityUnread();
  const feedbackUnread = useStaffAlertsUnread();
  const [open, setOpen] = useState(false);
  // Phones get a full account screen (like Gmail's); tablet and desktop keep the dropdown.
  const [screen, setScreen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);


  const go = (key: string) => { setOpen(false); onNavigate?.(key); };
  const item = "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-white/85 transition hover:bg-white/10";

  return (
    <div className="staff-top-header print:hidden flex items-center justify-between border-b border-white/10 bg-[#0A0E1A] px-3 sm:px-6 h-[73px] box-border gap-2">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <button onClick={onMenuClick} className="xl:hidden shrink-0 -ml-2 inline-flex h-10 w-10 items-center justify-center rounded-full text-white/60 hover:bg-white/10">
          <Menu className="h-5 w-5" />
        </button>
        <SquareMenu className="h-5 w-5 shrink-0 text-[#7DD8CB]" />
        <p className="m-0 min-w-0 truncate text-xs font-semibold uppercase leading-snug tracking-[0.12em] text-white/60 sm:hidden">{t(inMemberArea ? "portalMemberShort" : "portalStaffShort")}</p>
        <p className="m-0 hidden min-w-0 truncate text-[11px] uppercase leading-snug tracking-[0.12em] text-white/40 sm:block lg:tracking-[0.2em]">{t(inMemberArea ? "memberPortal" : "staffPortal")}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2.5 sm:gap-3 lg:gap-4">
        <HeaderPreferences userId={userId} />
        <div className="sm:ml-1 max-sm:hidden"><NotificationBell /></div>
        <div ref={ref} className="relative">
          <button
            type="button"
            onClick={() => { if (window.matchMedia("(max-width: 639px)").matches) setScreen(true); else setOpen((v) => !v); }}
            aria-haspopup="menu"
            aria-expanded={open}
            className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-1.5 transition hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/40 sm:pr-3"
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
                  {userCode && <p className="text-sm font-semibold text-[#7DD8CB]">{userCode}</p>}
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
            open={screen}
            onClose={() => setScreen(false)}
            photo={photo}
            name={memberName}
            subtitle={(
              <>
                {userCode && <p className="font-semibold text-[#2E8E82]">{userCode}</p>}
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
