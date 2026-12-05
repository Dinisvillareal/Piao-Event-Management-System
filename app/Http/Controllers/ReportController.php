<?php

namespace App\Http\Controllers;

use App\Support\BarangayOfficials;
use App\Models\AgeBracket;
use App\Models\Event;
use App\Models\EventAttendance;
use App\Models\EventExpense;
use App\Models\Feedback;
use App\Models\InventoryItem;
use App\Models\GeneratedReport;
use App\Models\Membership;
use App\Models\User;
use Barryvdh\DomPDF\Facade\Pdf;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use App\Support\ChartCanvas;
use App\Support\ReportChartCards;
use PhpOffice\PhpWord\PhpWord;
use PhpOffice\PhpWord\Settings as PhpWordSettings;

class ReportController extends Controller
{
    /**
     * Adviser recommendation: "Filtering (First) Data Analytics — Date,
     * Summary — Attendance, Percentage" + "What Events usually happen per
     * year / attendees" + "Profiling (Filter for Age)".
     *
     * Also fulfils UC-10 (Generate Printable Reports) — the frontend Reports
     * view renders this as charts/cards and offers a print button.
     *
     * Query params: date_from, date_to, membership_id, age_group
     */
    public function attendanceSummary(Request $request)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $data = $this->buildAttendanceData($request);
        $data['previous'] = $request->boolean('compare')
            ? $this->previousPeriod($request, fn ($r) => $this->buildAttendanceData($r))
            : null;
        $data['generated_at'] = now()->toIso8601String();

