<?php

namespace App\Http\Controllers;

use App\Support\Paged;
use App\Support\ArchiveReason;
use Illuminate\Http\Request;
use App\Models\Event;
use App\Models\User;
use App\Models\Notification;
use App\Models\EventAttendance;
use App\Models\EventChange;
use App\Models\EventInventoryItem;
use App\Models\EventInventoryRelease;
use App\Models\EventInventoryReleaseUndo;
use App\Models\InventoryItem;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use App\Services\SmsService;
use App\Support\PhotoSet;
use App\Services\FacebookService;

class EventController extends Controller
{
    // Same upload/delete convention as InventoryController::localUpload --
    // evidence photos for a release ("the item came back") are required proof
    // images stored on the public disk, exposed via EventInventoryRelease's
    // evidence_photo_url accessor. $folder picks the storage/app/public subfolder.
    private function localUpload($file, string $folder): string
    {
        $original = pathinfo($file->getClientOriginalName(), PATHINFO_FILENAME);
        $ext      = \App\Support\Uploads::extension($file, \App\Support\Uploads::IMAGE);
        $clean    = preg_replace('/[^A-Za-z0-9\-_.]/', '_', $original);
        // Lost/damaged evidence folders carry 6 random characters after the timestamp (the shape the database accepts).
        $random   = in_array($folder, ['inventory_unit_photos', 'event_lend_photos'], true) ? \Illuminate\Support\Str::random(6) . '_' : '';
        $filename = time() . '_' . $random . $clean . '.' . $ext;

        $path = $file->storeAs($folder, $filename, 'public');

        if (!$path) {
            throw new \App\Exceptions\UserFacingException('File upload failed');
        }

        return $path;
    }

    private function localDelete(?string $path): void
    {
        if (!$path) {
            return;
        }
        try {
            Storage::disk('public')->delete($path);
        } catch (\Exception $e) {
            \Log::warning($e->getMessage());
        }
    }

    // Mirrors the frontend's Upcoming/Ongoing/Past classification
    // (EventsView.tsx getEventStatus): an event is "ongoing" once its own
    // event_start has passed and until event_end (falling back to
    // call_time_end, then end-of-day on event_start, for legacy rows
    // missing an end time). The UI already disables Edit/Archive while
    // Ongoing or Past, but that was frontend-only -- nothing stopped the
    // same request being sent directly to the API, so this enforces it
    // server-side too.
    private function isEventOngoing(Event $event): bool
    {
        $now = now();
        $start = $event->event_start;
        if (!$start) {
            return false;
        }

        //LAST WORKING IMPLEMENTATION NOV 29, 2026
        // $end = $event->event_end ?? $event->call_time_end;
        // if (!$end) {
        //     $end = $start->copy()->endOfDay();
        // }

        // return $now->gte($start) && $now->lte($end);

        $end = ($event->event_end ?? $start)->copy()->endOfDay();

        return $now->gte($start) && $now->lte($end);
    }

    /**
     * Compact, human-readable schedule line for outbound announcements
     * (Facebook post body / SMS body). Both channels need the full picture:
     * when sign-in opens (call time) AND when the event itself runs.
     *
     * Wording rule: call time is always labeled "sign-in opens" (or similar),
     * never presented as part of the event's own start/end range -- a
     * resident reading "6 AM - 11:30 AM" would think the event itself runs
     * that long, which is not what call time means.
     *
     * Returns an empty string when there's nothing to show, so callers can
     * safely append it without further checks.
     */
    private function eventScheduleLine(Event $event, string $channel = 'sms'): string
    {
        $start = $event->event_start;
        if (!$start) {
            return '';
        }

        $end       = $event->event_end;
        $callStart = $event->call_time_start;

        // Show the sign-in line only when the call time actually gives
        // residents extra time before the event. If call_time_start is
        // missing or equals/after event_start, skip it.
        $hasCallTime = $callStart && $callStart->lt($start);

        if ($channel === 'facebook') {
            $when = $start->format('F j, Y g:i A');
            if ($end) {
                $when .= ' - ' . $end->format('g:i A');
            }

            $parts = ["📅 {$when}"];

            if ($hasCallTime) {
                $parts[] = "⏰ Sign-in opens at " . $callStart->format('g:i A') .
                    " - please arrive early for check-in";
            }

            if ($event->location) {
                $parts[] = "📍 {$event->location}";
            }

            return implode("\n", $parts);
        }

        // SMS: single line, compact, no year.
        if ($hasCallTime) {
            $datePart = $start->format('M j');
            $line = $datePart
                . ', sign-in ' . $callStart->format('g:i A')
                . ', event ' . $start->format('g:i A')
                . ($end ? '-' . $end->format('g:i A') : '');
        } else {
            $line = $start->format('M j, g:i A');
            if ($end) {
                $line .= '-' . $end->format('g:i A');
            }
        }

        if ($event->location) {
            $line .= ' @ ' . $event->location;
        }

        return $line;
    }

    public function index(Request $request)
    {
        $user = Auth::user();

        if (!$user) {
            return response()->json(['message' => 'Unauthenticated'], 401);
        }

        $perPage = $request->get('per_page', 20);

        // ✅ MODIFIED: Exclude soft-deleted events
        if ($user->role === 'Staff') {
            return response()->json(Event::withoutTrashed()->with('borrowedItems.inventoryItem')->paginate($perPage));
        }

        $residentMembershipIds = DB::table('membership_residents')
            ->where('user_id', $user->id)
            ->pluck('membership_id')
            ->toArray();

        // ✅ MODIFIED: Exclude soft-deleted events
        $events = Event::where(function ($q) use ($residentMembershipIds) {
            $q->whereRaw('JSON_LENGTH(membership_ids) = 0')
              ->orWhereNull('membership_ids');

            foreach ($residentMembershipIds as $mid) {
                $q->orWhereJsonContains('membership_ids', $mid);
            }
        })
        ->withoutTrashed()  // ✅ NEW: Exclude soft-deleted
        ->with('borrowedItems.inventoryItem')
        ->paginate($perPage);

        return response()->json($events);
    }

    // ✅ MODIFIED: Improved data() method with portal mode support & soft delete
    public function data(Request $request)
    {
        $user = Auth::user();

        if (!$user) {
            return response()->json(['message' => 'Unauthenticated'], 401);
        }

        // Check portal mode from request header
        $portalMode = $request->header('X-Portal-Mode', 'auto');

        // Determine effective role based on portal mode
        $effectiveRole = $user->role;
        if ($user->role === 'Staff' && $portalMode === 'member') {
            $effectiveRole = 'Resident';
        }

        // paged=1: the Events screens ask for one page at a time, already filtered
        // (search, membership, date, quick tab, status) and sorted by the database.
        if ($request->boolean('paged')) {
            return $this->pagedEvents($request, $user, $effectiveRole === 'Staff');
        }

        if ($effectiveRole === 'Staff') {
            // Staff portal: show all active events (exclude soft-deleted)
            $events = Event::withoutTrashed()->with('borrowedItems.inventoryItem')->orderByDesc('event_start')->get();
            $this->attachInventoryCounts($events);
        } else {
            // Resident mode: filter by user's memberships (exclude soft-deleted)
            $residentMembershipIds = DB::table('membership_residents')
                ->where('user_id', $user->id)
                ->pluck('membership_id')
                ->toArray();

            $events = Event::where(function ($q) use ($residentMembershipIds) {
                $q->whereRaw('JSON_LENGTH(membership_ids) = 0')
                  ->orWhereNull('membership_ids');

                foreach ($residentMembershipIds as $mid) {
                    $q->orWhereJsonContains('membership_ids', $mid);
                }
            })
            ->withoutTrashed()  // ✅ NEW: Exclude soft-deleted
            ->with('borrowedItems.inventoryItem')
            ->orderByDesc('event_start')
            ->get();
        }

        return response()->json(['data' => $events]);
    }

    /**
     * One page of the Events list for the staff or member screen. Filters:
     * search, membership (id), date (Y-m-d), tab (all | today | week | feedback),
     * status (all | upcoming | ongoing | past); sort: default | soonest | latest | name-az.
     * Returns the page plus the size of every tab and status, so the counts always
     * match what the filters would show.
     */
    private function pagedEvents(Request $request, $user, bool $staff)
    {
        $base = Event::withoutTrashed();

        if (!$staff) {
            // A resident only sees events open to everyone or to one of their memberships.
            $mine = DB::table('membership_residents')->where('user_id', $user->id)->pluck('membership_id')->toArray();
            $base->where(function ($q) use ($mine) {
                $q->whereRaw('JSON_LENGTH(membership_ids) = 0')->orWhereNull('membership_ids');
                foreach ($mine as $mid) {
                    $q->orWhereJsonContains('membership_ids', $mid);
                }
            });
        }

        $visibleTotal = (clone $base)->count(); // everything this person may see, before the filters

        if ($request->filled('membership')) {
            $id = (int) $request->input('membership');
            $base->where(fn ($q) => $q->whereJsonContains('membership_ids', $id)->orWhereJsonContains('membership_ids', (string) $id));
        }
        if ($request->filled('date')) {
            $base->whereDate('event_start', (string) $request->input('date'));
        }
        foreach (Paged::tokens($request->input('search')) as $word) {
            $like = Paged::like($word);
            $base->where(function ($q) use ($like) {
                $q->whereRaw('LOWER(name) LIKE ?', [$like])
                  ->orWhereRaw('LOWER(COALESCE(location, \'\')) LIKE ?', [$like])
                  ->orWhereRaw('LOWER(COALESCE(description, \'\')) LIKE ?', [$like])
                  ->orWhereRaw('DATE(event_start) LIKE ?', [$like])
                  ->orWhereRaw("LOWER(DATE_FORMAT(event_start, '%M %e %Y')) LIKE ?", [$like]);
            });
        }

        $now = now();
        $nowSql = $now->toDateTimeString();
        
        //LAST WORKING IMPLEMENTATION
        //$endExpr = "COALESCE(event_end, call_time_end, CONCAT(DATE(event_start), ' 23:59:59'))";
        $endExpr = "CONCAT(DATE(COALESCE(event_end, event_start)), ' 23:59:59')";

        $applyTab = function ($q, string $tab) use ($now, $endExpr) {
            if ($tab === 'feedback') {
                $q->whereRaw('((SELECT COUNT(*) FROM feedback WHERE feedback.event_id = events.id) + (SELECT COUNT(*) FROM absence_reasons WHERE absence_reasons.event_id = events.id)) > 0');
            } elseif ($tab === 'today') {
                $q->where('event_start', '<', $now->copy()->addDay()->startOfDay()->toDateTimeString())
                  ->whereRaw('COALESCE(event_end, event_start) >= ?', [$now->copy()->startOfDay()->toDateTimeString()]);
            } elseif ($tab === 'week') {
                $q->where('event_start', '>=', $now->copy()->startOfWeek()->toDateTimeString())
                  ->where('event_start', '<', $now->copy()->startOfWeek()->addWeek()->toDateTimeString());
            }
        };
        $applyStatus = function ($q, string $status) use ($nowSql, $endExpr, $staff) {
            if (!$staff) {
                // Member screen: upcoming = starts from now on, past = already started.
                if ($status === 'upcoming') {
                    $q->where('event_start', '>=', $nowSql);
                } elseif ($status === 'past') {
                    $q->where('event_start', '<', $nowSql);
                }
                return;
            }
            if ($status === 'upcoming') {
                $q->where('event_start', '>', $nowSql);
            } elseif ($status === 'ongoing') {
                $q->where('event_start', '<=', $nowSql)->whereRaw("{$endExpr} >= ?", [$nowSql]);
            } elseif ($status === 'past') {
                $q->whereRaw("{$endExpr} < ?", [$nowSql]);
            }
        };

        // Budget health (Budget screen): spent vs. approved_budget, from the non-deleted expenses.
        $spentExpr = '(SELECT COALESCE(SUM(event_expenses.amount), 0) FROM event_expenses WHERE event_expenses.event_id = events.id AND event_expenses.deleted_at IS NULL)';
        $applyBudget = function ($q, string $budget) use ($spentExpr) {
            if ($budget === 'over') {
                $q->whereNotNull('approved_budget')->whereRaw("{$spentExpr} > approved_budget");
            } elseif ($budget === 'near') {
                $q->whereNotNull('approved_budget')->where('approved_budget', '>', 0)
                  ->whereRaw("{$spentExpr} <= approved_budget")
                  ->whereRaw("{$spentExpr} * 100 >= approved_budget * 80");
            }
        };

        $tab = (string) $request->input('tab', 'all');
        $status = (string) $request->input('status', 'all');
        $budget = (string) $request->input('budget', 'all');

        $tabCounts = [];
        foreach (['all', 'today', 'week', 'feedback'] as $key) {
            $q = clone $base;
            $applyTab($q, $key);
            $tabCounts[$key] = $q->count();
        }
        $statusCounts = [];
        foreach (['all', 'ongoing', 'upcoming', 'past'] as $key) {
            $q = clone $base;
            $applyTab($q, $tab);
            $applyBudget($q, $budget);
            $applyStatus($q, $key);
            $statusCounts[$key] = $q->count();
        }
        $budgetCounts = [];
        foreach (['all', 'near', 'over'] as $key) {
            $q = clone $base;
            $applyTab($q, $tab);
            $applyStatus($q, $status);
            $applyBudget($q, $key);
            $budgetCounts[$key] = $q->count();
        }

        $query = clone $base;
        $applyTab($query, $tab);
        $applyBudget($query, $budget);
        $applyStatus($query, $status);

        // Staff: Ongoing first, then Upcoming, then Past; the sort picks the order inside each group.
        // Members: simply newest event first.
        if ($staff) {
            $rank = "CASE WHEN event_start > ? THEN 1 WHEN {$endExpr} < ? THEN 2 ELSE 0 END";
            $query->orderByRaw($rank, [$nowSql, $nowSql]);
        }
        switch ($staff ? $request->input('sort') : 'latest') {
            case 'soonest':
                $query->orderBy('event_start');
                break;
            case 'latest':
                $query->orderBy('event_start', 'desc');
                break;
            case 'name-az':
                $query->orderBy('name');
                break;
            case 'spent':
                $query->orderByRaw("{$spentExpr} DESC");
                break;
            case 'used': // share of the approved budget already spent; events without a budget last
                $query->orderByRaw("CASE WHEN approved_budget IS NULL THEN -1 WHEN approved_budget = 0 THEN (CASE WHEN {$spentExpr} > 0 THEN 100 ELSE 0 END) ELSE LEAST(100, {$spentExpr} / approved_budget * 100) END DESC");
                break;
            default: // upcoming soonest first, past most recent first
                $query->orderByRaw("CASE WHEN {$endExpr} < ? THEN -UNIX_TIMESTAMP(event_start) ELSE UNIX_TIMESTAMP(event_start) END", [$nowSql]);
        }
        $query->orderBy('id', 'desc');

        $paginator = $query->with('borrowedItems.inventoryItem')
            ->paginate(Paged::perPage($request, 6), ['*'], 'page', Paged::page($request));
        $events = $paginator->getCollection();
        if ($staff) {
            $this->attachInventoryCounts($events);
            // What each card on the Budget screen shows: money spent so far.
            $spent = DB::table('event_expenses')->whereIn('event_id', $events->pluck('id'))->whereNull('deleted_at')
                ->select('event_id', DB::raw('SUM(amount) as s'))->groupBy('event_id')->pluck('s', 'event_id');
            foreach ($events as $event) {
                $event->setAttribute('budget_spent', round((float) ($spent[$event->id] ?? 0), 2));
            }
        }

        return response()->json(Paged::body($paginator, $events->values(), [
            'counts' => ['tabs' => $tabCounts, 'status' => $statusCounts, 'budget' => $budgetCounts],
            'all_total' => $visibleTotal,
        ]));
    }

