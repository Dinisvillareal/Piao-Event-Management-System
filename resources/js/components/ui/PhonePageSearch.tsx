import { useEffect, useState, type ReactNode } from "react";
import { MailSearchSheet, type MailChip } from "./MailUI";
import { OPEN_PAGE_SEARCH_EVENT } from "../layout/PhoneChrome";
import { useLanguage } from "../../i18n/LanguageContext";

/**
 * Phones: the header search icon opens this full-screen search (same as Reports, Memberships and Events).
 * Drop it anywhere inside a page and give it that page's own search text.
 */
export default function PhonePageSearch({
  value, onChange, placeholder, recentKey, onOpen, chips, resultCount, extra,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  recentKey: string;
  /** Runs when the header icon is tapped (e.g. switch to the tab that holds the search). */
  onOpen?: () => void;
  /** Filters shown as chips under the search box. */
  chips?: MailChip[];
  /** Shown on the button at the bottom ("12 results"). */
  resultCount?: number;
  /** Extra control shown under the chips (e.g. a date picker). */
  extra?: ReactNode;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const handler = () => { onOpen?.(); setOpen(true); };
    window.addEventListener(OPEN_PAGE_SEARCH_EVENT, handler);
    return () => window.removeEventListener(OPEN_PAGE_SEARCH_EVENT, handler);
  }, [onOpen]);

  return (
    <MailSearchSheet
      open={open}
      onClose={() => setOpen(false)}
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      recentKey={recentKey}
      chips={chips}
      extra={extra}
      footer={(
        <button type="button" onClick={() => setOpen(false)} className="flex h-12 w-full items-center justify-center rounded-full bg-[#2E8E82] text-base font-semibold !text-white active:brightness-95">
          {resultCount === undefined ? t("search") : t("fltResults").replace("{n}", String(resultCount))}
        </button>
      )}
    />
  );
}