        return response()->json($data);
    }

    /**
     * Data-only version of attendanceSummary() -- extracted so the JSON
     * endpoint above (used by the on-screen Reports view) and the Word/PDF
     * export endpoints below (see exportPdf/exportWord) share exactly one
     * source of truth for "what an attendance report contains" instead of
     * two copies of the same query logic drifting apart over time.
     */
    private function buildAttendanceData(Request $request): array
    {
        $dateFrom = $request->filled('date_from') ? $request->date_from : null;
        $dateTo = $request->filled('date_to') ? $request->date_to : null;
        $membershipId = $request->filled('membership_id') ? (int) $request->membership_id : null;
        $ageGroup = $request->filled('age_group') ? trim((string) $request->age_group) : null;

        $eventsQuery = Event::withoutTrashed();
        if ($dateFrom) $eventsQuery->whereDate('event_start', '>=', $dateFrom);
        if ($dateTo) $eventsQuery->whereDate('event_start', '<=', $dateTo);
        if ($membershipId) $eventsQuery->whereJsonContains('membership_ids', $membershipId);
        // Single-event report (the "Generate Report" button on an event's detail view).
        if ($request->filled('event_id')) $eventsQuery->where('id', (int) $request->event_id);

        $events = $eventsQuery->orderBy('event_start')->get();

        $eventIds = $events->pluck('id');

        // One rule for "who is in this age group", shared with the Residents list: the
        // staff-set age brackets (see AgeBracket). A report only READS data -- it never
        // creates attendance rows -- so two people running it get the same numbers.
        $inAgeGroup = fn ($userQuery) => $ageGroup ? AgeBracket::applyToUserQuery($userQuery, $ageGroup) : null;

        $attendanceQuery = EventAttendance::whereIn('event_id', $eventIds)->with('user');
        if ($ageGroup) {
            $attendanceQuery->whereHas('user', $inAgeGroup);
        }
        $attendances = $attendanceQuery->get();

        // Events that have not ended yet: anyone newly eligible (for example a resident
        // registered after the event was posted) has no attendance row yet. They are
        // counted here as expected attendees, in memory only, so the eligible count
        // matches the real list without writing anything.
        foreach ($events as $ev) {
            if ($ev->event_end && strtotime((string) $ev->event_end) <= time()) {
                continue;
            }
            $missingIds = $ev->missingAttendanceUserIds();
            if (!$missingIds) {
                continue;
            }
            $missingUsers = User::whereIn('id', $missingIds)
                ->when($ageGroup, fn ($q) => $inAgeGroup($q))
                ->get();
            foreach ($missingUsers as $u) {
                $row = new EventAttendance(['event_id' => $ev->id, 'user_id' => $u->id, 'status' => 'missed']);
                $row->setRelation('user', $u);
                $attendances->push($row);
            }
        }

        // Eligible = everyone expected at the event who is in the chosen age group
        // (all of them when no age group is chosen).
        $totalEligible = $attendances->count();

        // Attended = Complete + Incomplete (any sign-in and/or sign-out on record).
        $attendedCount = $attendances->filter(fn ($a) => $a->time_in || $a->time_out)->count();
        $percentage = $totalEligible > 0 ? round(($attendedCount / $totalEligible) * 100, 1) : 0;

        // Optional attendee lists (the "Event Attendance Records" section):
        // only built when asked for, and only for the requested events, so
        // the on-screen summary stays light.
        $includeAttendees = $request->boolean('include_attendees');
        $eventIdFilter = $this->parseIdList($request->input('event_ids'));
        $attendeeFilter = in_array($request->input('attendee_filter'), ['present', 'absent'], true)
            ? $request->input('attendee_filter')
            : 'all';

        $perEvent = $events->map(function ($event) use ($attendances, $includeAttendees, $eventIdFilter, $attendeeFilter) {
            $eventAttendances = $attendances->where('event_id', $event->id);
            $eligible = $eventAttendances->count();
            $attended = $eventAttendances->filter(fn ($a) => $a->time_in || $a->time_out)->count();
            $status = $this->eventStatusLabel($event);

            $row = [
                'id' => $event->id,
                'name' => $event->name,
                'date' => optional($event->event_start)->format('Y-m-d'),
                'start_time' => optional($event->event_start)->format('g:i A'),
                'end_time' => optional($event->event_end)->format('g:i A'),
                'location' => $event->location,
                'description' => $event->description,
                'status' => $status,
                'memberships' => $event->memberships->pluck('name')->values(),
                'eligible' => $eligible,
                'attended' => $attended,
                'absent' => max(0, $eligible - $attended),
                'percentage' => $eligible > 0 ? round(($attended / $eligible) * 100, 1) : 0,
                'approved_budget' => $event->approved_budget,
                'total_expenses' => $event->total_expenses,
                'average_rating' => $event->average_rating,
            ];

            if ($includeAttendees && ($eventIdFilter === null || in_array($event->id, $eventIdFilter, true))) {
                $row['attendees'] = $eventAttendances
                    ->filter(function ($a) use ($attendeeFilter) {
                        if ($attendeeFilter === 'present') return (bool) ($a->time_in || $a->time_out);
                        if ($attendeeFilter === 'absent') return !($a->time_in || $a->time_out);
                        return true;
                    })
                    ->sortBy(fn ($a) => mb_strtolower(($a->user->last_name ?? '') . ' ' . ($a->user->first_name ?? '')))
                    ->values()
                    ->map(function ($a) use ($status) {
                        $u = $a->user;
                        $middle = $u && $u->middle_name ? ' ' . mb_substr($u->middle_name, 0, 1) . '.' : '';

                        return [
                            // A not-yet-saved row (expected attendee) has no id of its own: use a unique negative number.
                            'id' => $a->id ?? -(int) $a->user_id,
                            'user_code' => $u->user_code ?? null,
                            'name' => $u ? trim(($u->last_name ?? '') . ', ' . ($u->first_name ?? '') . $middle) : '—',
                            'age' => $u->age ?? null,
                            'age_group' => $u->age_group ?? null,
                            'gender' => $u->gender ?? null,
                            'contact_number' => $u->contact_number ?? null,
                            // Complete = signed in and out; Incomplete = only one of the two
                            // (never a plain "Absent" for someone who did scan); Absent = no scan.
                            'attendance' => ($a->time_in && $a->time_out)
                                ? 'Complete'
                                : (($a->time_in || $a->time_out) ? 'Incomplete' : ($status === 'Upcoming' ? 'Expected' : 'Absent')),
                            'time_in' => $a->time_in ? \Carbon\Carbon::parse($a->time_in)->format('g:i A') : null,
                            'time_out' => $a->time_out ? \Carbon\Carbon::parse($a->time_out)->format('g:i A') : null,
                        ];
                    })
                    ->all();
            }

            return $row;
        })->values();

        // "What Events usually happen per year" — event count grouped by month across all years present
        $perMonth = $events->groupBy(fn ($e) => optional($e->event_start)->format('Y-m'))
            ->map(fn ($group, $key) => ['month' => $key, 'events' => $group->count()])
            ->sortKeys()
            ->values();

        // Who attended, by age group. Built from the same groups the Residents list uses
        // (the staff-set age brackets), and not narrowed by the age filter so the chart
        // can show every group. People with no birth date, or whose age no group covers,
        // get their own bars so the bars always add up to everyone who attended.
        $attendedUsers = EventAttendance::whereIn('event_id', $eventIds)
            ->where(fn ($q) => $q->whereNotNull('time_in')->orWhereNotNull('time_out'))
            ->with('user:id,birth_date')
            ->get();
        $ageCounts = array_fill_keys(AgeBracket::groupLabels(), 0);
        $noBirthDate = 0;
        $outsideGroups = 0;
        foreach ($attendedUsers as $a) {
            $age = $a->user?->age;
            if ($age === null) {
                $noBirthDate++;
                continue;
            }
            $label = AgeBracket::labelForAge($age);
            if ($label === null) {
                $outsideGroups++;
            } else {
                $ageCounts[$label] = ($ageCounts[$label] ?? 0) + 1;
            }
        }
        $ageRangeText = [];
        foreach (AgeBracket::groupInfo() as [$gLabel, $gMin, $gMax]) {
            $ageRangeText[$gLabel] = $gMax === null ? "{$gMin}+" : "{$gMin}-{$gMax}";
        }
        $ageBreakdown = collect($ageCounts)->map(fn ($count, $label) => [
            'group' => $label,
            'label' => $label . (isset($ageRangeText[$label]) ? " ({$ageRangeText[$label]})" : ''),
            'range' => $ageRangeText[$label] ?? null,
            'attended' => $count,
            'filterable' => true,
        ])->values();
        if ($outsideGroups > 0) {
            $ageBreakdown->push(['group' => 'Outside the age groups', 'label' => 'Outside the age groups', 'range' => null, 'attended' => $outsideGroups, 'filterable' => false]);
        }
        if ($noBirthDate > 0) {
            $ageBreakdown->push(['group' => 'No birth date', 'label' => 'No birth date', 'range' => null, 'attended' => $noBirthDate, 'filterable' => false]);
        }

        $avgRating = Feedback::whereIn('event_id', $eventIds)->avg('rating');

        // Who showed up, by gender (same filters as everything else on the page).
        $gender = $attendances
            ->filter(fn ($a) => $a->time_in || $a->time_out)
            ->groupBy(fn ($a) => $a->user && $a->user->gender ? ucfirst(strtolower((string) $a->user->gender)) : 'Unspecified')
            ->map(fn ($group, $label) => ['label' => $label, 'value' => $group->count()])
            ->sortByDesc('value')
            ->values();

        // Attendance over time -- one point per day / week / month / year depending on how long the period is.
        $trend = $this->buildTrend(
            $this->safeDate($dateFrom),
            $this->safeDate($dateTo),
            $perEvent->pluck('date')->all(),
            ['events' => 0, 'attended' => 0, 'eligible' => 0],
            function (array &$bucket, int $i) use ($perEvent) {
                $row = $perEvent[$i];
                $bucket['events'] += 1;
                $bucket['attended'] += (int) $row['attended'];
                $bucket['eligible'] += (int) $row['eligible'];
            },
            fn (array $b) => $b + ['rate' => $b['eligible'] > 0 ? round($b['attended'] / $b['eligible'] * 100, 1) : 0]
        );

        return [
            'filters' => [
                'date_from' => $dateFrom,
                'date_to' => $dateTo,
                'membership_id' => $membershipId,
                'age_group' => $ageGroup,
            ],
            'summary' => [
                'total_events' => $events->count(),
                'total_eligible' => $totalEligible,
                'total_attended' => $attendedCount,
                'attendance_percentage' => $percentage,
                'average_feedback_rating' => $avgRating !== null ? round((float) $avgRating, 1) : null,
            ],
            'per_event' => $perEvent,
            'per_month' => $perMonth,
            'age_breakdown' => $ageBreakdown,
            'gender' => $gender,
            'trend' => $trend,
        ];
    }

    /** Upcoming / Ongoing / Past -- same rule the Events page and Budget page use. */
    private function eventStatusLabel(Event $event): string
    {
        $now = now();
        $start = $event->event_start;
        if (!$start) {
            return 'Upcoming';
        }
        $end = $event->event_end ?? $event->call_time_end ?? $start->copy()->endOfDay();
        if ($now->lt($start)) return 'Upcoming';
        if ($now->gt($end)) return 'Past';
        return 'Ongoing';
    }

    /** "1,2,3" or [1,2,3] -> [1,2,3]; null when nothing was sent. */
    private function parseIdList($value): ?array
    {
        if ($value === null || $value === '' || $value === []) {
            return null;
        }
        $list = is_array($value) ? $value : explode(',', (string) $value);
        $ids = array_values(array_unique(array_filter(array_map('intval', $list))));

        return $ids ?: null;
    }

    /**
     * UC-10 report type "membership" — how many residents belong to each
     * membership, plus each membership's eligibility rules (age bracket /
     * civil status / gender), so staff can see enrollment at a glance.
     *
     * Query params: membership_id (optional, narrows to a single membership)
     */
    public function membershipSummary(Request $request)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $data = $this->buildMembershipData($request);
        $data['generated_at'] = now()->toIso8601String();

        return response()->json($data);
    }

    private function buildMembershipData(Request $request): array
    {
        $membershipId = $request->filled('membership_id') ? (int) $request->membership_id : null;

        $query = Membership::withoutTrashed()
            ->where('is_active', true)
            ->with(['eligibleAgeBrackets', 'eligibleCivilStatus', 'eligibleCurrentStatus'])
            ->withCount('users');

        if ($membershipId) {
            $query->where('id', $membershipId);
        }

        $memberships = $query->orderBy('name')->get();

        $perMembership = $memberships->map(function ($m) {
            return [
                'id' => $m->id,
                'name' => $m->name,
                'member_count' => $m->users_count,
                'eligible_age_bracket' => $m->eligibleAgeBrackets->pluck('label')->implode(', ') ?: null,
                'eligible_civil_status' => $m->eligibleCivilStatus?->label,
                'eligible_current_status' => $m->eligibleCurrentStatus?->label,
                'eligible_gender' => $m->eligible_gender,
            ];
        })->values();

        return [
            'summary' => [
                'total_memberships' => $memberships->count(),
                'total_assignments' => $memberships->sum('users_count'),
            ],
            'per_membership' => $perMembership,
        ];
    }

    /**
     * UC-10 report type "budget" — approved budget vs. actual expenses per
     * event, so staff can see which events are over budget at a glance.
     *
     * Query params: date_from, date_to (filters by the event's start date),
     * event_id (narrows to a single event -- takes priority over the date
     * range, since picking one specific event answers a different question
     * than picking a range)
     */
    public function budgetSummary(Request $request)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $data = $this->buildBudgetData($request);
        $data['previous'] = $request->boolean('compare')
            ? $this->previousPeriod($request, fn ($r) => $this->buildBudgetData($r))
            : null;
        $data['generated_at'] = now()->toIso8601String();

        return response()->json($data);
    }

    private function buildBudgetData(Request $request): array
    {
        $dateFrom = $request->filled('date_from') ? $request->date_from : null;
        $dateTo = $request->filled('date_to') ? $request->date_to : null;
        $eventId = $request->filled('event_id') ? (int) $request->event_id : null;

        $eventsQuery = Event::withoutTrashed();
        if ($eventId) {
            $eventsQuery->where('id', $eventId);
        } else {
            if ($dateFrom) $eventsQuery->whereDate('event_start', '>=', $dateFrom);
            if ($dateTo) $eventsQuery->whereDate('event_start', '<=', $dateTo);
        }

        $allEvents = $eventsQuery->orderBy('event_start')->get();
        $events = $allEvents->filter(fn ($e) => $e->approved_budget !== null)->values();
        $unbudgetedEvents = $allEvents->filter(fn ($e) => $e->approved_budget === null)->values();
        $eventIds = $allEvents->pluck('id');

        // Every expense entry for these events, grouped by event, with the
        // recorder's name resolved from their user code.
        $expenseRows = EventExpense::whereIn('event_id', $eventIds)
            ->orderBy('created_at')
            ->orderBy('id')
            ->get()
            ->groupBy('event_id');
        $codes = $expenseRows->flatten(1)->pluck('recorded_by')->filter()->unique()->values();
        $people = \App\Models\User::whereIn('user_code', $codes)->get(['user_code', 'first_name', 'last_name'])->keyBy('user_code');
        $expensesFor = function ($event) use ($expenseRows, $people) {
            return ($expenseRows->get($event->id) ?? collect())->map(function ($x) use ($people) {
                $who = $x->recorded_by ? $people->get($x->recorded_by) : null;

                return [
                    'item' => $x->item,
                    'amount' => (float) $x->amount,
                    'notes' => $x->notes,
                    'recorded_by' => $who ? trim($who->first_name . ' ' . $who->last_name) : ($x->recorded_by ?: null),
                    'date' => optional($x->created_at)->format('Y-m-d'),
                ];
            })->values()->all();
        };

        $perEvent = $events->map(function ($event) use ($expensesFor) {
            $approved = (float) $event->approved_budget;
            $spent = (float) $event->total_expenses;
            $utilization = $approved > 0 ? round(($spent / $approved) * 100, 1) : ($spent > 0 ? 100.0 : 0.0);
            $expenses = $expensesFor($event);

            return [
                'id' => $event->id,
                'name' => $event->name,
                'date' => optional($event->event_start)->format('Y-m-d'),
                'event_status' => $this->eventStatusLabel($event),
                'approved_budget' => $approved,
                'total_expenses' => $spent,
                'remaining' => round($approved - $spent, 2),
                'over_by' => round(max(0, $spent - $approved), 2),
                'utilization' => $utilization,
                'is_over_budget' => $spent > $approved,
                'budget_status' => $spent > $approved ? 'Over budget' : ($utilization >= 90 ? 'Near limit' : 'Within budget'),
                'expense_count' => count($expenses),
                'expenses' => $expenses,
            ];
        })->values();

        $overBudget = $perEvent->where('is_over_budget', true)->sortByDesc('over_by')->values();

        $unbudgeted = $unbudgetedEvents->map(function ($event) use ($expensesFor) {
            $expenses = $expensesFor($event);

            return [
                'id' => $event->id,
                'name' => $event->name,
                'date' => optional($event->event_start)->format('Y-m-d'),
                'event_status' => $this->eventStatusLabel($event),
                'total_expenses' => round((float) $event->total_expenses, 2),
                'expense_count' => count($expenses),
                'expenses' => $expenses,
            ];
        })->values();

        $topExpenses = EventExpense::whereIn('event_id', $eventIds)
            ->orderByDesc('amount')
            ->limit(10)
            ->get(['event_id', 'item', 'amount'])
            ->map(fn ($e) => [
                'event_name' => optional($allEvents->firstWhere('id', $e->event_id))->name,
                'item' => $e->item,
                'amount' => (float) $e->amount,
            ])
            ->values();

        $totalApproved = round($events->sum('approved_budget'), 2);
        $totalSpent = round($perEvent->sum('total_expenses'), 2);

        // Spending over time: every expense entry, placed on the day it was recorded.
        $allExpenses = $expenseRows->flatten(1)->values();
        $trend = $this->buildTrend(
            $eventId ? null : $this->safeDate($dateFrom),
            $eventId ? null : $this->safeDate($dateTo),
            $allExpenses->map(fn ($x) => optional($x->created_at)->format('Y-m-d'))->all(),
            ['amount' => 0.0, 'entries' => 0],
            function (array &$bucket, int $i) use ($allExpenses) {
                $bucket['amount'] = round($bucket['amount'] + (float) $allExpenses[$i]->amount, 2);
                $bucket['entries'] += 1;
            },
            fn (array $b) => $b
        );

        return [
            'summary' => [
                'total_events' => $events->count(),
                'total_approved_budget' => $totalApproved,
                'total_expenses' => $totalSpent,
                'total_remaining' => round($perEvent->sum('remaining'), 2),
                'events_over_budget' => $overBudget->count(),
                'total_over_amount' => round($overBudget->sum('over_by'), 2),
                'events_near_limit' => $perEvent->where('budget_status', 'Near limit')->count(),
                'utilization_percentage' => $totalApproved > 0 ? round(($totalSpent / $totalApproved) * 100, 1) : 0,
                'total_expense_entries' => $perEvent->sum('expense_count') + $unbudgeted->sum('expense_count'),
                'events_without_budget' => $unbudgeted->count(),
                'unbudgeted_spent' => round($unbudgeted->sum('total_expenses'), 2),
            ],
            'status_counts' => [
                'within' => $perEvent->where('budget_status', 'Within budget')->count(),
                'near' => $perEvent->where('budget_status', 'Near limit')->count(),
                'over' => $overBudget->count(),
            ],
            'per_event' => $perEvent,
            'over_budget' => $overBudget,
            'unbudgeted' => $unbudgeted,
            'top_expenses' => $topExpenses,
            'trend' => $trend,
        ];
    }

    /**
     * UC-10 report type "inventory" — barangay asset counts grouped by
     * condition, plus the full item list for the printable report.
     *
     * Query params: condition (optional, narrows to one condition)
     */
    public function inventorySummary(Request $request)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $data = $this->buildInventoryData($request);
        $data['generated_at'] = now()->toIso8601String();

        return response()->json($data);
    }

    private function conditionUnits(\App\Models\InventoryItem $item): array
    {
        $rows = [];
        foreach ($item->conditionCounts() as $label => $units) {
            if ($units > 0) {
                $rows[] = ['condition' => $label, 'units' => $units];
            }
        }

        return $rows ?: [['condition' => $item->condition, 'units' => 0]];
    }

    private function buildInventoryData(Request $request): array
    {
        $condition = $request->filled('condition') ? $request->condition : null;

        $query = InventoryItem::query();
        if ($condition) \App\Http\Controllers\InventoryController::applyConditionFilter($query, $condition);

        $items = $query->orderBy('name')->get();

        // An item can hold units in several conditions at once (e.g. 45 Good
        // + 15 New), so each condition counts the items that have units in it
        // and sums those units.
        $byCondition = collect(\App\Models\InventoryItem::CONDITION_COLUMNS)
            ->map(function ($column, $label) use ($items) {
                $has = $items->filter(fn ($i) => (int) $i->{$column} > 0);

                return ['condition' => $label, 'count' => $has->count(), 'quantity' => (int) $items->sum($column)];
            })
            ->filter(fn ($row) => $row['count'] > 0)
            ->values();

        return [
            'summary' => [
                'total_items' => $items->count(),
                'total_quantity' => $items->sum('quantity'),
                // Units written off, so the Inventory report can flag losses at a glance.
                'lost_units' => (int) $items->sum('lost_quantity'),
            ],
            'by_condition' => $byCondition,
            'items' => $items->map(fn ($i) => [
                'id' => $i->id,
                'name' => $i->name,
                'quantity' => $i->quantity,
                'condition' => $i->condition,
                // In-stock units per condition, non-empty ones only, e.g.
                // [['condition' => 'Good', 'units' => 45], ['condition' => 'New', 'units' => 15]].
                // An empty item shows its main condition with 0 units.
                'condition_units' => $this->conditionUnits($i),
                'storage_location' => $i->storage_location,
                'lost_quantity' => (int) $i->lost_quantity,
            ])->values(),
        ];
    }

    /**
     * UC-10 / official-record downloads (Word + PDF).
     *
     * Deliberately independent of the frontend's language switcher: an
     * official printed/exported barangay record must always read in
     * English no matter which language a staff member currently has the
     * on-screen UI set to -- other screens (like the Dashboard) are free to
     * stay translated, but these two endpoints never touch that system at
     * all. Every label below is a plain hardcoded English string.
     */
    /**
     * Same report as the PDF, as plain HTML for the browser's own print
     * dialog (desktop "Print"). Printing HTML lets @page margins be exact,
     * unlike a PDF printed from inside a frame.
     */
    public function exportHtml(Request $request)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $payload = $this->buildExportPayload($request, true);
        $payload['htmlMode'] = true;
        // The Generate Report drawer's live preview asks for the same page with preview=1 -- that is not a printout.
        if (!$request->boolean('preview')) {
            $this->recordGeneration($request, $payload, 'print');
        }

        return response(view('reports.export', $payload)->render(), 200, ['Content-Type' => 'text/html; charset=UTF-8']);
    }

    public function exportPdf(Request $request)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $payload = $this->buildExportPayload($request, true);
        $this->recordGeneration($request, $payload, 'pdf');

        $pdf = Pdf::loadView('reports.export', $payload)->setPaper('a4', 'portrait');

        // "Page X of Y" the same way a browser's own print dialog stamps
        // one on -- dompdf only fills in {PAGE_NUM}/{PAGE_COUNT} through
        // this canvas call (the plain text placeholder in the Blade view
        // is never substituted on its own), so the page has to already be
        // rendered before this runs, and Pdf::download()/output() below
        // are written to skip re-rendering once that's done.
        $pdf->render();
        $canvas = $pdf->getCanvas();
        $fontMetrics = $pdf->getFontMetrics();
        $font = $fontMetrics->getFont('DejaVu Sans');
        $footerSize = 8;
        // Bottom-right, right edge lined up with the page's right margin
        // (12mm, the same @page margin as export.blade.php and the browser
        // print view). The text is right-aligned by measuring a same-width
        // stand-in ("Page 00 of 12") because dompdf only substitutes the
        // real numbers at draw time; digits are the same width in DejaVu
        // Sans, so the stand-in is exact for every page of a given count.
        $pageCount = (string) $canvas->get_page_count();
        $footerWidth = $fontMetrics->getTextWidth(
            'Page ' . str_repeat('0', strlen($pageCount)) . ' of ' . $pageCount,
            $font,
            $footerSize
        );
        $canvas->page_text(
            $canvas->get_width() - (12 * 72 / 25.4) - $footerWidth,
            $canvas->get_height() - 34,
            'Page {PAGE_NUM} of {PAGE_COUNT}',
            $font,
            $footerSize,
            [0.55, 0.6, 0.6]
        );

        return $pdf->download(Str::slug($payload['reportTitle']) . '.pdf');
    }

    public function exportWord(Request $request)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        // PhpWord defaults to PHP's native `ZipArchive` class to write the
        // .docx (a .docx *is* a zip archive) -- on a PHP build without the
        // `zip` extension enabled (common on a fresh Windows/XAMPP/Laragon
        // install) that throws "Class ZipArchive not found" the moment
        // save() runs. PhpWord actually ships its own pure-PHP zip writer
        // (PCLZip) for exactly this case; switching to it here means this
        // export works regardless of whether the server's PHP build has the
        // zip extension compiled in, with no php.ini change or restart
        // needed.
        PhpWordSettings::setZipClass(PhpWordSettings::PCLZIP);

        // PhpWord does NOT escape text by default, so any "&", "<" or ">" in an
        // event name, expense note, resident name, etc. (e.g. "Chairs & Tables")
        // wrote invalid XML into the .docx and Word refused to open the file
        // ("Word experienced an error trying to open the file"). Turn escaping
        // on so every string is written as safe XML.
        PhpWordSettings::setOutputEscapingEnabled(true);

        $payload = $this->buildExportPayload($request, true);
        $this->recordGeneration($request, $payload, 'word');
        $phpWord = $this->buildWordDocument($payload);

        $fileName = Str::slug($payload['reportTitle']) . '.docx';
        $tempPath = tempnam(sys_get_temp_dir(), 'piao_report_');
        $phpWord->save($tempPath, 'Word2007');

        return response()->download($tempPath, $fileName, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ])->deleteFileAfterSend(true);
    }

    /**
     * Shared data + English-only copy for both export formats -- mirrors
     * what ReportsView.tsx's own printFilterSummary computes for the
     * on-screen letterhead, just hardcoded to English since there is no
     * language switcher on this code path.
     */
    private function buildExportPayload(Request $request, bool $withCharts = false, bool $withPrevious = false): array
    {
        $type = in_array($request->query('type'), ['attendance', 'membership', 'budget', 'inventory'], true)
            ? $request->query('type')
            : 'attendance';

        $titles = [
            'attendance' => 'Attendance Summary Report',
            'membership' => 'Membership Summary Report',
            'budget' => 'Budget Summary Report',
            'inventory' => 'Inventory Summary Report',
        ];

        // Which sections to include (print/export options). null = everything (except the long attendee lists, which are opt-in).
        $allowed = [
            'attendance' => ['summary', 'charts', 'age', 'events', 'records', 'message'],
            'membership' => ['summary', 'memberships', 'message'],
            'budget' => ['summary', 'overBudget', 'perEvent', 'expenses', 'topExpenses', 'noBudget', 'message'],
            'inventory' => ['summary', 'condition', 'items', 'message'],
        ][$type];
        $sections = null;
        if ($request->filled('sections')) {
            $picked = is_array($request->query('sections')) ? $request->query('sections') : explode(',', (string) $request->query('sections'));
            $sections = array_values(array_intersect($allowed, array_map('trim', $picked)));
        }

        // The attendee lists only exist when that section was explicitly picked.
        if ($type === 'attendance' && is_array($sections) && in_array('records', $sections, true)) {
            $request->merge(['include_attendees' => 1]);
        }

        $data = match ($type) {
            'membership' => $this->buildMembershipData($request),
            'budget' => $this->buildBudgetData($request),
            'inventory' => $this->buildInventoryData($request),
            default => $this->buildAttendanceData($request),
        };

        // The "over time" chart draws the period just before this one as a dashed line (the downloads did not carry it).
        if (($withCharts || $withPrevious) && in_array($type, ['attendance', 'budget'], true)) {
            try {
                $data['previous'] = $this->previousPeriod(
                    $request,
                    fn ($r) => $type === 'budget' ? $this->buildBudgetData($r) : $this->buildAttendanceData($r)
                );
            } catch (\Throwable $e) {
                $data['previous'] = null;
            }
        }

        $printedOn = now()->format('F j, Y');

        return [
            'type' => $type,
            'sections' => $sections,
            'reportTitle' => $titles[$type],
            'filterSummary' => $this->buildFilterSummaryLine($type, $request),
            'printedOn' => $printedOn,
            // Signature block: whoever is currently marked Barangay Captain /
            // Secretary on their resident record ("HON. ..."), or null if unset.
            'officials' => BarangayOfficials::current(),
            // The opening "I. MESSAGE" is optional: left out when the "message" section is unticked in Print & Export Options.
            'message' => ($sections === null || in_array('message', $sections, true))
                ? $this->buildReportMessage($type, $titles[$type], $data, $sections, $this->buildScopeText($type, $request), $printedOn)
                : [],
            'data' => $data,
            // The dial / donut / bar cards (only the PDF, print and Word pages draw them).
            'chartRows' => $withCharts ? ReportChartCards::build($type, $data) : [],
        ];
    }

    /** Plain-English description of what the filters cover, for the report's opening message. */
    private function buildScopeText(string $type, Request $request): string
    {
        $fmt = fn ($d) => \Illuminate\Support\Carbon::parse($d)->format('F j, Y');
        $range = function () use ($request, $fmt) {
            $from = $request->filled('date_from') ? $fmt($request->date_from) : null;
            $to = $request->filled('date_to') ? $fmt($request->date_to) : null;
            if ($from && $to) {
                return $from === $to ? "events held on {$from}" : "events held from {$from} to {$to}";
            }
            if ($from) {
                return "events held from {$from} onward";
            }
            if ($to) {
                return "events held up to {$to}";
            }

            return 'all recorded events';
        };

        if ($type === 'budget' && $request->filled('event_id')) {
            $event = Event::find((int) $request->event_id);

            return $event ? "the event \"{$event->name}\"" : $range();
        }
        if ($type === 'attendance' && $request->filled('event_id')) {
            $event = Event::find((int) $request->event_id);

            return $event ? "the event \"{$event->name}\"" : $range();
        }
        if ($type === 'attendance') {
            $text = $range();
            if ($request->filled('membership_id')) {
                $m = Membership::find((int) $request->membership_id);
                if ($m) {
                    $text .= ", limited to the \"{$m->name}\" membership";
                }
            }
            if ($request->filled('age_group')) {
                $text .= ', limited to the age group ' . trim((string) $request->age_group);
            }

            return $text;
        }
        if ($type === 'budget') {
            return $range();
        }
        if ($type === 'membership') {
            if ($request->filled('membership_id')) {
                $m = Membership::find((int) $request->membership_id);

                return $m ? "the \"{$m->name}\" membership" : 'all memberships';
            }

            return 'all memberships';
        }
        if ($request->filled('condition')) {
            return match ($request->condition) {
                'Lost' => 'inventory items with lost units',
                default => "inventory items in {$request->condition} condition",
            };
        }

        return 'all inventory items';
    }

    /**
     * The "Message" that opens the printed / PDF / Word report: what the
     * report is, the headline figures, and -- only -- the parts that are
     * actually included in this printout. Mirrors resources/js/lib/reportMessage.ts
     * (used by the browser print layout), so keep the two in step.
     *
     * @return string[] paragraphs
     */
    private function buildReportMessage(string $type, string $title, array $data, ?array $sections, string $scope, string $printedOn): array
    {
        $peso = fn ($n) => '₱' . number_format((float) $n, 2);
        $count = fn ($n, $one, $many) => number_format((float) $n) . ' ' . ((float) $n === 1.0 ? $one : $many);
        $s = $data['summary'] ?? [];

        $topic = [
            'attendance' => "the attendance of residents in the events and activities of the barangay",
            'membership' => "the enrollment of residents in the membership programs of the barangay",
            'budget' => "the approved budgets and the recorded expenses of the barangay's events",
            'inventory' => "the barangay's inventory of equipment and supplies and the condition of each item",
        ][$type];

        // Same defaults as the export: everything, except the (opt-in) attendee lists.
        $all = [
            'attendance' => ['summary', 'charts', 'age', 'events'],
            'membership' => ['summary', 'memberships'],
            'budget' => ['summary', 'overBudget', 'perEvent', 'expenses', 'topExpenses', 'noBudget'],
            'inventory' => ['summary', 'condition', 'items'],
        ][$type];
        $order = [
            'attendance' => ['summary', 'charts', 'age', 'events', 'records'],
            'membership' => ['summary', 'memberships'],
            'budget' => ['summary', 'overBudget', 'perEvent', 'expenses', 'topExpenses', 'noBudget'],
            'inventory' => ['summary', 'condition', 'items'],
        ][$type];
        $included = array_values(array_filter($order, fn ($k) => $sections === null ? in_array($k, $all, true) : in_array($k, $sections, true)));

        $paragraphs = [
            "This {$title} is prepared by the Barangay Piao office through the Piao Connect system to present {$topic}. It covers {$scope}.",
        ];

        if (in_array('summary', $included, true)) {
            $paragraphs[] = match ($type) {
                'attendance' => str_starts_with($scope, 'the event "')
                    // Single-event report: say it plainly instead of "1 event was held in this period".
                    ? 'For this event, ' . $count($s['total_attended'] ?? 0, 'resident has', 'residents have') . ' attended out of '
                        . $count($s['total_eligible'] ?? 0, 'eligible resident', 'eligible residents') . ', an attendance rate of ' . ($s['attendance_percentage'] ?? 0) . '%.'
                        . (isset($s['average_feedback_rating']) && $s['average_feedback_rating'] !== null ? ' Residents rated the event ' . $s['average_feedback_rating'] . ' out of 5 on average.' : '')
                    : $count($s['total_events'] ?? 0, 'event was', 'events were') . ' held in this period, with ' . $count($s['total_attended'] ?? 0, 'recorded attendance', 'recorded attendances')
                        . ' out of ' . $count($s['total_eligible'] ?? 0, 'eligible resident', 'eligible residents') . ', an overall attendance rate of ' . ($s['attendance_percentage'] ?? 0) . '%.'
                        . (isset($s['average_feedback_rating']) && $s['average_feedback_rating'] !== null ? ' Residents rated the events ' . $s['average_feedback_rating'] . ' out of 5 on average.' : ''),
                'membership' => 'The barangay maintains ' . $count($s['total_memberships'] ?? 0, 'membership program', 'membership programs') . ' with a total of ' . $count($s['total_assignments'] ?? 0, 'enrolled resident', 'enrolled residents') . '.',
                'budget' => 'The approved budget of the covered events totals ' . $peso($s['total_approved_budget'] ?? 0) . ', against recorded expenses of ' . $peso($s['total_expenses'] ?? 0)
                    . ' (' . ($s['utilization_percentage'] ?? 0) . '% used), leaving ' . $peso($s['total_remaining'] ?? 0) . ' unspent. '
                    . (($s['events_over_budget'] ?? 0) > 0
                        ? $count($s['events_over_budget'], 'event went', 'events went') . ' over budget by a combined ' . $peso($s['total_over_amount'] ?? 0) . '.'
                        : 'No event went over its approved budget.'),
                default => 'The inventory holds ' . $count($s['total_items'] ?? 0, 'item', 'items') . ' with a total of ' . $count($s['total_quantity'] ?? 0, 'unit', 'units') . ' in stock.',
            };
        }

        $recordEvents = collect($data['per_event'] ?? [])->filter(fn ($e) => is_array($e) && array_key_exists('attendees', $e))->count();
        $phrases = [
            'attendance' => [
                'summary' => 'a summary of the key attendance figures',
                'charts' => 'the number of events per month and the overall attendance rate',
                'age' => 'attendance by age group',
                'events' => 'a per-event breakdown of attendance',
                'records' => 'the attendance list of every resident for ' . ($recordEvents === 1 ? 'the event' : "each of the {$recordEvents} events") . ', showing who was present or absent and the time in and time out',
            ],
            'membership' => [
                'summary' => 'the total number of memberships and enrolled residents',
                'memberships' => 'the number of enrolled residents and the eligibility requirements of each membership',
            ],
            'budget' => [
                'summary' => 'the budget summary totals',
                'overBudget' => 'the list of events that went over budget',
                'perEvent' => 'the approved budget, spending and remaining balance of every event',
                'expenses' => 'the itemized expenses recorded for each event',
                'topExpenses' => 'the largest expenses',
                'noBudget' => 'the events that have no approved budget',
            ],
            'inventory' => [
                'summary' => 'the total number of items and units',
                'condition' => 'a breakdown of the items by condition',
                'items' => 'the complete list of inventory items with their condition and quantity',
            ],
        ][$type];
        $parts = array_map(fn ($k) => $phrases[$k], $included);
        if ($parts) {
            $last = array_pop($parts);
            $list = !$parts ? $last : (count($parts) === 1 ? $parts[0] . ' and ' . $last : implode(', ', $parts) . ', and ' . $last);
            $paragraphs[] = 'This report contains ' . $list . '.';
        }

        $paragraphs[] = "All figures are taken directly from the records encoded in Piao Connect as of {$printedOn} and are respectfully submitted for the information and guidance of the Barangay Council.";

        return $paragraphs;
    }

    private function buildFilterSummaryLine(string $type, Request $request): string
    {
        if (($type === 'budget' || $type === 'attendance') && $request->filled('event_id')) {
            $event = Event::find((int) $request->event_id);
            return $event ? "Event: {$event->name}" : 'Period: All Dates';
        }

        if ($type === 'attendance' || $type === 'budget') {
            $from = $request->filled('date_from') ? $request->date_from : null;
            $to = $request->filled('date_to') ? $request->date_to : null;
            $line = ($from || $to) ? 'Period: ' . ($from ?: 'Start') . ' – ' . ($to ?: 'Present') : 'Period: All Dates';
            if ($type === 'attendance') {
                if ($request->filled('membership_id')) {
                    $m = Membership::find((int) $request->membership_id);
                    if ($m) {
                        $line .= " · Membership: {$m->name}";
                    }
                }
                if ($request->filled('age_group')) {
                    $line .= ' · Age group: ' . trim((string) $request->age_group);
                }
            }
            return $line;
        }

        if ($type === 'membership') {
            if ($request->filled('membership_id')) {
                $m = Membership::find((int) $request->membership_id);
                return $m ? "Membership: {$m->name}" : 'All Memberships';
            }
            return 'All Memberships';
        }

        // inventory
        return $request->filled('condition') ? "Condition: {$request->condition}" : 'All Conditions';
    }

    /**
     * Builds the .docx equivalent of resources/views/reports/export.blade.php
     * (the PDF / print layout): same A4 page and margins, same letterhead
     * (seal + address left, system name and date right, heavy teal rule, title
     * row), same colored stat tiles, same framed chart cards, same two-up
     * record cards, same ruled tables, and the same signature + footer. Charts
     * and progress meters are drawn as small PNGs (GD) so they look like the
     * PDF's; on a PHP build without GD they fall back to shaded table cells.
     */
    private function buildWordDocument(array $payload): PhpWord
    {
        $phpWord = new PhpWord();
        $phpWord->setDefaultFontName('Calibri');
        $phpWord->setDefaultFontSize(10);
        $phpWord->setDefaultParagraphStyle(['spaceAfter' => 40, 'spaceBefore' => 0]);
        $phpWord->getDocInfo()->setTitle($payload['reportTitle'])->setCreator('Piao Connect')->setCompany('Barangay Piao');

        $W = self::WORD_WIDTH;
        $section = $phpWord->addSection([
            'pageSizeW' => 11906, 'pageSizeH' => 16838, 'orientation' => 'portrait',
            'marginLeft' => 680, 'marginRight' => 680, 'marginTop' => 794, 'marginBottom' => 1000,
            'footerHeight' => 420,
        ]);

        $this->addWordFooter($phpWord, $section);
        $this->addLetterhead($section, $payload);
        $this->addWordMessage($section, $payload['message'] ?? []);

        $data = $payload['data'];
        $sections = $payload['sections'] ?? null;
        $show = fn (string $key) => $sections === null || in_array($key, $sections, true);
        $showRecords = is_array($sections) && in_array('records', $sections, true);

        switch ($payload['type']) {
            case 'attendance':
                $s = $data['summary'];
                if ($show('summary')) {
                    $this->addStatTiles($section, [
                        [(string) $s['total_events'], 'Events in Range', '456F68'],
                        [(string) $s['total_attended'], 'Attendance Records', 'C6953C'],
                        [$s['attendance_percentage'] . '%', 'Attendance Rate', '2A423E'],
                        [$s['average_feedback_rating'] !== null ? (string) $s['average_feedback_rating'] : '—', 'Avg Feedback Rating', '8A3D2C'],
                    ]);
                }

                // "Events per Month" on its own row, then the dial and donut cards, like the printed page.
                if ($show('charts')) {
                    $this->addCardRow($section, [[100, function ($cell, $inner) use ($data) {
                        $this->addCardHeading($cell, 'Events per Month', 'What events usually happen, and when — across all years in range.');
                        $this->addVerticalBarChart($cell, $data['per_month'], 'events', 'month', '4FBEB0', $inner);
                    }]]);
                    $this->addChartRows($section, $payload['chartRows'] ?? []);
                }

                if ($show('age')) {
                    $this->addCardRow($section, [[100, function ($cell, $inner) use ($data) {
                        $this->addCardHeading($cell, 'Attendance by Age Group', 'Adviser recommendation: resident profiling filtered by age.');
                        $this->addVerticalBarChart($cell, $data['age_breakdown'], 'attended', 'label', 'E8B84A', $inner);
                    }]]);
                }

                if ($show('events')) {
                    $this->addPagedCardGrid($section, 'Per-Event Breakdown', null, $data['per_event'], function ($c, $ev, $in) {
                        $c->addText($ev['name'], ['bold' => true, 'size' => 9.5, 'color' => '005F63'], ['spaceAfter' => 0]);
                        $c->addText($ev['date'] ?? '—', ['size' => 7.5, 'color' => '999999'], ['spaceAfter' => 30]);
                        $this->addMiniProgressBar($c, (float) $ev['percentage'], '4FBEB0', $in);
                        $c->addText($ev['attended'] . ' / ' . $ev['eligible'] . ' attended', ['size' => 8.5, 'color' => '667777'], ['spaceAfter' => 0]);
                        if ($ev['approved_budget'] !== null) {
                            $c->addText('Budget: ₱' . number_format($ev['approved_budget'], 2) . ' · Spent: ₱' . number_format($ev['total_expenses'], 2), ['size' => 8.5, 'color' => '667777'], ['spaceAfter' => 0]);
                        }
                    }, null, [1, 7]);
                }

                if ($showRecords) {
                    if (is_array($sections) && count(array_diff($sections, ['records'])) > 0) {
                        $section->addPageBreak();
                    }
                    $this->addSectionHeading($section, 'Event Attendance Records', 'Every event in the period with the residents who were eligible to attend and whether each one signed in.');
                    $events = collect($data['per_event'])->filter(fn ($e) => array_key_exists('attendees', $e))->values();
                    if ($events->isEmpty()) {
                        $this->addEmptyNote($section, 'No events to list for this period.');
                    }
                    foreach ($events as $ev) {
                        $meta = array_filter([
                            $ev['date'] ?? '—',
                            !empty($ev['start_time']) ? $ev['start_time'] . (!empty($ev['end_time']) ? ' – ' . $ev['end_time'] : '') : null,
                            $ev['location'] ?? null,
                            $ev['status'] ?? null,
                        ]);
                        $this->addRecordHead($section, $ev['name'], implode('  ·  ', $meta), [
                            ['Eligible: ', null], [(string) $ev['eligible'], ['bold' => true]], ['     Present: ', null],
                            [(string) $ev['attended'], ['bold' => true, 'color' => '047857']], ['     Absent: ', null],
                            [(string) $ev['absent'], ['bold' => true, 'color' => 'DC2626']], ['     Attendance rate: ', null],
                            [$ev['percentage'] . '%', ['bold' => true]],
                        ]);
                        if (count($ev['attendees']) === 0) {
                            $this->addEmptyNote($section, 'No attendees to list for this event.');
                            continue;
                        }
                        $rows = [];
                        foreach ($ev['attendees'] as $n => $a) {
                            $rows[] = [
                                (string) ($n + 1), ['t' => $a['name'], 'bold' => true], $a['user_code'] ?? '—', isset($a['age']) ? (string) $a['age'] : '—', $a['gender'] ?? '—',
                                $a['attendance'], $a['time_in'] ?? '—', $a['time_out'] ?? '—',
                            ];
                        }
                        $this->addDataTable($section, ['#', 'Name', 'ID', 'Age', 'Gender', 'Status', 'Time In', 'Time Out'], [24, 230, 62, 30, 46, 54, 54, 54], $rows, ['size' => 8.5]);
                        $section->addTextBreak(1, ['size' => 6]);
                    }
                }
                break;

            case 'membership':
                $s = $data['summary'];
                if ($show('summary')) {
                    $this->addStatTiles($section, [
                        [(string) $s['total_memberships'], 'Total Memberships', '456F68'],
                        [(string) $s['total_assignments'], 'Total Enrolled Residents', 'C6953C'],
                    ]);
                    $this->addChartRows($section, $payload['chartRows'] ?? []);
                }

                if ($show('memberships')) {
                    $this->addPagedCardGrid($section, 'Enrollment by Membership', null, $data['per_membership'], function ($c, $m, $in) {
                        $reqs = implode(' • ', array_filter([$m['eligible_age_bracket'] ?? null, $m['eligible_civil_status'] ?? null, $m['eligible_gender'] ?? null]));
                        $c->addText($m['name'], ['bold' => true, 'size' => 9.5, 'color' => '005F63'], ['spaceAfter' => 0]);
                        $c->addText((string) $m['member_count'], ['bold' => true, 'size' => 18, 'color' => '333333'], ['spaceAfter' => 0]);
                        $c->addText('members', ['size' => 7.5, 'color' => '999999'], ['spaceAfter' => 40]);
                        if ($reqs !== '') {
                            $c->addText(' Requires: ' . $reqs . ' ', ['size' => 8, 'bold' => true, 'color' => '0F766E', 'bgColor' => 'E6F5F3'], ['spaceAfter' => 0]);
                        }
                    }, null, [4, 7]);
                }
                break;

            case 'budget':
                $s = $data['summary'];
                $peso = fn ($n) => '₱' . number_format((float) $n, 2);

                if ($show('summary')) {
                    $this->addStatTiles($section, [
                        [$peso($s['total_approved_budget']), 'Total Approved Budget', '456F68'],
                        [$peso($s['total_expenses']), 'Total Expenses', 'C6953C'],
                        [$peso($s['total_remaining']), 'Remaining Budget', '2A423E'],
                        [(string) $s['events_over_budget'], 'Events Over Budget', '8A3D2C'],
                    ]);
                    $this->addStatTiles($section, [
                        [$s['utilization_percentage'] . '%', 'Budget Used', '3F6B66'],
                        [$peso($s['total_over_amount']), 'Total Over Budget', '9A4A38'],
                        [(string) $s['events_near_limit'], 'Events Near Limit (90%+)', '8C6A2B'],
                        [(string) $s['total_expense_entries'], 'Expense Entries', '33504B'],
                    ]);
                    $this->addChartRows($section, $payload['chartRows'] ?? []);
                }

                if ($show('overBudget')) {
                    $this->addSectionHeading($section, 'Over-Budget Events', 'Events whose recorded expenses are higher than the approved budget, largest overspend first.');
                    if (empty($data['over_budget'])) {
                        $this->addEmptyNote($section, 'No events are over budget for this period.', '0F766E');
                    } else {
                        $rows = [];
                        foreach ($data['over_budget'] as $ev) {
                            $rows[] = [$ev['name'], $ev['date'] ?? '—', $peso($ev['approved_budget']), $peso($ev['total_expenses']), ['t' => $peso($ev['over_by']), 'color' => 'DC2626', 'bold' => true], $ev['utilization'] . '%'];
                        }
                        $this->addDataTable($section, ['Event', 'Date', 'Approved', 'Spent', 'Over By', 'Used'], [250, 80, 100, 100, 100, 55], $rows, [], [2, 3, 4, 5]);
                    }
                }

                if ($show('perEvent')) {
                    $this->addPagedCardGrid($section, 'Budget per Event', 'Approved budget, spending and how much of the budget has been used, for every event.', $data['per_event'], function ($c, $ev, $in) use ($peso) {
                        $c->addText($ev['name'], ['bold' => true, 'size' => 9.5, 'color' => '005F63'], ['spaceAfter' => 0]);
                        $c->addText(($ev['date'] ?? '—') . ' · ' . $ev['event_status'] . ' · ' . $ev['budget_status'], ['size' => 7.5, 'color' => '999999'], ['spaceAfter' => 30]);
                        $c->addText('Budget: ' . $peso($ev['approved_budget']) . ' · Spent: ' . $peso($ev['total_expenses']), ['size' => 8.5, 'color' => '667777'], ['spaceAfter' => 0]);
                        $c->addText($ev['utilization'] . '% used · ' . $ev['expense_count'] . ' ' . ($ev['expense_count'] === 1 ? 'entry' : 'entries'), ['size' => 8.5, 'color' => '667777'], ['spaceAfter' => 0]);
                        $c->addText(($ev['is_over_budget'] ? 'Over budget by ' : 'Remaining ') . $peso(abs($ev['remaining'])), ['bold' => true, 'size' => 8.5, 'color' => $ev['is_over_budget'] ? 'DC2626' : '0F766E'], ['spaceAfter' => 0]);
                    }, fn ($ev) => $ev['is_over_budget'] ? ['FEF2F2', 'FECACA'] : null, [3, 7]);
                }

                if ($show('expenses')) {
                    $withItems = collect($data['per_event'])->concat($data['unbudgeted'] ?? [])->filter(fn ($ev) => !empty($ev['expenses']))->values();
                    if ($withItems->isNotEmpty()) {
                        if (is_array($sections) && count(array_diff($sections, ['expenses'])) > 0) {
                            $section->addPageBreak();
                        }
                        $this->addSectionHeading($section, 'Itemized Expenses per Event', 'Every expense entry recorded against each event.');
                        foreach ($withItems as $ev) {
                            $hasBudget = array_key_exists('approved_budget', $ev);
                            $over = !empty($ev['is_over_budget']);
                            $stats = $hasBudget
                                ? [['Budget: ', null], [$peso($ev['approved_budget']), ['bold' => true]], ['     Spent: ', null], [$peso($ev['total_expenses']), ['bold' => true]], ['     ', null],
                                    $over ? ['Over by ' . $peso($ev['over_by']), ['bold' => true, 'color' => 'DC2626']] : ['Remaining: ' . $peso($ev['remaining']), ['bold' => true, 'color' => '0F766E']]]
                                : [['No approved budget', ['bold' => true]], ['     Spent: ', null], [$peso($ev['total_expenses']), ['bold' => true]]];
                            $this->addRecordHead($section, $ev['name'], ($ev['date'] ?? '—') . '  ·  ' . $ev['event_status'], $stats, $over);
                            $rows = [];
                            foreach ($ev['expenses'] as $i => $x) {
                                $rows[] = [(string) ($i + 1), $x['item'], $peso($x['amount']), $x['notes'] ?: '—', $x['recorded_by'] ?: '—', $x['date'] ?? '—'];
                            }
                            $this->addDataTable($section, ['#', 'Item', 'Amount', 'Notes', 'Recorded By', 'Date'], [22, 190, 80, 190, 100, 80], $rows, ['size' => 8.5], [2], ['', 'Total', $peso($ev['total_expenses']), '', '', '']);
                            $section->addTextBreak(1, ['size' => 6]);
                        }
                    }
                }

                if ($show('topExpenses') && !empty($data['top_expenses'])) {
                    $this->addSectionHeading($section, 'Top Expenses');
                    $rows = [];
                    foreach ($data['top_expenses'] as $ex) {
                        $rows[] = [$ex['item'], $ex['event_name'] ?? '—', $peso($ex['amount'])];
                    }
                    $this->addDataTable($section, ['Item', 'Event', 'Amount'], [300, 340, 100], $rows, [], [2]);
                }

                if ($show('noBudget') && !empty($data['unbudgeted'])) {
                    $this->addSectionHeading($section, 'Events Without an Approved Budget', 'Events in this period that have no approved budget set, so they are not counted in the totals above.');
                    $rows = [];
                    foreach ($data['unbudgeted'] as $ev) {
                        $rows[] = [$ev['name'], $ev['date'] ?? '—', $ev['event_status'], (string) $ev['expense_count'], $peso($ev['total_expenses'])];
                    }
                    $this->addDataTable($section, ['Event', 'Date', 'Status', 'Entries', 'Spent'], [300, 85, 70, 50, 100], $rows, [], [3, 4]);
                }
                break;

            default: // inventory
                $s = $data['summary'];
                if ($show('summary')) {
                    $this->addStatTiles($section, [
                        [(string) $s['total_items'], 'Total Inventory Items', '456F68'],
                        [(string) $s['total_quantity'], 'Total Quantity', 'C6953C'],
                        [(string) ($s['lost_units'] ?? 0), 'Lost Units', '9085E9'],
                    ]);
                }

                if ($show('condition')) {
                    $this->addChartRows($section, $payload['chartRows'] ?? []);
                }

                if ($show('items')) {
                    $this->addPagedCardGrid($section, 'Inventory Items', null, $data['items'], function ($c, $item, $in) {
                        $c->addText($item['name'], ['bold' => true, 'size' => 9.5, 'color' => '005F63'], ['spaceAfter' => 0]);
                        $c->addText($item['storage_location'] ?? '—', ['size' => 7.5, 'color' => '999999'], ['spaceAfter' => 40]);
                        $run = $c->addTextRun(['spaceAfter' => 0, 'tabs' => [new \PhpOffice\PhpWord\Style\Tab('right', $in)]]);
                        foreach ($item['condition_units'] as $cu) {
                            [$bg, $fg] = $this->conditionColors($cu['condition']);
                            $run->addText(' ' . $cu['condition'] . ' ×' . $cu['units'] . ' ', ['size' => 8, 'bold' => true, 'color' => $fg, 'bgColor' => $bg]);
                            $run->addText(' ');
                        }
                        // Lost units get their own chip next to the condition.
                        foreach (['Lost' => $item['lost_quantity'] ?? 0] as $label => $units) {
                            if ($units > 0) {
                                [$wbg, $wfg] = $this->conditionColors($label);
                                $run->addText('  ');
                                $run->addText(' ' . $label . ' ×' . $units . ' ', ['size' => 8, 'bold' => true, 'color' => $wfg, 'bgColor' => $wbg]);
                            }
                        }
                        $run->addText("\t×" . $item['quantity'], ['size' => 10, 'bold' => true, 'color' => '005F63']);
                    }, null, [4, 9]);
                }
                break;
        }

        // Signature block (Prepared by -> Barangay Secretary, Noted -> Barangay Captain) + footer line,
        // kept together like the PDF's .sig-wrap.
        $section->addTextBreak(1, ['size' => 14]);
        $section->addTextBreak(1, ['size' => 14]);
        $sig = $section->addTable($this->noBorderTableStyle(['width' => $W, 'unit' => 'dxa', 'layout' => 'fixed']));
        $half = (int) ($W / 2);
        $sig->addRow(null, ['cantSplit' => true]);
        foreach (['Prepared by:', 'Noted:'] as $label) {
            $sig->addCell($half, ['gridSpan' => 3])->addText($label, ['bold' => true, 'size' => 10], ['keepNext' => true, 'spaceAfter' => 0]);
        }
        // Row with room to sign, the official's name sitting on top of the line.
        $sig->addRow(760, ['cantSplit' => true]);
        foreach ([BarangayOfficials::SECRETARY, BarangayOfficials::CAPTAIN] as $post) {
            $official = $payload['officials'][$post] ?? null;
            $nameCell = $sig->addCell($half, ['gridSpan' => 3, 'valign' => 'bottom']);
            $nameCell->addText($official['name'] ?? '', ['bold' => true, 'size' => 11.5, 'color' => '000000'], ['alignment' => 'center', 'keepNext' => true, 'spaceAfter' => 20]);
        }
        $sig->addRow(null, ['cantSplit' => true]);
        $line = ['borderTopSize' => 6, 'borderTopColor' => '667777'];
        foreach ([BarangayOfficials::SECRETARY, BarangayOfficials::CAPTAIN] as $post) {
            $sig->addCell(700)->addText('', ['size' => 2], ['spaceAfter' => 0]);
            $sig->addCell($half - 1400, $line)->addText(BarangayOfficials::TITLES[$post], ['bold' => false, 'size' => 10], ['alignment' => 'center', 'keepNext' => true, 'spaceAfter' => 0]);
            $sig->addCell(700)->addText('', ['size' => 2], ['spaceAfter' => 0]);
        }
        $section->addText(
            'Generated via Piao Connect — Barangay Event Management System · ' . $payload['printedOn'],
            ['size' => 7.5, 'color' => '999999'],
            ['alignment' => 'center', 'spaceBefore' => 160]
        );

        return $phpWord;
    }

    /** Usable page width in twips: A4 (11906) minus 2 x 680 side margins. */
    private const WORD_WIDTH = 10546;

    /** Style for a purely structural table: real (white) borders so Word never shows its editing grid. */
    private function noBorderTableStyle(array $extra = []): array
    {
        return array_merge([
            'borderSize' => 2, 'borderColor' => 'FFFFFF',
            'borderInsideHSize' => 2, 'borderInsideHColor' => 'FFFFFF',
            'borderInsideVSize' => 2, 'borderInsideVColor' => 'FFFFFF',
        ], $extra);
    }

    /** Border + fill for a framed card cell (the PDF's .card / .mini-cell). */
    private function frameStyle(string $border = 'D9DEE5', string $bg = 'FFFFFF'): array
    {
        return [
            'bgColor' => $bg,
            'borderTopSize' => 6, 'borderTopColor' => $border,
            'borderBottomSize' => 6, 'borderBottomColor' => $border,
            'borderLeftSize' => 6, 'borderLeftColor' => $border,
            'borderRightSize' => 6, 'borderRightColor' => $border,
        ];
    }

    /** Letterhead: seal + address on the left, system name + date on the right, heavy teal rule, title row. */
    private function addLetterhead($section, array $payload): void
    {
        $W = self::WORD_WIDTH;
        $muted = ['size' => 8.5, 'color' => '667777'];
        $dark = ['size' => 9, 'color' => '222222'];
        $tight = ['spaceAfter' => 0, 'spaceBefore' => 0];

        $head = $section->addTable($this->noBorderTableStyle(['width' => $W, 'unit' => 'dxa', 'layout' => 'fixed']));
        $head->addRow(null, ['cantSplit' => true]);

        $logoCell = $head->addCell(1400, ['valign' => 'center']);
        $logoPath = public_path('logo-removebg-preview.png');
        if (is_file($logoPath)) {
            $logoCell->addImage($logoPath, ['width' => 62, 'height' => 62]);
        }

        $text = $head->addCell($W - 1400 - 2300, ['valign' => 'center']);
        $text->addText('REPUBLIC OF THE PHILIPPINES', ['bold' => true, 'size' => 8, 'color' => '222222', 'spacing' => 20], $tight);
        $text->addText('Province of Zamboanga del Norte, Region IX', $dark, $tight);
        $text->addText('Municipality of President Manuel A. Roxas', $dark, ['spaceAfter' => 20]);
        $text->addText('BARANGAY PIAO', ['bold' => true, 'size' => 13, 'color' => '000000'], ['spaceAfter' => 20]);
        $text->addText('Purok Uno — Barangay Hall, Piao, Roxas, Zamboanga del Norte, 7102', $dark, $tight);

        $right = $head->addCell(2300, ['valign' => 'top']);
        $right->addText('PIAO CONNECT', ['bold' => true, 'size' => 9.5, 'color' => '4FBEB0', 'spacing' => 30], ['alignment' => 'right', 'spaceAfter' => 80]);
        $right->addText('Generated on', $muted, ['alignment' => 'right', 'spaceAfter' => 0]);
        $right->addText($payload['printedOn'], ['bold' => true, 'size' => 9, 'color' => '005F63'], ['alignment' => 'right', 'spaceAfter' => 0]);

        // Heavy teal rule (3pt).
        $section->addText('', ['size' => 2], ['spaceAfter' => 80, 'borderBottomSize' => 24, 'borderBottomColor' => '005F63']);

        $title = $section->addTable($this->noBorderTableStyle(['width' => $W, 'unit' => 'dxa', 'layout' => 'fixed']));
        $title->addRow(null, ['cantSplit' => true]);
        $title->addCell(6300, ['valign' => 'bottom'])->addText(strtoupper($payload['reportTitle']), ['bold' => true, 'size' => 15, 'color' => '005F63'], $tight);
        $title->addCell($W - 6300, ['valign' => 'bottom'])->addText($payload['filterSummary'], $muted, ['alignment' => 'right', 'spaceAfter' => 20]);

        // Thin rule + breathing room.
        $section->addText('', ['size' => 2], ['spaceAfter' => 120, 'borderBottomSize' => 6, 'borderBottomColor' => 'D9DEE5']);
    }

    /** "I. MESSAGE" (justified, first-line indented paragraphs) followed by the "II. REPORT DETAILS" heading. */
    private function addWordMessage($section, array $paragraphs): void
    {
        if ($paragraphs === []) {
            return;
        }
        $heading = ['bold' => true, 'size' => 11.5, 'color' => '000000'];
        $section->addText('I.   MESSAGE', $heading, ['spaceBefore' => 60, 'spaceAfter' => 100, 'keepNext' => true]);
        foreach ($paragraphs as $p) {
            $section->addText($p, ['size' => 10.5, 'color' => '1A1A1A'], [
                'alignment' => 'both', 'spaceAfter' => 110, 'lineHeight' => 1.2,
                'indentation' => ['firstLine' => 567],
            ]);
        }
        $section->addText('II.   REPORT DETAILS', $heading, ['spaceBefore' => 360, 'spaceAfter' => 100, 'keepNext' => true]);
    }

    /** Footer: system line on the left, "Page X of Y" (real Word fields) on the right, hairline above. */
    private function addWordFooter(PhpWord $phpWord, $section): void
    {
        $footer = $section->addFooter();
        // A paragraph style that carries the font itself: the PAGE / NUMPAGES field results inherit it
        // (a per-run font on the field code alone is ignored by some viewers, which then show the digits larger).
        $phpWord->addFontStyle('ReportFooterRight', ['size' => 8, 'color' => '999999'], ['alignment' => 'right', 'spaceBefore' => 40, 'spaceAfter' => 0]);
        $table = $footer->addTable($this->noBorderTableStyle(['width' => self::WORD_WIDTH, 'unit' => 'dxa', 'layout' => 'fixed']));
        $table->addRow(null, ['cantSplit' => true]);
        $rule = ['borderTopSize' => 6, 'borderTopColor' => 'D9DEE5'];
        $font = ['size' => 8, 'color' => '999999'];
        $table->addCell(7600, $rule)->addText('Barangay Piao · Piao Connect — Barangay Event Management System', $font, ['spaceBefore' => 40, 'spaceAfter' => 0]);
        $run = $table->addCell(self::WORD_WIDTH - 7600, $rule)->addTextRun('ReportFooterRight');
        $run->addText('Page ', $font);
        $run->addField('PAGE', [], [], null, $font);
        $run->addText(' of ', $font);
        $run->addField('NUMPAGES', [], [], null, $font);
    }

    /** Colored stat tiles in one row -- the PDF's .stat-box strip. */
    /** The dial / donut / bar cards (see ReportChartCards), one framed row after another. */
    private function addChartRows($section, array $rows): void
    {
        foreach ($rows as $row) {
            $cards = [];
            foreach ($row['cards'] as $card) {
                $cards[] = [(float) ($card['span'] ?? 1), function ($cell, $inner) use ($card) {
                    $this->fillChartCard($cell, $card, $inner);
                }];
            }
            $this->addCardRow($section, $cards);
        }
    }

    private function fillChartCard($cell, array $card, int $inner): void
    {
        $this->addCardHeading($cell, $card['title'], $card['desc'] ?? null);
        if (!empty($card['empty'])) {
            $this->addEmptyNote($cell, $card['empty']);

            return;
        }

        $center = ['alignment' => 'center', 'spaceAfter' => 0];
        $kind = $card['kind'];
        if ($kind === 'line') {
            if (!empty($card['art'])) {
                $wPt = max(200, (int) floor($inner / 20) - 6);
                $cell->addTextRun(['alignment' => 'center', 'spaceAfter' => 40])->addImage($card['art']->toPng(1.25), ['width' => $wPt, 'height' => (int) round($wPt * 300 / 920)]);
            }
            if (!empty($card['note'])) {
                $cell->addText($card['note'], ['italic' => true, 'size' => 8, 'color' => '8A8F8F'], ['spaceAfter' => 0]);
            }

            return;
        }
        if ($kind === 'rank') {
            $this->fillRankCard($cell, $card, $inner);

            return;
        }
        if ($kind === 'gauge' || $kind === 'donut') {
            // The number sits inside the ring picture itself.
            if (!empty($card['art'])) {
                $cell->addTextRun(['alignment' => 'center', 'spaceAfter' => 0, 'keepNext' => true])->addImage($card['art']->toPng(2), ['width' => 104, 'height' => (int) round(104 * ($card['art']->h / $card['art']->w))]);
            }
            if ($kind === 'gauge') {
                $cell->addText($card['sub'], ['size' => 8, 'color' => '8A8F8F'], ['alignment' => 'center', 'spaceAfter' => 80]);
                $run = $cell->addTextRun(['alignment' => 'center', 'spaceAfter' => 0]);
                foreach ($card['stats'] as $i => [$label, $value, $hex]) {
                    if ($i > 0) {
                        $run->addText('      ');
                    }
                    $run->addText($value . ' ', ['bold' => true, 'size' => 10, 'color' => strtoupper($hex)]);
                    $run->addText($label, ['size' => 8, 'color' => '8A8F8F']);
                }

                return;
            }
            $cell->addText('', ['size' => 4], ['spaceAfter' => 40]);
            foreach ($card['legend'] as [$label, $value, $hex, $share]) {
                $run = $cell->addTextRun(['spaceAfter' => 20, 'tabs' => [new \PhpOffice\PhpWord\Style\Tab('right', $inner)]]);
                $run->addText('● ', ['size' => 9, 'color' => strtoupper($hex)]);
                $run->addText(mb_strimwidth((string) $label, 0, 24, '…'), ['size' => 8.5, 'color' => '333333']);
                $run->addText("\t" . $value . '  ' . $share, ['size' => 8.5, 'bold' => true, 'color' => '1A1A1A']);
            }

            return;
        }

        // bars / paired: a label and its number on one line, then a rounded meter under it.
        $rows = $kind === 'paired' ? $card['paired'] : $card['bars'];
        $barPt = max(40, (int) floor($inner / 20));
        foreach ($rows as $b) {
            $over = $kind === 'paired' && !empty($b[4]);
            $run = $cell->addTextRun(['spaceAfter' => 0, 'spaceBefore' => 60, 'tabs' => [new \PhpOffice\PhpWord\Style\Tab('right', $inner)]]);
            if ($kind === 'paired') {
                $run->addText(mb_strimwidth((string) $b[0], 0, 34, '…'), ['size' => 8.5, 'color' => '333333']);
                $run->addText("\t" . $b[1], ['size' => 7.5, 'color' => $over ? 'D9654F' : '667777']);
            } else {
                $run->addText(mb_strimwidth((string) $b[0], 0, 30, '…'), ['size' => 8.5, 'color' => '333333']);
                $run->addText("\t" . $b[1], ['size' => 8.5, 'bold' => true, 'color' => '1A1A1A']);
            }
            $cell->addTextRun(['spaceAfter' => 20])->addImage($this->pngPill((float) $b[3], $barPt * 3, 18, (string) $b[2]), ['width' => $barPt, 'height' => 6]);
        }
    }

    /** Edge borders for one tile that spans several cells (image | text | rank). */
    private function tileEdge(string $pos): array
    {
        $b = 'D9DEE5';
        $st = [
            'bgColor' => 'FFFFFF', 'valign' => 'center',
            'borderTopSize' => 6, 'borderTopColor' => $b,
            'borderBottomSize' => 6, 'borderBottomColor' => $b,
        ];
        if ($pos === 'first') {
            $st['borderLeftSize'] = 6;
            $st['borderLeftColor'] = $b;
        }
        if ($pos === 'last') {
            $st['borderRightSize'] = 6;
            $st['borderRightColor'] = $b;
        }

        return $st;
    }

    /** The best / lowest event tiles: a small ring with the rate inside, the name, who came, the date and #n. */
    private function fillRankCard($cell, array $card, int $inner): void
    {
        $gap = 120;
        $tileW = (int) floor(($inner - $gap) / 2);
        $imgW = 640;
        $rankW = 480;
        $textW = max(900, $tileW - $imgW - $rankW);
        $tileW = $imgW + $textW + $rankW;

        foreach ($card['lists'] as $list) {
            $cell->addText(strtoupper((string) $list['label']), ['bold' => true, 'size' => 8, 'color' => '6B7280', 'spacing' => 10], ['spaceBefore' => 80, 'spaceAfter' => 40, 'keepNext' => true]);
            $table = $cell->addTable($this->noBorderTableStyle([
                'width' => 2 * $tileW + $gap, 'unit' => 'dxa', 'layout' => 'fixed',
                'cellMarginTop' => 50, 'cellMarginBottom' => 50, 'cellMarginLeft' => 70, 'cellMarginRight' => 70,
            ]));
            foreach (array_chunk($list['items'], 2) as $pair) {
                $table->addRow(null, ['cantSplit' => true]);
                foreach ($pair as $j => $it) {
                    if ($j > 0) {
                        $table->addCell($gap)->addText('', ['size' => 2], ['spaceAfter' => 0]);
                    }
                    $c1 = $table->addCell($imgW, $this->tileEdge('first'));
                    $c1->addTextRun(['alignment' => 'center', 'spaceAfter' => 0])->addImage($it['art']->toPng(2), ['width' => 38, 'height' => 38]);
                    $c2 = $table->addCell($textW, $this->tileEdge('mid'));
                    $c2->addText(mb_strimwidth((string) $it['name'], 0, 30, '…'), ['bold' => true, 'size' => 8.5, 'color' => '1F2937'], ['spaceAfter' => 0]);
                    $c2->addText((string) $it['sub'], ['size' => 7.5, 'color' => '6B7280'], ['spaceAfter' => 0]);
                    $c2->addText((string) $it['date'], ['size' => 7, 'color' => '8A8F8F'], ['spaceAfter' => 0]);
                    $c3 = $table->addCell($rankW, $this->tileEdge('last'));
                    $c3->addText('#' . $it['rank'], ['bold' => true, 'size' => 7.5, 'color' => '6B7280'], ['alignment' => 'right', 'spaceAfter' => 0]);
                }
                if (count($pair) === 1) {
                    $table->addCell($gap + $tileW)->addText('', ['size' => 2], ['spaceAfter' => 0]);
                }
            }
            $cell->addText('', ['size' => 3], ['spaceAfter' => 20]);
        }
    }

    private function addStatTiles($section, array $tiles): void
    {
        $gap = 90;
        $n = max(1, count($tiles));
        $w = (int) floor((self::WORD_WIDTH - ($n - 1) * $gap) / $n);
        $table = $section->addTable($this->noBorderTableStyle([
            'width' => self::WORD_WIDTH, 'unit' => 'dxa', 'layout' => 'fixed',
            'cellMarginTop' => 120, 'cellMarginBottom' => 110, 'cellMarginLeft' => 160, 'cellMarginRight' => 100,
        ]));
        $table->addRow(null, ['cantSplit' => true]);
        foreach ($tiles as $i => [$value, $label, $color]) {
            if ($i > 0) {
                $table->addCell($gap)->addText('', ['size' => 2], ['spaceAfter' => 0]);
            }
            $cell = $table->addCell($w, $this->frameStyle('D9DEE5', 'FFFFFF'));
            $iconName = ReportChartCards::iconName((string) $label);
            $icon = $iconName !== null ? ReportChartCards::icon($iconName) : null;
            if ($icon !== null) {
                $cell->addTextRun(['spaceAfter' => 20])->addImage($icon->toPng(3), ['width' => 14, 'height' => 14]);
            }
            // Shrink long values (e.g. P106,420.99) so they stay inside the tile.
            $len = mb_strlen((string) $value);
            $size = $len >= 13 ? 11 : ($len >= 11 ? 13 : ($len >= 9 ? 15 : ($len >= 7 ? 17 : 19)));
            $cell->addText($value, ['bold' => true, 'size' => $size, 'color' => '111111'], ['spaceAfter' => 10]);
            $cell->addText(strtoupper($label), ['bold' => true, 'size' => 7.5, 'color' => '444444', 'spacing' => 10], ['spaceAfter' => 0]);
        }
        $section->addTextBreak(1, ['size' => 5]);
    }

    /** One row of framed cards side by side (weights in %); each callback gets (cell, innerWidthTwips). */
    private function addCardRow($section, array $cards, bool $allowSplit = false): void
    {
        $gap = 110;
        $margin = 150;
        $n = count($cards);
        $total = array_sum(array_column($cards, 0));
        $avail = self::WORD_WIDTH - ($n - 1) * $gap;
        $table = $section->addTable($this->noBorderTableStyle([
            'width' => self::WORD_WIDTH, 'unit' => 'dxa', 'layout' => 'fixed',
            'cellMarginTop' => 130, 'cellMarginBottom' => 130, 'cellMarginLeft' => $margin, 'cellMarginRight' => $margin,
        ]));
        $table->addRow(null, ['cantSplit' => !$allowSplit]);
        foreach ($cards as $i => [$weight, $fill]) {
            if ($i > 0) {
                $table->addCell($gap)->addText('', ['size' => 2], ['spaceAfter' => 0]);
            }
            $w = (int) floor($avail * $weight / $total);
            $cell = $table->addCell($w, $this->frameStyle());
            $fill($cell, $w - 2 * $margin);
        }
        $section->addTextBreak(1, ['size' => 5]);
    }

    private function addCardHeading($container, string $title, ?string $desc = null): void
    {
        $container->addText($title, ['bold' => true, 'size' => 12, 'color' => '005F63'], ['spaceAfter' => $desc === null ? 60 : 0, 'keepNext' => true]);
        if ($desc !== null) {
            $container->addText($desc, ['size' => 8, 'color' => '8A8F8F'], ['spaceAfter' => 80, 'keepNext' => true]);
        }
    }

    /** Heading for a section whose content is a flat table (no frame). */
    private function addSectionHeading($section, string $title, ?string $desc = null): void
    {
        $section->addText($title, ['bold' => true, 'size' => 13, 'color' => '005F63'], ['spaceBefore' => 160, 'spaceAfter' => $desc === null ? 80 : 0, 'keepNext' => true]);
        if ($desc !== null) {
            $section->addText($desc, ['size' => 8, 'color' => '8A8F8F'], ['spaceAfter' => 100, 'keepNext' => true]);
        }
    }

    private function addEmptyNote($container, string $text, string $color = 'AAAAAA'): void
    {
        $container->addText($text, ['italic' => true, 'size' => 9, 'color' => $color], ['spaceBefore' => 40, 'spaceAfter' => 100]);
    }

    /** Tinted event banner above a table (the PDF's .rec-head). $statRuns: [[text, fontOrNull], ...]. */
    private function addRecordHead($section, string $name, string $meta, array $statRuns, bool $warn = false): void
    {
        $table = $section->addTable($this->noBorderTableStyle([
            'width' => self::WORD_WIDTH, 'unit' => 'dxa', 'layout' => 'fixed',
            'cellMarginTop' => 90, 'cellMarginBottom' => 90, 'cellMarginLeft' => 150, 'cellMarginRight' => 150,
        ]));
        $table->addRow(null, ['cantSplit' => true]);
        $cell = $table->addCell(self::WORD_WIDTH, $warn ? $this->frameStyle('FECACA', 'FEF2F2') : $this->frameStyle('DCEAE5', 'EEF4F1'));
        $keep = ['keepNext' => true, 'spaceAfter' => 0];
        $cell->addText($name, ['bold' => true, 'size' => 11, 'color' => '000000'], $keep);
        $cell->addText($meta, ['size' => 8.5, 'color' => '222222'], $keep);
        $run = $cell->addTextRun(['keepNext' => true, 'spaceAfter' => 0, 'spaceBefore' => 20]);
        foreach ($statRuns as [$text, $font]) {
            $run->addText($text, array_merge(['size' => 9, 'color' => '333333'], $font ?? []));
        }
        // A paragraph between the two tables: without it Word/LibreOffice fuse them into one table,
        // which also stops the data table's header row from repeating on later pages.
        $section->addText('', ['size' => 1], ['spaceAfter' => 0, 'spaceBefore' => 0, 'keepNext' => true]);
    }

    /**
     * Ruled table with the report's navy header row (repeats on every page),
     * zebra striping and optional right-aligned columns / total row.
     * $weights are relative column widths scaled to the page width; a cell
     * value is a string or ['t' => text, 'color' => hex, 'bold' => bool].
     */
    private function addDataTable($section, array $headers, array $weights, array $rows, array $opts = [], array $rightCols = [], ?array $totalRow = null): void
    {
        $size = $opts['size'] ?? 9;
        $sum = array_sum($weights);
        $widths = array_map(fn ($w) => (int) floor(self::WORD_WIDTH * $w / $sum), $weights);
        $table = $section->addTable([
            'width' => self::WORD_WIDTH, 'unit' => 'dxa', 'layout' => 'fixed',
            'borderSize' => 4, 'borderColor' => 'D6DEDB',
            'borderInsideHSize' => 4, 'borderInsideHColor' => 'D6DEDB',
            'borderInsideVSize' => 4, 'borderInsideVColor' => 'D6DEDB',
            'cellMarginTop' => 55, 'cellMarginBottom' => 55, 'cellMarginLeft' => 90, 'cellMarginRight' => 90,
        ]);
        $align = fn ($i) => in_array($i, $rightCols, true) ? ['alignment' => 'right', 'spaceAfter' => 0] : ['spaceAfter' => 0];

        $table->addRow(null, ['cantSplit' => true, 'tblHeader' => true]);
        foreach ($headers as $i => $h) {
            $table->addCell($widths[$i], ['bgColor' => '17365D'])
                ->addText($h, ['bold' => true, 'color' => 'FFFFFF', 'size' => $size], $align($i));
        }
        foreach ($rows as $r => $row) {
            $table->addRow(null, ['cantSplit' => true]);
            $bg = $r % 2 === 1 ? ['bgColor' => 'EEF4F1'] : [];
            foreach ($row as $i => $val) {
                $font = ['size' => $size, 'color' => '222222'];
                if (is_array($val)) {
                    $font = array_merge($font, array_filter(['color' => $val['color'] ?? null, 'bold' => $val['bold'] ?? null]));
                    $val = $val['t'];
                }
                $table->addCell($widths[$i], $bg)->addText((string) $val, $font, $align($i));
            }
        }
        if ($totalRow) {
            $table->addRow(null, ['cantSplit' => true]);
            foreach ($totalRow as $i => $val) {
                $table->addCell($widths[$i], ['bgColor' => 'DCEAE5'])->addText((string) $val, ['bold' => true, 'size' => $size], $align($i));
            }
        }
    }

    /**
     * Two-up grid of mini cards (the PDF's .mini-grid) built as one table with
     * spacer column/rows. $fillCell receives (cell, item, innerWidthTwips);
     * $styleFor may return [bg, border] for a highlighted card.
     */
    private function addCardGrid($container, $items, callable $fillCell, ?callable $styleFor = null, ?int $availWidth = null): void
    {
        $items = collect($items)->values();
        if ($items->isEmpty()) {
            $this->addEmptyNote($container, 'No records found.');

            return;
        }

        $availWidth ??= self::WORD_WIDTH;
        $gap = 110;
        $margin = 130;
        $cw = (int) floor(($availWidth - $gap) / 2);
        $table = $container->addTable($this->noBorderTableStyle([
            'width' => $cw * 2 + $gap, 'unit' => 'dxa', 'layout' => 'fixed',
            'cellMarginTop' => 100, 'cellMarginBottom' => 100, 'cellMarginLeft' => $margin, 'cellMarginRight' => $margin,
        ]));
        // chunk() keeps the original keys, so a later pair would have keys 2,3 (not 0,1) and its cards would come out empty.
        $rows = $items->chunk(2)->map(fn ($pair) => $pair->values());
        foreach ($rows as $ri => $pair) {
            if ($ri > 0) {
                $table->addRow(90, ['exactHeight' => true, 'cantSplit' => true]);
                foreach ([$cw, $gap, $cw] as $w) {
                    $table->addCell($w)->addText('', ['size' => 2], ['spaceAfter' => 0]);
                }
            }
            $table->addRow(null, ['cantSplit' => true]);
            foreach ([0, 1] as $col) {
                if ($col === 1) {
                    $table->addCell($gap)->addText('', ['size' => 2], ['spaceAfter' => 0]);
                }
                $item = $pair[$col] ?? null;
                if ($item === null) {
                    $table->addCell($cw)->addText('', ['size' => 2], ['spaceAfter' => 0]);
                    continue;
                }
                [$bg, $border] = ($styleFor ? $styleFor($item) : null) ?? ['FAFAF7', 'EEE2D3'];
                $fillCell($table->addCell($cw, $this->frameStyle($border, $bg)), $item, $cw - 2 * $margin);
            }
        }
    }

    /**
     * Record-list card split into page-sized cards ("(continued)" heading), like
     * the PDF -- $caps = [rows that fit on the page the list starts on, rows per
     * later page], one row being a 2-up pair.
     */
    private function addPagedCardGrid($section, string $title, ?string $desc, $items, callable $fill, ?callable $styleFor, array $caps): void
    {
        $list = array_values(collect($items)->all());
        if ($list === []) {
            $this->addCardRow($section, [[100, function ($cell) use ($title, $desc) {
                $this->addCardHeading($cell, $title, $desc);
                $this->addEmptyNote($cell, 'No records found.');
            }]]);

            return;
        }

        $rows = array_chunk($list, 2);
        $i = 0;
        $cap = max(1, $caps[0]);
        $group = 0;
        while ($i < count($rows)) {
            $chunk = array_merge(...array_slice($rows, $i, $cap));
            $heading = $group > 0 ? $title . ' (continued)' : $title;
            $this->addCardRow($section, [[100, function ($cell, $inner) use ($heading, $desc, $group, $chunk, $fill, $styleFor) {
                $this->addCardHeading($cell, $heading, $group === 0 ? $desc : null);
                $this->addCardGrid($cell, $chunk, $fill, $styleFor, $inner);
            }]]);
            $i += $cap;
            $cap = max(1, $caps[1]);
            $group++;
        }
    }

    /** Vertical bar chart: value row, one PNG for all the bars, label row (table fallback without GD). */
    private function addVerticalBarChart($container, $items, string $valueKey, string $labelKey, string $color, int $innerWidth): void
    {
        if ($items->isEmpty()) {
            $this->addEmptyNote($container, 'No data for the selected filters.');

            return;
        }

        $count = $items->count();
        $colW = (int) floor($innerWidth / $count);
        $values = [];
        foreach ($items as $item) {
            $values[] = (float) ($item[$valueKey] ?? 0);
        }

        $table = $container->addTable($this->noBorderTableStyle(['width' => $colW * $count, 'unit' => 'dxa', 'layout' => 'fixed', 'cellMargin' => 0]));
        $table->addRow(null, ['cantSplit' => true]);
        foreach ($items as $item) {
            $table->addCell($colW)->addText((string) $item[$valueKey], ['bold' => true, 'size' => 8.5, 'color' => '333333'], ['alignment' => 'center', 'spaceAfter' => 20, 'keepNext' => true]);
        }

        $table->addRow(null, ['cantSplit' => true]);
        $body = $table->addCell($colW * $count, ['gridSpan' => $count]);
        // PhpWord image sizes are in points (twips / 20); the PNG itself is drawn at 2x for crispness.
        $wPt = (int) floor($colW * $count / 20);
        $png = $this->canDrawImages() ? $this->pngBars($values, $color, $wPt * 2, 150) : null;
        if ($png !== null) {
            $body->addTextRun(['spaceAfter' => 0, 'keepNext' => true])->addImage($png, ['width' => $wPt, 'height' => 75]);
        } else {
            $max = max(1.0, max($values));
            foreach ($values as $v) {
                // (no GD) a simple proportional text bar keeps the numbers readable
                $body->addText(str_repeat('█', (int) round($v / $max * 12)), ['size' => 6, 'color' => $color], ['spaceAfter' => 0]);
            }
        }

        $table->addRow(null, ['cantSplit' => true]);
        foreach ($items as $item) {
            $table->addCell($colW)->addText((string) ($item[$labelKey] ?? ''), ['size' => 8, 'color' => '8A8F8F'], ['alignment' => 'center', 'spaceAfter' => 0]);
        }
    }

    /** Thin rounded progress meter followed by the percentage (inside a card cell). */
    private function addMiniProgressBar($cell, float $percentage, string $color, int $innerWidth): void
    {
        $label = round($percentage) . '%';
        $run = $cell->addTextRun(['spaceAfter' => 30, 'spaceBefore' => 20]);
        $barPt = max(40, (int) floor(($innerWidth - 700) / 20));
        $png = $this->canDrawImages() ? $this->pngPill($percentage, $barPt * 3, 18, $color) : null;
        if ($png !== null) {
            $run->addImage($png, ['width' => $barPt, 'height' => 6]);
            $run->addText('  ' . $label, ['bold' => true, 'size' => 9, 'color' => '005F63']);
        } else {
            $run->addText($label, ['bold' => true, 'size' => 9, 'color' => '005F63']);
        }
    }

    /** Big percentage + proportional pill + caption -- the PDF's "Overall Attendance" card body. */
    private function addProgressSummary($container, float $percentage, string $caption, string $color, int $innerWidth): void
    {
        $center = ['alignment' => 'center', 'spaceAfter' => 0];
        $container->addText(round($percentage) . '%', ['bold' => true, 'size' => 28, 'color' => $color], ['alignment' => 'center', 'spaceBefore' => 100, 'spaceAfter' => 40]);
        $pillPt = max(60, (int) floor(($innerWidth - 500) / 20));
        $png = $this->canDrawImages() ? $this->pngPill($percentage, $pillPt * 3, 24, $color) : null;
        if ($png !== null) {
            $container->addTextRun(['alignment' => 'center', 'spaceAfter' => 60])->addImage($png, ['width' => $pillPt, 'height' => 8]);
        }
        $container->addText($caption, ['size' => 8.5, 'color' => '8A8F8F'], $center);
    }

    /** Pictures are drawn by ChartCanvas (pure PHP), so this never depends on GD or any other PHP extension. */
    private function canDrawImages(): bool
    {
        return true;
    }

    /** @return array{0:int,1:int,2:int} */
    private function hexRgb(string $hex): array
    {
        return [hexdec(substr($hex, 0, 2)), hexdec(substr($hex, 2, 2)), hexdec(substr($hex, 4, 2))];
    }

    /** Bar-chart PNG (rounded bars on a faint grid) -- returns raw PNG bytes. */
    private function pngBars(array $values, string $hex, int $wPx, int $hPx): string
    {
        $c = new ChartCanvas($wPx, $hPx);
        $base = $hPx - 2;
        $usable = $hPx - 8;
        foreach ([0.25, 0.5, 0.75, 1.0] as $f) {
            $y = $base - $usable * $f;
            $c->line([[0, $y], [$wPx, $y]], 'EEF2F2', 1);
        }
        $c->line([[0, $base + 1], [$wPx, $base + 1]], 'D9DEE5', 1.5);
        $n = max(1, count($values));
        $colW = $wPx / $n;
        $barW = $colW * 0.62;
        $max = max(1.0, (float) max($values ?: [0]));
        foreach (array_values($values) as $i => $v) {
            $h = $v > 0 ? max(6.0, ($v / $max) * $usable) : 2.0;
            $c->roundTopBar($i * $colW + ($colW - $barW) / 2, $base - $h, $barW, $h, 5, $hex);
        }

        return $c->toPng(1);
    }

    /** Rounded progress "pill" PNG: grey track with a colored fill to $pct percent. */
    private function pngPill(float $pct, int $wPx, int $hPx, string $hex): string
    {
        return ReportChartCards::pillArt($pct, $wPx, $hPx, $hex)->toPng(1.5);
    }

    /**
     * Same condition → color mapping as ReportsView.tsx's conditionColor
     * object and the PDF Blade view, as plain hex pairs.
     *
     * @return array{0: string, 1: string} [bgColor, textColor]
     */
    private function conditionColors(string $condition): array
    {
        return match ($condition) {
            'New' => ['E6F5F3', '0F766E'],
            'Good' => ['ECFDF5', '047857'],
            'Fair' => ['FFFBEB', 'B45309'],
            'Poor' => ['FFF7ED', 'C2410C'],
            'Lost' => ['FEF2F2', 'DC2626'],
            default => ['F3F4F6', '6B7280'],
        };
    }

    /**
     * The same figures for the period just before the one being viewed, so
     * the KPI cards can show "up / down vs previous period". A full calendar
     * month compares with the month before it, a full quarter with the
     * quarter before, a full year with the year before; any other range
     * compares with the same number of days directly before it. Returns null
     * when there is no complete date range (or one event is pinned), because
     * a comparison would not mean anything then.
     */
    private function previousPeriod(Request $request, \Closure $build): ?array
    {
        if (!$request->filled('date_from') || !$request->filled('date_to') || $request->filled('event_id')) {
            return null;
        }

        try {
            $from = Carbon::parse($request->date_from)->startOfDay();
            $to = Carbon::parse($request->date_to)->startOfDay();
        } catch (\Throwable $e) {
            return null;
        }
        if ($to->lt($from)) {
            return null;
        }

        $endsOnMonthEnd = $to->isSameDay($to->copy()->endOfMonth());
        $months = ($to->year - $from->year) * 12 + ($to->month - $from->month) + 1;

        if ($from->day === 1 && $endsOnMonthEnd && $months === 1) {
            $prevFrom = $from->copy()->subMonthNoOverflow()->startOfMonth();
            $prevTo = $prevFrom->copy()->endOfMonth()->startOfDay();
        } elseif ($from->day === 1 && $endsOnMonthEnd && $months === 3 && in_array($from->month, [1, 4, 7, 10], true)) {
            $prevFrom = $from->copy()->subMonthsNoOverflow(3)->startOfMonth();
            $prevTo = $prevFrom->copy()->addMonthsNoOverflow(2)->endOfMonth()->startOfDay();
        } elseif ($from->month === 1 && $from->day === 1 && $months === 12 && $endsOnMonthEnd) {
            $prevFrom = $from->copy()->subYear();
            $prevTo = $to->copy()->subYear();
        } else {
            $days = (int) round($from->diffInDays($to)) + 1;
            $prevTo = $from->copy()->subDay();
            $prevFrom = $prevTo->copy()->subDays($days - 1);
        }

        $prev = $request->duplicate(array_merge($request->query->all(), [
            'date_from' => $prevFrom->toDateString(),
            'date_to' => $prevTo->toDateString(),
            'compare' => 0,
            'include_attendees' => 0,
        ]));
        $data = $build($prev);

        return [
            'date_from' => $prevFrom->toDateString(),
            'date_to' => $prevTo->toDateString(),
            'summary' => $data['summary'] ?? [],
            'trend' => $data['trend'] ?? null,
        ];
    }

    /**
     * Cheap "has anything changed?" check for the live Reports page. It
     * returns a short fingerprint of the tables the chosen report reads from;
     * the page polls this every few seconds and only reloads the (heavier)
     * report itself when the fingerprint changes.
     */
    public function pulse(Request $request)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $stamp = fn (string $model) => [
            rescue(fn () => $model::count(), 0, false),
            (string) rescue(fn () => $model::max('updated_at'), '', false),
        ];

        $type = $request->query('type');
        $parts = match ($type) {
            'membership' => [
                $stamp(Membership::class),
                rescue(fn () => \DB::table('membership_residents')->count(), 0, false),
                $stamp(\App\Models\User::class),
            ],
            'budget' => [$stamp(Event::class), $stamp(EventExpense::class)],
            'inventory' => [$stamp(InventoryItem::class)],
            default => [$stamp(Event::class), $stamp(EventAttendance::class), $stamp(Feedback::class)],
        };

        return response()->json([
            'token' => md5(json_encode($parts)),
            'at' => now()->toIso8601String(),
        ]);
    }

    /**
     * Excel / CSV export. With ?as=json it returns the structured report
     * (letterhead data, message, details, tiles, table, totals) that the
     * browser turns into the styled workbook (see reportExcelExport.ts); without
     * it, it falls back to a plain CSV file. Both log one Report History row.
     */
    public function exportCsv(Request $request)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $payload = $this->buildExportPayload($request, false, true);
        $this->recordGeneration($request, $payload, 'csv');
        $table = $this->buildTabularExport($payload);

        if ($request->query('as') === 'json') {
            return response()->json([
                'type' => $payload['type'],
                'reportTitle' => $payload['reportTitle'],
                'filterSummary' => $payload['filterSummary'],
                'printedOn' => $payload['printedOn'],
                'generatedAt' => now()->format('F j, Y g:i A'),
                'message' => $payload['message'],
                'officials' => $payload['officials'],
                'tiles' => $table['tiles'],
                'details' => $table['details'],
                'columns' => $table['columns'],
                'rows' => $table['rows'],
                'totals' => $table['totals'],
                'sheets' => $table['sheets'],
            ]);
        }

        // Plain CSV holds one table: the main one, or the first sheet when the main table was switched off.
        $first = $table['columns'] ? $table : (collect($table['sheets'])->first() ?? $table);

        return \App\Support\CsvReport::stream(
            $payload['reportTitle'],
            $payload['filterSummary'],
            array_column($first['columns'], 'label'),
            $first['rows']
        );
    }

    /**
     * What the Excel download holds. The headline tiles and details follow the "summary" option; every other
     * option adds the sheet (or the table) it stands for, so the workbook carries the same reports and analytics
     * as the PDF, drawn from the same filtered data. A figure is written once: the details grid never repeats a
     * tile, a ranking is a column of the event table instead of a second list, and totals appear on the sheet they
     * belong to. Column formats: text, int, money, percent, rating. A column with 'sum' => true is added up in the
     * totals row.
     *
     * @return array{columns: array, rows: array, totals: array, tiles: array, details: array, sheets: array}
     */
    private function buildTabularExport(array $payload): array
    {
        $type = $payload['type'];
        $data = $payload['data'];
        $s = $data['summary'] ?? [];
        $sections = $payload['sections'] ?? null;
        $show = fn (string $key) => $sections === null || in_array($key, $sections, true);
        $col = fn (string $label, string $format = 'text', bool $sum = false) => ['label' => $label, 'format' => $format, 'sum' => $sum];
        $detail = fn (string $label, $value) => ['label' => $label, 'value' => (string) $value];
        $scope = $payload['filterSummary'] ?? '';
        $share = fn ($part, $whole) => $whole > 0 ? round($part / $whole * 100, 1) : 0.0;
        $totalsFor = function (array $columns, array $rows) {
            $totals = [];
            foreach ($columns as $idx => $c) {
                if ($idx === 0) {
                    $totals[] = 'TOTAL';
                } elseif ($c['sum']) {
                    $totals[] = round(collect($rows)->sum(fn ($r) => is_numeric($r[$idx] ?? null) ? (float) $r[$idx] : 0), 2);
                } else {
                    $totals[] = null;
                }
            }

            return $totals;
        };
        // One extra sheet: name, heading, a one-line note, its table and a totals row.
        $sheet = fn (string $name, string $title, string $note, array $columns, array $rows, bool $withTotals = true) => [
            'name' => $name, 'title' => $title, 'note' => $note, 'columns' => $columns, 'rows' => $rows,
            'totals' => $withTotals && $rows ? $totalsFor($columns, $rows) : [],
        ];
        // Over-time sheet: this period next to the one before it (same step, same position), like the line chart.
        $trendSheet = function (string $name, string $title, string $note, array $trend, ?array $previous, array $metrics) use ($col, $sheet) {
            $points = array_values($trend['points'] ?? []);
            if (count($points) < 2) {
                return null;
            }
            $prevPts = array_values($previous['trend']['points'] ?? []);
            $columns = [$col('Period')];
            foreach ($metrics as [$label, $key, $format, $sum]) {
                $columns[] = $col($label, $format, $sum);
            }
            if ($prevPts) {
                $columns[] = $col('Previous period');
                foreach ($metrics as [$label, $key, $format, $sum]) {
                    if ($key !== 'rate') {
                        $columns[] = $col("Previous {$label}", $format, $sum);
                    }
                }
            }
            $rows = [];
            foreach ($points as $i => $pt) {
                $row = [$pt['full'] ?? $pt['label'] ?? ''];
                foreach ($metrics as [$label, $key]) {
                    $row[] = $pt[$key] ?? 0;
                }
                if ($prevPts) {
                    $row[] = isset($prevPts[$i]) ? ($prevPts[$i]['full'] ?? $prevPts[$i]['label'] ?? '') : null;
                    foreach ($metrics as [$label, $key]) {
                        if ($key !== 'rate') {
                            $row[] = isset($prevPts[$i]) ? ($prevPts[$i][$key] ?? 0) : null;
                        }
                    }
                }
                $rows[] = $row;
            }

            return $sheet($name, $title, $note, $columns, $rows);
        };

        $columns = [];
        $rows = [];
        $tiles = [];
        $details = [];
        $sheets = [];
        $showMain = false;

        if ($type === 'attendance') {
            $showMain = $show('events');
            $columns = [
                $col('Event'), $col('Date'), $col('Start'), $col('End'), $col('Location'), $col('Status'), $col('Memberships'),
                $col('Registered', 'int', true), $col('Present', 'int', true), $col('Absent', 'int', true), $col('Attendance %', 'percent'),
                $col('Ranking'), $col('Average rating', 'rating'), $col('Approved budget', 'money', true), $col('Expenses', 'money', true),
            ];
            // Ranking: finished events with registered residents, best attendance rate first (ties: bigger turnout).
            $ranked = collect($data['per_event'])->filter(fn ($e) => ($e['status'] ?? '') === 'Past' && (int) $e['eligible'] > 0)
                ->sort(fn ($a, $b) => [(float) $b['percentage'], (int) $b['attended']] <=> [(float) $a['percentage'], (int) $a['attended']])
                ->values();
            $rankOf = [];
            foreach ($ranked as $i => $e) {
                $rankOf[$e['id']] = '#' . ($i + 1) . ' of ' . $ranked->count();
            }
            foreach ($data['per_event'] as $e) {
                $rows[] = [
                    $e['name'], $e['date'], $e['start_time'], $e['end_time'], $e['location'], $e['status'],
                    collect($e['memberships'])->implode('; '), $e['eligible'], $e['attended'], $e['absent'], $e['percentage'],
                    $rankOf[$e['id']] ?? null, $e['average_rating'], $e['approved_budget'], $e['total_expenses'],
                ];
            }
            $tiles = [
                ['label' => 'EVENTS', 'value' => (int) ($s['total_events'] ?? 0), 'format' => 'int', 'tone' => 'sage'],
                ['label' => 'REGISTERED', 'value' => (int) ($s['total_eligible'] ?? 0), 'format' => 'int', 'tone' => 'gold'],
                ['label' => 'PRESENT', 'value' => (int) ($s['total_attended'] ?? 0), 'format' => 'int', 'tone' => 'green'],
                ['label' => 'ATTENDANCE RATE', 'value' => (float) ($s['attendance_percentage'] ?? 0), 'format' => 'percent', 'tone' => 'green'],
            ];
            $details = [
                $detail('Scope', $scope),
                $detail('Average Rating', isset($s['average_feedback_rating']) ? $s['average_feedback_rating'] . ' / 5' : 'No ratings yet'),
                $detail('Generated', $payload['printedOn']),
            ];

            if ($show('charts')) {
                $trendSheetData = $trendSheet('Trend', 'Attendance Trend', 'How attendance moves across the period, next to the period before it.',
                    $data['trend'] ?? [], $data['previous'] ?? null,
                    [['Events', 'events', 'int', true], ['Registered', 'eligible', 'int', true], ['Present', 'attended', 'int', true], ['Attendance %', 'rate', 'percent', false]]);
                if ($trendSheetData) {
                    $sheets[] = $trendSheetData;
                }
                $genderTotal = collect($data['gender'] ?? [])->sum('value');
                if ($genderTotal > 0) {
                    $sheets[] = $sheet('Gender', 'Attendance by Gender', 'Who showed up, by gender.', [$col('Gender'), $col('Attendees', 'int', true), $col('Share %', 'percent')],
                        collect($data['gender'])->map(fn ($g) => [$g['label'], (int) $g['value'], $share($g['value'], $genderTotal)])->all());
                }
                if (!empty($data['per_month'])) {
                    $sheets[] = $sheet('Events per Month', 'Events per Month', 'How many events were held in each month of the period.', [$col('Month'), $col('Events', 'int', true)],
                        collect($data['per_month'])->map(fn ($m) => [\Illuminate\Support\Carbon::createFromFormat('Y-m-d', $m['month'] . '-01')->format('F Y'), (int) $m['events']])->all());
                }
            }
            if ($show('age')) {
                $ageTotal = collect($data['age_breakdown'] ?? [])->sum('attended');
                if ($ageTotal > 0) {
                    $sheets[] = $sheet('Age Groups', 'Attendance by Age Group', 'Attendees grouped by the barangay\'s age brackets.', [$col('Age group'), $col('Age range'), $col('Attended', 'int', true), $col('Share %', 'percent')],
                        collect($data['age_breakdown'])->map(fn ($a) => [$a['group'], $a['range'], (int) $a['attended'], $share($a['attended'], $ageTotal)])->all());
                }
            }
            if ($sections !== null && in_array('records', $sections, true)) {
                $people = [];
                foreach ($data['per_event'] as $e) {
                    foreach ($e['attendees'] ?? [] as $a) {
                        $people[] = [$e['name'], $e['date'], $a['name'], $a['age'], $a['age_group'], $a['gender'], $a['contact_number'], $a['attendance'], $a['time_in'], $a['time_out']];
                    }
                }
                if ($people) {
                    $sheets[] = $sheet('Attendance Records', 'Event Attendance Records', 'Who attended each event, with their sign-in and sign-out.',
                        [$col('Event'), $col('Event date'), $col('Resident'), $col('Age', 'int'), $col('Age group'), $col('Gender'), $col('Contact'), $col('Attendance'), $col('Time in'), $col('Time out')], $people, false);
                }
            }
        } elseif ($type === 'membership') {
            $showMain = $show('memberships');
            $columns = [
                $col('Membership'), $col('Members', 'int', true), $col('Share %', 'percent'), $col('Age bracket'), $col('Civil status'), $col('Current status'), $col('Gender'),
            ];
            $memberTotal = collect($data['per_membership'])->sum('member_count');
            foreach ($data['per_membership'] as $m) {
                $rows[] = [$m['name'], $m['member_count'], $share($m['member_count'], $memberTotal), $m['eligible_age_bracket'], $m['eligible_civil_status'], $m['eligible_current_status'], $m['eligible_gender']];
            }
            $tiles = [
                ['label' => 'MEMBERSHIPS', 'value' => (int) ($s['total_memberships'] ?? 0), 'format' => 'int', 'tone' => 'sage'],
                ['label' => 'ENROLLED RESIDENTS', 'value' => (int) ($s['total_assignments'] ?? 0), 'format' => 'int', 'tone' => 'green'],
            ];
            $details = [$detail('Scope', $scope), $detail('Generated', $payload['printedOn'])];
        } elseif ($type === 'budget') {
            $showMain = $show('perEvent');
            $columns = [
                $col('Event'), $col('Date'), $col('Event status'), $col('Approved budget', 'money', true), $col('Spent', 'money', true),
                $col('Remaining', 'money', true), $col('Over by', 'money', true), $col('Used %', 'percent'), $col('Budget status'), $col('Expense entries', 'int', true),
            ];
            foreach ($data['per_event'] as $e) {
                $rows[] = [$e['name'], $e['date'], $e['event_status'], $e['approved_budget'], $e['total_expenses'], $e['remaining'], $e['over_by'], $e['utilization'], $e['budget_status'], $e['expense_count']];
            }
            if ($show('noBudget')) {
                foreach ($data['unbudgeted'] as $e) {
                    $rows[] = [$e['name'], $e['date'], $e['event_status'], null, $e['total_expenses'], null, null, null, 'No budget set', $e['expense_count']];
                }
            }
            $remaining = (float) ($s['total_remaining'] ?? 0);
            $tiles = [
                ['label' => 'APPROVED BUDGET', 'value' => (float) ($s['total_approved_budget'] ?? 0), 'format' => 'money', 'tone' => 'sage'],
                ['label' => 'TOTAL SPENT', 'value' => (float) ($s['total_expenses'] ?? 0), 'format' => 'money', 'tone' => 'gold'],
                ['label' => 'REMAINING', 'value' => $remaining, 'format' => 'money', 'tone' => $remaining < 0 ? 'red' : 'green'],
            ];
            $details = [
                $detail('Scope', $scope),
                $detail('Budget Used', ($s['utilization_percentage'] ?? 0) . '%'),
                $detail('Over Budget', ($s['events_over_budget'] ?? 0) . ' event(s)'),
                $detail('Near Limit', ($s['events_near_limit'] ?? 0) . ' event(s)'),
                $detail('Without Budget', ($s['events_without_budget'] ?? 0) . ' event(s), ₱' . number_format((float) ($s['unbudgeted_spent'] ?? 0), 2) . ' spent'),
                $detail('Expense Entries', $s['total_expense_entries'] ?? 0),
            ];

            if ($show('summary')) {
                $trendSheetData = $trendSheet('Spending Over Time', 'Spending Over Time', 'Expense entries, on the day each was recorded, next to the period before.',
                    $data['trend'] ?? [], $data['previous'] ?? null, [['Amount spent', 'amount', 'money', true], ['Entries', 'entries', 'int', true]]);
                if ($trendSheetData) {
                    $sheets[] = $trendSheetData;
                }
            }
            // These two only get a sheet of their own when the event table (which already carries them) is switched off.
            if (!$showMain && $show('overBudget')) {
                $over = collect($data['over_budget'] ?? [])->map(fn ($e) => [$e['name'], $e['date'], $e['approved_budget'], $e['total_expenses'], $e['over_by']])->all();
                if ($over) {
                    $sheets[] = $sheet('Over Budget', 'Over-Budget Events', 'Events that spent more than their approved budget.',
                        [$col('Event'), $col('Date'), $col('Approved budget', 'money', true), $col('Spent', 'money', true), $col('Over by', 'money', true)], $over);
                }
            }
            if ($show('noBudget') && !$showMain && !empty($data['unbudgeted'])) {
                $sheets[] = $sheet('No Budget', 'Events Without an Approved Budget', 'Events that recorded spending but have no approved budget.',
                    [$col('Event'), $col('Date'), $col('Spent', 'money', true), $col('Expense entries', 'int', true)],
                    collect($data['unbudgeted'])->map(fn ($e) => [$e['name'], $e['date'], $e['total_expenses'], $e['expense_count']])->all());
            }
            if ($show('expenses')) {
                $items = [];
                foreach (collect($data['per_event'])->concat($data['unbudgeted'] ?? []) as $e) {
                    foreach ($e['expenses'] ?? [] as $x) {
                        $items[] = [$e['name'], $e['date'], $x['item'], $x['amount'], $x['notes'], $x['recorded_by'], $x['date']];
                    }
                }
                if ($items) {
                    $sheets[] = $sheet('Expenses', 'Itemized Expenses per Event', 'Every expense entry, with who recorded it.',
                        [$col('Event'), $col('Event date'), $col('Item'), $col('Amount', 'money', true), $col('Notes'), $col('Recorded by'), $col('Date recorded')], $items);
                }
            }
            if ($show('topExpenses') && !empty($data['top_expenses'])) {
                $sheets[] = $sheet('Top Expenses', 'Top Expenses', 'The ten largest single expense entries.', [$col('Rank', 'int'), $col('Event'), $col('Item'), $col('Amount', 'money', true)],
                    collect($data['top_expenses'])->values()->map(fn ($x, $i) => [$i + 1, $x['event_name'], $x['item'], $x['amount']])->all());
            }
        } else {
            $showMain = $show('items');
            $columns = [
                $col('Item'), $col('Quantity', 'int', true), $col('Main condition'), $col('Condition breakdown'),
                $col('Storage location'), $col('Lost', 'int', true),
            ];
            foreach ($data['items'] as $i) {
                $rows[] = [
                    $i['name'], $i['quantity'], $i['condition'],
                    collect($i['condition_units'])->map(fn ($c) => "{$c['units']} {$c['condition']}")->implode('; '),
                    $i['storage_location'], $i['lost_quantity'],
                ];
            }
            $tiles = [
                ['label' => 'ITEMS', 'value' => (int) ($s['total_items'] ?? 0), 'format' => 'int', 'tone' => 'sage'],
                ['label' => 'TOTAL UNITS', 'value' => (int) ($s['total_quantity'] ?? 0), 'format' => 'int', 'tone' => 'green'],
                ['label' => 'LOST UNITS', 'value' => (int) ($s['lost_units'] ?? 0), 'format' => 'int', 'tone' => ($s['lost_units'] ?? 0) > 0 ? 'red' : 'sage'],
            ];
            $details = [$detail('Scope', $scope), $detail('Generated', $payload['printedOn'])];

            if ($show('condition')) {
                $by = collect($data['by_condition'] ?? []);
                $units = (int) $by->sum('quantity');
                if ($units > 0) {
                    $usable = (int) $by->filter(fn ($c) => in_array($c['condition'], ['New', 'Good', 'Fair'], true))->sum('quantity');
                    $sheets[] = $sheet('Condition Mix', 'Condition Mix', 'Units in stock, by condition. Usable stock is New, Good and Fair: ' . $usable . ' of ' . $units . ' units (' . $share($usable, $units) . '%).',
                        [$col('Condition'), $col('Units', 'int', true), $col('Share %', 'percent')],
                        $by->map(fn ($c) => [$c['condition'], (int) $c['quantity'], $share($c['quantity'], $units)])->all());
                }
                $loc = [];
                foreach ($data['items'] as $i) {
                    $key = trim((string) ($i['storage_location'] ?? '')) ?: 'No location';
                    $loc[$key] = [($loc[$key][0] ?? 0) + 1, ($loc[$key][1] ?? 0) + (int) $i['quantity']];
                }
                if ($loc) {
                    uasort($loc, fn ($a, $b) => $b[1] <=> $a[1]);
                    $sheets[] = $sheet('Storage Locations', 'Stock by Storage Location', 'Where the units are kept.', [$col('Storage location'), $col('Items', 'int', true), $col('Units', 'int', true)],
                        collect($loc)->map(fn ($v, $k) => [$k, $v[0], $v[1]])->values()->all());
                }
            }
        }

        // The main table comes first (when it was picked); the headline tiles and details only with the summary.
        if ($showMain) {
            array_unshift($sheets, [
                'name' => null, 'title' => null, 'note' => null, 'columns' => $columns, 'rows' => $rows,
                'totals' => $rows ? $totalsFor($columns, $rows) : [], 'primary' => true,
            ]);
        }
        if (!$show('summary')) {
            $tiles = [];
            $details = [];
        }

        return [
            'columns' => $showMain ? $columns : [],
            'rows' => $showMain ? $rows : [],
            'totals' => $showMain && $rows ? $totalsFor($columns, $rows) : [],
            'tiles' => $tiles,
            'details' => $details,
            'sheets' => $sheets,
        ];
    }

    /** Report History -- who generated what, newest first. Query: type, format, search, page, per_page. */
    public function history(Request $request)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $query = GeneratedReport::query()->orderByDesc('id');
        if ($request->filled('type') && $request->type !== 'all') {
            $query->where('type', $request->type);
        }
        if ($request->filled('format') && $request->format !== 'all') {
            $query->where('format', $request->format);
        }
        if ($request->filled('search')) {
            $like = '%' . $request->search . '%';
            $query->where(fn ($q) => $q->where('title', 'like', $like)->orWhere('scope_label', 'like', $like));
        }
        if ($request->boolean('mine')) {
            $query->where('user_code', auth()->user()->user_code);
        }

        $perPage = max(1, min(50, (int) $request->input('per_page', 10)));
        $page = $query->paginate($perPage);

        $people = \App\Models\User::whereIn('user_code', $page->pluck('user_code')->filter()->unique())
            ->get(['user_code', 'first_name', 'last_name'])->keyBy('user_code');

        $page->getCollection()->transform(function ($r) use ($people) {
            $p = $people->get($r->user_code);

            return [
                'id' => $r->id,
                'type' => $r->type,
                'format' => $r->format,
                'title' => $r->title,
                'scope_label' => $r->scope_label,
                'filters' => $r->filters ?? (object) [],
                'sections' => $r->sections,
                'generated_by' => $p ? trim($p->first_name . ' ' . $p->last_name) : ($r->user_code ?: 'System'),
                'generated_at' => optional($r->created_at)->toIso8601String(),
            ];
        });

        return response()->json($page);
    }

    /** The browser's own Print (desktop) never reaches the export routes, so the page reports it here. */
    public function recordPrint(Request $request)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $request->validate(['type' => 'required|in:attendance,membership,budget,inventory']);

        $titles = [
            'attendance' => 'Attendance Summary Report',
            'membership' => 'Membership Summary Report',
            'budget' => 'Budget Summary Report',
            'inventory' => 'Inventory Summary Report',
        ];
        $type = $request->input('type');
        $sections = $request->filled('sections')
            ? array_values(array_filter(array_map('trim', is_array($request->input('sections')) ? $request->input('sections') : explode(',', (string) $request->input('sections')))))
            : null;

        $this->recordGeneration($request, [
            'type' => $type,
            'reportTitle' => $titles[$type],
            'filterSummary' => $this->buildFilterSummaryLine($type, $request),
            'sections' => $sections,
        ], 'print');

        return response()->json(['ok' => true]);
    }

    /** Saves one Report History row and one Activity Log row. Never lets a logging problem block the download. */
    private function recordGeneration(Request $request, array $payload, string $format): void
    {
        try {
            $filters = array_filter(
                $request->only(['date_from', 'date_to', 'membership_id', 'age_group', 'event_id', 'condition']),
                fn ($v) => $v !== null && $v !== ''
            );

            GeneratedReport::create([
                'user_code' => auth()->user()?->user_code,
                'type' => $payload['type'],
                'format' => $format,
                'title' => $payload['reportTitle'],
                'scope_label' => $payload['filterSummary'] ?? null,
                'filters' => $filters ?: null,
                'sections' => $payload['sections'] ?? null,
            ]);

            $label = ['print' => 'print window opened', 'pdf' => 'downloaded as PDF', 'word' => 'downloaded as Word', 'csv' => 'downloaded as CSV'][$format] ?? $format;
            $this->createLog('Generate', 'Reports', "{$payload['reportTitle']} {$label} — " . ($payload['filterSummary'] ?? ''));
        } catch (\Throwable $e) {
            report($e);
        }
    }

    private function safeDate($value): ?Carbon
    {
        if (!$value) {
            return null;
        }
        try {
            return Carbon::parse($value)->startOfDay();
        } catch (\Throwable $e) {
            return null;
        }
    }

    /**
     * Turns dated records into a continuous time series for the line charts.
     * The period picks the step: up to 5 weeks -> days, up to ~5 months -> weeks
     * (Monday start), up to 3 years -> months, longer -> years. Every step in
     * the period gets a point (empty ones are zero) so a line never skips time.
     * With no chosen period the series spans the records themselves; records
     * outside a chosen period are counted in the nearest end step so totals
     * always match the figures above the chart.
     *
     * @param array<int, string|null> $dates one 'Y-m-d' per record
     * @param array $blank   starting values of every point
     * @param \Closure $add  function (array &$point, int $recordIndex) adds one record to its point
     * @param \Closure $finish function (array $point): array  adds computed fields
     */
    private function buildTrend(?Carbon $from, ?Carbon $to, array $dates, array $blank, \Closure $add, \Closure $finish): array
    {
        $valid = array_values(array_filter($dates));
        if (!$from && $valid) {
            $from = Carbon::parse(min($valid))->startOfDay();
        }
        if (!$to && $valid) {
            $to = Carbon::parse(max($valid))->startOfDay();
        }
        if (!$from || !$to || $to->lt($from)) {
            return ['unit' => 'day', 'points' => []];
        }

        $days = (int) round($from->diffInDays($to)) + 1;
        $months = ($to->year - $from->year) * 12 + ($to->month - $from->month) + 1;
        $unit = $days <= 35 ? 'day' : ($days <= 150 ? 'week' : ($months <= 36 ? 'month' : 'year'));

        $keyFor = fn (Carbon $d) => match ($unit) {
            'day' => $d->format('Y-m-d'),
            'week' => $d->copy()->startOfWeek(Carbon::MONDAY)->format('Y-m-d'),
            'month' => $d->format('Y-m'),
            default => $d->format('Y'),
        };

        $points = [];
        $cursor = match ($unit) {
            'day' => $from->copy(),
            'week' => $from->copy()->startOfWeek(Carbon::MONDAY),
            'month' => $from->copy()->startOfMonth(),
            default => $from->copy()->startOfYear(),
        };
        while ($cursor->lte($to) && count($points) < 400) {
            [$label, $full] = match ($unit) {
                'day' => [$cursor->format('M j'), $cursor->format('D, M j, Y')],
                'week' => [$cursor->format('M j'), $cursor->format('M j') . ' – ' . $cursor->copy()->addDays(6)->format('M j, Y')],
                'month' => [$cursor->format('M Y'), $cursor->format('F Y')],
                default => [$cursor->format('Y'), $cursor->format('Y')],
            };
            $points[$keyFor($cursor)] = ['key' => $keyFor($cursor), 'label' => $label, 'full' => $full] + $blank;
            match ($unit) {
                'day' => $cursor->addDay(),
                'week' => $cursor->addWeek(),
                'month' => $cursor->addMonthNoOverflow(),
                default => $cursor->addYear(),
            };
        }

        $firstKey = array_key_first($points);
        $lastKey = array_key_last($points);
        foreach ($dates as $i => $date) {
            if (!$date) {
                continue;
            }
            $d = Carbon::parse($date)->startOfDay();
            if ($d->lt($from)) {
                $key = $firstKey;
            } elseif ($d->gt($to)) {
                $key = $lastKey;
            } else {
                $key = $keyFor($d);
            }
            if (isset($points[$key])) {
                $add($points[$key], $i);
            }
        }

        return ['unit' => $unit, 'points' => array_values(array_map($finish, $points))];
    }
}