    /**
     * Gives each event `inventory_items_count` -- how many different items it
     * took from Inventory (still out or already returned) -- in one query, so
     * the event page's Inventory tab can show its count right away.
     */
    private function attachInventoryCounts($events): void
    {
        $ids = $events->pluck('id')->all();
        if (!$ids) {
            return;
        }

        $borrowed = DB::table('event_inventory_items')->whereIn('event_id', $ids)->select('event_id', 'inventory_item_id');
        $returned = DB::table('event_inventory_releases')->whereIn('event_id', $ids)->whereNull('undone_at')->select('event_id', 'inventory_item_id');

        $counts = DB::query()->fromSub($borrowed->union($returned), 'u')
            ->select('event_id', DB::raw('COUNT(DISTINCT inventory_item_id) as c'))
            ->groupBy('event_id')
            ->pluck('c', 'event_id');

        $attendances = DB::table('attendances')->whereIn('event_id', $ids)
            ->select('event_id', DB::raw('COUNT(*) as c'))
            ->groupBy('event_id')
            ->pluck('c', 'event_id');

        // Feedback + non-attendance reasons per event, so the staff Events list
        // can offer a "Has feedback" quick tab without loading every event.
        $feedbackCounts = DB::table('feedback')->whereIn('event_id', $ids)
            ->select('event_id', DB::raw('COUNT(*) as c'))->groupBy('event_id')->pluck('c', 'event_id');
        $absenceCounts = DB::table('absence_reasons')->whereIn('event_id', $ids)
            ->select('event_id', DB::raw('COUNT(*) as c'))->groupBy('event_id')->pluck('c', 'event_id');

        foreach ($events as $event) {
            $event->setAttribute('feedback_count', (int) ($feedbackCounts[$event->id] ?? 0) + (int) ($absenceCounts[$event->id] ?? 0));
            $event->setAttribute('inventory_items_count', (int) ($counts[$event->id] ?? 0));
            // Known up front so the Attendance tab's count doesn't start at 0.
            $event->setAttribute('attendances_count', (int) ($attendances[$event->id] ?? 0));
        }
    }

    public function list()
    {
        // ✅ MODIFIED: Exclude soft-deleted events
        return response()->json(Event::withoutTrashed()->with('borrowedItems.inventoryItem')->get());
    }

    public function show($id)
    {
        $event = Event::withoutTrashed()->findOrFail($id);

        if (!$this->isStaff()) {
            // A resident may read only an event that is open to everyone or to one of their
            // own memberships, and never sees the borrowed-equipment details.
            $ids = is_array($event->membership_ids) ? $event->membership_ids : [];
            if (count($ids) > 0) {
                $mine = DB::table('membership_residents')
                    ->where('user_id', Auth::id())
                    ->whereNull('deleted_at')
                    ->pluck('membership_id')
                    ->map(fn ($v) => (int) $v)
                    ->all();
                if (!array_intersect(array_map('intval', $ids), $mine)) {
                    return response()->json(['message' => 'Unauthorized'], 403);
                }
            }
            return response()->json($event);
        }

        return response()->json($event->load('borrowedItems.inventoryItem'));
    }

    /** Human-readable description of the clash, for the screen. */
    private function conflictPayload(\App\Models\Event $conflict): array
    {
        $from = $conflict->call_time_start && $conflict->call_time_start->lt($conflict->event_start)
            ? $conflict->call_time_start : $conflict->event_start;

        return [
            'id'    => $conflict->id,
            'name'  => $conflict->name,
            'venue' => $conflict->location,
            'from'  => $from->toDateTimeString(),
            'to'    => $conflict->event_end->toDateTimeString(),
        ];
    }

    /** A 422 when the venue is already booked at that time, otherwise null. */
    private function venueConflictResponse(Request $request, ?int $exceptId)
    {
        $venue = trim((string) $request->location);
        if ($venue === '') {
            return null;
        }

        $conflict = Event::venueConflict($venue, $request->call_time_start, $request->event_start, $request->event_end, $exceptId);
        if (!$conflict) {
            return null;
        }

        return response()->json([
            'message'  => "\"{$venue}\" is already booked for \"{$conflict->name}\" during that time. Please choose a different time or location.",
            'conflict' => $this->conflictPayload($conflict),
        ], 422);
    }

    /**
     * Live check for the Add / Edit event form: is this venue free at these times?
     * Same rule as saving, so the screen can warn before staff press Save.
     */
    public function venueCheck(Request $request)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $request->validate([
            'location'        => 'nullable|string|max:100',
            'event_start'     => 'nullable|date',
            'event_end'       => 'nullable|date',
            'call_time_start' => 'nullable|date',
            'exclude_id'      => 'nullable|integer',
        ]);

        $conflict = Event::venueConflict(
            $request->location, $request->call_time_start, $request->event_start, $request->event_end,
            $request->filled('exclude_id') ? (int) $request->exclude_id : null
        );

