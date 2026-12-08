import { useState, type ReactNode } from "react";
import { ColumnChart, LineChart, RankedBars, SegmentDonut, CHART_COLORS, CHART_PREVIOUS, CHART_SOFT_DEEP, CHART_SOFT_NEUTRAL, type LineSeries } from "../../../../components/ui/Charts";

type T = (key: string) => string;

/** The card every analytics chart sits in -- same look as the rest of the report. */
export function ChartCard({ title, desc, right, children, className = "", delay = 0 }: { title: ReactNode; desc?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; delay?: number }) {
  return (
    <div
      className={`report-rise print:break-inside-avoid min-w-0 dash-card rounded-[32px] p-5 sm:p-6 print:border-[#d9dee5] print:bg-white ${className}`}
      style={delay ? { animationDelay: `${delay}ms` } : undefined}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-bold text-white print:text-[#005f63]">{title}</h3>
          {desc && <p className="mt-0.5 text-xs text-white/40 print:text-gray-500">{desc}</p>}
        </div>
        {right}
      </div>
      <div className="mt-4">{children}</div>
    </div>
  );
}

/** Small segmented switch for the measure a trend chart plots. */
function MetricTabs({ value, onChange, options }: { value: string; onChange: (k: string) => void; options: { key: string; label: string }[] }) {
  return (
    <div role="tablist" className="inline-flex dash-tile rounded-full p-1 print:hidden">
      {options.map((o) => (
        <button
          key={o.key}
          role="tab"
          aria-selected={value === o.key}
          type="button"
          onClick={() => onChange(o.key)}
          className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition ${value === o.key ? "bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm" : "text-white/55 hover:text-white"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

interface Trend { unit: string; points: any[] }

/** "This period" (filled teal) against "Previous period" (dashed grey), same axis. */
function trendSeries(t: T, trend: Trend, prev: Trend | null | undefined, metric: string, label: string): LineSeries[] {
  const cur: LineSeries = { key: "cur", label: `${label} · ${t("rpThisPeriod")}`, color: CHART_COLORS[0], area: true, values: trend.points.map((p) => (p[metric] ?? 0) as number) };
  if (!prev || !prev.points?.length) return [{ ...cur, label }];
  return [
    cur,
    {
      key: "prev",
      label: `${label} · ${t("rpPrevPeriod")}`,
      color: CHART_PREVIOUS,
      dashed: true,
      values: trend.points.map((_, i) => (prev.points[i] ? ((prev.points[i][metric] ?? 0) as number) : null)),
      notes: trend.points.map((_, i) => prev.points[i]?.full),
    },
  ];
}

function TrendBody({ t, trend, prev, metric, label, format, integer }: { t: T; trend: Trend | null | undefined; prev: Trend | null | undefined; metric: string; label: string; format?: (n: number) => string; integer?: boolean }) {
  if (!trend || trend.points.length < 2) {
    return <p className="py-14 text-center text-sm italic text-white/40 print:text-gray-400">{t("rpNoTrend")}</p>;
  }
  return (
    <LineChart
      key={metric}
      labels={trend.points.map((p) => p.label)}
      tooltipLabels={trend.points.map((p) => p.full)}
      series={trendSeries(t, trend, prev, metric, label)}
      format={format}
      integer={integer}
    />
  );
}

// ── Attendance ──────────────────────────────────────────────────────────────

const GROUP_KEYS: Record<string, string> = {
  "Senior Citizens": "rpGrpSenior",
  "Youth (15–30)": "rpGrpYouth",
  "Persons with Disability": "rpGrpPwd",
  "Solo Parents": "rpGrpSolo",
  "4Ps Beneficiaries": "rpGrp4ps",
};

/** Arrival times arrive every 15 minutes; more than 14 bars is too crowded to read, so those are joined per hour. */
function arrivalRows(points: { label: string; count: number }[]) {
  if (points.length <= 14) return points.map((p) => ({ label: p.label, value: Number(p.count) }));
  const byHour = new Map<string, number>();
  points.forEach((p) => {
    const hour = p.label.replace(/:\d\d/, "");
    byHour.set(hour, (byHour.get(hour) ?? 0) + Number(p.count));
  });
  return [...byHour.entries()].map(([label, value]) => ({ label, value }));
}

const EMPTY = "py-10 text-center text-sm italic text-white/40 print:text-gray-400";

export function AttendanceCharts({
  t, data, previous, chartsClass, ageClass, ageGroup = "", onAgeSelect,
}: {
  t: T; data: any; previous: any; chartsClass: string; ageClass: string;
  /** Currently filtered age group ("" = all); clicking an age bar toggles it. */
  ageGroup?: string;
  onAgeSelect?: (group: string) => void;
}) {
  const [metric, setMetric] = useState("attended");
  const insights = data?.insights ?? {};
  const metrics = [
    { key: "attended", label: t("rpMetricAttendees"), format: (n: number) => String(n), integer: true },
    { key: "rate", label: t("rpMetricRate"), format: (n: number) => `${n}%`, integer: false },
    { key: "events", label: t("rpMetricEvents"), format: (n: number) => String(n), integer: true },
  ];
  const active = metrics.find((m) => m.key === metric) ?? metrics[0];

  // How residents checked in: scanned QR, typed in by staff, or older records that never noted it.
  const ci = insights.check_in ?? { qr: 0, manual: 0, unrecorded: 0 };
  const checkIn = [
    { label: t("rpCheckInQr"), value: Number(ci.qr) || 0, color: CHART_COLORS[0] },
    { label: t("rpCheckInManual"), value: Number(ci.manual) || 0, color: CHART_COLORS[1] },
    { label: t("rpCheckInNone"), value: Number(ci.unrecorded) || 0, color: CHART_SOFT_NEUTRAL },
  ].filter((x) => x.value > 0);
  const arrivals = arrivalRows(insights.arrivals?.points ?? []);

  // The age groups arrive already in order from the server (the staff-set brackets), each with its range.
  const ageSorted: any[] = [...(data?.age_breakdown ?? [])];
  const ageTotal = ageSorted.reduce((acc: number, a: any) => acc + Number(a.attended), 0);
  const ageRows = ageSorted.map((a: any) => ({
    label: a.label ?? a.group,
    value: Number(a.attended),
    sub: ageTotal > 0 ? `${Math.round((Number(a.attended) / ageTotal) * 100)}%` : "0%",
  }));
  const ageSelected = ageSorted.findIndex((a: any) => ageGroup && String(a.group).toLowerCase() === ageGroup.toLowerCase());
  const genderSegments = (data?.gender ?? []).map((g: any, i: number) => ({ label: g.label, value: Number(g.value), color: CHART_SOFT_DEEP[i % CHART_SOFT_DEEP.length] }));

  const turnoutRows = (list: any[], translateLabel: boolean) =>
    (list ?? []).filter((r: any) => Number(r.eligible) > 0).map((r: any) => ({
      label: translateLabel && GROUP_KEYS[r.label] ? t(GROUP_KEYS[r.label]) : r.label === "No purok" ? t("rpNoPurok") : r.label,
      value: Number(r.rate) || 0,
      valueLabel: `${r.rate}%`,
      sub: t("rpRegisteredOf").replace("{a}", String(r.attended)).replace("{b}", String(r.eligible)),
    }));
  const purokRows = turnoutRows(insights.by_purok, false);
  const groupRows = turnoutRows(insights.by_sector, true);

  return (
    <>
      <div className={`space-y-5 print:space-y-3 ${chartsClass}`}>
        <ChartCard
          title={t("rpTrendTitle")}
          right={<MetricTabs value={metric} onChange={setMetric} options={metrics.map((m) => ({ key: m.key, label: m.label }))} />}
        >
          <TrendBody t={t} trend={data?.trend} prev={previous?.trend} metric={active.key} label={active.label} format={active.format} integer={active.integer} />
        </ChartCard>
        <div className="grid gap-5 grid-cols-1 lg:grid-cols-2 print:grid-cols-2 print:gap-3">
          <ChartCard title={t("rpCheckInTitle")} delay={90}>
            {checkIn.length > 0 ? <SegmentDonut segments={checkIn} centerLabel={t("rpCheckInCenter")} /> : <p className={EMPTY}>{t("uiNoDataForFilters")}</p>}
          </ChartCard>
          <ChartCard title={t("rpArrivalTitle")} delay={160}>
            {arrivals.length > 0 ? <ColumnChart rows={arrivals} height={200} /> : <p className={EMPTY}>{t("uiNoDataForFilters")}</p>}
          </ChartCard>
        </div>
      </div>

      <div className={`space-y-5 print:space-y-3 ${ageClass}`}>
        <div className="grid gap-5 grid-cols-1 lg:grid-cols-2 print:grid-cols-2 print:gap-3">
          <ChartCard title={t("attendanceByAgeGroup")} delay={230}>
            {(() => {
              const pick = onAgeSelect ? (i: number) => {
                // Only real age groups can be used as a filter (not "No birth date" etc.).
                if (ageSorted[i].filterable === false) return;
                const g = String(ageSorted[i].group);
                onAgeSelect(g.toLowerCase() === ageGroup.toLowerCase() ? "" : g);
              } : undefined;
              const sel = ageSelected >= 0 ? ageSelected : null;
              return ageRows.length >= 2 ? (
                <ColumnChart rows={ageRows} selectedIndex={sel} onSelect={pick} />
              ) : (
                <RankedBars rows={ageRows} color={CHART_SOFT_DEEP[0]} emptyText={t("uiNoDataForFilters")} selectedIndex={sel} onSelect={pick} />
              );
            })()}
          </ChartCard>
          <ChartCard title={t("rpGenderTitle")} delay={300}>
            {genderSegments.length > 0 ? <SegmentDonut segments={genderSegments} centerLabel={t("rpMetricAttendees")} /> : <p className={EMPTY}>{t("uiNoDataForFilters")}</p>}
          </ChartCard>
        </div>
        <div className="grid gap-5 grid-cols-1 lg:grid-cols-2 print:grid-cols-2 print:gap-3">
          <ChartCard title={t("rpPurokTitle")} delay={370}>
            <RankedBars rows={purokRows} showShare={false} maxValue={100} color={CHART_SOFT_DEEP[0]} emptyText={t("uiNoDataForFilters")} />
          </ChartCard>
          <ChartCard title={t("rpGroupTitle")} delay={440}>
            <RankedBars rows={groupRows} showShare={false} maxValue={100} color={CHART_COLORS[2]} emptyText={t("uiNoDataForFilters")} />
          </ChartCard>
        </div>
      </div>
    </>
  );
}

/** Three short lists for the staff: who to visit, who needs a new QR ID, and how coming events may turn out. */
export function FollowUpCards({ t, data, className }: { t: T; data: any; className: string }) {
  const insights = data?.insights ?? {};
  const absentees = insights.absentees ?? { total: 0, rows: [] };
  const manual = insights.manual_users ?? { total: 0, rows: [] };
  const forecast: any[] = insights.forecast ?? [];
  const more = (list: { total: number; rows: any[] }) =>
    list.total > list.rows.length ? <p className="mt-3 text-xs text-white/40 print:text-gray-500">{t("rpShowingFirst").replace("{a}", String(list.rows.length)).replace("{b}", String(list.total))}</p> : null;
  const row = "print:break-inside-avoid flex items-start justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-sm print:border-gray-100 print:bg-gray-50";
  const name = "font-semibold text-white print:text-gray-800";
  const small = "text-xs text-white/45 print:text-gray-500";
  const none = "rounded-2xl border border-[#4FBEB0]/25 bg-[#4FBEB0]/[0.07] px-4 py-3 text-sm text-[#7DD8CB] print:border-teal-100 print:bg-teal-50 print:text-teal-700";

  return (
    <div className={`space-y-5 print:space-y-3 ${className}`}>
      <ChartCard title={t("rpVisitTitle")} desc={t("rpVisitDesc")}>
        {absentees.rows.length === 0 ? (
          <p className={none}>{t("rpVisitNone")}</p>
        ) : (
          <>
            <div className="grid gap-2 grid-cols-1 lg:grid-cols-2 print:grid-cols-2">
              {absentees.rows.map((r: any, i: number) => (
                <div key={`${r.user_code}-${i}`} className={row}>
                  <div className="min-w-0">
                    <p className={`truncate ${name}`}>{r.name}</p>
                    <p className={small}>{[r.purok, r.contact_number].filter(Boolean).join(" · ")}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-red-500/15 px-2.5 py-0.5 text-xs font-bold text-red-300 print:bg-red-50 print:text-red-600">{t("rpVisitMissed").replace("{n}", String(r.missed))}</span>
                </div>
              ))}
            </div>
            {more(absentees)}
          </>
        )}
      </ChartCard>

      <div className="grid gap-5 grid-cols-1 lg:grid-cols-2 print:grid-cols-2 print:gap-3">
        <ChartCard title={t("rpManualTitle")} desc={t("rpManualDesc")}>
          {manual.rows.length === 0 ? (
            <p className={none}>{t("rpManualNone")}</p>
          ) : (
            <>
              <div className="space-y-2">
                {manual.rows.map((r: any, i: number) => (
                  <div key={`${r.user_code}-${i}`} className={row}>
                    <div className="min-w-0">
                      <p className={`truncate ${name}`}>{r.name}</p>
                      <p className={small}>{r.purok}</p>
                    </div>
                    <span className="shrink-0 rounded-full bg-[#F5C451]/15 px-2.5 py-0.5 text-xs font-bold text-[#F5C451] print:bg-amber-50 print:text-amber-700">{t("rpManualTimes").replace("{n}", String(r.count))}</span>
                  </div>
                ))}
              </div>
              {more(manual)}
            </>
          )}
        </ChartCard>

        <ChartCard title={t("rpForecastTitle")} desc={t("rpForecastDesc")} delay={90}>
          {forecast.length === 0 ? (
            <p className={none}>{t("rpForecastNone")}</p>
          ) : (
            <div className="space-y-2">
              {forecast.map((f: any) => (
                <div key={f.id} className={row}>
                  <div className="min-w-0">
                    <p className={`truncate ${name}`}>{f.name}</p>
                    <p className={small}>{f.date} · {t("rpForecastRegistered")}: {f.registered}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    {f.expected === null ? (
                      <p className="max-w-[9rem] text-xs text-white/45 print:text-gray-500">{t("rpForecastNotEnough")}</p>
                    ) : (
                      <>
                        <p className="text-lg font-black leading-none text-white print:text-[#005f63]">{f.expected}</p>
                        <p className="mt-0.5 text-[10px] uppercase tracking-wide text-white/40 print:text-gray-500">{t("rpForecastExpected")}</p>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </ChartCard>
      </div>
    </div>
  );
}

// ── Budget ──────────────────────────────────────────────────────────────────

export function BudgetCharts({ t, data, previous, money }: { t: T; data: any; previous: any; money: (n: any) => string }) {
  const [metric, setMetric] = useState("amount");
  const counts = data?.status_counts ?? { within: 0, near: 0, over: 0 };
  const perEvent: any[] = data?.per_event ?? [];
  const metrics = [
    { key: "amount", label: t("rpMetricSpent"), format: (n: number) => money(n), integer: false },
    { key: "entries", label: t("rpMetricEntries"), format: (n: number) => String(n), integer: true },
  ];
  const active = metrics.find((m) => m.key === metric) ?? metrics[0];
  // Money spent for each person who came, highest first -- shows which events cost the most per resident.
  const costRows = perEvent
    .filter((e) => e.cost_per_attendee !== null && e.cost_per_attendee !== undefined)
    .sort((a, b) => Number(b.cost_per_attendee) - Number(a.cost_per_attendee))
    .slice(0, 8)
    .map((e) => ({ label: e.name, value: Number(e.cost_per_attendee), valueLabel: money(e.cost_per_attendee), sub: e.date }));

  return (
    <div className="space-y-4 print:space-y-3">
      <div className="grid gap-4 grid-cols-1 lg:grid-cols-3 print:grid-cols-3 print:gap-3">
        <ChartCard
          className="lg:col-span-2 print:col-span-2"
          title={t("rpSpendTrendTitle")}
          right={<MetricTabs value={metric} onChange={setMetric} options={metrics.map((m) => ({ key: m.key, label: m.label }))} />}
        >
          <TrendBody t={t} trend={data?.trend} prev={previous?.trend} metric={active.key} label={active.label} format={active.format} integer={active.integer} />
        </ChartCard>
        <ChartCard title={t("rpBudgetStatusTitle")} delay={90}>
          <SegmentDonut
            segments={[
              { label: t("rptBSWithin"), value: counts.within, color: CHART_COLORS[0] },
              { label: t("rptBSNear"), value: counts.near, color: CHART_COLORS[1] },
              { label: t("rptBSOver"), value: counts.over, color: CHART_COLORS[3] },
            ]}
            centerLabel={t("rpEventsCenter")}
          />
        </ChartCard>
      </div>
      {costRows.length > 0 && (
        <ChartCard title={t("rpKpiCostPerPerson")} delay={160}>
          <RankedBars rows={costRows} showShare={false} scaleToMax color={CHART_SOFT_DEEP[0]} emptyText={t("uiNoDataForFilters")} />
        </ChartCard>
      )}
    </div>
  );
}

// ── Membership ──────────────────────────────────────────────────────────────

export function MembershipCharts({ t, data, className }: { t: T; data: any; className: string }) {
  const list: any[] = [...(data?.per_membership ?? [])].sort((a, b) => b.member_count - a.member_count);
  if (list.length === 0) return null;

  // Part-to-whole: each program's share of all enrollments (top 5 + the rest).
  const top = list.slice(0, 5);
  const rest = list.slice(5).reduce((a, m) => a + Number(m.member_count), 0);
  const segments = [
    ...top.map((m, i) => ({ label: m.name, value: Number(m.member_count), color: CHART_SOFT_DEEP[i % CHART_SOFT_DEEP.length] })),
    ...(rest > 0 ? [{ label: t("rpOthersLabel"), value: rest, color: CHART_SOFT_NEUTRAL }] : []),
  ];

  return (
    <div className={className}>
      <ChartCard title={t("rpEnrollTitle")}>
        <SegmentDonut segments={segments} centerLabel={t("membersLabel")} />
      </ChartCard>
    </div>
  );
}

// ── Inventory ───────────────────────────────────────────────────────────────

const CONDITION_COLORS: Record<string, string> = {
  New: "#35a597", Good: "#3987e5", Fair: "#b98a22", Poor: "#d9654f", Lost: "#9085e9",
};

export function InventoryCharts({ t, data, conditionLabel, className }: { t: T; data: any; conditionLabel: (c: string) => string; className: string }) {
  const byCondition: any[] = data?.by_condition ?? [];
  const locations: any[] = data?.by_location ?? [];
  const rows = locations.slice(0, 8).map((l) => ({
    label: l.label === "No location" ? t("rpNoLocation") : l.label,
    value: Number(l.units),
    sub: t("rpItemsCount").replace("{n}", String(l.items)),
  }));
  const rest = locations.slice(8).reduce((a, l) => a + Number(l.units), 0);
  if (rest > 0) rows.push({ label: t("rpOthersLabel"), value: rest, sub: "" });

  return (
    <div className={`grid gap-4 grid-cols-1 lg:grid-cols-2 print:grid-cols-2 print:gap-3 ${className}`}>
      <ChartCard title={t("rpConditionMixTitle")}>
        <SegmentDonut
          segments={byCondition.map((c) => ({ label: conditionLabel(c.condition), value: Number(c.quantity), color: CONDITION_COLORS[c.condition] ?? CHART_PREVIOUS }))}
          centerLabel={t("rpTotalUnits")}
        />
      </ChartCard>
      <ChartCard title={t("rpKeptTitle")} delay={90}>
        <RankedBars rows={rows} showShare={false} scaleToMax color={CHART_SOFT_DEEP[0]} emptyText={t("uiNoDataForFilters")} />
      </ChartCard>
    </div>
  );
}
