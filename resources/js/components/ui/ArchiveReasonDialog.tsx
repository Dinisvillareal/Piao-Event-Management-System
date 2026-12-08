import React, { useEffect, useState } from "react";
import { AlertTriangle, CalendarX, RotateCcw } from "lucide-react";
import ConfirmDialog from "./ConfirmDialog";
import { useLanguage } from "../../i18n/LanguageContext";
import { translate } from "../../i18n/translations";
import { ARCHIVE_MODULES, type ArchiveModule } from "../../lib/archiveModules";

const MIN = 5;
const MAX = 255;

const ARCHIVE_REASONS = ["arcWhyMistake", "arcWhyDuplicate", "arcWhyNotNeeded", "arcWhyReplaced", "arcWhyOther"];
const RESTORE_REASONS = ["arcBackMistake", "arcBackNeeded", "arcBackFixed", "arcWhyOther"];

interface Props {
  open: boolean;
  /** "archive" asks why a record is being put away; "restore" asks why it is coming back. */
  mode: "archive" | "restore";
  /** Which module the record belongs to: it decides the reason list and the noun in the title. Archiving an event
   *  is worded as cancelling it (own icon and buttons). Without it, the general reasons are used. */
  module?: ArchiveModule;
  /** Pop-up width: "xl" lays the extra content out in columns. */
  size?: "lg" | "xl";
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
  /** True when the extra content has changes of its own (typed date, edited details): Cancel then asks before discarding. */
  extraDirty?: boolean;
  z?: number;
}

/**
- The one pop-up every module uses to archive or restore a record: pick a reason (or choose Other
- and write one) and the confirm button stays off until the reason is good enough. The server checks
- it again and writes it to the Activity Log.
 */
export default function ArchiveReasonDialog({ open, mode, module, size = "lg", subject = "", busy = false, onCancel, onConfirm, extra, extraReady = true, extraDirty = false, z = 10000 }: Props) {
  const { t } = useLanguage();
  const cancelling = mode === "archive" && module === "event";
  const wording = module ? ARCHIVE_MODULES[module] : undefined;
  const keys = wording ? wording[mode] : mode === "archive" ? ARCHIVE_REASONS : RESTORE_REASONS;
  // "Archive this resident?" / "Restore this household?" -- the noun comes from the module.
  const modTitle = wording ? t(mode === "archive" ? "arcTitleTpl" : "arcRestoreTitleTpl").replace("{noun}", t(wording.noun)) : "";
  const titleText = cancelling ? t("arcCancelTitle") : modTitle || t(mode === "archive" ? "arcTitle" : "arcRestoreTitle");
  const [pick, setPick] = useState<string>("");
  const [note, setNote] = useState("");
  const [askDiscard, setAskDiscard] = useState(false);

  useEffect(() => {
    if (open) { setPick(""); setNote(""); }
    setAskDiscard(false);
  }, [open, mode]);

  // Anything the person already chose or typed is lost on Cancel, so Cancel asks first.
  const hasInput = !!pick || note.trim() !== "" || extraDirty;
  const isOther = pick === "arcWhyOther";
  const noteOk = note.trim().length >= MIN;
  const ready = !!pick && (!isOther || noteOk) && extraReady;

  // The reason is a record (Activity Log, Archive list), so a ready-made choice is always saved in English,
  // whatever language the screen is in. Only the buttons the person clicks are translated.
  const presetEn = pick ? translate(pick, "en") : "";
  const reason = !pick ? "" : isOther ? note.trim() : (note.trim() ? `${presetEn}: ${note.trim()}` : presetEn);
  const subjectText = subject ? `“${subject}”` : titleText;

  const body = (
    <div className="space-y-4 text-left">
      <p className="text-center">{t(cancelling ? "arcCancelBody" : mode === "archive" ? "arcBody" : "arcRestoreBody").replace("{name}", subjectText)}</p>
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
    <>
    <ConfirmDialog
      open={open}
      z={z}
      size={size}
      icon={cancelling ? <CalendarX size={36} /> : mode === "archive" ? <AlertTriangle size={36} /> : <RotateCcw size={34} />}
      title={titleText}
      body={body}
      cancelLabel={t(cancelling ? "arcKeepEvent" : "cancelLabel")}
      confirmLabel={busy ? t("arcWorking") : t(cancelling ? "arcYesCancel" : mode === "archive" ? "arcYesArchive" : "arcYesRestore")}
      tone={mode === "archive" ? "warning" : "brand"}
      confirmDisabled={!ready || busy}
      onCancel={() => { if (busy) return; if (hasInput) setAskDiscard(true); else onCancel(); }}
      onConfirm={() => { if (ready && !busy) onConfirm(reason); }}
    />
    <ConfirmDialog
      open={open && askDiscard}
      z={z + 10}
      icon={<AlertTriangle size={36} />}
      title={t("secDiscardTitle")}
      body={t("secDiscardTypedBody")}
      cancelLabel={t("secKeepEditing")}
      confirmLabel={t("secDiscardYes")}
      tone="warning"
      onCancel={() => setAskDiscard(false)}
      onConfirm={() => { setAskDiscard(false); onCancel(); }}
    />
    </>
  );
}
