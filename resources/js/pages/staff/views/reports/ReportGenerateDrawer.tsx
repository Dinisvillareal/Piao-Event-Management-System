import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, FileSpreadsheet, FileText, FileType, ListChecks, Printer, Search, SlidersHorizontal, Users } from "lucide-react";
import api from "../../../../lib/api";
import useServerMatchIds from "../../../../hooks/useServerMatchIds";
import FormDrawer, { FormSection } from "../../../../components/ui/FormDrawer";
import Skeleton from "../../../../components/ui/Skeleton";
import type { AttendeeFilter, RecordEventOption, SectionDef } from "../ReportOptionsModal";

export type ReportFormat = "print" | "pdf" | "word" | "csv";

interface Props {
  initialFormat?: ReportFormat;
  reportLabel: string;
  /** "Period: Oct 1 – Oct 31" etc. -- exactly what the letterhead will say. */
  scopeText: string;
  sections: SectionDef[];
  selected: string[];
  onSelectedChange: (next: string[]) => void;
  recordEvents?: RecordEventOption[];
  recordIds: string[];
  onRecordIdsChange: (next: string[]) => void;
  attendeeFilter: AttendeeFilter;
  onAttendeeFilterChange: (next: AttendeeFilter) => void;
  /** One event only (the event's own page): hides the "pick events" list, keeps the attendee filter. */
  singleEvent?: boolean;
  /** Query for GET /reports/export/html (type, filters, sections) -- drives the live preview. */
  previewParams?: Record<string, string>;
  busy: boolean;
  onClose: () => void;
  onGenerate: (format: ReportFormat) => void;
  t: (key: string) => string;
}

const STATUS_STYLE: Record<string, string> = {
  Upcoming: "bg-sky-500/15 text-sky-300",
  Ongoing: "bg-emerald-500/15 text-emerald-300",
  Past: "bg-white/10 text-white/50",
  Cancelled: "bg-red-500/15 text-red-300",
};

const PAGE_W = 794;
const PAGE_H = 1123;

