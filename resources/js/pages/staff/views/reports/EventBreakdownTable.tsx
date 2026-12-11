import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import SimplePager from "../../../../components/ui/SimplePager";
import usePager from "../../../../hooks/usePager";
import { CHART_COLORS } from "../../../../components/ui/Charts";
import { useEntered } from "../../../../hooks/useAnimatedValue";

type SortKey = "name" | "date" | "rate";

const PAGE_SIZE = 10;

/** Every event on one tidy, sortable table: when, and who showed up. Printing shows all rows. */
export default function EventBreakdownTable({
  events,
  t,
  onOpen,
  statusPill,
}: {
  events: any[];
  t: (k: string) => string;
  onOpen: (id: number | string) => void;
  statusPill: (status: string) => string;
}) {
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" } | null>(null);
  const entered = useEntered();

  const sorted = useMemo(() => {
    if (!sort) return events;
    const val = (e: any) =>
      sort.key === "name" ? String(e.name ?? "").toLowerCase()
      : sort.key === "date" ? String(e.date ?? "")
      : Number(e.percentage) || 0;
    const out = [...events].sort((a, b) => (val(a) < val(b) ? -1 : val(a) > val(b) ? 1 : 0));
    return sort.dir === "desc" ? out.reverse() : out;
  }, [events, sort]);

  const pager = usePager(sorted, PAGE_SIZE, 350, `${sort?.key}|${sort?.dir}|${events.length}`);
  const visible = new Set(pager.shown.map((e) => e.id));

  const toggle = (key: SortKey) =>
    setSort((s) => (!s || s.key !== key ? { key, dir: key === "name" || key === "date" ? "asc" : "desc" } : s.dir === (key === "name" || key === "date" ? "asc" : "desc") ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : null));

  const th = "px-4 py-3.5 max-sm:px-2 max-sm:py-2.5 print:px-2 print:py-2 print:text-[10px] text-left text-xs max-sm:text-[11px] font-semibold uppercase tracking-wide text-white/45 print:text-gray-500";
  const head = (key: SortKey, label: string, className = "") => {
    const on = sort?.key === key;
    const Icon = !on ? ArrowUpDown : sort!.dir === "asc" ? ArrowUp : ArrowDown;
    return (
      <th className={`${th} ${className}`} aria-sort={on ? (sort!.dir === "asc" ? "ascending" : "descending") : "none"}>
        <button type="button" onClick={() => toggle(key)} className={`inline-flex items-center gap-1.5 uppercase tracking-wide transition hover:text-white print:pointer-events-none print:text-gray-500 ${on ? "text-white" : ""}`}>
          {label}
          <Icon className={`h-3 w-3 print:hidden ${on ? "opacity-100" : "opacity-40"}`} />
        </button>
      </th>
    );
  };

  return (
    <div>
      <div className="overflow-x-auto rounded-2xl border border-white/10 print:overflow-hidden print:border-[#d9dee5]">
        <table className="w-full min-w-[640px] max-sm:min-w-0 border-collapse text-base max-sm:text-[14px] print:min-w-0 print:table-fixed print:text-xs">
          <thead className="bg-white/[0.04] print:bg-gray-50">
            <tr>
              {head("name", t("rpColEvent"), "print:w-[30%]")}
              {head("date", t("rpColDate"), "print:w-[18%]")}
              <th className={`${th} max-sm:hidden print:w-[14%]`}>{t("rpColStatus")}</th>
              {head("rate", t("rpColAttendance"), "w-[34%] max-sm:w-auto print:w-[38%]")}
            </tr>
          </thead>
          <tbody>
            {sorted.map((ev, i) => {
              const pct = Math.max(0, Math.min(100, Number(ev.percentage) || 0));
              const color = pct >= 75 ? CHART_COLORS[0] : pct >= 40 ? CHART_COLORS[1] : CHART_COLORS[3];
              return (
                <tr
                  key={ev.id}
                  className={`border-t border-white/10 align-middle transition hover:bg-white/[0.04] print:break-inside-avoid print:border-gray-200 print:hover:bg-transparent ${visible.has(ev.id) ? "" : "hidden print:table-row"}`}
                >
                  <td className="max-w-[280px] px-4 py-4 max-sm:max-w-[30vw] max-sm:px-2 max-sm:py-3 print:max-w-none print:overflow-hidden print:px-2 print:py-2">
                    <button type="button" onClick={() => onOpen(ev.id)} title={t("rpOpenEvent")} className="block max-w-full truncate text-left text-base max-sm:text-[14px] font-bold text-white transition hover:text-[#7DD8CB] hover:underline print:overflow-visible print:whitespace-normal print:break-words print:text-[12px] print:leading-snug print:text-[#005f63] print:no-underline">
                      {ev.name}
                    </button>
                    {ev.location && <span className="mt-0.5 block truncate text-[13px] max-sm:text-[12px] text-white/40 print:overflow-visible print:whitespace-normal print:break-words print:text-[10px] print:leading-snug print:text-gray-500">{ev.location}</span>}
                  </td>
                  <td className="whitespace-nowrap px-4 py-4 max-sm:px-2 max-sm:py-3 max-sm:text-[12.5px] text-white/80 print:px-2 print:py-2 print:text-[10.5px] print:text-gray-700">
                    {ev.date}
                    {ev.start_time && <span className="mt-0.5 block text-[13px] max-sm:text-[11px] text-white/40 print:text-[9px] print:text-gray-500">{ev.start_time}{ev.end_time ? ` – ${ev.end_time}` : ""}</span>}
                  </td>
                  <td className="whitespace-nowrap px-4 py-4 max-sm:hidden print:px-2 print:py-2">
                    {ev.status && <span className={`inline-block rounded-full px-3 py-1 text-xs font-semibold print:px-2 print:py-0.5 print:text-[10px] ${statusPill(ev.status)}`}>{t(`rptStatus${ev.status}`)}</span>}
                  </td>
                  <td className="px-4 py-4 max-sm:px-2 max-sm:py-3 print:px-1 print:py-2">
                    <div className="flex items-center gap-3.5 max-sm:gap-1.5 print:gap-1.5">
                      <div className="h-2.5 w-28 shrink-0 max-sm:hidden print:h-2 print:w-8 overflow-hidden rounded-full bg-white/10 print:bg-gray-200">
                        <div
                          className="h-full rounded-full transition-[width] duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)] print:transition-none"
                          style={{ width: entered ? `${pct}%` : "0%", background: color, transitionDelay: `${Math.min(i, 10) * 40}ms` }}
                        />
                      </div>
                      <span className="w-14 max-sm:w-auto shrink-0 text-base max-sm:text-[13.5px] print:w-10 print:text-[10.5px] font-bold tabular-nums text-white print:text-gray-800">{ev.percentage}%</span>
                      <span className="whitespace-nowrap text-sm max-sm:text-[12px] print:text-[9px] tabular-nums text-white/45 print:text-gray-500">{ev.attended} / {ev.eligible}</span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <SimplePager className="mt-4 print:hidden" page={pager.page} totalPages={pager.totalPages} onChange={pager.go} loading={pager.switching} />
    </div>
  );
}