        return response()->json(['conflict' => $conflict ? $this->conflictPayload($conflict) : null]);
    }

    /** The "is this venue free?" check and the save must not interleave with another event for the same venue. */
    private function venueLockKey(Request $request): ?string
    {
        // Same spelling-insensitive form the conflict check uses, so "Covered Court" and
        // "covered  court" queue behind each other instead of racing.
        $venue = \App\Models\Event::normalizeVenue((string) $request->input('location'));

        return $venue === '' ? null : 'event-venue:' . $venue;
    }

    public function store(Request $request)
    {
        $key = $this->venueLockKey($request);

        return $key === null ? $this->storeEvent($request) : $this->exclusively($key, fn () => $this->storeEvent($request));
    }

    private function storeEvent(Request $request)
    {
        // Only Staff create events -- this was previously reachable by any
        // authenticated Resident (the route only requires 'auth'), letting
        // them create a real event, trigger notifications/SMS to the whole
        // barangay, and even post to the official Facebook Page.
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $request->validate([
            'name'                 => 'required|string|max:255',
            'description'          => 'required|string',
            'location'             => 'required|string|max:100',
            'event_start'          => 'required|date|after_or_equal:2020-01-01|before_or_equal:' . now()->addYears(3)->toDateString(),
            'event_end'            => 'required|date|after:event_start',

            // Call time = when sign-in/out actually opens, separate from
            // the event's own start/end (e.g. call time 6:00, event starts
            // 7:00 -- sign-in is only open 6:00-7:00). Strictly BEFORE
            // event_start (not before_or_equal) -- a call time equal to
            // the event's own start time would leave a zero-length sign-in
            // window, which defeats the point of having one.

            //LAST WORKING IMPLEMENTATION NOV 29, 2026
        //     'call_time_start'      => 'required|date|before:event_start|after_or_equal:now',
        //     'call_time_end'        => 'required|date|after_or_equal:event_end',
        //     'membership_ids'       => 'nullable|array',
        //     'membership_ids.*'     => 'integer|exists:memberships,id',
        //     'notification_message' => 'nullable|string|max:500',
        //     'approved_budget'      => 'nullable|numeric|decimal:0,2|min:0|max:99999999.99',
        //     'post_to_facebook'     => 'nullable|boolean',
        //     'borrowed_items'                     => 'nullable|array',
        //     'borrowed_items.*.inventory_item_id'  => 'required_with:borrowed_items|integer|exists:inventory_items,id',
        //     'borrowed_items.*.quantity'           => 'required_with:borrowed_items|integer|min:1|max:1000000',
        //     // Which units to borrow, per condition (e.g. Good => 10, New => 5).
        //     // When sent, their sum is the quantity borrowed.
        //     'borrowed_items.*.conditions'         => 'nullable|array',
        //     'borrowed_items.*.conditions.*'       => 'integer|min:0|max:1000000',
        // ]);

        // // Double-booking guard: two events can't share the same physical venue
        // // at overlapping times (residents and staff would have no way to tell
        // // which one they're actually at). The venue is free-typed, so names are
        // // compared ignoring capitals, spaces and punctuation, and a venue counts
        // // as taken from the call time (when people start gathering), not only
        // // from the printed start time.
        // if ($response = $this->venueConflictResponse($request, null)) {
        //     return $response;
        // }

        // DB::beginTransaction();

        // try {
        //     $event = Event::create([
        //         'name'                 => $request->name,
        //         'description'          => $request->description,
        //         'location'             => $request->location,
        //         'event_start'          => $request->event_start,
        //         'event_end'            => $request->event_end,
        //         'call_time_start'      => $request->call_time_start,
        //         'call_time_end'        => $request->call_time_end,


        'call_time_start'      => 'nullable|date',
            'call_time_end'        => 'nullable|date',
            'membership_ids'       => 'nullable|array',
            'membership_ids.*'     => 'integer|exists:memberships,id',
            'notification_message' => 'nullable|string|max:500',
            'approved_budget'      => 'nullable|numeric|decimal:0,2|min:0|max:99999999.99',
            'post_to_facebook'     => 'nullable|boolean',
            'borrowed_items'                     => 'nullable|array',
            'borrowed_items.*.inventory_item_id'  => 'required_with:borrowed_items|integer|exists:inventory_items,id',
            'borrowed_items.*.quantity'           => 'required_with:borrowed_items|integer|min:1|max:1000000',
            // Which units to borrow, per condition (e.g. Good => 10, New => 5).
            // When sent, their sum is the quantity borrowed.
            'borrowed_items.*.conditions'         => 'nullable|array',
            'borrowed_items.*.conditions.*'       => 'integer|min:0|max:1000000',
            'borrowed_items.*.photo_paths'    => 'nullable|array|max:5',
            'borrowed_items.*.photo_paths.*'  => 'string|max:255',
        ]);

        // Double-booking guard: two events can't share the same physical venue
        // at overlapping times.
        if ($response = $this->venueConflictResponse($request, null)) {
            return $response;
        }

        if ($problem = $this->borrowPhotoProblem($request->borrowed_items ?? [])) {
            return response()->json(['message' => $problem], 422);
        }

        DB::beginTransaction();

        try {
            $event = Event::create([
                'name'                 => $request->name,
                'description'          => $request->description,
                'location'             => $request->location,
                'event_start'          => $request->event_start,
                'event_end'            => $request->event_end,
                'call_time_start'      => null,
                'call_time_end'        => null,
                'membership_ids'       => $request->membership_ids ?? [],
                'notification_message' => $request->notification_message,
                'approved_budget'      => $request->approved_budget,
            ]);

            $event->createAttendanceRecords();
            $this->applyBorrowedItems($event, $request->borrowed_items ?? []);
            $this->sendEventNotifications($event, false);
            
            //LAST WORKING IMPLEMENTATION
            // Adviser recommendation: "2 in 1 - Facebook Page" second announcement channel
            // if (filter_var($request->post_to_facebook, FILTER_VALIDATE_BOOLEAN)) {
            //     // Build the Facebook post body: Description first (the "what is
            //     // this event" context), then the short Message reminder underneath
            //     // (the call to action), then the schedule + venue. Every part is
            //     // optional, so this only includes whichever ones actually have
            //     // content.
            //     $facebookBody = trim(
            //         ($event->description ? $event->description : '') .
            //         ($event->notification_message ? "\n\n" . $event->notification_message : '') .
            //         "\n\n" . $this->eventScheduleLine($event, 'facebook')
            //     );

            //     // postEvent() never throws -- it returns [ok, message]. Keep the
            //     // result so a failed post is visible (laravel.log + response)
            //     // instead of the event saving as if Facebook had worked.
            //     [$fbOk, $fbMessage] = app(FacebookService::class)->postEvent(
            //         'New Event: ' . $event->name,
            //         $facebookBody
            //     );

            //     if ($fbOk) {
            //         // Remember that this event's announcement was actually
            //         // published, so update() can decide whether a future edit
            //         // should re-announce it. An event that was never posted on
            //         // create stays silent on edit, even if its schedule changes.
            //         $event->posted_to_facebook = true;
            //         $event->save();
            //     } else {
            //         \Illuminate\Support\Facades\Log::warning('Facebook post failed: ' . $fbMessage, ['event' => $event->name]);
            //     }
            // }

            $announcementPreview = $this->buildAnnouncementPreview($event, 'create');

            DB::commit();

            $this->createLog('Create', 'Events', "Created event: {$event->name}");

            if (!empty($event->notification_message)) {
                $this->createLog('Create', 'Notifications', "Sent notification for event: {$event->name}", now()->addMilliseconds(500));
            }

            return response()->json([
                'message' => 'Event created successfully',
                'event'   => $event->load('borrowedItems.inventoryItem'),
                'announcement_preview' => $announcementPreview,
            ], 201);

        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'message' => 'Failed to create event: ' . $this->safeError($e)
            ], 500);
        }
    }

    public function update(Request $request, $id)
    {
        $key = $this->venueLockKey($request);

        return $key === null ? $this->updateEvent($request, $id) : $this->exclusively($key, fn () => $this->updateEvent($request, $id));
    }

    private function updateEvent(Request $request, $id)
    {
        // Only Staff edit events -- same reasoning as store() above. This
        // is separate from the ongoing/already-ended locks below: those
        // control WHEN an edit is allowed, this controls WHO is allowed.
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $request->validate([
            'name'                 => 'required|string|max:255',
            'description'          => 'required|string',
            'location'             => 'required|string|max:100',
            'event_start'          => 'required|date|after_or_equal:2020-01-01|before_or_equal:' . now()->addYears(3)->toDateString(),
            'event_end'            => 'required|date|after:event_start',
            
            
            //LAST WORKING IMPLEMENTATION NOV 29, 2026

        //     // Strictly BEFORE event_start -- see store() above for why.
        //     'call_time_start'      => 'required|date|before:event_start',
        //     'call_time_end'        => 'required|date|after_or_equal:event_end',
        //     'membership_ids'       => 'nullable|array',
        //     'membership_ids.*'     => 'integer|exists:memberships,id',
        //     'notification_message' => 'nullable|string|max:500',
        //     'approved_budget'      => 'nullable|numeric|decimal:0,2|min:0|max:99999999.99',
        //     'borrowed_items'                     => 'nullable|array',
        //     'borrowed_items.*.inventory_item_id'  => 'required_with:borrowed_items|integer|exists:inventory_items,id',
        //     'borrowed_items.*.quantity'           => 'required_with:borrowed_items|integer|min:1|max:1000000',
        //     // Which units to borrow, per condition (e.g. Good => 10, New => 5).
        //     // When sent, their sum is the quantity borrowed.
        //     'borrowed_items.*.conditions'         => 'nullable|array',
        //     'borrowed_items.*.conditions.*'       => 'integer|min:0|max:1000000',
        // ]);

        // // ✅ MODIFIED: Find event excluding soft-deleted
        // $event = Event::withoutTrashed()->findOrFail($id);

        // // Ongoing/Past events are locked -- same rule the frontend already
        // // shows (disabled Edit button + hint), now enforced here too so it
        // // can't be bypassed by calling the API directly.
        // if ($this->isEventOngoing($event)) {
        //     return response()->json([
        //         'message' => "\"{$event->name}\" is currently ongoing and can't be edited until it ends.",
        //     ], 409);
        // }

        // if ($event->event_end && now()->gt($event->event_end)) {
        //     return response()->json([
        //         'message' => "\"{$event->name}\" has already ended and can't be edited.",
        //     ], 409);
        // }

        // // Only block a past call_time_start when it's actually being
        // // changed to one -- the existing value is resubmitted on every
        // // save, and it's normal for an Upcoming event's sign-in window to
        // // have already opened (call_time_start passed) while the event
        // // itself hasn't started yet, so that alone must not block
        // // unrelated edits (e.g. fixing the description).
        // $requestedCallStart = \Carbon\Carbon::parse($request->call_time_start);
        // $callStartChanged = !$event->call_time_start || !$requestedCallStart->eq($event->call_time_start);
        // if ($callStartChanged && $requestedCallStart->lt(now())) {
        //     return response()->json([
        //         'message' => 'Call Time (sign-in opens) can\'t be set to a time in the past.',
        //     ], 422);
        // }

        // // Same double-booking guard as store(), excluding this event
        // // itself so re-saving an event without changing its time/venue
        // // doesn't flag a conflict against its own previous record.
        // if ($response = $this->venueConflictResponse($request, $event->id)) {
        //     return $response;
        // }

        // $originalMessage = $event->notification_message;
        // $originalMembershipIds = $event->membership_ids ?? [];
        // $newMembershipIds = $request->membership_ids ?? [];
        // $membershipChanged = $originalMembershipIds != $newMembershipIds;

        // // Track the details residents actually rely on -- schedule and
        // // venue -- not just the notification message, so a rescheduled or
        // // moved event re-notifies people too (see $scheduleOrVenueChanged below).
        // $originalEventStart = optional($event->event_start)->toDateTimeString();
        // $originalLocation = $event->location;

        // DB::beginTransaction();

        // try {
        //     $event->update([
        //         'name'                 => $request->name,
        //         'description'          => $request->description,
        //         'location'             => $request->location,
        //         'event_start'          => $request->event_start,
        //         'event_end'            => $request->event_end,
        //         'call_time_start'      => $request->call_time_start,
        //         'call_time_end'        => $request->call_time_end,


        'call_time_start'      => 'nullable|date',
            'call_time_end'        => 'nullable|date',
            'membership_ids'       => 'nullable|array',
            'membership_ids.*'     => 'integer|exists:memberships,id',
            'notification_message' => 'nullable|string|max:500',
            'approved_budget'      => 'nullable|numeric|decimal:0,2|min:0|max:99999999.99',
            'borrowed_items'                     => 'nullable|array',
            'borrowed_items.*.inventory_item_id'  => 'required_with:borrowed_items|integer|exists:inventory_items,id',
            'borrowed_items.*.quantity'           => 'required_with:borrowed_items|integer|min:1|max:1000000',
            // Which units to borrow, per condition (e.g. Good => 10, New => 5).
            // When sent, their sum is the quantity borrowed.
            'borrowed_items.*.conditions'         => 'nullable|array',
            'borrowed_items.*.conditions.*'       => 'integer|min:0|max:1000000',
            'borrowed_items.*.photo_paths'    => 'nullable|array|max:5',
            'borrowed_items.*.photo_paths.*'  => 'string|max:255',
        ]);

        // ✅ MODIFIED: Find event excluding soft-deleted
        $event = Event::withoutTrashed()->findOrFail($id);

        // Ongoing/Past events are locked -- same rule the frontend already
        // shows (disabled Edit button + hint), now enforced here too so it
        // can't be bypassed by calling the API directly.
        if ($this->isEventOngoing($event)) {
            return response()->json([
                'message' => "\"{$event->name}\" is currently ongoing and can't be edited until it ends.",
            ], 409);
        }

        if ($event->hasEnded()) {
            return response()->json([
                'message' => "\"{$event->name}\" has already ended and can't be edited.",
            ], 409);
        }

        // Same double-booking guard as store(), excluding this event
        // itself so re-saving an event without changing its time/venue
        // doesn't flag a conflict against its own previous record.
        if ($response = $this->venueConflictResponse($request, $event->id)) {
            return $response;
        }

        $originalMessage = $event->notification_message;
        $originalMembershipIds = $event->membership_ids ?? [];
        $newMembershipIds = $request->membership_ids ?? [];
        $membershipChanged = $originalMembershipIds != $newMembershipIds;

        // Track the details residents actually rely on -- schedule and
        // venue -- not just the notification message, so a rescheduled or
        // moved event re-notifies people too (see $scheduleOrVenueChanged below).
        $originalEventStart = optional($event->event_start)->toDateTimeString();
        $originalLocation = $event->location;

        if ($problem = $this->borrowPhotoProblem($request->borrowed_items ?? [], $event)) {
            return response()->json(['message' => $problem], 422);
        }
        $lendPhotosBefore = $this->lendPhotoPaths($event);

        $oldApprovedBudget = $event->approved_budget;

        DB::beginTransaction();

        try {
            $event->update([
                'name'                 => $request->name,
                'description'          => $request->description,
                'location'             => $request->location,
                'event_start'          => $request->event_start,
                'event_end'            => $request->event_end,
                'call_time_start'      => null,
                'call_time_end'        => null,
                'membership_ids'       => $newMembershipIds,
                'notification_message' => $request->notification_message,
                'approved_budget'      => $request->approved_budget,
            ]);

            // The approved budget changed through the full Edit form: keep it in the budget history too.
            $newApprovedBudget = $event->approved_budget;
            if (($oldApprovedBudget === null) !== ($newApprovedBudget === null)
                || ($oldApprovedBudget !== null && (float) $oldApprovedBudget !== (float) $newApprovedBudget)) {
                $money = fn ($n) => $n === null ? 'none' : 'PHP ' . number_format((float) $n, 2);
                EventChange::record((int) $event->id, 'budget', 'Approved budget changed from ' . $money($oldApprovedBudget) . ' to ' . $money($newApprovedBudget), 'Changed in the Edit Event form');
            }

            // Undo the event's previous borrow (returns quantity to Inventory),
            // then apply whatever the form submitted now -- simplest way to
            // handle add/remove/quantity-change without diffing item-by-item.
            // Not a real-world return, so it doesn't go on the Returns
            // page's release log (see releaseBorrowedItems()'s doc comment).
            $this->releaseBorrowedItems($event, logRelease: false);
            $this->applyBorrowedItems($event, $request->borrowed_items ?? []);

            if ($membershipChanged) {
                $event->syncAttendanceRecords();
            }

            $notificationUpdated = false;

            // A rescheduled date/time or a changed venue matters just as
            // much to attendees as an edited message -- previously only
            // the message was checked here.
            $scheduleOrVenueChanged = $originalEventStart != optional($event->event_start)->toDateTimeString()
                || $originalLocation != $event->location;
            $messageChanged = $originalMessage != $request->notification_message;

            // What moved, in words the member can read at a glance ("Moved from ... to ..."), so a postponed event
            // does not look like an event that was merely edited.
            $changeNote = $this->changeNote($originalEventStart, $event->event_start, $originalLocation, $event->location);
            $wasMoved = $originalEventStart != optional($event->event_start)->toDateTimeString();

            if ($messageChanged || $scheduleOrVenueChanged) {
                $this->sendEventNotifications($event, true, $changeNote, $wasMoved);
                $notificationUpdated = true;
            }

            // Adviser recommendation: "2 in 1 - Facebook Page" -- re-post a
            // correction to the Page whenever a resident-visible detail
            // actually changed (schedule, venue, or the notification
            // message) AND the event was originally announced on Facebook
            // at create time. Events that were never posted to Facebook
            // stay silent on edit, even if their schedule changes. Title is
            // different from the create-time post ("Event Updated:" instead
            // of "New Event:"), so followers immediately understand this
            // is a correction/reminder, not a duplicate announcement.
            
            $announcementPreview = $this->buildAnnouncementPreview($event, $wasMoved ? 'reschedule' : 'update', $changeNote);

            DB::commit();

            $this->forgetDroppedLendPhotos($event, $lendPhotosBefore);

            $this->createLog('Update', 'Events', "Updated event: {$event->name}", now()->addMilliseconds(500));

            if ($notificationUpdated) {
                $this->createLog('Update', 'Notifications', "Updated notification for event: {$event->name}", now()->addMilliseconds(500));
            }

            return response()->json([
                'message' => 'Event updated successfully',
                'event'   => $event->load('borrowedItems.inventoryItem'),
                'announcement_preview' => $announcementPreview,
            ]);

        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'message' => 'Failed to update event: ' . $this->safeError($e)
            ], 500);
        }
    }

    // ✅ MODIFIED: Implement SOFT DELETE instead of hard delete
    public function destroy(Request $request, $id)
    {
        // Only Staff archive events -- same reasoning as store() above.
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }
        $reason = ArchiveReason::from($request);

        $user = auth()->user();

        // ✅ Find only active (non-deleted) events
        $event = Event::withoutTrashed()->findOrFail($id);
        $eventName = $event->name;

        // An event can be cancelled until its last day is over (11:59:59 PM), including while it is running: an event that
        // stops halfway keeps everything already recorded (sign-ins, expenses, receipts) and is simply marked as cancelled.
        if ($event->hasEnded()) {
            return response()->json([
                'message' => "\"{$eventName}\" has already ended and can't be archived.",
            ], 409);
        }

        // Cancelling is urgent (members need the notice at once) while giving equipment back is slow and physical, so the
        // two are not tied together. An event that has not started never had the items in hand: its loan is simply cancelled
        // and the stock is released below. An event that has started has its items really out, so they stay on loan and
        // stay in the Returns page, marked as cancelled, until staff bring them back with the usual photo.
        $itemsStillOut = ($event->event_start && now()->gte($event->event_start))
            ? (int) $event->borrowedItems()->count()
            : 0;

        DB::beginTransaction();

        try {
            // ✅ Record who archived before soft deleting
            $event->deleted_by = $user->user_code;
            $event->save();

            // ✅ Release the loan of an event that never started (the items never left storage). A started event keeps
            // its loan until the items really come back, through Returns.
            if ($itemsStillOut === 0) {
                $this->releaseBorrowedItems($event);
            }

            // ✅ Step 1: Soft delete the event (sets deleted_at timestamp)
            $event->delete();
            // The reason is stored right after the soft delete: the database only allows a reason on an archived row.
            $event->archive_reason = $reason;
            $event->save();

            // ✅ Step 2: Update notifications to show event was cancelled
            // Only the members' announcements -- staff alerts and staff replies
            // keep their own type.
            Notification::where('event_id', $id)
                ->whereIn('type', ['event_announcement', 'event_updated'])
                ->update([
                    'type' => 'event_deleted',
                    'title' => 'Event Cancelled: ' . $eventName,
                    'message' => 'Staff: ' . $user->last_name . ' • ' . $eventName . ' - Event cancelled. Reason: ' . $reason . '. We apologize for the inconvenience.',
                    'is_updated' => true,
                    'read' => false,
                    'updated_at_notification' => now(),
                    'updated_at' => now(),
                ]);

            //LAST WORKING IMPLEMENTATION DEC 2, 2026
            //  [$fbOk, $fbMessage] = app(FacebookService::class)->postEvent(
            //     '❌ Event Cancelled: ' . $eventName,
            //     //'Staff: ' . $user->last_name . ' • ' . $eventName . ' - Event cancelled. We apologize for the inconvenience.'
            //     'We apologize for the inconvenience.'
            // );
            // if (!$fbOk) {
            //     \Illuminate\Support\Facades\Log::warning('Facebook cancel post failed: ' . $fbMessage, ['event' => $eventName]);
            // }


            // // Same SMS parity as FB: blast the cancellation to household heads.
            // try {
            //     app(SmsService::class)->broadcastToAllHouseholdHeads(
            //         $event->id,
            //         'CANCELLED: ' . $eventName . ' - Event cancelled. We apologize for the inconvenience.'
            //     );
            // } catch (\Throwable $e) {
            //     \Illuminate\Support\Facades\Log::warning('SMS cancel broadcast failed: ' . $e->getMessage(), ['event' => $eventName]);
            // }

            $announcementPreview = $this->buildAnnouncementPreview($event, 'cancel', $reason);

            // ✅ Step 3: Log the archive action
            $this->createLog('Archive', 'Archive', "Archived event '{$eventName}' - Reason: {$reason}" . ($itemsStillOut ? " - {$itemsStillOut} borrowed item(s) still out, to be returned from Returns" : ''));

            DB::commit();

            return response()->json([
                'message' => 'Event archived successfully',
                'items_still_out' => $itemsStillOut,
                'announcement_preview' => $announcementPreview,
            ]);

        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'message' => 'Failed to archive event: ' . $this->safeError($e)
            ], 500);
        }
    }

    // ✅ NEW: Restore soft-deleted event (admin feature)
    //LAST WORKING IMPLEMENTATION
    // public function restore(Request $request, $id)
    // {
    //     // Only Staff restore archived events -- same reasoning as store() above.
    //     if (!$this->isStaff()) {
    //         return response()->json(['message' => 'Unauthorized'], 403);
    //     }
    //     $reason = ArchiveReason::from($request, 'restoring');

    //     $user = auth()->user();

    //     $event = Event::onlyTrashed()->findOrFail($id);
    //     $eventName = $event->name;

    //     try {
    //         // ✅ Clear the deleted_by when restoring
    //         $event->deleted_by = null;
    //         $event->archive_reason = null;
    //         $event->save();

    //         $event->restore();

    //         $this->createLog('Unarchive', 'Archive', "Restored event '{$eventName}' from the archive - Reason: {$reason}");

    //         return response()->json([
    //             'message' => 'Event restored successfully',
    //             'event'   => $event,
    //         ]);

    //     } catch (\Exception $e) {
    //         return response()->json([
    //             'message' => 'Failed to restore event: ' . $this->safeError($e)
    //         ], 500);
    //     }
    // }

    // ✅ NEW: Restore soft-deleted event (delegates to ArchiveController so reschedule/duplicate rules always apply)
    public function restore(Request $request, $id)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $request->merge([
            'type' => 'event',
            'id'   => (int) $id,
        ]);

        return app(ArchiveController::class)->restore($request);
    }

    // ✅ NEW: Force delete (permanent) - for admin only
    public function forceDelete($id)
    {
        // Permanent deletion is switched off for everyone, Head Staff included.
        return response()->json(['message' => 'Permanent deletion is disabled. Events are archived and kept.'], 403);

        // --- previous implementation, intentionally unreachable ---
        // Only Staff permanently delete events -- same reasoning as store()
        // above, but higher stakes: this wipes the event and its
        // notifications/attendance/inventory records with no recovery.
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $user = auth()->user();

        // ✅ Find soft-deleted event
        $event = Event::onlyTrashed()->findOrFail($id);
        $eventName = $event->name;

        DB::beginTransaction();

        try {
            // Permanently delete notifications, attendance, and any
            // leftover borrow records (quantities were already returned to
            // Inventory when the event was archived, via destroy()).
            Notification::where('event_id', $id)->forceDelete();
            EventAttendance::where('event_id', $id)->forceDelete();
            EventInventoryItem::where('event_id', $id)->delete();

            // Permanently delete event
            $event->forceDelete();

            $this->createLog('Force Delete', 'Events', "Permanently deleted event: {$eventName}");

            DB::commit();

            return response()->json(['message' => 'Event permanently deleted']);

        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'message' => 'Failed to permanently delete event: ' . $this->safeError($e)
            ], 500);
        }
    }

    /**
     * "Moved from Nov 20, 2026 8:00 AM to Nov 27, 2026 8:00 AM." and/or "Venue changed from X to Y." -- empty when
     * neither the start nor the venue changed.
     */
    private function changeNote(?string $oldStart, $newStart, ?string $oldLocation, ?string $newLocation): string
    {
        $parts = [];
        $new = $newStart ? \Illuminate\Support\Carbon::parse($newStart) : null;
        if ($oldStart && $new && $oldStart != $new->toDateTimeString()) {
            $parts[] = 'Moved from ' . \Illuminate\Support\Carbon::parse($oldStart)->format('M j, Y g:i A')
                . ' to ' . $new->format('M j, Y g:i A') . '.';
        }
        if ((string) $oldLocation !== (string) $newLocation && $newLocation) {
            $parts[] = 'Venue changed' . ($oldLocation ? " from {$oldLocation}" : '') . " to {$newLocation}.";
        }

        return implode(' ', $parts);
    }

    protected function sendEventNotifications(Event $event, $isUpdate = false, string $changeNote = '', bool $wasMoved = false)
    {
        $membershipIds = $event->membership_ids ?? [];

        $userIds = empty($membershipIds)
            ? User::whereIn('role', ['Resident','Staff'])->pluck('id')
            : DB::table('membership_residents')
                ->whereIn('membership_id', $membershipIds)
                ->pluck('user_id')
                ->unique();

        // Eligible residents -- still used below for IN-APP notifications.
        // Not used for the SMS blast anymore (that goes to all heads).
        $residents = User::where('role', 'Resident')
            ->whereIn('id', $userIds)
            ->with('household:id,contact_number')
            ->get(['id', 'first_name', 'last_name', 'contact_number', 'household_id', 'household_code', 'is_household_head', 'household_contact_number']);

        $smsPrefix = $isUpdate ? ($wasMoved ? 'RESCHEDULED: ' : 'UPDATED: ') : '';

        // Message + compact schedule line. SMS is length-sensitive (one
        // segment ~160 chars), so the schedule uses short forms
        // ("Oct 14, sign-in 6:00 AM, event 7:00 AM-11:00 AM"), and the
        // notification_message is kept short.
        $smsMessage = $smsPrefix . trim(
            $event->name
            . ' - ' . ($changeNote !== '' ? $changeNote . ' ' : '') . ($event->notification_message ?? 'New event announced by Barangay Piao.')
            . ' - ' . $this->eventScheduleLine($event, 'sms')
        );

       // SMS is now previewed & dispatched manually via AnnouncementPreviewModal (POST /events/{id}/dispatch-sms).

        // --- In-app notifications (unchanged) ---
        $staff = auth()->user();
        $staffName = 'Staff: ' . $staff->last_name;

        $title = $isUpdate
            ? ($wasMoved ? 'Event Rescheduled: ' : 'Event Updated: ') . $event->name
            : 'New Event: ' . $event->name;

        $messageWithStaff = $staffName . ' - ' . $event->name . ' - ' .
            ($changeNote !== '' ? $changeNote . ' ' : '') .
            ($event->notification_message ?? 'New event announced');

        foreach ($userIds as $userId) {
            if ($isUpdate) {
                // Only the event's own announcement is re-used -- never a staff
                // reply / heart the member received about their feedback.
                $notification = Notification::where('user_id', $userId)
                    ->where('event_id', $event->id)
                    ->whereIn('type', ['event_announcement', 'event_updated'])
                    ->first();

                if ($notification) {
                    $notification->update([
                        'type' => 'event_updated',
                        'title' => $title,
                        'message' => $messageWithStaff,
                        'is_updated' => true,
                        'updated_at_notification' => now(),
                        'read' => false,
                    ]);
                } else {
                    Notification::create([
                        'user_id' => $userId,
                        'event_id' => $event->id,
                        'type' => 'event_updated',
                        'title' => $title,
                        'message' => $messageWithStaff,
                        'is_updated' => true,
                        'updated_at_notification' => now(),
                        'read' => false,
                    ]);
                }
            } else {
                Notification::create([
                    'user_id' => $userId,
                    'event_id' => $event->id,
                    'type' => 'event_announcement',
                    'title' => $title,
                    'message' => $messageWithStaff,
                    'is_updated' => false,
                    'updated_at_notification' => null,
                    'read' => false,
                ]);
            }
        }
    }

    // ===== Borrow items from Inventory for an Event (deduct on
    // create/edit, return on edit/archive) =====

    /**
     * Deducts each requested quantity from Inventory and records a borrow
     * row per item. Throws (caller is expected to be inside a DB
     * transaction) if any item doesn't have enough stock left.
     */
    /**
     * What is wrong with the photos of the borrowed items, or null when they are fine. Every borrowed item needs
     * 1 to 5 photos of how it looks as it leaves, each one uploaded through uploadBorrowPhoto() (so it is a file the
     * app saved, in the right folder). The one exception: an item that was lent before photos existed and is saved
     * again with the same units, or fewer, can stay without photos, so an old event can still be edited.
     */
    private function borrowPhotoProblem(array $items, ?Event $event = null): ?string
    {
        $labels = array_keys(InventoryItem::CONDITION_COLUMNS);
        $legacy = $event ? $this->legacyBorrows($event) : [];

        foreach ($items as $bi) {
            $units = [];
            foreach ($labels as $label) {
                $units[$label] = max(0, (int) ($bi['conditions'][$label] ?? 0));
            }
            $quantity = array_sum($units) ?: (int) ($bi['quantity'] ?? 0);
            if ($quantity <= 0) {
                continue;
            }

            $paths = array_values(array_unique(array_filter((array) ($bi['photo_paths'] ?? []))));
            foreach ($paths as $path) {
                if (!is_string($path) || !preg_match('#^event_lend_photos/\d{10}_[A-Za-z0-9]{6}_[^/]+\.(jpe?g|png)$#i', $path) || !Storage::disk('public')->exists($path)) {
                    return 'One of the photos of the borrowed items is not valid. Upload it again.';
                }
            }

            if (count($paths) === 0) {
                // Lent before photos existed: it may stay without photos as long as nothing is added to it
                // (the same units, or fewer, since taking some back corrects the record).
                $before = $legacy[(int) ($bi['inventory_item_id'] ?? 0)] ?? null;
                if ($before !== null && collect($labels)->every(fn ($l) => $units[$l] <= $before[$l])) {
                    continue;
                }
                return 'Attach at least one photo of each borrowed item (up to 5).';
            }
        }

        return null;
    }

    /** Items of this event lent without photos (before photos existed): item id => units per condition. */
    private function legacyBorrows(Event $event): array
    {
        $labels = array_keys(InventoryItem::CONDITION_COLUMNS);
        $map = [];
        foreach ($event->borrowedItems()->with('inventoryItem')->get() as $row) {
            if (!empty($row->lend_photo_paths)) {
                continue;
            }
            $have = $row->resolvedUnits($row->inventoryItem->condition ?? 'Good');
            $map[(int) $row->inventory_item_id] = array_combine($labels, array_map(fn ($l) => (int) ($have[$l] ?? 0), $labels));
        }

        return $map;
    }

    /** Every lend photo path of this event's borrowed items. */
    private function lendPhotoPaths(Event $event): array
    {
        return $event->borrowedItems()->get()->flatMap(fn ($r) => $r->lend_photo_paths ?? [])->filter()->values()->all();
    }

    /** Deletes the photos an edit dropped (the old list minus what the event holds now). */
    private function forgetDroppedLendPhotos(Event $event, array $before): void
    {
        foreach (array_diff($before, $this->lendPhotoPaths($event)) as $path) {
            $this->localDelete($path);
        }
    }

    /** POST /events/borrowed-items/photo: saves one photo of an item being lent and gives back its path. */
    public function uploadBorrowPhoto(Request $request)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $request->validate(['photo' => 'required|' . \App\Support\Uploads::IMAGE_RULE]);
        $path = $this->localUpload($request->file('photo'), 'event_lend_photos');

        return response()->json(['path' => $path, 'url' => Storage::disk('public')->url($path)], 201);
    }

    private function applyBorrowedItems(Event $event, array $items): void
    {
        // Always lock items in the same (id) order, so two requests borrowing the same items can't wait on each other.
        usort($items, fn ($x, $y) => (int) ($x['inventory_item_id'] ?? 0) <=> (int) ($y['inventory_item_id'] ?? 0));

        $labels = array_keys(InventoryItem::CONDITION_COLUMNS);

        foreach ($items as $bi) {
            // Staff choose which units to borrow (e.g. 10 Good + 5 New). When
            // they do, exactly those come out of stock and go back to the
            // same conditions on return. Without it (older callers) the
            // quantity is taken from the item's main condition.
            $units = null;
            if (!empty($bi['conditions']) && is_array($bi['conditions'])) {
                $units = [];
                foreach ($labels as $label) {
                    $units[$label] = max(0, (int) ($bi['conditions'][$label] ?? 0));
                }
                if (array_sum($units) <= 0) {
                    $units = null;
                }
            }

            $quantity = $units ? array_sum($units) : (int) ($bi['quantity'] ?? 0);
            if ($quantity <= 0) {
                continue;
            }

            // Locked from this check until the caller's transaction ends: a second request borrowing the same item
            // waits here, then sees the stock AFTER this one's deduction (no two events can both take the last units).
            $item = InventoryItem::lockForUpdate()->findOrFail((int) $bi['inventory_item_id']);

            if ($item->quantity < $quantity) {
                throw new \App\Exceptions\UserFacingException("Not enough stock for \"{$item->name}\" (available: {$item->quantity}, requested: {$quantity}).");
            }

            if (! $units) {
                // No per-condition choice was sent: take the quantity from the
                // item's main condition first, then its largest groups, so the
                // borrow row always records its units per condition (its four
                // counts must add up to `quantity`).
                $have = $item->conditionCounts();
                $order = array_keys($have);
                usort($order, fn ($a, $b) => ($b === $item->condition) <=> ($a === $item->condition) ?: $have[$b] <=> $have[$a]);
                $units = array_fill_keys($labels, 0);
                $need = $quantity;
                foreach ($order as $label) {
                    $cut = min($need, $have[$label]);
                    $units[$label] = $cut;
                    $need -= $cut;
                    if ($need <= 0) {
                        break;
                    }
                }
            }

            $short = $item->shortfall($units);
            if ($short) {
                $have = $item->conditionCounts();
                $label = array_key_first($short);
                throw new \App\Exceptions\UserFacingException("Not enough {$label} stock for \"{$item->name}\" (available: {$have[$label]}, requested: {$units[$label]}).");
            }
            // The loan row is saved BEFORE the units leave stock: the database then checks the loan against
            // the stock still on the shelf (it refuses a loan bigger than the stock). Both steps run in the
            // caller's transaction, so either both happen or neither does.
            $borrow = new EventInventoryItem([
                'event_id'           => $event->id,
                'inventory_item_id'  => $item->id,
                'lend_photo_paths'   => array_values(array_unique(array_filter((array) ($bi['photo_paths'] ?? [])))) ?: null,
            ]);
            $borrow->setUnits($units);
            $borrow->save();

            $item->takeUnits($units);
        }
    }

    /**
     * @param bool $logRelease Whether this counts as a real "item came
     * back" release worth logging for the Returns page's Undo trail.
     * true for archiving an event and for the dashboard's one-click
     * "release everything" -- both genuinely give items back. false for
     * the edit flow below, which tears the borrow list down purely to
     * rebuild it from the submitted form and isn't a real-world return.
     */
    private function releaseBorrowedItems(Event $event, bool $logRelease = true, array $exceptItemIds = []): void
    {
        // All-or-nothing, on locked rows: either every loan of this event goes back to
        // stock (with its return record) or none does. Safe to call from inside another
        // transaction (archive / edit) -- it then simply joins it.
        \DB::transaction(function () use ($event, $logRelease, $exceptItemIds) {
            $rows = $event->borrowedItems()->orderBy('inventory_item_id');
            if ($exceptItemIds) {
                $rows->whereNotIn('inventory_item_id', $exceptItemIds);   // items already returned or reported stay as they are
            }
            foreach ($rows->lockForUpdate()->get() as $borrowed) {
                $item = InventoryItem::withTrashed()->lockForUpdate()->find($borrowed->inventory_item_id);
                // The borrowed units go back into the same conditions they came from.
                $units = $borrowed->resolvedUnits($item->condition ?? 'Good');
                if ($item) {
                    $item->giveUnits($units);
                }

                if ($logRelease) {
                    $log = new EventInventoryRelease([
                        'event_id' => $event->id,
                        'inventory_item_id' => $borrowed->inventory_item_id,
                        'quantity' => $borrowed->quantity,
                        'released_by' => auth()->user()?->user_code,
                    ]);
                    $log->setUnits($units);
                    $log->save();
                }
            }

            $left = $event->borrowedItems();
            if ($exceptItemIds) {
                $left->whereNotIn('inventory_item_id', $exceptItemIds);
            }
            $left->delete();
        });
    }

    /**
     * Borrowed items of this event that can no longer be rebuilt from the edit form because something real already
     * happened to them: units given back, reported lost, or reported damaged. item id => why. Every other item of
     * the event stays editable.
     */
    private function lockedBorrowItems(Event $event): array
    {
        $locked = [];
        foreach (EventInventoryRelease::where('event_id', $event->id)->whereNull('undone_at')->pluck('inventory_item_id') as $id) {
            $locked[(int) $id] = 'returned';
        }
        foreach (\App\Models\InventoryUnitLog::where('event_id', $event->id)->whereIn('action', ['lost', 'damaged'])->whereNull('undone_at')->get(['inventory_item_id', 'action']) as $log) {
            $locked[(int) $log->inventory_item_id] = $log->action;
        }

        return $locked;
    }

    /**
     * Every reason an item is locked, not only the latest one: an item can be partly given back, partly lost and partly
     * damaged at once. Item id => list of 'returned' | 'lost' | 'damaged' (each at most once, in that order).
     */
    private function lockedBorrowReasons(Event $event): array
    {
        $found = [];
        foreach (EventInventoryRelease::where('event_id', $event->id)->whereNull('undone_at')->pluck('inventory_item_id') as $id) {
            $found[(int) $id]['returned'] = true;
        }
        foreach (\App\Models\InventoryUnitLog::where('event_id', $event->id)->whereIn('action', ['lost', 'damaged'])->whereNull('undone_at')->get(['inventory_item_id', 'action']) as $log) {
            $found[(int) $log->inventory_item_id][$log->action] = true;
        }

        $out = [];
        foreach ($found as $id => $set) {
            $out[$id] = array_values(array_filter(['returned', 'lost', 'damaged'], fn ($r) => isset($set[$r])));
        }

        return $out;
    }

    /** True once the end time printed on the event has passed (it still counts as running until 11:59 PM). */
    private function programHasEnded(Event $event): bool
    {
        return $event->event_end !== null && now()->gt($event->event_end);
    }

    /** Writes one line of the photo history (add-only: the database refuses to change or delete it). */
    private function logBorrowPhoto(int $eventId, int $itemId, string $path, string $action, ?string $userCode, $at = null): void
    {
        DB::table('borrow_photo_logs')->insert([
            'event_id' => $eventId, 'inventory_item_id' => $itemId, 'path' => $path, 'action' => $action,
            'user_code' => $userCode, 'created_at' => ($at ?? now())->toDateTimeString(),
        ]);
    }

    /**
     * Before the first change to the equipment of a started event, every photo the loan already holds is written to the
     * history as it was ("original"), so the history is complete from then on.
     */
    private function backfillPhotoLog(Event $event): void
    {
        $known = DB::table('borrow_photo_logs')->where('event_id', $event->id)->get(['inventory_item_id', 'path'])
            ->map(fn ($r) => $r->inventory_item_id . '|' . $r->path)->flip();

        foreach ($event->borrowedItems()->get() as $row) {
            foreach ($row->lend_photo_paths ?? [] as $path) {
                if (!isset($known[$row->inventory_item_id . '|' . $path])) {
                    $at = $row->created_at && $row->created_at->lte(now()) ? $row->created_at : now();
                    $this->logBorrowPhoto($event->id, (int) $row->inventory_item_id, $path, 'original', null, $at);
                }
            }
        }
    }

    /** GET /events/{id}/borrowed-items/photo-log: who added which photo to which item, and when (newest last). */
    public function borrowPhotoLog($id)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }
        $event = Event::withTrashed()->findOrFail($id);
        $this->backfillPhotoLog($event);

        $logs = DB::table('borrow_photo_logs')->where('event_id', $event->id)->orderBy('id')->get();
        $people = \App\Models\User::whereIn('user_code', $logs->pluck('user_code')->filter()->unique())
            ->get(['user_code', 'first_name', 'last_name'])->keyBy('user_code');
        $items = InventoryItem::withTrashed()->whereIn('id', $logs->pluck('inventory_item_id')->unique())->pluck('name', 'id');

        return response()->json($logs->map(fn ($l) => [
            'id' => $l->id,
            'inventory_item_id' => (int) $l->inventory_item_id,
            'item' => $items[$l->inventory_item_id] ?? '#' . $l->inventory_item_id,
            'action' => $l->action,
            'url' => Storage::disk('public')->url($l->path),
            'by' => $l->user_code ? trim(($people[$l->user_code]->first_name ?? '') . ' ' . ($people[$l->user_code]->last_name ?? '')) ?: $l->user_code : null,
            'at' => $l->created_at,
        ])->values());
    }

    /** GET /events/{id}/borrowed-items/rules: what the equipment edit screen may do right now, and which items are locked and why. */
    public function borrowRules($id)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }
        $event = Event::withoutTrashed()->findOrFail($id);

        return response()->json([
            'program_ended' => $this->programHasEnded($event),
            'ended' => $event->hasEnded(),
            'locked' => (object) $this->lockedBorrowItems($event),
            'reasons' => (object) $this->lockedBorrowReasons($event),
        ]);
    }

    /**
     * POST /events/{id}/borrowed-items/photos: add photos to items that are already out, without touching the list or the
     * stock. A late photo is better than none (old loans have none). Photos are only ever added, never removed here.
     */
    public function addBorrowPhotos(Request $request, $id)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $request->validate([
            'items'                     => 'required|array|min:1',
            'items.*.inventory_item_id' => 'required|integer',
            'items.*.photo_paths'       => 'required|array|min:1|max:5',
            'items.*.photo_paths.*'     => 'string|max:255',
        ]);

        $event = Event::withTrashed()->findOrFail($id);   // a cancelled event's items still wait in Returns
        $names = [];
        $by = auth()->user()?->user_code;

        try {
        DB::transaction(function () use ($request, $event, &$names, $by) {
            $this->backfillPhotoLog($event);
            foreach ($request->items as $row) {
                $borrow = $event->borrowedItems()->where('inventory_item_id', (int) $row['inventory_item_id'])->lockForUpdate()->first();
                if (!$borrow) {
                    throw new \App\Exceptions\UserFacingException("That item is not on loan for this event, so photos can't be added to it.");
                }
                foreach ((array) $row['photo_paths'] as $path) {
                    if (!is_string($path) || !preg_match('#^event_lend_photos/\d{10}_[A-Za-z0-9]{6}_[^/]+\.(jpe?g|png)$#i', $path) || !Storage::disk('public')->exists($path)) {
                        throw new \App\Exceptions\UserFacingException('One of the photos of the borrowed items is not valid. Upload it again.');
                    }
                }
                $merged = array_values(array_unique(array_merge($borrow->lend_photo_paths ?? [], (array) $row['photo_paths'])));
                if (count($merged) > 5) {
                    throw new \App\Exceptions\UserFacingException('A borrowed item can have at most 5 photos.');
                }
                $fresh = array_values(array_diff($merged, $borrow->lend_photo_paths ?? []));
                $borrow->lend_photo_paths = $merged;
                $borrow->save();
                foreach ($fresh as $path) {
                    $this->logBorrowPhoto($event->id, (int) $borrow->inventory_item_id, $path, 'added', $by);
                }
                $names[] = $borrow->inventoryItem?->name ?? ('#' . $borrow->inventory_item_id);
            }
        });
        } catch (\App\Exceptions\UserFacingException $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }

        $this->createLog('Update', 'Inventory', "Added photos to the borrowed items of event: {$event->name} (" . implode(', ', array_unique($names)) . ')');

        return response()->json([
            'message' => 'Photos added.',
            'event'   => $event->fresh()->load('borrowedItems.inventoryItem'),
        ]);
    }

    /**
     * Change only the borrowed equipment of an event. Open until 11:59:59 PM of the event's last day,
     * so staff can fix the list while the event is running (equipment added, or brought back early);
     * the rest of the event stays locked once it starts. After that, items are given back through Returns.
     */
    public function updateBorrowedItems(Request $request, $id)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $request->validate([
            'borrowed_items'                     => 'nullable|array',
            'borrowed_items.*.inventory_item_id' => 'required_with:borrowed_items|integer|exists:inventory_items,id',
            'borrowed_items.*.quantity'          => 'required_with:borrowed_items|integer|min:1|max:1000000',
            'borrowed_items.*.conditions'        => 'nullable|array',
            'borrowed_items.*.conditions.*'      => 'integer|min:0|max:1000000',
            'borrowed_items.*.photo_paths'    => 'nullable|array|max:5',
            'borrowed_items.*.photo_paths.*'  => 'string|max:255',
            'reason'                          => 'nullable|string|max:255',
        ]);

        $event = Event::withoutTrashed()->findOrFail($id);

        if ($event->hasEnded()) {
            return response()->json([
                'message' => "\"{$event->name}\" has already ended, so its borrowed equipment can no longer be changed. Give the items back from the Returns page.",
            ], 409);
        }

        // Items already given back, reported lost or reported damaged are a record of what really happened: they stay
        // exactly as they are. Every other item of the event can still be changed.
        $locked = $this->lockedBorrowItems($event);
        $existing = $event->borrowedItems()->with('inventoryItem')->get()->keyBy('inventory_item_id');
        $labels = array_keys(InventoryItem::CONDITION_COLUMNS);
        $unitsOf = function (array $bi) use ($labels) {
            $u = [];
            foreach ($labels as $l) {
                $u[$l] = max(0, (int) ($bi['conditions'][$l] ?? 0));
            }

            return $u;
        };

        $editable = [];
        $photoOnly = [];   // rows already given back / reported: units fixed, photos still editable
        foreach ($request->borrowed_items ?? [] as $bi) {
            $itemId = (int) ($bi['inventory_item_id'] ?? 0);
            $row = $existing->get($itemId);

            if (isset($locked[$itemId])) {
                $name = $row?->inventoryItem?->name ?? InventoryItem::withTrashed()->find($itemId)?->name ?? 'This item';
                if (!$row) {
                    return response()->json(['message' => "\"{$name}\" was already given back or reported lost or damaged, so it can't be changed here. Use the Returns page."], 409);
                }

                // The units already given back, lost or damaged are a record of what happened, so they can never go down
                // or be removed here (that is what Returns, and voiding a report, are for). More units of the same item
                // can still be added, with a new photo of them, and the photos can still be added or taken off.
                $have = $row->resolvedUnits($row->inventoryItem->condition ?? 'Good');
                $want = $unitsOf($bi);
                foreach ($labels as $l) {
                    if ($want[$l] < ($have[$l] ?? 0)) {
                        return response()->json(['message' => "\"{$name}\" was already given back or reported lost or damaged, so its units can't be lowered here. Use the Returns page. You can still add more units."], 409);
                    }
                }
                $extra = array_combine($labels, array_map(fn ($l) => $want[$l] - ($have[$l] ?? 0), $labels));
                if (array_sum($extra) > 0) {
                    $newPhotos = array_diff(array_values(array_unique(array_filter((array) ($bi['photo_paths'] ?? [])))), $row->lend_photo_paths ?? []);
                    if (count($newPhotos) === 0) {
                        return response()->json(['message' => "Attach a photo of the extra units of \"{$name}\"."], 422);
                    }
                    $bi['_extra'] = $extra;
                }
                $photoOnly[] = $bi;

                continue;
            }

            $editable[] = $bi;
        }

        if ($problem = $this->borrowPhotoProblem(array_merge($editable, $photoOnly), $event)) {
            return response()->json(['message' => $problem], 422);
        }

        $by = auth()->user()?->user_code;
        $submittedIds = collect($editable)->pluck('inventory_item_id')->map(fn ($v) => (int) $v)->all();

        try {
            DB::transaction(function () use ($event, $editable, $photoOnly, $locked, $existing, $by, $submittedIds) {
                $this->backfillPhotoLog($event);

                // An item taken off the list keeps its photos in the history (and its files), marked as removed.
                foreach ($existing as $itemId => $row) {
                    if (!isset($locked[$itemId]) && !in_array((int) $itemId, $submittedIds, true)) {
                        foreach ($row->lend_photo_paths ?? [] as $path) {
                            $this->logBorrowPhoto($event->id, (int) $itemId, $path, 'item_removed', $by);
                        }
                    }
                }

                $this->releaseBorrowedItems($event, logRelease: false, exceptItemIds: array_keys($locked));
                $this->applyBorrowedItems($event, $editable);

                // Like a budget receipt: photos can be added or taken off, and every change is written to the history.
                // The files are kept, so a photo that was taken off can still be seen there.
                foreach ($photoOnly as $bi) {
                    $itemId = (int) $bi['inventory_item_id'];
                    $row = $existing->get($itemId);
                    $now = array_values(array_unique(array_filter((array) ($bi['photo_paths'] ?? []))));
                    $had = $row->lend_photo_paths ?? [];
                    $extra = $bi['_extra'] ?? null;
                    if ($now === $had && !$extra) {
                        continue;
                    }
                    $row->lend_photo_paths = $now ?: null;
                    if ($extra) {
                        // More units of an item that already has reports: they come out of stock like any new loan. The
                        // row is saved first so the database can check the loan against the stock still on the shelf.
                        $stock = InventoryItem::lockForUpdate()->findOrFail($itemId);
                        if ($short = $stock->shortfall($extra)) {
                            $label = array_key_first($short);
                            throw new \App\Exceptions\UserFacingException("Not enough {$label} stock for \"{$stock->name}\" (available: {$stock->conditionCounts()[$label]}, requested: {$extra[$label]}).");
                        }
                        $row->addUnits($extra, $row->inventoryItem->condition ?? 'Good');
                        $row->save();
                        $stock->takeUnits($extra);
                        $this->createLog('Update', 'Inventory', "Added " . array_sum($extra) . " more of \"{$stock->name}\" to event: {$event->name}");
                    } else {
                        $row->save();
                    }
                    foreach (array_diff($now, $had) as $path) {
                        $this->logBorrowPhoto($event->id, $itemId, $path, 'added', $by);
                    }
                    foreach (array_diff($had, $now) as $path) {
                        $this->logBorrowPhoto($event->id, $itemId, $path, 'removed', $by);
                    }
                }

                foreach ($editable as $bi) {
                    $itemId = (int) $bi['inventory_item_id'];
                    $had = $existing->get($itemId)?->lend_photo_paths ?? [];
                    $now = array_values(array_unique(array_filter((array) ($bi['photo_paths'] ?? []))));
                    foreach (array_diff($now, $had) as $path) {
                        $this->logBorrowPhoto($event->id, $itemId, $path, 'added', $by);
                    }
                    foreach (array_diff($had, $now) as $path) {
                        $this->logBorrowPhoto($event->id, $itemId, $path, 'removed', $by);
                    }
                }
            });
        } catch (\Exception $e) {
            return response()->json(['message' => $this->safeError($e)], $e instanceof \App\Exceptions\UserFacingException ? 422 : 500);
        }

        $this->createLog('Update', 'Inventory', "Changed the borrowed equipment of event: {$event->name}");

        // A short, readable line for the event's inventory history: what was added, removed or changed in quantity.
        try {
            $before = [];
            foreach ($existing as $itemId => $row) {
                $before[(int) $itemId] = (int) ($row->quantity ?? 0);
            }
            $after = [];
            foreach ($request->borrowed_items ?? [] as $bi) {
                $after[(int) $bi['inventory_item_id']] = (int) ($bi['quantity'] ?? 0);
            }
            $ids = array_values(array_unique(array_merge(array_keys($before), array_keys($after))));
            $nameOf = InventoryItem::withTrashed()->whereIn('id', $ids)->pluck('name', 'id');
            $parts = [];
            foreach ($ids as $itemId) {
                $b = $before[$itemId] ?? 0;
                $a = $after[$itemId] ?? 0;
                $label = $nameOf[$itemId] ?? 'Item';
                if ($b === 0 && $a > 0) {
                    $parts[] = "Added {$a} {$label}";
                } elseif ($a === 0 && $b > 0) {
                    $parts[] = "Removed {$label}";
                } elseif ($a !== $b) {
                    $parts[] = "{$label}: {$b} to {$a}";
                }
            }
            if ($parts) {
                EventChange::record((int) $event->id, 'inventory', implode('; ', $parts), $request->input('reason'));
            }
        } catch (\Throwable $e) {
            report($e);
        }

        return response()->json([
            'message' => 'Borrowed equipment updated.',
            'event'   => $event->fresh()->load('borrowedItems.inventoryItem'),
        ]);
    }

    /**
     * Events that have already ended but still have borrowed items nobody
     * released. Pairs with the item-level "Overdue Return" flag on the
     * Inventory grid (see InventoryController::index) -- that one lets
     * staff notice a single stuck item; this one is the event-level view
     * for the Dashboard, so staff can release everything a given event
     * is still holding in one action instead of hunting it down later.
     */
    /**
     * Events whose loan is overdue (ended, items still out). With paged=1 the Returns
     * screen gets one filtered page (search by event or item name, ended_date), the KPI
     * stats over the whole queue, and -- with focus=<event id> -- the page that event is on.
     */
    public function overdueBorrows(Request $request)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $endExpr = 'COALESCE(events.event_end, events.event_start)';
        // Overdue only once the event's last day is over (after 11:59:59 PM), the same moment the event counts as ended.
        // The Returns page also asks for events that are still running (include_ongoing), so items that come back early
        // can be returned there; the Dashboard card keeps asking for overdue ones only.
        // A cancelled event that still holds items is due at the end of the day it was cancelled.
        $dueExpr = "COALESCE(events.deleted_at, {$endExpr})";
        $base = Event::withTrashed()->whereHas('borrowedItems');
        if ($request->boolean('include_ongoing')) {
            $base->where(function ($q) {
                $q->whereNotNull('events.deleted_at')->orWhere('events.event_start', '<=', now()->toDateTimeString());
            });
        } else {
            $base->whereRaw("{$dueExpr} < ?", [now()->startOfDay()->toDateTimeString()]);
        }

        $present = function ($events) {
            return $events->map(function ($event) {
                // Units already reported lost from this event's loan, per item.
                $lostHere = \App\Models\InventoryUnitLog::where('action', 'lost')->where('event_id', $event->id)
                    ->get()->groupBy('inventory_item_id')->map(fn ($g) => (int) $g->sum('quantity'));
                $damagedHere = \App\Models\InventoryUnitLog::where('action', 'damaged')->where('event_id', $event->id)->whereNull('undone_at')
                    ->get()->groupBy('inventory_item_id')->map(fn ($g) => (int) $g->sum('quantity'));

                return [
                    'id' => $event->id,
                    'name' => $event->name,
                    'ended_at' => $event->deleted_at ?? $event->event_end ?? $event->event_start,
                    'cancelled' => $event->trashed(),
                    'ongoing' => !$event->trashed() && !$event->hasEnded(),
                    'items' => $event->borrowedItems->map(fn ($b) => [
                        'id' => $b->id,
                        'name' => $b->inventoryItem->name ?? 'Unknown item',
                        'quantity' => $b->quantity,
                        'lost_quantity' => $lostHere[$b->inventory_item_id] ?? 0,
                        'damaged_quantity' => $damagedHere[$b->inventory_item_id] ?? 0,
                        // Units of this item that are waiting for repair in Inventory because of OTHER reports (another event, or an
                        // older report made from the item), so Returns shows the same damage Inventory does.
                        'damaged_elsewhere' => max(0, (int) ($b->inventoryItem->damaged_quantity ?? 0) - ($damagedHere[$b->inventory_item_id] ?? 0)),
                        // Photos taken when the item was handed out, to compare with how it comes back.
                        'lend_photo_urls' => $b->lend_photo_urls,
                        // Units still out, per condition (what the return form starts from).
                        'units' => $b->resolvedUnits($b->inventoryItem->condition ?? 'Good'),
                    ])->values(),
                ];
            })->values();
        };

        if (!$request->boolean('paged')) {
            return response()->json($present((clone $base)->with(['borrowedItems.inventoryItem:id,name,new_quantity,good_quantity,fair_quantity,poor_quantity,lost_quantity,damaged_quantity'])->get()));
        }

        // KPI strip: the whole overdue queue, whatever the filters say.
        $all = (clone $base)->with('borrowedItems:id,event_id,inventory_item_id,quantity')->get(['events.id', 'events.event_start', 'events.event_end', 'events.deleted_at']);
        $oldestDays = 0;
        foreach ($all as $ev) {
            $ended = $ev->deleted_at ?? $ev->event_end ?? $ev->event_start;
            if ($ended && ($ev->trashed() ? $ev->deleted_at->lt(now()->startOfDay()) : $ev->hasEnded())) {
                $oldestDays = max($oldestDays, (int) floor($ended->diffInDays(now(), false)));
            }
        }
        $stats = [
            'total_events' => $all->count(),
            'total_units' => (int) $all->sum(fn ($ev) => $ev->borrowedItems->sum('quantity')),
            'distinct_items' => $all->flatMap(fn ($ev) => $ev->borrowedItems->pluck('inventory_item_id'))->unique()->count(),
            'oldest_days' => $oldestDays,
        ];

        $filtered = clone $base;
        if ($request->filled('ended_date')) {
            $filtered->whereRaw("DATE({$dueExpr}) = ?", [(string) $request->input('ended_date')]);
        }
        foreach (Paged::tokens($request->input('search')) as $word) {
            $like = Paged::like($word);
            $filtered->where(function ($q) use ($like) {
                $q->whereRaw('LOWER(events.name) LIKE ?', [$like])
                  ->orWhereHas('borrowedItems.inventoryItem', fn ($i) => $i->whereRaw('LOWER(name) LIKE ?', [$like]));
            });
        }
        $filtered->orderBy('events.id');

        $perPage = Paged::perPage($request, 6);
        $page = Paged::page($request);
        if ($request->filled('focus')) {
            $focus = (int) $request->input('focus');
            $before = (clone $filtered)->where('events.id', '<', $focus)->count();
            $exists = (clone $filtered)->where('events.id', $focus)->exists();
            if ($exists) {
                $page = intdiv($before, $perPage) + 1;
            }
        }

        $paginator = $filtered->with(['borrowedItems.inventoryItem:id,name,new_quantity,good_quantity,fair_quantity,poor_quantity,lost_quantity,damaged_quantity'])->paginate($perPage, ['*'], 'page', $page);

        return response()->json(Paged::body($paginator, $present($paginator->getCollection()), ['stats' => $stats]));
    }

    /**
     * Everything this event took from Inventory, for the event's Inventory
     * tab: per item, how many units (by condition) are still out, how many
     * came back (and in what condition), how many were reported lost on this
     * event's loan (Returns -> Report Lost), plus each return on record.
     */
    public function eventInventory($id)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $event = Event::withTrashed()->findOrFail($id);

        $labels = array_keys(InventoryItem::CONDITION_COLUMNS);
        $zero = array_fill_keys($labels, 0);

        $out = $event->borrowedItems()->with('inventoryItem')->get();
        $releases = EventInventoryRelease::where('event_id', $event->id)
            ->whereNull('undone_at')
            ->with('inventoryItem')
            ->orderBy('created_at')
            ->get();

        $items = [];
        $touch = function ($itemId, $name, $photo = null) use (&$items, $zero) {
            return $items[$itemId] ??= [
                'inventory_item_id' => $itemId,
                'name' => $name ?? 'Unknown item',
                'photo_url' => $photo,
                'out' => 0, 'out_units' => $zero,
                'returned' => 0, 'returned_units' => $zero,
                'lost' => 0, 'lost_units' => $zero,
                'damaged' => 0, 'damaged_units' => $zero,
            ];
        };

        foreach ($out as $b) {
            $row = $touch($b->inventory_item_id, $b->inventoryItem->name ?? null, $b->inventoryItem->photo_url ?? null);
            $units = $b->resolvedUnits($b->inventoryItem->condition ?? 'Good');
            $row['out'] += $b->quantity;
            foreach ($units as $label => $n) {
                $row['out_units'][$label] += $n;
            }
            $items[$b->inventory_item_id] = $row;
        }

        foreach ($releases as $r) {
            $row = $touch($r->inventory_item_id, $r->inventoryItem->name ?? null, $r->inventoryItem->photo_url ?? null);
            $units = $r->resolvedUnits($r->inventoryItem->condition ?? 'Good');
            $row['returned'] += $r->quantity;
            foreach ($units as $label => $n) {
                $row['returned_units'][$label] += $n;
            }
            $items[$r->inventory_item_id] = $row;
        }

        // Units reported lost on this event's loan were taken off the outstanding borrow, so
        // they are counted here from the item's lost reports to keep the borrowed total whole.
        // The loss stays exactly as it was recorded at return: units found later are not
        // credited to any event (they cannot be traced to one) -- they are kept on the item.
        $lostLogs = \App\Models\InventoryUnitLog::where('event_id', $event->id)->where('action', 'lost')
            ->whereNull('undone_at')->get(['inventory_item_id', 'units']);
        $lostItems = InventoryItem::withTrashed()->whereIn('id', $lostLogs->pluck('inventory_item_id')->unique())->get()->keyBy('id');
        foreach ($lostLogs as $lostLog) {
            $item = $lostItems[$lostLog->inventory_item_id] ?? null;
            $row = $touch($lostLog->inventory_item_id, $item->name ?? null, $item->photo_url ?? null);
            foreach ($labels as $label) {
                $n = (int) ($lostLog->units[$label] ?? 0);
                $row['lost_units'][$label] += $n;
                $row['lost'] += $n;
            }
            $items[$lostLog->inventory_item_id] = $row;
        }

        // Units that came back broken left the loan too (they wait for a repair in Inventory).
        $damageLogs = \App\Models\InventoryUnitLog::where('event_id', $event->id)->where('action', 'damaged')
            ->whereNull('undone_at')->get(['inventory_item_id', 'units']);
        $damagedItems = InventoryItem::withTrashed()->whereIn('id', $damageLogs->pluck('inventory_item_id')->unique())->get()->keyBy('id');
        foreach ($damageLogs as $damageLog) {
            $item = $damagedItems[$damageLog->inventory_item_id] ?? null;
            $row = $touch($damageLog->inventory_item_id, $item->name ?? null, $item->photo_url ?? null);
            foreach ($labels as $label) {
                $n = (int) ($damageLog->units[$label] ?? 0);
                $row['damaged_units'][$label] += $n;
                $row['damaged'] += $n;
            }
            $items[$damageLog->inventory_item_id] = $row;
        }

        $items = collect($items)->map(function ($row) {
            $row['total'] = $row['out'] + $row['returned'] + $row['lost'] + $row['damaged'];
            $row['status'] = $row['out'] === 0
                ? (($row['lost'] > 0 || $row['damaged'] > 0) ? 'settled' : 'returned')
                : ($row['returned'] > 0 ? 'partial' : 'borrowed');

            return $row;
        })->sortBy('name')->values();

        return response()->json([
            'items' => $items,
            'returns' => $releases->map(fn ($r) => [
                'id' => $r->id,
                'name' => $r->inventoryItem->name ?? 'Unknown item',
                'quantity' => $r->quantity,
                'units' => $r->resolvedUnits($r->inventoryItem->condition ?? 'Good'),
                'released_by' => $r->released_by,
                'released_at' => $r->created_at,
                'photo_url' => $r->inventoryItem->photo_url ?? null,
                'evidence_photo_urls' => $r->evidence_photo_urls,
                'activity' => $r->activity_log_urls,
            ])->reverse()->values(),
        ]);
    }

    /**
     * One-click release for the Dashboard's overdue-borrows card: returns
     * every item this event still holds to Inventory, same as archiving
     * would, but without archiving the event itself -- staff may still
     * want the event record active (for reports, history, etc.) even
     * after giving back what it borrowed.
     */
    public function returnBorrowedItems($id)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $event = Event::withTrashed()->findOrFail($id);

        if ($event->borrowedItems()->count() === 0) {
            return response()->json(['message' => 'This event has no borrowed items to return.'], 422);
        }

        $this->releaseBorrowedItems($event);
        $this->createLog('Return Items', 'Inventory', "Returned borrowed items from event: {$event->name}");

        return response()->json(['message' => 'Borrowed items returned to Inventory.']);
    }

    /**
     * Release a single borrowed item back to Inventory, instead of an
     * event's entire bundle at once (see returnBorrowedItems() above for
     * the all-at-once version, still used internally by archive/edit).
     * Staff may only want to give back some of what an event borrowed --
     * e.g. the chairs are free again but the sound system is still in use
     * elsewhere -- so each item on the Returns page releases on its own.
     */
    public function releaseBorrowedItem(Request $request, $eventId, $borrowId)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $event = Event::withTrashed()->findOrFail($eventId);
        $borrow = $event->borrowedItems()->where('id', $borrowId)->firstOrFail();

        // Staff can give back fewer than the full quantity -- e.g. 1 of
        // the 3 borrowed blood pressure monitors is free again, the other
        // 2 are still out. Defaults to the full remaining quantity so the
        // request is optional, not required, from any other caller.
        // An evidence photo (proof the item physically came back) is
        // required on every release -- see EventInventoryRelease::evidence_photo_url.
        $request->validate([
            'quantity' => 'nullable|integer|min:1|max:' . $borrow->quantity,
            // Condition each returned unit comes back in, e.g. Good => 2, Poor => 1.
            // When sent, their sum is the quantity returned.
            'conditions' => 'nullable|array',
            'conditions.*' => 'integer|min:0',
            // One or more evidence photos (first = cover), up to 5.
            'photos' => 'required_without:photo|array|min:1|max:5',
            'photos.*' => \App\Support\Uploads::IMAGE_RULE,
            'photo' => 'required_without:photos|' . \App\Support\Uploads::IMAGE_RULE,
        ]);

        // A return is all-or-nothing: the loan, the stock, the return record and its
        // evidence photo change together, or none of them do.
        //  1. The photos are saved first. A file can't be rolled back by the database, so
        //     if anything below fails they are deleted again and nothing is left behind.
        //  2. Everything else runs in ONE transaction on locked rows. Two staff returning
        //     the same loan (or two loans of the same item) at the same moment wait for each
        //     other, so stock is never credited twice and no update is lost.
        $evidence = $request->hasFile('photos')
            ? PhotoSet::resolve([], $request, fn ($f) => $this->localUpload($f, 'release_evidence_photos'))['final']
            : [$this->localUpload($request->file('photo'), 'release_evidence_photos')];

        $fail = fn (string $message) => throw new \Illuminate\Http\Exceptions\HttpResponseException(
            response()->json(['message' => $message], 422)
        );

        $release = null;
        $releaseQty = 0;
        $item = null;

        try {
            \DB::transaction(function () use ($request, $event, $borrowId, $evidence, $fail, &$release, &$releaseQty, &$item) {
                // Locked, and re-read: if someone else already returned this loan, this is a 404.
                $borrow = $event->borrowedItems()->where('id', $borrowId)->lockForUpdate()->firstOrFail();
                $item = InventoryItem::withTrashed()->lockForUpdate()->find($borrow->inventory_item_id);

                $releaseQty = $request->filled('quantity') ? (int) $request->quantity : $borrow->quantity;
                if ($releaseQty > $borrow->quantity) {
                    return $fail("Can't return {$releaseQty} -- only {$borrow->quantity} of this item is out on loan.");
                }

                $mainCondition = $item->condition ?? 'Good';

                // Staff say which condition each returned unit comes back in
                // (e.g. 3 Good + 1 Poor if one got damaged). Without that, a full
                // return gives back exactly what was borrowed and a partial one takes
                // from the largest condition first.
                $returned = null;
                if (is_array($request->input('conditions'))) {
                    $returned = [];
                    foreach (array_keys(InventoryItem::CONDITION_COLUMNS) as $label) {
                        $returned[$label] = max(0, (int) ($request->input("conditions.{$label}") ?? 0));
                    }
                    if (array_sum($returned) <= 0) {
                        $returned = null;
                    }
                }

                if ($returned) {
                    $releaseQty = array_sum($returned);
                    if ($releaseQty > $borrow->quantity) {
                        return $fail("Can't return {$releaseQty} -- only {$borrow->quantity} of this item is out on loan.");
                    }
                    $borrow->takeOutMatching($returned, $mainCondition);
                    $releasedUnits = $returned;
                } else {
                    $releasedUnits = $borrow->takeOutUnits($releaseQty, $mainCondition);
                }
                $item?->giveUnits($releasedUnits);

                // The return is recorded BEFORE the loan is lowered: the database then compares it with
                // what the event still has out (it refuses a return bigger than the loan). Both steps run
                // in this transaction, so either both happen or neither does.
                $release = new EventInventoryRelease([
                    'event_id' => $event->id,
                    'inventory_item_id' => $borrow->inventory_item_id,
                    'quantity' => $releaseQty,
                    'released_by' => auth()->user()?->user_code,
                    'evidence_photo_path' => $evidence[0] ?? null,
                    'extra_evidence_photo_paths' => count($evidence) > 1 ? array_slice($evidence, 1) : null,
                ]);
                $release->setUnits($releasedUnits);
                $release->save();

                if ($borrow->quantity <= 0) {
                    $borrow->delete();
                } else {
                    $borrow->save();
                }
            });
        } catch (\Throwable $e) {
            // Nothing was saved, so the photos must not stay on disk either.
            foreach ($evidence as $path) {
                \Illuminate\Support\Facades\Storage::disk('public')->delete($path);
            }
            throw $e;
        }

        $itemName = $item->name ?? 'item';
        $this->createLog('Return Items', 'Inventory', "Returned {$releaseQty}x {$itemName} from event: {$event->name}");

        return response()->json([
            'message' => 'Item returned to Inventory.',
            'released_quantity' => $releaseQty,
            'release_id' => $release->id,
        ]);
    }

    /**
     * Reports units of a borrowed item as lost -- they never came back.
     * Staff pick exactly which units, per condition they went out in (e.g.
     * 3 Good + 2 Fair), so nothing is chosen at random. The units leave the
     * loan and are added to the item's lost count; they are NOT added to
     * stock, and no photo is needed. This is separate from returning items:
     * it is not logged as a release. If a unit turns up later, "Found" in
     * Inventory records it.
     */
    public function reportLostBorrowedItem(Request $request, $eventId, $borrowId)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $event = Event::withTrashed()->findOrFail($eventId);
        $borrow = $event->borrowedItems()->where('id', $borrowId)->firstOrFail();

        $request->validate([
            'lost_units' => 'required|array',
            'lost_units.*' => 'nullable|integer|min:0|max:1000000',
            // A loss cannot be photographed, so it is backed by a reason and a written statement instead.
            // A photo of a paper document (signed acknowledgment, blotter report) may be attached, but is not required.
            'reason' => 'required|string|in:' . implode(',', \App\Models\InventoryUnitLog::LOSS_REASONS),
            'statement' => 'required|string|min:10|max:500',
            'photos' => 'nullable|array|max:3',
            'photos.*' => \App\Support\Uploads::IMAGE_RULE,
        ]);
        $statement = trim((string) $request->input('statement'));
        if (mb_strlen($statement) < 10) {
            return response()->json(['message' => 'Write a short statement of what happened (at least 10 characters).'], 422);
        }

        $lostUnits = [];
        $lost = 0;
        $item = null;

        // The checks run inside the transaction on locked rows, so two staff
        // reporting the same loan at once can't both pass them (and report
        // more units lost than are actually out).
        \DB::transaction(function () use ($event, $borrowId, $request, $statement, &$lostUnits, &$lost, &$item) {
            $borrow = $event->borrowedItems()->where('id', $borrowId)->lockForUpdate()->firstOrFail();
            $item = InventoryItem::withTrashed()->lockForUpdate()->find($borrow->inventory_item_id);
            $main = $item->condition ?? 'Good';
            $out = $borrow->resolvedUnits($main);

            foreach (array_keys(InventoryItem::CONDITION_COLUMNS) as $label) {
                $lostUnits[$label] = max(0, (int) $request->input("lost_units.{$label}", 0));
                if ($lostUnits[$label] > ($out[$label] ?? 0)) {
                    throw new \Illuminate\Http\Exceptions\HttpResponseException(response()->json([
                        'message' => "Can't report {$lostUnits[$label]} {$label} unit(s) as lost -- only " . ($out[$label] ?? 0) . " {$label} are out on loan.",
                    ], 422));
                }
            }
            $lost = array_sum($lostUnits);
            if ($lost <= 0) {
                throw new \Illuminate\Http\Exceptions\HttpResponseException(response()->json(['message' => 'Enter how many units were lost.'], 422));
            }

            // The loss is logged BEFORE the loan is lowered: the database then compares it with what the
            // event still has out (it refuses more lost units than the loan holds).
            $paths = [];
            foreach ((array) $request->file('photos', []) as $file) {
                $paths[] = $this->localUpload($file, 'inventory_unit_photos');
            }
            \App\Models\InventoryUnitLog::create([
                'inventory_item_id' => $borrow->inventory_item_id,
                'event_id' => $event->id,
                'action' => 'lost',
                'quantity' => $lost,
                'units' => $lostUnits,
                'reason' => $request->input('reason'),
                'statement' => $statement,
                'photo_path' => $paths[0] ?? null,
                'extra_photo_paths' => count($paths) > 1 ? array_slice($paths, 1) : null,
                'user_code' => auth()->user()?->user_code,
            ]);

            foreach ($lostUnits as $label => $n) {
                $out[$label] = ($out[$label] ?? 0) - $n;
            }
            $borrow->setUnits($out);
            if ($borrow->quantity <= 0) {
                $borrow->delete();
            } else {
                $borrow->save();
            }

            if ($item) {
                $item->lost_quantity = (int) $item->lost_quantity + $lost;
                $item->save();
            }
        });

        $parts = [];
        foreach ($lostUnits as $label => $n) {
            if ($n > 0) {
                $parts[] = "{$n} {$label}";
            }
        }
        $itemName = $item->name ?? 'item';
        $this->createLog('Report Lost', 'Inventory', "Reported {$lost}x {$itemName} lost (" . implode(', ', $parts) . ") from event: {$event->name} -- reason: " . str_replace('_', ' ', (string) $request->input('reason')) . "; statement: {$statement}");

        return response()->json([
            'message' => 'Lost units recorded.',
            'lost_quantity' => $lost,
        ]);
    }

    /**
     * Reports units that came back from an event broken. They leave the event's loan but are NOT added to stock:
     * they wait in the item's damaged count until staff mark them repaired in Inventory. Staff pick which units,
     * per condition they went out in; a short statement and 1-5 photos are required.
     */
    public function reportDamagedBorrowedItem(Request $request, $eventId, $borrowId)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $event = Event::withTrashed()->findOrFail($eventId);
        $event->borrowedItems()->where('id', $borrowId)->firstOrFail();

        $request->validate([
            'damaged_units' => 'required|array',
            'damaged_units.*' => 'nullable|integer|min:0|max:1000000',
            'statement' => 'required|string|max:500',
            'photos' => 'nullable|array|max:5',
            'photos.*' => \App\Support\Uploads::IMAGE_RULE,
        ]);
        $statement = trim((string) $request->input('statement'));
        if (mb_strlen($statement) < 10) {
            return response()->json(['message' => 'Write a short statement of what happened (at least 10 characters).'], 422);
        }
        if (count(array_filter((array) $request->file('photos', []))) < 1) {
            return response()->json(['message' => 'Attach at least one evidence photo.'], 422);
        }

        $damagedUnits = [];
        $damaged = 0;
        $item = null;
        $paths = [];

        try {
            \DB::transaction(function () use ($event, $borrowId, $request, $statement, &$damagedUnits, &$damaged, &$item, &$paths) {
                $borrow = $event->borrowedItems()->where('id', $borrowId)->lockForUpdate()->firstOrFail();
                $item = InventoryItem::withTrashed()->lockForUpdate()->find($borrow->inventory_item_id);
                $main = $item->condition ?? 'Good';
                $out = $borrow->resolvedUnits($main);

                foreach (array_keys(InventoryItem::CONDITION_COLUMNS) as $label) {
                    $damagedUnits[$label] = max(0, (int) $request->input("damaged_units.{$label}", 0));
                    if ($damagedUnits[$label] > ($out[$label] ?? 0)) {
                        throw new \Illuminate\Http\Exceptions\HttpResponseException(response()->json([
                            'message' => "Can't report {$damagedUnits[$label]} {$label} unit(s) as damaged -- only " . ($out[$label] ?? 0) . " {$label} are out on loan.",
                        ], 422));
                    }
                }
                $damaged = array_sum($damagedUnits);
                if ($damaged <= 0) {
                    throw new \Illuminate\Http\Exceptions\HttpResponseException(response()->json(['message' => 'Enter how many units are damaged.'], 422));
                }

                foreach ((array) $request->file('photos', []) as $file) {
                    $paths[] = $this->localUpload($file, 'inventory_unit_photos');
                }

                // Logged BEFORE the loan is lowered: the database compares it with what the event still has out.
                \App\Models\InventoryUnitLog::create([
                    'inventory_item_id' => $borrow->inventory_item_id,
                    'event_id' => $event->id,
                    'action' => 'damaged',
                    'quantity' => $damaged,
                    'units' => $damagedUnits,
                    'statement' => $statement,
                    'photo_path' => $paths[0] ?? null,
                    'extra_photo_paths' => count($paths) > 1 ? array_slice($paths, 1) : null,
                    'user_code' => auth()->user()?->user_code,
                ]);

                foreach ($damagedUnits as $label => $n) {
                    $out[$label] = ($out[$label] ?? 0) - $n;
                }
                $borrow->setUnits($out);
                if ($borrow->quantity <= 0) {
                    $borrow->delete();
                } else {
                    $borrow->save();
                }

                if ($item) {
                    $item->damaged_quantity = (int) $item->damaged_quantity + $damaged;
                    $item->save();
                }
            });
        } catch (\Throwable $e) {
            foreach ($paths as $path) {
                Storage::disk('public')->delete($path);
            }
            throw $e;
        }

        $parts = [];
        foreach ($damagedUnits as $label => $n) {
            if ($n > 0) {
                $parts[] = "{$n} {$label}";
            }
        }
        $itemName = $item->name ?? 'item';
        $this->createLog('Report Damaged', 'Inventory', "Reported {$damaged}x {$itemName} damaged (" . implode(', ', $parts) . ") from event: {$event->name}; statement: {$statement}");

        return response()->json([
            'message' => 'Damage recorded.',
            'damaged_quantity' => $damaged,
        ]);
    }

    /**
     * Releases from roughly the last two weeks, across every event, newest
     * first -- the "Undo" trail for the Returns page. Two weeks is plenty
     * of room for "wait, I released the wrong amount earlier today/this
     * week" without turning this into a permanent audit log browser (that
     * job belongs to Activity Logs). Paginated (like the overdue-borrows
     * table above it) rather than a flat 30-row cap, so older-but-still-
     * recent releases stay reachable instead of just falling off the end.
     */
    public function recentReleases(Request $request)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $perPage = max(1, min(100, (int) $request->query('per_page', 5)));
        $page = max(1, (int) $request->query('page', 1));
        $search = trim((string) $request->query('search', ''));

        $base = EventInventoryRelease::whereNull('undone_at');

        // Matches the same free-text search the overdue-events table above
        // uses (event name or item name) -- so typing something like
        // "folding" finds it here too, even once every matching event has
        // already been fully released and dropped out of that table.
        if ($search !== '') {
            $base->where(function ($query) use ($search) {
                $query->whereHas('event', fn ($q) => $q->where('name', 'like', "%{$search}%"))
                    ->orWhereHas('inventoryItem', fn ($q) => $q->where('name', 'like', "%{$search}%"));
            });
        }

        $total = (clone $base)->count();
        $lastPage = max(1, (int) ceil($total / $perPage));
        $page = min($page, $lastPage);

        $rows = $base->with(['event:id,name', 'inventoryItem:id,name,new_quantity,good_quantity,fair_quantity,poor_quantity'])
            ->latest()
            ->skip(($page - 1) * $perPage)
            ->take($perPage)
            ->get();

        // How much of each item the event still has out -- the Edit Return
        // form lets staff raise a release up to (already released + still
        // borrowed), so it needs that ceiling up front.
        $stillBorrowed = EventInventoryItem::whereIn('event_id', $rows->pluck('event_id')->unique())
            ->whereIn('inventory_item_id', $rows->pluck('inventory_item_id')->unique())
            ->get()
            ->groupBy(fn ($b) => $b->event_id . '-' . $b->inventory_item_id)
            ->map(fn ($group) => (int) $group->sum('quantity'));

        // Units still out per condition, so Edit Return can cap each condition.
        $stillOutUnits = EventInventoryItem::with('inventoryItem:id,new_quantity,good_quantity,fair_quantity,poor_quantity')
            ->whereIn('event_id', $rows->pluck('event_id')->unique())
            ->whereIn('inventory_item_id', $rows->pluck('inventory_item_id')->unique())
            ->get()
            ->groupBy(fn ($b) => $b->event_id . '-' . $b->inventory_item_id)
            ->map(function ($group) {
                $sum = array_fill_keys(array_keys(InventoryItem::CONDITION_COLUMNS), 0);
                foreach ($group as $b) {
                    foreach ($b->resolvedUnits($b->inventoryItem->condition ?? 'Good') as $label => $n) {
                        $sum[$label] += $n;
                    }
                }
                return $sum;
            });

        $releases = $rows->map(function ($r) use ($stillBorrowed, $stillOutUnits) {
            $main = $r->inventoryItem->condition ?? 'Good';
            $units = $r->resolvedUnits($main);
            $out = $stillOutUnits[$r->event_id . '-' . $r->inventory_item_id] ?? array_fill_keys(array_keys($units), 0);
            $maxUnits = [];
            foreach ($units as $label => $n) {
                $maxUnits[$label] = $n + ($out[$label] ?? 0);
            }

            return [
                'id' => $r->id,
                'event_id' => $r->event_id,
                'event_name' => $r->event?->name ?? 'Deleted event',
                'item_name' => $r->inventoryItem->name ?? 'Unknown item',
                'quantity' => $r->quantity,
                // Condition each returned unit came back in.
                'units' => $units,
                'max_units' => $maxUnits,
                'max_quantity' => $r->quantity + ($stillBorrowed[$r->event_id . '-' . $r->inventory_item_id] ?? 0),
                'released_by' => $r->released_by,
                'released_at' => $r->created_at,
                'evidence_photo_url' => $r->evidence_photo_url,
                'evidence_photo_urls' => $r->evidence_photo_urls,
                'activity' => $r->activity_log_urls,
            ];
        });

        return response()->json([
            'data' => $releases,
            'current_page' => $page,
            'last_page' => $lastPage,
            'total' => $total,
        ]);
    }

    /**
     * Reverses a single release: puts the quantity back on the event's
     * borrow record (re-creating it if the release had zeroed it out and
     * deleted the row) and takes it back out of Inventory's available
     * stock. This is the fix for "I released 3 but only meant to release
     * 2" -- undo the mistaken release of 3, then release 2 properly.
     */
    public function undoRelease(Request $request, $releaseId)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        // Moving a release back to Pending takes no photo -- the release
        // already carries its own evidence, so an undo stores none.

        $release = EventInventoryRelease::whereNull('undone_at')->findOrFail($releaseId);
        $event = Event::withTrashed()->find($release->event_id);

        if (!$event) {
            return response()->json(['message' => 'That event no longer exists, so this release can\'t be undone.'], 422);
        }

        // Undo doesn't have to be all-or-nothing -- if only some of what
        // was released was the actual mistake (released 2, meant 1), the
        // rest of it can stay released. Defaults to the whole thing when
        // no quantity is given, and is clamped to what's left on this
        // release record either way.
        $requestedQty = (int) $request->input('quantity', $release->quantity);
        $requestedQty = max(1, min($requestedQty, $release->quantity));

        $item = InventoryItem::withTrashed()->find($release->inventory_item_id);

        // If some of what this release put back into stock has already
        // been lent out again (to this event or another one) in the
        // meantime, there may not be enough of it sitting in Inventory
        // to take back -- undoing anyway would push the count negative.
        // The units taken back are the ones this release returned (same
        // conditions), so each has to still be in stock.
        $mainCondition = $item->condition ?? 'Good';
        $undoUnits = $release->takeOutUnits($requestedQty, $mainCondition);

        if ($item && ($item->quantity < $requestedQty || $item->shortfall($undoUnits))) {
            return response()->json([
                'message' => "Can't undo -- only {$item->quantity} of this item is left in Inventory now. Some of it may have already been lent out again since it was released.",
            ], 422);
        }

        $borrow = $event->borrowedItems()->where('inventory_item_id', $release->inventory_item_id)->first();
        if (!$borrow) {
            $borrow = new EventInventoryItem([
                'event_id' => $event->id,
                'inventory_item_id' => $release->inventory_item_id,
                'quantity' => 0,
            ]);
        }
        $borrow->addUnits($undoUnits, $mainCondition);
        $borrow->save();

        $item?->takeUnits($undoUnits);

        // Shrink this release record by however much of it was just
        // undone; once nothing is left of it, mark it fully undone so it
        // drops off the Recently Released list. A partial undo leaves the
        // record showing the remaining (still genuinely released) amount.
        // (takeOutUnits above already took $requestedQty off this record.)
        if ($release->quantity <= 0) {
            $release->quantity = 0;
            $release->undone_at = now();
        }
        $release->save();

        // One row per Undo click -- see EventInventoryReleaseUndo's own
        // doc comment for why this is a separate log rather than a single
        // field on the release. This is what the Returns page's "Recently
        // Undone" record reads.
        EventInventoryReleaseUndo::create([
            'event_inventory_release_id' => $release->id,
            'quantity' => $requestedQty,
            'undone_by' => auth()->user()?->user_code,
        ]);

        $itemName = $item->name ?? 'item';
        $this->createLog('Undo Return', 'Inventory', "Undid return of {$requestedQty}x {$itemName} for event: {$event->name}");

        return response()->json(['message' => 'Release undone -- the item is marked borrowed again.']);
    }

    /**
     * Edits a release in place -- the "fix it right where it is" path for a
     * mis-entered return, instead of undoing it and releasing again:
     *  - quantity: lower it and the difference goes back to the event's
     *    borrowed items (and out of Inventory's stock); raise it and the
     *    extra is taken from what the event still has borrowed.
     *  - photo: optional; when sent it REPLACES the saved evidence photo
     *    (the old file is deleted), when omitted the existing one is kept.
     */
    public function updateRelease(Request $request, $releaseId)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $release = EventInventoryRelease::whereNull('undone_at')->findOrFail($releaseId);
        $event = Event::withTrashed()->find($release->event_id);

        if (!$event) {
            return response()->json(['message' => 'That event no longer exists, so this return can\'t be edited.'], 422);
        }

        $borrow = $event->borrowedItems()->where('inventory_item_id', $release->inventory_item_id)->first();
        $maxQty = $release->quantity + ($borrow?->quantity ?? 0);

        $request->validate([
            'quantity' => 'nullable|integer|min:1|max:' . $maxQty,
            'photo' => 'nullable|' . \App\Support\Uploads::IMAGE_RULE,
            // The whole evidence-photo list: keep_photos[] = indexes of the
            // saved photos to keep (cover first), photos[] = new files.
            'photos_sync' => 'nullable|boolean',
            'photos' => 'nullable|array|max:5',
            'photos.*' => \App\Support\Uploads::IMAGE_RULE,
            'keep_photos' => 'nullable|array',
            'keep_photos.*' => 'integer|min:0',
            'conditions' => 'nullable|array',
            'conditions.*' => 'nullable|integer|min:0',
        ]);

        // Validate the photo list up front (nothing is uploaded or changed
        // yet): a return always keeps at least one evidence photo, max 5.
        if ($request->boolean('photos_sync')) {
            $plan = PhotoSet::plan($release->allEvidencePhotoPaths(), $request);
            if (count($plan['kept']) + count($plan['files']) === 0) {
                return response()->json(['message' => 'A return needs at least one evidence photo.'], 422);
            }
        }

        $item = InventoryItem::withTrashed()->find($release->inventory_item_id);
        $mainCondition = $item->condition ?? 'Good';

        $oldQty = (int) $release->quantity;
        $current = $release->resolvedUnits($mainCondition);
        $stillOut = $borrow ? $borrow->resolvedUnits($mainCondition) : array_fill_keys(array_keys($current), 0);

        // Staff may pick exactly how many units came back in each condition
        // (conditions[New|Good|Fair|Poor]); otherwise only the total changes.
        $target = null;
        if ($request->has('conditions')) {
            $target = [];
            foreach (array_keys($current) as $label) {
                $target[$label] = max(0, (int) ($request->input("conditions.{$label}") ?? 0));
                if ($target[$label] > $current[$label] + ($stillOut[$label] ?? 0)) {
                    return response()->json([
                        'message' => "Only " . ($current[$label] + ($stillOut[$label] ?? 0)) . " {$label} unit(s) of this item belong to this return.",
                    ], 422);
                }
            }
            if (array_sum($target) < 1) {
                return response()->json(['message' => 'A return needs at least one unit.'], 422);
            }
            $newQty = array_sum($target);
        } else {
            $newQty = $request->filled('quantity') ? (int) $request->quantity : $release->quantity;
        }
        $delta = $newQty - $release->quantity; // < 0: send back to pending, > 0: release more

        if ($target !== null) {
            $backUnits = [];
            $moreUnits = [];
            foreach ($target as $label => $n) {
                $backUnits[$label] = max(0, $current[$label] - $n);
                $moreUnits[$label] = max(0, $n - $current[$label]);
            }
        } else {
            $backUnits = $delta < 0 ? $release->takeOutUnits(-$delta, $mainCondition) : [];
            $moreUnits = null;
        }

        $backTotal = array_sum($backUnits);
        if ($backTotal > 0) {
            if ($item && ($item->quantity < $backTotal || $item->shortfall($backUnits))) {
                return response()->json([
                    'message' => "Can't lower this -- not enough of those units are left in Inventory now. Some of it may have already been lent out again since it was released.",
                ], 422);
            }

            if (!$borrow) {
                $borrow = new EventInventoryItem([
                    'event_id' => $event->id,
                    'inventory_item_id' => $release->inventory_item_id,
                    'quantity' => 0,
                ]);
            }
            $borrow->addUnits($backUnits, $mainCondition);
            $borrow->save();

            $item?->takeUnits($backUnits);
        }

        if ($target !== null) {
            if (array_sum($moreUnits) > 0) {
                // Exactly these units come out of what is still borrowed.
                $left = $borrow->resolvedUnits($mainCondition);
                foreach ($moreUnits as $label => $n) {
                    $left[$label] = max(0, ($left[$label] ?? 0) - $n);
                }
                $borrow->setUnits($left);
                if ($borrow->quantity <= 0) {
                    $borrow->delete();
                } else {
                    $borrow->save();
                }
                $item?->giveUnits($moreUnits);
            }
            $release->setUnits($target);
        } elseif ($delta > 0) {
            // $borrow is guaranteed by the max rule above ($delta <= its quantity).
            $moreUnits = $borrow->takeOutUnits($delta, $mainCondition);
            if ($borrow->quantity <= 0) {
                $borrow->delete();
            } else {
                $borrow->save();
            }

            $item?->giveUnits($moreUnits);
            $release->addUnits($moreUnits, $mainCondition);
        }

        $replacedPhotos = [];
        $addedPhotos = [];
        $photosBefore = $release->allEvidencePhotoPaths();
        if ($request->boolean('photos_sync')) {
            $res = PhotoSet::resolve($release->allEvidencePhotoPaths(), $request, fn ($f) => $this->localUpload($f, 'release_evidence_photos'));
            $release->evidence_photo_path = $res['final'][0];
            $release->extra_evidence_photo_paths = count($res['final']) > 1 ? array_slice($res['final'], 1) : null;
            // Evidence is never deleted: replaced / removed photos stay on disk and are listed in the edit trail.
            $replacedPhotos = $res['removed'];
            $addedPhotos = array_values(array_diff($res['final'], $photosBefore));
        } elseif ($request->hasFile('photo')) {
            $replacedPhotos = array_filter([$release->evidence_photo_path]);
            $release->evidence_photo_path = $this->localUpload($request->file('photo'), 'release_evidence_photos');
            $addedPhotos = [$release->evidence_photo_path];
        }

        // The edit trail: which counts changed (from -> to) and any photos that were replaced.
        $changes = [];
        if ($target !== null) {
            foreach ($target as $label => $n) {
                if ($n !== (int) ($current[$label] ?? 0)) {
                    $changes[] = ['field' => strtolower($label), 'from' => (int) ($current[$label] ?? 0), 'to' => $n];
                }
            }
        } elseif ($newQty !== $oldQty) {
            $changes[] = ['field' => 'quantity', 'from' => $oldQty, 'to' => $newQty];
        }
        $release->logEdit($changes, $replacedPhotos, $addedPhotos);

        $release->quantity = $newQty;
        $release->save();

        $itemName = $item->name ?? 'item';
        $this->createLog('Edit Return', 'Inventory', "Edited return of {$itemName} for event: {$event->name} -- now {$newQty} returned");

        return response()->json([
            'message' => 'Return updated.',
            'quantity' => $newQty,
            'moved_back_to_pending' => $delta < 0 ? -$delta : 0,
        ]);
    }

    public function buildAnnouncementPreview(Event $event, string $action = 'create', string $changeNote = ''): array
    {
        $fbTitle = match ($action) {
            'update'     => 'Event Updated: ' . $event->name,
            'reschedule' => 'Event Rescheduled: ' . $event->name,
            'cancel'     => '❌ Event Cancelled: ' . $event->name,
            'reopen'     => '✅ Event Re-opened: ' . $event->name,
            default      => 'New Event: ' . $event->name,
        };

        if ($action === 'cancel') {
            $fbBody = "Reason: {$changeNote}\n\nWe apologize for the inconvenience.";
            $smsText = "CANCELLED: {$event->name} - Event cancelled. Reason: {$changeNote}. We apologize for the inconvenience.";
        } else {
            $fbBody = trim(
                ($changeNote !== '' ? $changeNote . "\n\n" : '') .
                ($event->description ?: '') .
                ($event->notification_message ? "\n\n" . $event->notification_message : '') .
                "\n\n" . $this->eventScheduleLine($event, 'facebook')
            );

            $smsPrefix = in_array($action, ['update', 'reschedule'], true) ? 'UPDATED: ' : ($action === 'reopen' ? 'RE-OPENED: ' : '');
            $smsText = $smsPrefix . trim(
                $event->name .
                ' - ' . ($changeNote !== '' ? $changeNote . ' ' : '') .
                ($event->notification_message ?? 'New event announced by Barangay Piao.') .
                ' - ' . $this->eventScheduleLine($event, 'sms')
            );
        }

        $headNumbers = User::where('role', 'Resident')
            ->where('is_household_head', true)
            ->whereNull('deleted_at')
            ->whereHas('household', fn ($q) => $q->whereNull('deleted_at'))
            ->with('household:id,contact_number')
            ->get()
            ->map(fn ($u) => $u->household?->contact_number ?: $u->household_contact_number ?: $u->contact_number)
            ->filter();

        $headlessNumbers = \App\Models\Household::whereDoesntHave('head')
            ->whereNull('deleted_at')
            ->with(['members' => function ($q) {
                $q->whereNull('deleted_at')
                  ->whereNotNull('contact_number')
                  ->where('contact_number', '!=', '');
            }])
            ->get()
            ->map(fn ($hh) => $hh->members->first()?->contact_number)
            ->filter();

        $numbers = $headNumbers
            ->merge($headlessNumbers)
            ->unique()
            ->values()
            ->all();

        return [
            'event_id'          => $event->id,
            'facebook_title'    => $fbTitle,
            'facebook_body'     => $fbBody,
            'sms_text'          => $smsText,
            'recipient_numbers' => $numbers,
            'recipient_count'   => count($numbers),
        ];
    }

    public function announcementPreview($id)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $event = Event::withTrashed()->findOrFail($id);
        $mode = $event->trashed() ? 'cancel' : 'create';
        $reason = $event->trashed() ? (string) ($event->archive_reason ?? '') : '';

        return response()->json([
            'announcement_preview' => $this->buildAnnouncementPreview($event, $mode, $reason),
        ]);
    }

    public function dispatchSms(Request $request, $id, SmsService $sms)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $data = $request->validate([
            'message' => 'required|string|max:640',
        ]);

        $event = Event::withTrashed()->findOrFail($id);
        $logs = $sms->broadcastToAllHouseholdHeads($event->id, $data['message']);
        $this->createLog('Create', 'Notifications', "Dispatched SMS broadcast for event: {$event->name}");

        return response()->json([
            'message' => 'SMS broadcast processed for ' . count($logs) . ' household(s).',
            'count'   => count($logs),
        ]);
    }

    public function dispatchFacebook(Request $request, $id, FacebookService $fb)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $data = $request->validate([
            'title'   => 'required|string|max:200',
            'message' => 'required|string|max:5000',
        ]);

        $event = Event::withTrashed()->findOrFail($id);
        [$ok, $msg] = $fb->postEvent($data['title'], $data['message']);

        if ($ok && !$event->trashed()) {
            $event->posted_to_facebook = true;
            $event->save();
        }

        return response()->json(['posted' => $ok, 'message' => $msg], $ok ? 200 : 422);
    }
}