function Box({ checked }: { checked: boolean }) {
  return (
    <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${checked ? "border-[#4FBEB0] bg-[#4FBEB0] text-[#0A0E1A] max-sm:!border-white/25 max-sm:!bg-transparent max-sm:!text-[#4FBEB0]" : "border-white/25 bg-transparent"}`}>
      {checked && <Check className="h-3.5 w-3.5" strokeWidth={3.5} />}
    </span>
  );
}

/**
 * "Generate Report" -- the slide-in panel that replaces the old options
 * dialog. One place to pick the format (Print, PDF, Word, CSV), choose which
 * sections go in, see the real first page, and generate.
 */
export default function ReportGenerateDrawer({
  initialFormat = "pdf", reportLabel, scopeText, sections, selected, onSelectedChange,
  recordEvents = [], recordIds, onRecordIdsChange, attendeeFilter, onAttendeeFilterChange,
  busy, onClose, onGenerate, t, singleEvent = false,
}: Props) {
  const [format, setFormat] = useState<ReportFormat>(initialFormat);
  const [search, setSearch] = useState("");
  const [presetsOpen, setPresetsOpen] = useState(false);

  const isCsv = format === "csv";
  const mainSections = sections.filter((s) => s.group !== "other");
  const otherSections = sections.filter((s) => s.group === "other");
  const otherKeys = otherSections.map((s) => s.key);
  const hasRecordsSection = sections.some((s) => s.key === "records");
  const recordsOn = !isCsv && hasRecordsSection && selected.includes("records");
  const mainSelectedCount = selected.filter((k) => !otherKeys.includes(k)).length;
  const keptOther = selected.filter((k) => otherKeys.includes(k));

  // The event search is matched by the server; the report's events are narrowed to its answer.
  const matchedIds = useServerMatchIds("/events-data", search);
  const filteredEvents = useMemo(
    () => (matchedIds === null ? recordEvents : recordEvents.filter((e) => matchedIds.has(String(e.id)))),
    [recordEvents, matchedIds]
  );

  const toggleSection = (key: string) => onSelectedChange(selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key]);
  const toggleEvent = (id: string) => onRecordIdsChange(recordIds.includes(id) ? recordIds.filter((x) => x !== id) : [...recordIds, id]);

  const noSection = !isCsv && mainSelectedCount === 0;
  const noEvent = recordsOn && recordIds.length === 0;
  const blocked = noSection || noEvent || busy;

  const formats: { key: ReportFormat; label: string; desc: string; icon: typeof Printer }[] = [
    { key: "print", label: t("rpFmtPrint"), desc: t("rpFmtPrintDesc"), icon: Printer },
    { key: "pdf", label: t("rpFmtPdf"), desc: t("rpFmtPdfDesc"), icon: FileType },
    { key: "word", label: t("rpFmtWord"), desc: t("rpFmtWordDesc"), icon: FileText },
    { key: "csv", label: t("rpFmtCsv"), desc: t("rpFmtCsvDesc"), icon: FileSpreadsheet },
  ];
  const actionLabel = { print: t("rpActPrint"), pdf: t("rpActPdf"), word: t("rpActWord"), csv: t("rpActCsv") }[format];
  const ActionIcon = format === "print" ? Printer : format === "csv" ? FileSpreadsheet : format === "word" ? FileText : Download;

  const attendeeOptions: { key: AttendeeFilter; label: string }[] = [
    { key: "all", label: t("rptAttAll") },
    { key: "present", label: t("rptAttPresent") },
    { key: "absent", label: t("rptAttAbsent") },
  ];
  const presetBtn = "rounded-full border border-white/12 bg-white/[0.04] px-3.5 py-1.5 text-[13px] font-semibold text-white/70 transition hover:border-white/30 hover:bg-white/10 hover:text-white";

  const sectionButton = (s: SectionDef) => {
    const on = selected.includes(s.key);
    return (
      <button
        key={s.key}
        type="button"
        onClick={() => toggleSection(s.key)}
        className={`flex items-start gap-3 rounded-2xl border px-4 py-3.5 text-left transition-colors ${on ? "border-[#4FBEB0]/50 bg-[#4FBEB0]/[0.07] max-sm:!border-white/10 max-sm:!bg-white/[0.03]" : "border-white/10 bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.06]"}`}
      >
        <span className="mt-0.5"><Box checked={on} /></span>
        <span className="min-w-0">
          <span className="block text-[15px] font-semibold text-white max-sm:text-base max-sm:font-normal">{t(s.labelKey)}</span>
          <span className="mt-0.5 block text-[13px] leading-snug text-white/45 max-sm:text-sm">{t(s.descKey)}</span>
        </span>
      </button>
    );
  };

  return (
    <FormDrawer
      noLogoOnPhone
      flatOnPhone
      facebookOnPhone
      z="z-[9990]"
      title={t("rpDrawerTitle")}
      subtitle={`${reportLabel} · ${t("rpDrawerSub")}`}
      onClose={onClose}
      footer={
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className={`text-[13px] ${noSection || noEvent ? "text-amber-300" : "text-white/45"}`}>
            {noSection ? t("rptNeedSection") : noEvent ? t("rptNeedEvent") : busy ? t("rptPreparing") : isCsv ? t("rpFmtCsvDesc") : (
              <span className="inline-flex items-center gap-1.5"><ListChecks className="h-3.5 w-3.5" />{mainSelectedCount} {t("rptSectionsSelected")}</span>
            )}
          </p>
          <button
            type="button"
            disabled={blocked}
            onClick={() => onGenerate(format)}
            className="inline-flex items-center justify-center gap-2 rounded-full bg-sage-700 px-7 py-3 text-[15px] font-semibold text-white shadow-sm transition hover:bg-sage-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ActionIcon className="h-4 w-4" /> {busy ? t("rptPreparing") : actionLabel}
          </button>
        </div>
      }
    >
      <FormSection title={t("rpCoversHeading")} className="space-y-0">
        <p className="rounded-2xl border border-[#4FBEB0]/25 bg-[#4FBEB0]/[0.07] px-4 py-3 text-[15px] font-semibold text-[#7DD8CB] max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent max-sm:px-0 max-sm:py-0 max-sm:!text-sm max-sm:!font-normal rp-scope">
          {reportLabel} · {scopeText}
        </p>
      </FormSection>

      <FormSection title={t("rpFormatHeading")} className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {formats.map((f) => {
            const on = format === f.key;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setFormat(f.key)}
                aria-pressed={on}
                className={`flex items-center gap-3.5 rounded-2xl border px-4 py-3.5 text-left transition-colors ${on ? "border-[#4FBEB0]/60 bg-[#4FBEB0]/[0.09] max-sm:!border-white/10 max-sm:!bg-white/[0.03]" : "border-white/10 bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.06]"}`}
              >
                <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${on ? "bg-[#4FBEB0]/20 text-[#4FBEB0] max-sm:!bg-white/[0.06]" : "bg-white/[0.06] text-white/60"}`}>
                  <f.icon className="h-5 w-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[15px] font-bold text-white max-sm:text-base max-sm:font-normal">{f.label}</span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-white/45 max-sm:text-sm">{f.desc}</span>
                </span>
              </button>
            );
          })}
        </div>
        {isCsv && <p className="text-[13px] leading-snug text-white/45">{t("rpCsvNote")}</p>}
      </FormSection>

      {!isCsv && (
        <>
          <FormSection title={t("rptIncludeHeading")} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[13px] text-white/45">{mainSelectedCount} / {mainSections.length} {t("rptSectionsSelected")}</p>
              {/* Phones: one filter icon instead of a row of chips; it opens the same four choices. */}
              <div className="relative sm:hidden">
                <button type="button" onClick={() => setPresetsOpen((v) => !v)} aria-label={t("mailFilters")} aria-expanded={presetsOpen} className="flex h-10 w-10 items-center justify-center rounded-full border border-white/12 bg-white/[0.04] text-white/70 active:bg-white/10">
                  <SlidersHorizontal className="h-[18px] w-[18px]" />
                </button>
                {presetsOpen && (
                  <>
                    <div className="fixed inset-0 z-10" onClick={() => setPresetsOpen(false)} />
                    <div className="absolute right-0 top-12 z-20 flex w-44 flex-col gap-1 rounded-2xl border border-white/12 bg-[#0A0E1A] p-1.5">
                      <button type="button" className="rounded-xl px-3 py-2.5 text-left text-[14px] font-semibold text-white/80 active:bg-white/10" onClick={() => { onSelectedChange([...mainSections.map((s) => s.key), ...keptOther]); setPresetsOpen(false); }}>{t("rptPresetAll")}</button>
                      <button type="button" className="rounded-xl px-3 py-2.5 text-left text-[14px] font-semibold text-white/80 active:bg-white/10" onClick={() => { onSelectedChange([...mainSections.filter((s) => s.key === "summary").map((s) => s.key), ...keptOther]); setPresetsOpen(false); }}>{t("rptPresetSummary")}</button>
                      {hasRecordsSection && <button type="button" className="rounded-xl px-3 py-2.5 text-left text-[14px] font-semibold text-white/80 active:bg-white/10" onClick={() => { onSelectedChange(["records", ...keptOther]); setPresetsOpen(false); }}>{t("rptPresetLists")}</button>}
                      <button type="button" className="rounded-xl px-3 py-2.5 text-left text-[14px] font-semibold text-white/80 active:bg-white/10" onClick={() => { onSelectedChange([...keptOther]); setPresetsOpen(false); }}>{t("rptPresetNone")}</button>
                    </div>
                  </>
                )}
              </div>
              <div className="flex flex-wrap gap-2 max-sm:hidden">
                <button type="button" className={presetBtn} onClick={() => onSelectedChange([...mainSections.map((s) => s.key), ...keptOther])}>{t("rptPresetAll")}</button>
                <button type="button" className={presetBtn} onClick={() => onSelectedChange([...mainSections.filter((s) => s.key === "summary").map((s) => s.key), ...keptOther])}>{t("rptPresetSummary")}</button>
                {hasRecordsSection && <button type="button" className={presetBtn} onClick={() => onSelectedChange(["records", ...keptOther])}>{t("rptPresetLists")}</button>}
                <button type="button" className={presetBtn} onClick={() => onSelectedChange([...keptOther])}>{t("rptPresetNone")}</button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">{mainSections.map(sectionButton)}</div>
            {otherSections.length > 0 && (
              <div className="border-t border-white/10 pt-4">
                <p className="mb-3 text-sm font-bold uppercase tracking-wide text-white/60">{t("rptOtherHeading")}</p>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">{otherSections.map(sectionButton)}</div>
              </div>
            )}
          </FormSection>

          {recordsOn && (
            <FormSection title={t("rptRecordsTitle")} className="space-y-4">
              <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E8B84A]/15 text-[#E8B84A]"><Users className="h-[18px] w-[18px]" /></span>
                <p className="text-[13px] leading-snug text-white/50">{t("rptRecordsHint")}</p>
              </div>
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/40">{t("rptAttendeeFilter")}</p>
                <div className="inline-flex rounded-full border border-white/10 bg-white/[0.04] p-1">
                  {attendeeOptions.map((o) => (
                    <button key={o.key} type="button" onClick={() => onAttendeeFilterChange(o.key)} className={`rounded-full px-4 py-1.5 text-[13px] font-semibold transition ${attendeeFilter === o.key ? "bg-sage-700 text-white shadow-sm" : "text-white/55 hover:text-white"}`}>{o.label}</button>
                  ))}
                </div>
              </div>
              {!singleEvent && (<>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-white/40">{recordIds.length} / {recordEvents.length} {t("rptEventsSelected")}</p>
                <div className="flex gap-2">
                  <button type="button" className={presetBtn} onClick={() => onRecordIdsChange(recordEvents.map((e) => e.id))}>{t("rptSelectAllEvents")}</button>
                  <button type="button" className={presetBtn} onClick={() => onRecordIdsChange([])}>{t("rptClearEvents")}</button>
                </div>
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/35" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("rptSearchEvents")} className="h-11 w-full rounded-full border border-white/10 bg-white/[0.04] pl-10 pr-4 text-[15px] text-white placeholder:text-white/30 focus:border-[#4FBEB0]/60 focus:outline-none" />
              </div>
              <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                {filteredEvents.length === 0 ? (
                  <p className="py-6 text-center text-[15px] italic text-white/35">{t("noMatchesFoundLabel")}</p>
                ) : (
                  filteredEvents.map((ev) => {
                    const on = recordIds.includes(ev.id);
                    return (
                      <button key={ev.id} type="button" onClick={() => toggleEvent(ev.id)} className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-colors ${on ? "border-[#4FBEB0]/45 bg-[#4FBEB0]/[0.07] max-sm:!border-white/10 max-sm:!bg-white/[0.03]" : "border-white/10 bg-white/[0.02] hover:bg-white/[0.06]"}`}>
                        <Box checked={on} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] font-semibold text-white max-sm:text-base max-sm:font-normal">{ev.name}</span>
                          <span className="mt-0.5 block text-[13px] text-white/45 max-sm:text-sm">{ev.date} · {ev.attended} / {ev.eligible} {t("rptRegisteredShort")}</span>
                        </span>
                        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[13px] font-semibold ${STATUS_STYLE[ev.status] ?? STATUS_STYLE.Past}`}>{t(`rptStatus${ev.status}`)}</span>
                      </button>
                    );
                  })
                )}
              </div>
              </>)}
            </FormSection>
          )}

        </>
      )}
    </FormDrawer>
  );
}
