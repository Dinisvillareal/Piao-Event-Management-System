import { useEffect, useState } from "react";
import api from "../../lib/api";
import { useLanguage } from "../../i18n/LanguageContext";

// Facebook button for the phone header on the Notifications page. It opens the
// barangay's Facebook Page in a new tab. The address comes from the Page the
// staff connected under Integrations; if no Page is connected yet, nothing is shown.
let cached: string | null | undefined;
let inflight: Promise<string | null> | null = null;

function loadLink(): Promise<string | null> {
  if (cached !== undefined) return Promise.resolve(cached);
  if (!inflight) {
    inflight = api
      .get("/integrations/facebook/page-link")
      .then((res) => { cached = (res.data?.url as string | null) ?? null; return cached; })
      .catch(() => null)
      .finally(() => { inflight = null; });
  }
  return inflight;
}

/** The Facebook link as it is right now (used by the "View on Facebook" button too). */
export function getFacebookLink(): Promise<string | null> { return loadLink(); }
/** Forget the saved copy so the next read asks the server again (call after the link changes). */
export function resetFacebookLink() { cached = undefined; }

export default function FacebookLinkButton({ className = "" }: { className?: string }) {
  const { t } = useLanguage();
  const [url, setUrl] = useState<string | null>(cached ?? null);
  useEffect(() => {
    let alive = true;
    loadLink().then((u) => { if (alive) setUrl(u); });
    return () => { alive = false; };
  }, []);
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t("facebookPageTitle")}
      title={t("facebookPageTitle")}
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition hover:bg-white/10 active:bg-white/10 ${className}`}
    >
      <svg viewBox="0 0 24 24" className="h-7 w-7" aria-hidden="true">
        <path fill="#1877F2" d="M24 12.07C24 5.4 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.05V9.41c0-3.02 1.79-4.69 4.53-4.69 1.31 0 2.68.24 2.68.24v2.97h-1.51c-1.49 0-1.96.93-1.96 1.88v2.26h3.33l-.53 3.49h-2.8V24C19.61 23.1 24 18.1 24 12.07z" />
      </svg>
    </a>
  );
}
