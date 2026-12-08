// The "Message" that opens a printed report: what the report is, the main numbers,
// and -- only -- the parts that are actually included in this printout.
// English-only on purpose (printed reports are always English, like the PDF and
// Word exports). Mirrors ReportController::buildReportMessage() on the server,
// so keep the two in step.

export type ReportKind = "attendance" | "membership" | "budget" | "inventory";

interface Input {
  type: ReportKind;
  title: string;
  data: any;
  /** Section keys that are included in the printout (any order). */
  sections: string[];
  /** Plain-English description of the filters, e.g. "events held from October 1, 2026 to October 31, 2026". */
  scope: string;
  printedOn: string;
  /** How many events get a full attendee list (attendance "records" section). */
  recordEventCount: number;
}

const peso = (n: unknown) => "₱" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (n: unknown) => (Number(n) || 0).toLocaleString("en-US");
const count = (n: unknown, one: string, many: string) => `${num(n)} ${Number(n) === 1 ? one : many}`;

const TOPIC: Record<ReportKind, string> = {
  attendance: "who joined the barangay events and activities",
  membership: "how many residents are enrolled in each membership",
  budget: "the money approved and spent for the barangay events",
  inventory: "the barangay equipment and supplies, and what condition they are in",
};

const ORDER: Record<ReportKind, string[]> = {
  attendance: ["summary", "charts", "age", "followup", "events", "records"],
  membership: ["summary", "memberships"],
  budget: ["summary", "overBudget", "perEvent", "expenses", "topExpenses", "noBudget"],
  inventory: ["summary", "condition", "items"],
};

export function formatReportDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
}

/** "events held from X to Y" style scope for the date-ranged reports. */
export function dateRangeScope(from: string, to: string): string {
  if (from && to) return from === to ? `events held on ${formatReportDate(from)}` : `events held from ${formatReportDate(from)} to ${formatReportDate(to)}`;
  if (from) return `events held from ${formatReportDate(from)} onward`;
  if (to) return `events held up to ${formatReportDate(to)}`;
  return "all recorded events";
}

export function buildReportMessage({ type, title, data, sections, scope, printedOn, recordEventCount }: Input): string[] {
  const s = data?.summary ?? {};
  const insights = data?.insights ?? {};
  const included = ORDER[type].filter((k) => sections.includes(k));
  const paragraphs: string[] = [`This is the ${title} of Barangay Piao. It shows ${TOPIC[type]}. It covers ${scope}.`];

  if (included.includes("summary")) {
    if (type === "attendance") {
      const rating = s.average_feedback_rating != null ? ` Residents rated the ${scope.startsWith('the event "') ? "event" : "events"} ${s.average_feedback_rating} out of 5.` : "";
      paragraphs.push(
        scope.startsWith('the event "')
          ? `${count(insights.held_attended, "resident", "residents")} attended out of ${num(insights.held_eligible)} registered (${s.attendance_percentage ?? 0}%).${rating}`
          : `${count(s.total_events, "event was", "events were")} held. Residents attended ${num(insights.held_attended)} times out of ${num(insights.held_eligible)} registered places (${s.attendance_percentage ?? 0}%).${rating}`
      );
    } else if (type === "membership") {
      paragraphs.push(`There are ${count(s.total_memberships, "membership", "memberships")} with ${count(s.total_assignments, "enrolled resident", "enrolled residents")}.`);
    } else if (type === "budget") {
      paragraphs.push(
        `The approved budget is ${peso(s.total_approved_budget)}. ${peso(s.total_expenses)} was spent (${s.utilization_percentage ?? 0}%), and ${peso(s.total_remaining)} is left. ` +
          (Number(s.events_over_budget) > 0
            ? `${count(s.events_over_budget, "event went", "events went")} over budget by ${peso(s.total_over_amount)} in all.`
            : "No event went over budget.")
      );
    } else {
      paragraphs.push(`There are ${count(s.total_items, "item", "items")}, with ${count(s.total_quantity, "unit", "units")} in all. ${s.usable_percentage ?? 0}% of the units are in usable condition.`);
    }
  }

  const phrases: Record<ReportKind, Record<string, string>> = {
    attendance: {
      summary: "the main numbers",
      charts: "attendance over time, how residents checked in, and when they arrived",
      age: "who attended, by age, gender, purok and group",
      followup: "residents to visit and the expected turnout of coming events",
      events: "attendance for each event",
      records: `the list of residents for ${recordEventCount === 1 ? "the event" : `each of the ${recordEventCount} events`}, showing who was present or absent`,
    },
    membership: {
      summary: "the main numbers",
      memberships: "the members of each membership, its turnout, and who can join",
    },
    budget: {
      summary: "the main numbers and the cost per person who attended",
      overBudget: "events that went over budget",
      perEvent: "the approved budget, money spent and money left for each event",
      expenses: "every expense for each event",
      topExpenses: "the biggest expenses",
      noBudget: "events with no approved budget",
    },
    inventory: {
      summary: "the main numbers",
      condition: "the items by condition and where they are kept",
      items: "the full list of items with their condition and quantity",
    },
  };
  const parts = included.map((k) => phrases[type][k]);
  if (parts.length > 0) {
    const last = parts.pop() as string;
    const list = parts.length === 0 ? last : parts.length === 1 ? `${parts[0]} and ${last}` : `${parts.join(", ")}, and ${last}`;
    paragraphs.push(`It includes ${list}.`);
  }

  paragraphs.push(`All numbers come from the records in Piao Connect as of ${printedOn}.`);
  return paragraphs;
}
