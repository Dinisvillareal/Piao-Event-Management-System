import React, { useEffect, useState } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import ConfirmDialog from "./ConfirmDialog";
import { useLanguage } from "../../i18n/LanguageContext";
import { translate } from "../../i18n/translations";

const MIN = 5;
const MAX = 255;

const ARCHIVE_REASONS = ["arcWhyMistake", "arcWhyDuplicate", "arcWhyNotNeeded", "arcWhyReplaced", "arcWhyOther"];
const RESTORE_REASONS = ["arcBackMistake", "arcBackNeeded", "arcBackFixed", "arcWhyOther"];

interface Props {
  open: boolean;
  /** "archive" asks why a record is being put away; "restore" asks why it is coming back. */
  mode: "archive" | "restore";
  /** The record's name, shown in the sentence ("You are archiving X"). */
  subject?: string;
  busy?: boolean;
  onCancel: () => void;
  /** Gets the finished reason text (the chosen reason plus any note). */
  onConfirm: (reason: string) => void;
  /** Optional extra note shown above the reason (e.g. what happens to the budget). */
  extra?: React.ReactNode;
  /** Optional extra readiness check (e.g. required reschedule date/time fields). */
  extraReady?: boolean;
  z?: number;
}

/**
- The one pop-up every module uses to archive or restore a record: pick a reason (or choose Other
- and write one) and the confirm button stays off until the reason is good enough. The server checks
- it again and writes it to the Activity Log.
 */
export default function ArchiveReasonDialog({ open, mode, subject = "", busy = false, onCancel, onConfirm, extra, extraReady = true, z = 10000 }: Props) {
  const { t } = useLanguage();
  const keys = mode === "archive" ? ARCHIVE_REASONS : RESTORE_REASONS;
  const [pick, setPick] = useState<string>("");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (open) { setPick(""); setNote(""); }
  }, [open, mode]);

  const isOther = pick === "arcWhyOther";
  const noteOk = note.trim().length >= MIN;
  const ready = !!pick && (!isOther || noteOk) && extraReady;

  // The reason is a record (Activity Log, Archive list), so a ready-made choice is always saved in English,
  // whatever language the screen is in. Only the buttons the person clicks are translated.
  const presetEn = pick ? translate(pick, "en") : "";
  const reason = !pick ? "" : isOther ? note.trim() : (note.trim() ? `${presetEn}: ${note.trim()}` : presetEn);
  const subjectText = subject ? `“${subject}”` : t(mode === "archive" ? "arcTitle" : "arcRestoreTitle");

  const body = (
    <div className="space-y-4 text-left">
      <p className="text-center">{t(mode === "archive" ? "arcBody" : "arcRestoreBody").replace("{name}", subjectText)}</p>
      {extra}
      <div>
        <p className="mb-2 text-sm font-semibold uppercase tracking-wide text-white/60">{t("arcReasonLabel")}</p>
        <div className="flex flex-wrap gap-2">
          {keys.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setPick(k)}
              aria-pressed={pick === k}
              className={`rounded-full border px-4 py-2 text-sm font-semibold transition ${pick === k
                ? (mode === "archive" ? "border-gold-400 bg-gold-400/20 text-gold-300" : "border-[#4FBEB0] bg-[#4FBEB0]/20 text-[#7DD8CB]")
                : "border-white/15 text-white/70 hover:bg-white/10"}`}
            >
              {t(k)}
            </button>
          ))}
        </div>
      </div>
      {pick && (
        <div>
          <label className="mb-2 block text-sm font-semibold uppercase tracking-wide text-white/60">{t("arcDetailsLabel")}</label>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value.slice(0, MAX))}
            rows={4}
            maxLength={MAX}
            autoFocus
            placeholder={isOther ? t("arcDetailsRequired") : t("arcDetailsOptional")}
            className="w-full resize-none rounded-2xl border border-white/20 bg-white/10 px-5 py-3.5 text-base text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/40"
          />
          {isOther && !noteOk && <p className="mt-1.5 text-sm text-gold-300">{t("arcDetailsRequired")}</p>}
        </div>
      )}
    </div>
  );

  return (
    <ConfirmDialog
      open={open}
      z={z}
      size="lg"
      icon={mode === "archive" ? <span className="text-gold-300"><AlertTriangle size={36} /></span> : <RotateCcw size={34} />}
      title={t(mode === "archive" ? "arcTitle" : "arcRestoreTitle")}
      body={body}
      cancelLabel={t("cancelLabel")}
      confirmLabel={busy ? t("arcWorking") : t(mode === "archive" ? "arcYesArchive" : "arcYesRestore")}
      confirmClassName={mode === "archive" ? "bg-gold-400 hover:bg-gold-300 text-black font-semibold shadow-sm" : undefined}
      confirmDisabled={!ready || busy}
      onCancel={() => { if (!busy) onCancel(); }}
      onConfirm={() => { if (ready && !busy) onConfirm(reason); }}
    />
  );
}
