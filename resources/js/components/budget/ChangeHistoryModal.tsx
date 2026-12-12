import { useEffect, useState } from "react";
import { X } from "lucide-react";
import Portal from "../ui/Portal";
import api from "../../lib/api";
import { useLanguage } from "../../i18n/LanguageContext";

export interface ChangeRow {
  id: number;
  kind: "budget" | "inventory";
  summary: string;
  reason: string | null;
  by: string;
  created_at: string | null;
}

/** Newest-first list of the budget / inventory changes made to one event. */
export async function fetchChangeHistory(eventId: number | string, kind: "budget" | "inventory"): Promise<ChangeRow[]> {
  const res = await api.get(`/events/${eventId}/change-history`, { params: { kind } });
  return (res.data?.data ?? []) as ChangeRow[];
}

export const formatChangeDate = (value: string | null, locale?: string) => {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(locale, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
};

export default function ChangeHistoryModal({
  eventId,
  kind,
  onClose,
}: {
  eventId: number | string;
  kind: "budget" | "inventory";
  onClose: () => void;
}) {
  const { t, language } = useLanguage() as any;
  const [rows, setRows] = useState<ChangeRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchChangeHistory(eventId, kind)
      .then((r) => { if (alive) setRows(r); })
      .catch(() => { if (alive) { setFailed(true); setRows([]); } });
    return () => { alive = false; };
  }, [eventId, kind]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <Portal>
      <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4" onClick={onClose}>
        <div
          role="dialog"
          aria-modal="true"
          className="flex max-h-[85dvh] w-full max-w-lg flex-col rounded-[32px] border border-white/15 bg-[#0A0E1A] p-6 sm:p-8"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mb-4 flex items-center justify-between gap-3">
            <h3 className="text-lg font-normal text-white">{kind === "budget" ? t("budgetHistoryTitle") : t("inventoryHistoryTitle")}</h3>
            <button type="button" onClick={onClose} aria-label={t("closeLabel")} className="p-1 text-white/70 hover:text-white"><X className="h-5 w-5" /></button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {rows === null ? (
              <p className="py-6 text-center text-sm text-white/50">…</p>
            ) : rows.length === 0 ? (
              <p className="py-6 text-center text-sm italic text-white/50">{failed ? t("historyLoadFailed") : t("noHistoryYet")}</p>
            ) : (
              <ul className="divide-y divide-white/10">
                {rows.map((r) => (
                  <li key={r.id} className="py-3">
                    <p className="text-[14px] font-normal text-white">{r.summary}</p>
                    {r.reason && <p className="mt-1 text-[13px] text-white/60">{t("reasonPrefix")} {r.reason}</p>}
                    <p className="mt-1 text-[12px] text-white/45">{[r.by, formatChangeDate(r.created_at, language === "en" ? undefined : language)].filter(Boolean).join(" · ")}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button type="button" onClick={onClose} className="file-btn mt-5 w-full rounded-full px-6 py-3 text-[15px] font-semibold">{t("closeLabel")}</button>
        </div>
      </div>
    </Portal>
  );
}
