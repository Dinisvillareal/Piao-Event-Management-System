import AnchoredMenu from "./AnchoredMenu";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Calendar, ChevronDown, X } from "lucide-react";
import MiniCalendar from "./Calendar";
import { useLanguage } from "../../i18n/LanguageContext";
import { formatShortDate, monthShort } from "./dateNames";

interface DateRangePickerProps {
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
  fromLabel: string;
  toLabel: string;
  allDatesLabel: string;
  todayLabel: string;
  thisWeekLabel: string;
  thisMonthLabel: string;
  thisYearLabel: string;
  clearLabel: string;
  applyLabel: string;
  /** Dark navy styling to match the redesigned pages -- mirrors the `dark`
      prop on DatePicker/Calendar. Default false keeps every other caller
      on the original light look. */
  dark?: boolean;
}

const toISODate = (d: Date) => d.toISOString().split("T")[0];

/**
 * Self-contained date-range dropdown, built to replace native
 * <input type="date"> pairs. A native date input's popup calendar is
 * rendered by the browser/OS itself -- it ignores our z-index and can
 * visually clip or overlap page content depending on the browser. This
 * component is a normal bit of our own DOM instead, so it always
 * positions and layers correctly above the page it's opened from.
 */
export default function DateRangePicker({
  from,
  to,
  onChange,
  fromLabel,
  toLabel,
  allDatesLabel,
  todayLabel,
  thisWeekLabel,
  thisMonthLabel,
  thisYearLabel,
  clearLabel,
  applyLabel,
  dark = false,
}: DateRangePickerProps) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(from);
  const [draftTo, setDraftTo] = useState(to);
  const [pickerTarget, setPickerTarget] = useState<"from" | "to">("from");
  const wrapperRef = useRef<HTMLDivElement>(null);
  // Same fix as DatePicker.tsx: measure the trigger's actual position each
  // time the panel opens instead of always anchoring left-0, so it can't
  // render cut off past the right edge of the viewport.

  useEffect(() => {
    setDraftFrom(from);
    setDraftTo(to);
  }, [from, to]);

  useEffect(() => {
    if (open) setPickerTarget("from");
  }, [open]);

  // A click anywhere outside the calendar closes it (the click path is read when the click happens, so picking
  // a month inside the calendar, which redraws it, never counts as "outside").
  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const path = e.composedPath();
      if (path.some((n) => n instanceof Element && n.hasAttribute("data-range-menu"))) return;
      if (wrapperRef.current && path.includes(wrapperRef.current)) return;
      setOpen(false);
    };
    const timer = window.setTimeout(() => document.addEventListener("click", handleOutside), 0);
    return () => { window.clearTimeout(timer); document.removeEventListener("click", handleOutside); };
  }, [open]);



  const applyQuickRange = (f: Date, t: Date) => {
    setDraftFrom(toISODate(f));
    setDraftTo(toISODate(t));
  };

  const quickRanges = [
    {
      label: todayLabel,
      apply: () => {
        const now = new Date();
        applyQuickRange(now, now);
      },
    },
    {
      label: thisWeekLabel,
      apply: () => {
        const now = new Date();
        const day = now.getDay();
        const diff = day === 0 ? 6 : day - 1;
        const start = new Date(now);
        start.setDate(now.getDate() - diff);
        const end = new Date(start);
        end.setDate(start.getDate() + 6);
        applyQuickRange(start, end);
      },
    },
    {
      label: thisMonthLabel,
      apply: () => {
        const now = new Date();
        const start = new Date(now.getFullYear(), now.getMonth(), 1);
        const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
        applyQuickRange(start, end);
      },
    },
    {
      label: thisYearLabel,
      apply: () => {
        const now = new Date();
        applyQuickRange(new Date(now.getFullYear(), 0, 1), new Date(now.getFullYear(), 11, 31));
      },
    },
  ];

  // The trigger's own label reads like a person would say the range out
  // loud rather than always spelling out "Mon D, YYYY" on both ends -- but
  // every case keeps the actual day number (never just a bare month/year),
  // and every month is the short abbreviation ("Sep", not "September")
  // consistently across all three cases: a same-month range only needs the
  // month/year once ("Sep 1–2, 2026"), a same-year range only needs the
  // year once ("Jul 1 – Sep 2, 2026"), and a range crossing years spells
  // out each side in full ("Sep 1, 2026 – Mar 2, 2027").
  const parseISO = (value: string) => (value ? new Date(`${value}T00:00:00`) : null);

  const formatSingleDate = (d: Date) => formatShortDate(d, t);
  const formatShortMonth = (d: Date) => monthShort(t, d.getMonth());

  const formatRange = (fromValue: string, toValue: string): string => {
    const fromDate = parseISO(fromValue);
    const toDate = parseISO(toValue);

    // One (or both) ends still unset -- keep the previous "MMM D, YYYY – …"
    // placeholder behavior instead of guessing at a same-month/year shortcut.
    if (!fromDate || !toDate) {
      return `${fromDate ? formatSingleDate(fromDate) : "…"} – ${toDate ? formatSingleDate(toDate) : "…"}`;
    }

    if (fromDate.getTime() === toDate.getTime()) {
      return formatSingleDate(fromDate);
    }

    const sameYear = fromDate.getFullYear() === toDate.getFullYear();
    const sameMonth = sameYear && fromDate.getMonth() === toDate.getMonth();

    if (sameMonth) {
      return `${formatShortMonth(fromDate)} ${fromDate.getDate()}–${toDate.getDate()}, ${fromDate.getFullYear()}`;
    }
    if (sameYear) {
      return `${formatShortMonth(fromDate)} ${fromDate.getDate()} – ${formatShortMonth(toDate)} ${toDate.getDate()}, ${fromDate.getFullYear()}`;
    }
    return `${formatSingleDate(fromDate)} – ${formatSingleDate(toDate)}`;
  };

  const displayLabel = from || to ? formatRange(from, to) : allDatesLabel;

  const handleApply = () => {
    onChange(draftFrom, draftTo);
    setOpen(false);
  };

  const handleClear = () => {
    setDraftFrom("");
    setDraftTo("");
    onChange("", "");
    setOpen(false);
  };

  return (
    <div className="relative" ref={wrapperRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`h-11 inline-flex items-center gap-2 pl-4 pr-3 rounded-full border text-sm transition ${
          dark
            ? "border-white/25 bg-white/10 text-white/80 "
            : "border-[#005f63]/20 bg-white text-gray-700 shadow-sm hover:border-[#005f63]/40"
        }`}
      >
        <Calendar className={`h-4 w-4 ${dark ? "text-[#A3C0BC]" : "text-[#005f63]/70"}`} />
        <span className={from || to ? (dark ? "font-medium text-white" : "font-medium text-gray-800") : (dark ? "text-white/50" : "text-gray-500")}>{displayLabel}</span>
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""} ${dark ? "text-white/40" : "text-gray-400"}`} />
      </button>

      <AnchoredMenu
        open={open}
        anchorRef={wrapperRef}
        onClose={() => setOpen(false)}
        align="left"
        role="dialog"
        className={`shadow-flat w-[min(92vw,340px)] max-sm:w-[min(88vw,288px)] rounded-[24px] max-sm:rounded-[20px] border shadow-xl p-4 max-sm:p-3 ${dark ? "border-white/10 bg-[#0A0E1A] shadow-2xl" : "border-[#ddd5ca] bg-white"}`}
      >
        <div data-range-menu>
          <div className="grid grid-cols-2 gap-2 mb-3 max-sm:hidden">
            {quickRanges.map((r) => (
              <button
                key={r.label}
                type="button"
                onClick={r.apply}
                className={`rounded-full border px-3 py-1.5 max-sm:py-1 text-xs max-sm:text-[11px] font-medium transition ${
                  dark
                    ? "border-white/15 text-white/60 hover:bg-white/10 "
                    : "border-gray-200 text-gray-600 hover:bg-teal-50 hover:border-[#005f63]/30 hover:text-[#005f63]"
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          <div className={`space-y-3 max-sm:space-y-2 border-t pt-3 max-sm:border-t-0 max-sm:pt-0 ${dark ? "border-white/10" : "border-gray-100"}`}>
            <div className="grid grid-cols-2 gap-2 text-center">
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${dark ? "text-white/50" : "text-gray-500"}`}>{fromLabel}</label>
                <div className={`rounded-2xl border px-2 py-1.5 max-sm:py-1 text-sm max-sm:text-xs truncate ${dark ? "border-white/15 text-white/80" : "border-gray-200 text-gray-700"}`}>
                  {draftFrom || "…"}
                </div>
              </div>
              <div>
                <label className={`block text-[11px] font-semibold mb-1 ${dark ? "text-white/50" : "text-gray-500"}`}>{toLabel}</label>
                <div className={`rounded-2xl border px-2 py-1.5 max-sm:py-1 text-sm max-sm:text-xs truncate ${dark ? "border-white/15 text-white/80" : "border-gray-200 text-gray-700"}`}>
                  {draftTo || "…"}
                </div>
              </div>
            </div>
            <div className={`flex rounded-full p-1 text-xs font-semibold ${dark ? "bg-white/5 text-white/50" : "bg-gray-50 text-gray-500"}`}>
              <button
                type="button"
                onClick={() => setPickerTarget("from")}
                className={`flex-1 rounded-full py-1.5 max-sm:py-1 transition ${
                  pickerTarget === "from"
                    ? (dark ? "bg-[#2E8E82] !text-white shadow-sm" : "bg-white text-[#005f63] shadow-sm")
                    : (dark ? "hover:text-white/80" : "hover:text-gray-700")
                }`}
              >
                {fromLabel}
              </button>
              <button
                type="button"
                onClick={() => setPickerTarget("to")}
                className={`flex-1 rounded-full py-1.5 max-sm:py-1 transition ${
                  pickerTarget === "to"
                    ? (dark ? "bg-[#2E8E82] !text-white shadow-sm" : "bg-white text-[#005f63] shadow-sm")
                    : (dark ? "hover:text-white/80" : "hover:text-gray-700")
                }`}
              >
                {toLabel}
              </button>
            </div>
            {pickerTarget === "from" ? (
              <MiniCalendar
                value={draftFrom}
                onSelect={(iso) => { setDraftFrom(iso); setPickerTarget("to"); }}
                max={draftTo || undefined}
                dark={dark}
              />
            ) : (
              <MiniCalendar value={draftTo} onSelect={setDraftTo} min={draftFrom || undefined} dark={dark} />
            )}
          </div>

          <div className={`flex items-center justify-between mt-4 max-sm:mt-2.5 pt-3 max-sm:pt-2 border-t ${dark ? "border-white/10" : "border-gray-100"}`}>
            <button
              type="button"
              onClick={handleClear}
              className={`inline-flex items-center gap-1 text-xs font-medium transition ${dark ? "text-white/50 hover:text-red-400" : "text-gray-500 hover:text-red-500"}`}
            >
              <X className="h-3.5 w-3.5" /> {clearLabel}
            </button>
            <button
              type="button"
              onClick={handleApply}
              className={`rounded-full px-5 py-2 max-sm:py-1.5 text-xs font-semibold transition ${
                dark ? "bg-[#2E8E82] hover:bg-[#267a70] !text-white" : "bg-[#005f63] hover:bg-[#004a4d] text-white"
              }`}
            >
              {applyLabel}
            </button>
          </div>
        </div>
      </AnchoredMenu>
    </div>
  );
}
