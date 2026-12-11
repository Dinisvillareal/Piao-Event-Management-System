import { useEffect, type ComponentType, type ReactNode } from "react";
import { Check, Languages, Moon, Settings, Sun, X } from "lucide-react";
import Portal from "./Portal";
import UserAvatar from "./UserAvatar";
import { useLanguage } from "../../i18n/LanguageContext";
import { LANGUAGES } from "../../i18n/translations";
import { useTheme } from "../../lib/theme";

export interface AccountItem {
  key: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** A red count on the right (unread things). */
  badge?: number;
  /** Anything shown on the right instead (a status text, for example). */
  trailing?: ReactNode;
  danger?: boolean;
  onClick: () => void;
}

/**
 * Phones only: the account screen, like the Google account screen in Gmail. It fills the whole screen
 * (grey page, X at the top right, one big white card with the photo, name and a "Manage account" button,
 * then one rounded card per action) instead of a small pop-up menu. Tablet and desktop keep the dropdown.
 */
export default function MobileAccountScreen({
  open, onClose, photo, name, subtitle, onManage, manageBadge = 0, items, userId,
}: {
  /** Used to save the chosen language to the account. */
  userId?: string | number;
  open: boolean;
  onClose: () => void;
  photo?: string | null;
  name: string;
  /** Lines under the name (ID number, role...). */
  subtitle?: ReactNode;
  onManage: () => void;
  manageBadge?: number;
  items: AccountItem[];
}) {
  const { t, language, setLanguage } = useLanguage();
  const { theme, toggle } = useTheme();
  const toLight = theme === "dark";

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <Portal>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={name}
        className="account-screen dash-canvas mail-canvas fixed inset-0 z-[10050] flex flex-col overflow-y-auto px-4 pb-8 pt-3 sm:hidden"
      >
        <style>{`@keyframes account-in { from { opacity: 0; transform: translateY(14px) } to { opacity: 1; transform: translateY(0) } } .account-screen { animation: account-in 180ms ease-out both } @media (prefers-reduced-motion: reduce) { .account-screen { animation: none } }`}</style>
        <div className="flex h-12 shrink-0 items-center justify-end">
          <button type="button" onClick={onClose} aria-label={t("clearLabel")} className="flex h-11 w-11 items-center justify-center rounded-full text-white/80 active:bg-white/10">
            <X className="h-7 w-7" />
          </button>
        </div>

        <div className="dash-tile mail-surface mt-2 rounded-[32px] !border-0 p-5">
          <div className="flex items-center gap-4">
            <UserAvatar src={photo} className="h-[72px] w-[72px]" title={name} />
            <div className="min-w-0 flex-1">
              <p className="break-words text-[22px] font-medium leading-7 text-white">{name}</p>
              {subtitle && <div className="mt-0.5 text-sm leading-5 text-white/60">{subtitle}</div>}
            </div>
          </div>
          <button
            type="button"
            onClick={onManage}
            className="account-pill mt-5 flex h-12 w-full items-center justify-center gap-3 rounded-full text-base font-medium text-white active:brightness-95"
          >
            <Settings className="h-5 w-5 shrink-0" />
            <span>{t("secManageAccount")}</span>
            {manageBadge > 0 && <span className="rounded-full bg-red-500 px-2 py-0.5 text-[11px] font-bold !text-white">{manageBadge > 99 ? "99+" : manageBadge}</span>}
          </button>
        </div>

        {/* Theme and language, moved here from the top bar on phones. */}
        <button
          type="button"
          onClick={toggle}
          className="dash-tile mail-surface mt-2 flex h-16 w-full items-center gap-4 rounded-[32px] !border-0 px-6 text-left text-base font-medium text-white active:brightness-95"
        >
          {toLight ? <Sun className="h-6 w-6 shrink-0 text-white/70" /> : <Moon className="h-6 w-6 shrink-0 text-white/70" />}
          <span className="min-w-0 flex-1 truncate">{toLight ? t("switchToLightMode") : t("switchToDarkMode")}</span>
        </button>

        <div className="dash-tile mail-surface mt-2 rounded-[32px] !border-0 px-3 py-3" role="listbox" aria-label={t("interfaceLanguage")}>
          <p className="flex items-center gap-3 px-3 pb-1 pt-2 text-sm font-medium text-white/60">
            <Languages className="h-5 w-5 shrink-0" />
            {t("interfaceLanguage")}
          </p>
          {LANGUAGES.map((l) => {
            const selected = l.code === language;
            return (
              <button
                key={l.code}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => setLanguage(l.code, { userId })}
                className={`flex h-12 w-full items-center justify-between rounded-full px-4 text-left text-base ${selected ? "bg-[#4FBEB0]/15 font-semibold" : "font-medium"} text-white active:brightness-95`}
              >
                <span>{l.label}</span>
                {selected && <Check className="h-5 w-5 text-[#4FBEB0]" />}
              </button>
            );
          })}
        </div>

        {items.map((it) => (
          <button
            key={it.key}
            type="button"
            onClick={it.onClick}
            className={`dash-tile mail-surface mt-2 flex h-16 w-full items-center gap-4 rounded-[32px] !border-0 px-6 text-left text-base font-medium active:brightness-95 ${it.danger ? "!text-red-500" : "text-white"}`}
          >
            <it.icon className={`h-6 w-6 shrink-0 ${it.danger ? "" : "text-white/70"}`} />
            <span className="min-w-0 flex-1 truncate">{it.label}</span>
            {it.badge ? <span className="rounded-full bg-red-500 px-2 py-0.5 text-[11px] font-bold !text-white">{it.badge > 99 ? "99+" : it.badge}</span> : null}
            {it.trailing}
          </button>
        ))}
      </div>
    </Portal>
  );
}
