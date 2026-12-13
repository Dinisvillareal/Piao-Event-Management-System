import { type ReactNode } from "react";
import { ChevronDown, Menu, Search } from "lucide-react";
import UserAvatar from "../ui/UserAvatar";
import { useLanguage } from "../../i18n/LanguageContext";

/** Window events the phone chrome talks through, so the header, the drawer and the account screen stay decoupled. */
export const OPEN_SIDEBAR_EVENT = "app:open-mobile-sidebar";
export const FOCUS_NAV_SEARCH_EVENT = "app:focus-nav-search";
export const OPEN_ACCOUNT_EVENT = "app:open-account-screen";
/** The header search icon on a page that can search its own content (Reports): that page opens its own search bar. */
export const OPEN_PAGE_SEARCH_EVENT = "app:open-page-search";
/** A page that opens a detail screen asks the phone header to show a back arrow (instead of the menu) with this event: detail { onBack }, or { onBack: null } to go back to normal. */
export const HEADER_BACK_EVENT = "app:header-back";

/**
 * Phones only, Overview page only: the header laid out like Facebook's. Menu button, the PiaoConnect wordmark,
 * then search and notification buttons on the right. It sits inside the page, so it scrolls away with it.
 */
export function PhoneOverviewHeader({ bell, showSearch = true }: { bell?: ReactNode; showSearch?: boolean }) {
  const { t } = useLanguage();
  // Plain icons (no circle), like Facebook's: a generous touch area, the icon itself drawn large.
  const iconBtn = "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white transition active:bg-white/10";
  const openSearch = () => {
    window.dispatchEvent(new Event(OPEN_SIDEBAR_EVENT));
    window.setTimeout(() => window.dispatchEvent(new Event(FOCUS_NAV_SEARCH_EVENT)), 350);
  };
  return (
    <header className="phone-overview-header flex h-14 items-center gap-2 px-1 sm:hidden print:hidden">
      <button type="button" onClick={() => window.dispatchEvent(new Event(OPEN_SIDEBAR_EVENT))} aria-label={t("openMenuAria")} className={`${iconBtn} -ml-2`}>
        <Menu className="h-7 w-7" strokeWidth={2} />
      </button>
      <p className="m-0 min-w-0 truncate font-display text-[20px] font-semibold leading-none tracking-tight text-white">
        PiaoConnect
      </p>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {showSearch && (
          <button type="button" onClick={openSearch} aria-label={t("search")} className={`${iconBtn} -mr-1`}>
            <Search className="h-6 w-6" strokeWidth={2} />
          </button>
        )}
        {bell}
      </div>
    </header>
  );
}

/** Phones only, top of the drawer: your photo and name. Tapping it opens the same account screen as the header photo. */
export function SidebarProfileCard({ name, role, photo, onOpen }: { name: string; role?: string; photo?: string | null; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.06] p-3 text-left transition active:scale-[0.99] active:bg-white/10"
    >
      <UserAvatar src={photo} className="h-12 w-12" title={name} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-bold leading-tight text-white">{name}</span>
        {role && <span className="mt-0.5 block truncate text-sm text-white/55">{role}</span>}
      </span>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white"><ChevronDown className="h-5 w-5" /></span>
    </button>
  );
}

/**
 * Phones only, the last item of the menu, like Facebook's Log Out: a slightly lighter band across the full width of the
 * menu, with a plain rounded grey button in it. It scrolls with the menu (it is not pinned); with atBottom it is pushed to the bottom of a short menu.
 */
export function SidebarLogoutButton({ onClick, atBottom = false }: { onClick: () => void; atBottom?: boolean }) {
  const { t } = useLanguage();
  return (
    <div className={`logout-band -mx-3 -mb-5 ${atBottom ? "mt-auto shrink-0" : "mt-6"} bg-white/[0.05] px-4 pb-8 pt-5 sm:hidden`}>
      <button
        type="button"
        onClick={onClick}
        className="logout-btn nav-keep flex h-11 w-full items-center justify-center rounded-lg bg-white/[0.12] text-[15px] font-medium text-white transition active:bg-white/20"
      >
        {t("signOut")}
      </button>
    </div>
  );
}
