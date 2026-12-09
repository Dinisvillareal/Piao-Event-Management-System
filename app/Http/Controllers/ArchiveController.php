<?php

namespace App\Http\Controllers;

use App\Models\Membership;
use App\Models\Event;
use App\Models\User;
use App\Models\Notification;
use App\Models\ActivityLog;
use App\Models\AgeBracket;
use App\Models\CivilStatus;
use App\Models\CurrentStatus;
use App\Models\InventoryItem;
use App\Models\EventExpense;
use App\Models\Household;
use App\Support\ArchiveReason;
use App\Support\Paged;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class ArchiveController extends Controller
{
    /** How each kind of record is named in the Activity Log (never the internal code like "age_bracket"). */
    private const TYPE_LABELS = [
        'membership'     => 'membership',
        'event'          => 'event',
        'notification'   => 'event',
        'resident'       => 'resident',
        'age_bracket'    => 'age bracket',
        'civil_status'   => 'civil status',
        'current_status' => 'current status',
        'inventory_item' => 'inventory item',
        'expense'        => 'expense',
        'household'      => 'household',
    ];

    public function index(Request $request)
    {
        if (auth()->user()?->role !== 'Staff') {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        // The Archive screen: one filtered, sorted page straight from the database.
        if ($request->boolean('paged')) {
            return $this->pagedArchive($request);
        }

        $memberships = Membership::onlyTrashed()
            ->orderBy('deleted_at', 'desc')
            ->get()
            ->map(fn($item) => [
                'id'        => $item->id,
                'type'      => 'membership',
                'name'      => $item->name,
                'deletedAt' => optional($item->deleted_at)->format('Y-m-d H:i:s'),
                'deletedBy' => $item->deleted_by ?? 'SYSTEM',
                'reason'    => $item->archive_reason,
            ]);

        $events = Event::onlyTrashed()
            ->orderBy('deleted_at', 'desc')
            ->get()
            ->map(fn($item) => [
                'id'        => $item->id,
                'type'      => 'event',
                'name'      => $item->name,
                'deletedAt' => optional($item->deleted_at)->format('Y-m-d H:i:s'),
                'deletedBy' => $item->deleted_by ?? 'SYSTEM',
                'reason'    => $item->archive_reason,
            ]);

        $users = User::onlyTrashed()
            ->orderBy('deleted_at', 'desc')
            ->get()
            ->map(fn($item) => [
                'id'        => $item->id,
                'type'      => 'resident',
                'name'      => $item->first_name . ' ' . $item->last_name,
                'deletedAt' => optional($item->deleted_at)->format('Y-m-d H:i:s'),
                'deletedBy' => $item->deleted_by ?? 'SYSTEM',
                'reason'    => $item->archive_reason,
            ]);


        $ageBrackets = AgeBracket::onlyTrashed()
            ->orderBy('deleted_at', 'desc')
            ->get()
            ->map(fn($item) => [
                'id'        => $item->id,
                'type'      => 'age_bracket',
                'name'      => $item->label,
                'deletedAt' => optional($item->deleted_at)->format('Y-m-d H:i:s'),
                'deletedBy' => $item->deleted_by ?? 'SYSTEM',
                'reason'    => $item->archive_reason,
            ]);

        $civilStatuses = CivilStatus::onlyTrashed()
            ->orderBy('deleted_at', 'desc')
            ->get()
            ->map(fn($item) => [
                'id'        => $item->id,
                'type'      => 'civil_status',
                'name'      => $item->label,
                'deletedAt' => optional($item->deleted_at)->format('Y-m-d H:i:s'),
                'deletedBy' => $item->deleted_by ?? 'SYSTEM',
                'reason'    => $item->archive_reason,
            ]);

        $currentStatuses = CurrentStatus::onlyTrashed()
            ->orderBy('deleted_at', 'desc')
            ->get()
            ->map(fn($item) => [
                'id'        => $item->id,
                'type'      => 'current_status',
                'name'      => $item->label,
                'deletedAt' => optional($item->deleted_at)->format('Y-m-d H:i:s'),
                'deletedBy' => $item->deleted_by ?? 'SYSTEM',
                'reason'    => $item->archive_reason,
            ]);

        $inventoryItems = InventoryItem::onlyTrashed()
            ->orderBy('deleted_at', 'desc')
            ->get()
            ->map(fn($item) => [
                'id'        => $item->id,
                'type'      => 'inventory_item',
                'name'      => $item->name,
                'deletedAt' => optional($item->deleted_at)->format('Y-m-d H:i:s'),
                'deletedBy' => $item->deleted_by ?? 'SYSTEM',
                'reason'    => $item->archive_reason,
            ]);

        $expenses = EventExpense::onlyTrashed()
            ->orderBy('deleted_at', 'desc')
            ->get()
            ->map(fn($item) => [
                'id'        => $item->id,
                'type'      => 'expense',
                'name'      => $item->item,
                'deletedAt' => optional($item->deleted_at)->format('Y-m-d H:i:s'),
                'deletedBy' => $item->deleted_by ?? 'SYSTEM',
                'reason'    => $item->archive_reason,
            ]);

        $households = Household::onlyTrashed()
            ->orderBy('deleted_at', 'desc')
            ->get()
            ->map(fn($item) => [
                'id'        => $item->id,
                'type'      => 'household',
                'name'      => $item->code,
                'deletedAt' => optional($item->deleted_at)->format('Y-m-d H:i:s'),
                'deletedBy' => $item->deleted_by ?? 'SYSTEM',
                'reason'    => $item->archive_reason,
            ]);

        $archivedItems = array_merge(
            $memberships->toArray(),
            $events->toArray(),
            $users->toArray(),
            $ageBrackets->toArray(),
            $civilStatuses->toArray(),
            $currentStatuses->toArray(),
            $inventoryItems->toArray(),
            $expenses->toArray(),
            $households->toArray()
        );

        usort($archivedItems, function ($a, $b) {
            return strtotime($b['deletedAt']) <=> strtotime($a['deletedAt']);
        });

        return response()->json($archivedItems);
    }

    /**
     * Every archived record of every kind as ONE list of
     * { id, type, name, deleted_at, deleted_by } rows, built by the database (a UNION of the
     * ten tables). Filtering, sorting, counting and paging are then done by the database too,
     * so the screen never loads the whole archive into memory.
     */
    private function archiveUnion(): \Illuminate\Database\Query\Builder
    {
        $sqlite = DB::connection()->getDriverName() === 'sqlite';
        $fullName = $sqlite ? "first_name || ' ' || last_name" : "CONCAT(first_name, ' ', last_name)";
        $by = "COALESCE(NULLIF(deleted_by, ''), 'SYSTEM')";

        $soft = fn (string $table, string $type, string $nameExpr) => DB::table($table)
            ->whereNotNull('deleted_at')
            ->selectRaw("id, '{$type}' as type, {$nameExpr} as name, deleted_at, {$by} as deleted_by, archive_reason");

        return $soft('memberships', 'membership', 'name')
            ->unionAll($soft('events', 'event', 'name'))
            ->unionAll($soft('users', 'resident', $fullName))
            ->unionAll($soft('age_brackets', 'age_bracket', 'label'))
            ->unionAll($soft('civil_statuses', 'civil_status', 'label'))
            ->unionAll($soft('current_statuses', 'current_status', 'label'))
            ->unionAll($soft('inventory_items', 'inventory_item', 'name'))
            ->unionAll($soft('event_expenses', 'expense', 'item'))
            ->unionAll($soft('households', 'household', 'code'));
    }

    private function pagedArchive(Request $request)
    {
        $source = fn () => DB::query()->fromSub($this->archiveUnion(), 'a');

        // Figures for the whole archive (not narrowed by the filters below).
        $agg = $source()->selectRaw('COUNT(*) as total, COUNT(DISTINCT type) as kinds, MAX(deleted_at) as newest, MIN(deleted_at) as oldest')->first();
        $newest = $agg->newest ? strtotime($agg->newest) : null;
        $oldest = $agg->oldest ? strtotime($agg->oldest) : null;
        $stats = [
            'total' => (int) $agg->total,
            'distinct_types' => (int) $agg->kinds,
            'newest_at' => $newest ? date('c', $newest) : null,
            'oldest_days' => $oldest ? (int) floor((time() - $oldest) / 86400) : 0,
        ];

        $query = $source();
        if ($request->filled('type') && $request->input('type') !== 'all') {
            $query->where('type', (string) $request->input('type'));
        }
        // Every typed word must appear in the name, the kind or who deleted it.
        // (Paged::like escapes % and _ with a backslash; MySQL reads that by default, SQLite needs it declared.)
        $esc = DB::connection()->getDriverName() === 'sqlite' ? " ESCAPE '\\'" : '';
        foreach (Paged::tokens($request->input('search')) as $word) {
            $like = Paged::like($word);
            $query->where(fn ($q) => $q->whereRaw("LOWER(name) LIKE ?{$esc}", [$like])
                ->orWhereRaw("LOWER(type) LIKE ?{$esc}", [$like])
                ->orWhereRaw("LOWER(deleted_by) LIKE ?{$esc}", [$like]));
        }

        match ($request->input('sort')) {
            'oldest' => $query->orderBy('deleted_at')->orderBy('id'),
            'name-az' => $query->orderByRaw('LOWER(name)')->orderBy('id'),
            default => $query->orderByDesc('deleted_at')->orderByDesc('id'),
        };

        $paginator = $query->paginate(Paged::perPage($request, 20), ['*'], 'page', Paged::page($request));
        $rows = collect($paginator->items())->map(fn ($r) => [
            'id' => (int) $r->id,
            'type' => $r->type,
            'name' => $r->name,
            'deletedAt' => $r->deleted_at ? date('Y-m-d H:i:s', strtotime($r->deleted_at)) : null,
            'deletedBy' => $r->deleted_by,
            'reason' => $r->archive_reason,
        ])->values();

        //LAST WORKING IMPLEMENTATION
        // Extra detail for deleted events (when/where/who it was for), so the phone screen can show the
        // event as its usual card. Best effort only -- the list works without it.
        // $eventDetails = [];
        // $eventIds = $rows->where('type', 'event')->pluck('id')->all();
        // if (!empty($eventIds)) {
        //     try {
        //         $evs = DB::table('events')->whereIn('id', $eventIds)
        //             ->select('id', 'description', 'location', 'event_start', 'event_end', 'membership_ids')->get();
        //         $decode = function ($raw) {
        //             if (is_array($raw)) return $raw;
        //             $d = is_string($raw) ? json_decode($raw, true) : null;
        //             return is_array($d) ? $d : [];
        //         };
        //         $memberIds = [];
        //         foreach ($evs as $e) {
        //             $memberIds = array_merge($memberIds, $decode($e->membership_ids));
        //         }
        //         $memberNames = empty($memberIds) ? collect() : DB::table('memberships')->whereIn('id', array_unique($memberIds))->pluck('name', 'id');
        //         foreach ($evs as $e) {
        //             $eventDetails[(int) $e->id] = [
        //                 'description' => $e->description,
        //                 'location' => $e->location,
        //                 'event_start' => $e->event_start ? date('c', strtotime($e->event_start)) : null,
        //                 'event_end' => $e->event_end ? date('c', strtotime($e->event_end)) : null,
        //                 'coverage' => collect($decode($e->membership_ids))->map(fn ($i) => $memberNames[$i] ?? null)->filter()->values()->all(),
        //             ];
        //         }
        //     } catch (\Throwable $ex) {
        //         $eventDetails = [];
        //     }
        // }

        $eventDetails = [];
        $eventIds = $rows->where('type', 'event')->pluck('id')->all();
        if (!empty($eventIds)) {
            try {
                $evs = DB::table('events')->whereIn('id', $eventIds)
                    ->select('id', 'description', 'location', 'notification_message', 'event_start', 'event_end', 'membership_ids')->get();

                    //LAST WORKING IMPLEMENTATION DEC 2, 2026
                    //$scannedCounts = DB::table('event_attendances')
                    $scannedCounts = DB::table('attendances')
                    ->whereIn('event_id', $eventIds)
                    ->where(function ($q) {
                        $q->whereNotNull('time_in')->orWhereNotNull('time_out');
                    })
                    ->selectRaw('event_id, COUNT(*) as cnt')
                    ->groupBy('event_id')
                    ->pluck('cnt', 'event_id');
                $decode = function ($raw) {
                    if (is_array($raw)) return $raw;
                    $d = is_string($raw) ? json_decode($raw, true) : null;
                    return is_array($d) ? $d : [];
                };
                $memberIds = [];
                foreach ($evs as $e) {
                    $memberIds = array_merge($memberIds, $decode($e->membership_ids));
                }
                $memberNames = empty($memberIds) ? collect() : DB::table('memberships')->whereIn('id', array_unique($memberIds))->pluck('name', 'id');
                foreach ($evs as $e) {
                    $scannedCount = (int) ($scannedCounts[$e->id] ?? 0);
                    $hasStarted = $e->event_start ? strtotime($e->event_start) <= time() : false;
                    $eventDetails[(int) $e->id] = [
                        'description' => $e->description,
                        'location' => $e->location,
                        'notification_message' => $e->notification_message,
                        'event_start' => $e->event_start ? date('c', strtotime($e->event_start)) : null,
                        'event_end' => $e->event_end ? date('c', strtotime($e->event_end)) : null,
                        'coverage' => collect($decode($e->membership_ids))->map(fn ($i) => $memberNames[$i] ?? null)->filter()->values()->all(),
                        'has_attendance' => $scannedCount > 0,
                        'attendance_count' => $scannedCount,
                        'has_started' => $hasStarted,
                    ];
                }
            } catch (\Throwable $ex) {
                $eventDetails = [];
            }
        }

        $rows = $rows->map(function ($r) use ($eventDetails) {
            if ($r['type'] === 'event' && isset($eventDetails[$r['id']])) {
                $r['details'] = $eventDetails[$r['id']];
            }
            return $r;
        })->values();

        return response()->json(Paged::body($paginator, $rows, ['stats' => $stats]));
    }

    public function restore(Request $request)
    {
        if (auth()->user()?->role !== 'Staff') {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $request->validate([
            'type' => 'required|string|in:membership,event,resident,notification,age_bracket,civil_status,current_status,inventory_item,expense,household',
            'id'   => 'required|integer',
        ]);
        // Restoring needs a written reason too (it goes into the Activity Log).
        ArchiveReason::from($request, 'restoring');

        // One restore of the same record at a time. Two staff clicking Restore
        // together used to both succeed and both write the "restored" log and
        // notifications; now the second one finds it already restored.
        return $this->exclusively(
            'restore:' . $request->type . ':' . (int) $request->id,
            fn () => $this->restoreLocked($request)
        );
    }

    private function restoreLocked(Request $request)
    {
        $reason = ArchiveReason::from($request, 'restoring');

        try {
            $itemName = '';

            switch ($request->type) {

                case 'inventory_item':
                    $item = InventoryItem::onlyTrashed()->findOrFail($request->id);
                    $itemName = $item->name;
                    $item->deleted_by = null;
                    $item->archive_reason = null;
                    $item->restore();
                    break;

                case 'expense':
                    $item = EventExpense::onlyTrashed()->findOrFail($request->id);
                    $itemName = $item->item;

                    // An ended event's budget is locked (no adding, editing or deleting
                    // expenses), so a removed expense can't quietly come back into it either.
                    $expenseEvent = Event::withTrashed()->find($item->event_id);
                    if ($expenseEvent && $expenseEvent->hasEnded()) {
                        return response()->json([
                            'message' => 'This event has already ended, so its expenses can no longer be changed.',
                        ], 422);
                    }

                    $item->deleted_by = null;
                    $item->archive_reason = null;
                    $item->save();
                    $item->restore();
                    break;

                case 'age_bracket':
                    $item = AgeBracket::onlyTrashed()->findOrFail($request->id);
                    $itemName = $item->label;
                    $item->deleted_by = null;
                    $item->archive_reason = null;
                    $item->restore();
                    AgeBracket::forgetCache();
                    break;

                case 'civil_status':
                    $item = CivilStatus::onlyTrashed()->findOrFail($request->id);
                    $itemName = $item->label;
                    $item->deleted_by = null;
                    $item->archive_reason = null;
                    $item->restore();
                    CivilStatus::forgetCache();
                    break;

                case 'current_status':
                    $item = CurrentStatus::onlyTrashed()->findOrFail($request->id);
                    $itemName = $item->label;
                    $item->deleted_by = null;
                    $item->archive_reason = null;
                    $item->restore();
                    CurrentStatus::forgetCache();
                    break;

                case 'membership':
                    $item = Membership::onlyTrashed()->findOrFail($request->id);
                    $itemName = $item->name;
                    $item->archive_reason = null;
                    $item->restore();
                    $item->update(['is_active' => true, 'deactivated_at' => null]);
                    break;
                
                //LAST WORKING IMPLEMENTATION DEC 2, 2026
                // case 'notification':
                // case 'event':
                //     $item = Event::withTrashed()->findOrFail($request->id);
                //     $itemName = $item->name;

                //     if (!$item->trashed()) {
                //         // Someone else restored it a moment ago: nothing to do,
                //         // and nothing to log or notify a second time.
                //         return response()->json(['message' => 'Item restored successfully']);
                //     }

                //     DB::beginTransaction();
                //     try {
                //         $item->deleted_by = null;
                //     $item->archive_reason = null;
                //         $item->save();

                //         if ($item->trashed()) {
                //             $item->restore();
                //         }

                //         $staffName       = 'Staff: ' . (auth()->user()->last_name ?? 'Unknown');
                //         $restoredTitle   = 'Event Restored: ' . $item->name;
                //         $restoredMessage = $staffName . ' • ' . $item->name . ' — ' .
                //             ($item->notification_message ?? 'This event has been restored and is active again.');

                //         $affectedNotifications = Notification::where('event_id', $item->id)
                //             ->where('type', 'event_deleted')
                //             ->update([
                //                 'type'                    => 'event_updated',
                //                 'title'                   => $restoredTitle,
                //                 'message'                 => $restoredMessage,
                //                 'is_updated'              => true,
                //                 'updated_at_notification' => now(),
                //                 'read'                    => false,
                //                 'updated_at'              => now(),
                //             ]);

                //         [$fbOk, $fbMessage] = app(\App\Services\FacebookService::class)->postEvent(
                //             '✅ Event Re-opened: ' . $item->name,
                //             //$staffName . ' • ' . $item->name . ' — This event has been re-opened and is active again. Please check the app for the updated schedule.'
                //             'This event has been re-opened and is active again. Please check the app for the updated schedule.'
                //         );
                //         if (!$fbOk) {
                //             \Illuminate\Support\Facades\Log::warning('Facebook reopen post failed: ' . $fbMessage, ['event' => $item->name]);
                //         }

                //         // Same SMS parity as FB: blast the re-opening to household heads.
                //         try {
                //             app(\App\Services\SmsService::class)->broadcastToAllHouseholdHeads(
                //                 $item->id,
                //                 'RE-OPENED: ' . $item->name . ' - This event has been re-opened. Check the app for the updated schedule.'
                //             );
                //         } catch (\Throwable $e) {
                //             \Illuminate\Support\Facades\Log::warning('SMS reopen broadcast failed: ' . $e->getMessage(), ['event' => $item->name]);
                //         }

                //         DB::commit();

                //         // ✅ Log the event restore
                //         $this->createLog(
                //             'Unarchive',
                //             'Archive',
                //             "Restored event '{$itemName}' from the archive — Reason: {$reason}"
                //         );

                //         // ✅ Log the notification update separately
                //         $this->createLog(
                //             'Update',
                //             'Notifications',
                //             "Restored notifications for event: '{$itemName}' — {$affectedNotifications} recipient(s) notified"
                //         );

                //         // ✅ Override the generic log below so we don't double-log
                //         $itemName = '';

                //     } catch (\Exception $e) {
                //         DB::rollBack();
                //         throw $e;
                //     }
                //     break;

                case 'notification':
                case 'event':
                    $item = Event::withTrashed()->findOrFail($request->id);
                    $itemName = $item->name;

                    if (!$item->trashed()) {
                        return response()->json(['message' => 'Item restored successfully']);
                    }

                    $hasStarted = $item->event_start && now()->gte($item->event_start);
                    $hasAttendance = $item->attendances()
                        ->where(function ($q) {
                            $q->whereNotNull('time_in')->orWhereNotNull('time_out');
                        })
                        ->exists();
                    $duplicateAsNew = $request->boolean('duplicate_as_new');

                    // Optional: the venue, the notification message and the description can be corrected on the way back.
                    // A field that is not sent stays as it was; the message may be sent empty to clear it.
                    $detailRules = \Illuminate\Support\Facades\Validator::make($request->all(), [
                        'location'             => 'sometimes|required|string|max:100',
                        'description'          => 'sometimes|required|string|max:2000',
                        'notification_message' => 'sometimes|nullable|string|max:500',
                    ]);
                    if ($detailRules->fails()) {
                        return response()->json(['message' => $detailRules->errors()->first(), 'errors' => $detailRules->errors()], 422);
                    }
                    $newLocation    = $request->has('location') ? trim((string) $request->input('location')) : $item->location;
                    $newDescription = $request->has('description') ? trim((string) $request->input('description')) : $item->description;
                    $newMessage     = $request->has('notification_message')
                        ? (trim((string) $request->input('notification_message')) ?: null)
                        : $item->notification_message;
                    $venueChanged   = $newLocation !== $item->location;
                    $detailsChanged = $venueChanged || $newDescription !== $item->description || $newMessage !== $item->notification_message;

                    // Events with existing attendance scans must be duplicated into a new event
                    // so historical attendance records are never mixed with a future date.
                    if ($hasAttendance && !$duplicateAsNew) {
                        return response()->json([
                            'message' => "\"{$item->name}\" already has recorded attendance scans and cannot be rescheduled in place. Use 'Duplicate as new event' instead.",
                            'requires_duplicate' => true,
                        ], 422);
                    }

                    $needsNewSchedule = $hasStarted || $duplicateAsNew || $request->filled('event_start') || $request->filled('event_end');
                    $newStart = null;
                    $newEnd = null;

                    if ($needsNewSchedule) {
                        if (!$request->filled('event_start') || !$request->filled('event_end')) {
                            return response()->json([
                                'message' => 'Please choose a new future start and end date/time before restoring this event.',
                                'requires_reschedule' => true,
                            ], 422);
                        }

                        $newStart = \Illuminate\Support\Carbon::parse($request->input('event_start'));
                        $newEnd = \Illuminate\Support\Carbon::parse($request->input('event_end'));

                        if ($newStart->lte(now())) {
                            return response()->json([
                                'message' => 'The new start date and time must be in the future.',
                            ], 422);
                        }

                        if ($newEnd->lte($newStart)) {
                            return response()->json([
                                'message' => 'The end date and time must be after the start date and time.',
                            ], 422);
                        }

                        $conflict = Event::venueConflict($newLocation, null, $newStart, $newEnd, $duplicateAsNew ? null : $item->id);
                        if ($conflict) {
                            return response()->json([
                                'message' => "\"{$newLocation}\" is already booked for \"{$conflict->name}\" during that time. Please choose a different time.",
                            ], 422);
                        }
                    }

                    if (!$needsNewSchedule && $venueChanged && $item->event_start) {
                        $conflict = Event::venueConflict($newLocation, null, $item->event_start, $item->event_end ?? $item->event_start, $item->id);
                        if ($conflict) {
                            return response()->json([
                                'message' => "\"{$newLocation}\" is already booked for \"{$conflict->name}\" during that time. Please choose a different venue.",
                            ], 422);
                        }
                    }

                    $oldStartStr = $item->event_start ? $item->event_start->format('M j, Y g:i A') : 'N/A';
                    $oldEndStr = $item->event_end ? $item->event_end->format('M j, Y g:i A') : 'N/A';
                    $staffName = 'Staff: ' . (auth()->user()->last_name ?? 'Unknown');

                    DB::beginTransaction();
                    try {
                        if ($duplicateAsNew) {
                            $newEvent = Event::create([
                                'name'                 => $item->name,
                                'description'          => $newDescription,
                                'location'             => $newLocation,
                                'event_start'          => $newStart,
                                'event_end'            => $newEnd,
                                'call_time_start'      => null,
                                'call_time_end'        => null,
                                'membership_ids'       => $item->membership_ids ?? [],
                                'notification_message' => $newMessage,
                                'approved_budget'      => $item->approved_budget,
                            ]);

                            $newEvent->createAttendanceRecords();

                            $newSchedText = $newStart->format('M j, Y g:i A') . ' - ' . $newEnd->format('g:i A');
                            $eligibleResidents = $newEvent->getEligibleResidents();
                            $nowTs = now();
                            $notifRows = [];
                            foreach ($eligibleResidents as $res) {
                                $notifRows[] = [
                                    'user_id'    => $res->id,
                                    'event_id'   => $newEvent->id,
                                    'type'       => 'event_announcement',
                                    'title'      => 'New Event Scheduled: ' . $newEvent->name,
                                    'message'    => "{$staffName} • {$newEvent->name} ({$newSchedText}) — " . ($newEvent->notification_message ?? 'A new event has been scheduled.'),
                                    'is_updated' => false,
                                    'read'       => false,
                                    'created_at' => $nowTs,
                                    'updated_at' => $nowTs,
                                ];
                            }
                            if (!empty($notifRows)) {
                                Notification::insert($notifRows);
                            }

                            [$fbOk, $fbMessage] = app(\App\Services\FacebookService::class)->postEvent(
                                '📅 New Event Scheduled: ' . $newEvent->name,
                                "New Schedule: {$newSchedText}\nLocation: {$newEvent->location}\n\n" . ($newEvent->notification_message ?? 'Please check the app for details.')
                            );
                            if (!$fbOk) {
                                \Illuminate\Support\Facades\Log::warning('Facebook duplicate event post failed: ' . $fbMessage, ['event' => $newEvent->name]);
                            }

                            try {
                                app(\App\Services\SmsService::class)->broadcastToAllHouseholdHeads(
                                    $newEvent->id,
                                    "NEW EVENT: {$newEvent->name} scheduled on {$newSchedText} at {$newEvent->location}."
                                    . ($newEvent->notification_message ? ' ' . \Illuminate\Support\Str::limit($newEvent->notification_message, 120) : '')
                                    . ' Check the app for details.'
                                );
                            } catch (\Throwable $e) {
                                \Illuminate\Support\Facades\Log::warning('SMS duplicate event broadcast failed: ' . $e->getMessage(), ['event' => $newEvent->name]);
                            }

                            DB::commit();

                            $this->createLog(
                                'Create',
                                'Events',
                                "Duplicated archived event '{$itemName}' as a new event scheduled for {$newSchedText} — Reason: {$reason}"
                            );

                            return response()->json([
                                'message' => 'Event duplicated as a new scheduled event.',
                                'duplicated' => true,
                                'event' => $newEvent,
                            ]);
                        }

                        // Standard or Rescheduled Unarchive (keeps same event, budget, feedback & targeting). Its borrowed items went back to stock
                        // when the event was cancelled (an event that had already started keeps them on loan until they are returned in Returns)
                        // and are NOT taken again here; staff add them again if the event still needs them.
                        $item->deleted_by = null;
                        $item->archive_reason = null;
                        $item->location = $newLocation;
                        $item->description = $newDescription;
                        $item->notification_message = $newMessage;
                        if ($newStart && $newEnd) {
                            $item->event_start = $newStart;
                            $item->event_end = $newEnd;
                            $item->call_time_start = null;
                            $item->call_time_end = null;
                        }
                        $item->save();

                        if ($item->trashed()) {
                            $item->restore();
                        }

                        $wasRescheduled = ($newStart !== null && $newEnd !== null);
                        $newSchedText = $wasRescheduled
                            ? $newStart->format('M j, Y g:i A') . ' - ' . $newEnd->format('g:i A') 
                            : ($item->event_start ? $item->event_start->format('M j, Y g:i A') : '');

                        $restoredTitle = $wasRescheduled
                            ? 'Event Postponed & Rescheduled: ' . $item->name
                            : 'Event Restored: ' . $item->name;
                        $restoredMessage = $wasRescheduled
                            ? "{$staffName} • {$item->name} — Postponed to {$newSchedText} at {$item->location}. Reason: {$reason}" . ($item->notification_message ? ". {$item->notification_message}" : '')
                            : "{$staffName} • {$item->name} — " . ($item->notification_message ?? 'This event has been restored and is active again.')
                                . ($venueChanged ? " Venue: {$item->location}." : '');

                        $affectedNotifications = Notification::where('event_id', $item->id)
                            ->where('type', 'event_deleted')
                            ->update([
                                'type'                    => 'event_updated',
                                'title'                   => $restoredTitle,
                                'message'                 => $restoredMessage,
                                'is_updated'              => true,
                                'updated_at_notification' => now(),
                                'read'                    => false,
                                'updated_at'              => now(),
                            ]);

                        // If no cancelled notification rows existed yet, notify eligible members directly
                        if ($affectedNotifications === 0 && $wasRescheduled) {
                            $eligibleResidents = $item->getEligibleResidents();
                            $nowTs = now();
                            $notifRows = [];
                            foreach ($eligibleResidents as $res) {
                                $notifRows[] = [
                                    'user_id'    => $res->id,
                                    'event_id'   => $item->id,
                                    'type'       => 'event_updated',
                                    'title'      => $restoredTitle,
                                    'message'    => $restoredMessage,
                                    'is_updated' => true,
                                    'updated_at_notification' => $nowTs,
                                    'read'       => false,
                                    'created_at' => $nowTs,
                                    'updated_at' => $nowTs,
                                ];
                            }
                            if (!empty($notifRows)) {
                                Notification::insert($notifRows);
                                $affectedNotifications = count($notifRows);
                            }
                        }

                        //LAST WORKING IMPLEMENTATION
                        // if ($wasRescheduled) {
                        //     [$fbOk, $fbMessage] = app(\App\Services\FacebookService::class)->postEvent(
                        //         '📅 Event Rescheduled: ' . $item->name,
                        //         "New Schedule: {$newSchedText}\nLocation: {$item->location}\nReason: {$reason}\n\nPlease check the app for the updated schedule."
                        //     );

                        // } else {
                        //     [$fbOk, $fbMessage] = app(\App\Services\FacebookService::class)->postEvent(
                        //         '✅ Event Re-opened: ' . $item->name,
                        //         "This event has been re-opened and is active again. Schedule: {$newSchedText}."
                        //     );
                        // }
                        // if (!$fbOk) {
                        //     \Illuminate\Support\Facades\Log::warning('Facebook reopen post failed: ' . $fbMessage, ['event' => $item->name]);
                        // }

                        // try {
                        //     $smsBody = $wasRescheduled
                        //         ? "RESCHEDULED: {$item->name} moved to {$newSchedText} at {$item->location}. Reason: {$reason}."
                        //         : "RE-OPENED: {$item->name} - This event has been re-opened ({$newSchedText}). Check the app for details.";

                        //     app(\App\Services\SmsService::class)->broadcastToAllHouseholdHeads($item->id, $smsBody);
                        // } catch (\Throwable $e) {
                        //     \Illuminate\Support\Facades\Log::warning('SMS reopen broadcast failed: ' . $e->getMessage(), ['event' => $item->name]);
                        // }

                        if ($wasRescheduled) {
                            [$fbOk, $fbMessage] = app(\App\Services\FacebookService::class)->postEvent(
                                '📅 Event Rescheduled: ' . $item->name,
                                "New Schedule: {$newSchedText}\nLocation: {$item->location}\nReason: {$reason}"
                                    . ($item->notification_message ? "\n\n{$item->notification_message}" : '')
                                    . "\n\nPlease check the app for the updated schedule."
                            );
                        } else {
                            [$fbOk, $fbMessage] = app(\App\Services\FacebookService::class)->postEvent(
                                '✅ Event Re-opened: ' . $item->name,
                                "This event has been re-opened and is active again.\nSchedule: {$newSchedText}\nLocation: {$item->location}\nReason: {$reason}"
                                    . ($item->notification_message ? "\n\n{$item->notification_message}" : '')
                            );
                        }
                        if (!$fbOk) {
                            \Illuminate\Support\Facades\Log::warning('Facebook reopen post failed: ' . $fbMessage, ['event' => $item->name]);
                        }

                        try {
                            // The venue is always in the text; the notification message is added when the event has one.
                            $smsNote = $item->notification_message ? ' ' . \Illuminate\Support\Str::limit($item->notification_message, 120) : '';
                            $smsBody = $wasRescheduled
                                ? "RESCHEDULED: {$item->name} moved to {$newSchedText} at {$item->location}. Reason: {$reason}.{$smsNote}"
                                : "RE-OPENED: {$item->name} ({$newSchedText} at {$item->location}) is active again. Reason: {$reason}.{$smsNote}";
                            app(\App\Services\SmsService::class)->broadcastToAllHouseholdHeads($item->id, $smsBody);
                        } catch (\Throwable $e) {
                            \Illuminate\Support\Facades\Log::warning('SMS reopen broadcast failed: ' . $e->getMessage(), ['event' => $item->name]);
                        }

                        DB::commit();

                        $logDetail = $wasRescheduled
                            ? "Restored and rescheduled event '{$itemName}' from ({$oldStartStr} - {$oldEndStr}) to ({$newSchedText}) — Reason: {$reason}"
                            : "Restored event '{$itemName}' from the archive — Reason: {$reason}";
                        if ($detailsChanged) {
                            $logDetail .= ' (details changed while restoring' . ($venueChanged ? ": venue is now '{$item->location}'" : '') . ')';
                        }

                        $this->createLog('Unarchive', 'Archive', $logDetail);

                        $this->createLog(
                            'Update',
                            'Notifications',
                            "Notified {$affectedNotifications} recipient(s) for restored event: '{$itemName}'"
                        );

                        $itemName = '';

                    } catch (\Exception $e) {
                        DB::rollBack();
                        throw $e;
                    }
                    break;

                case 'resident':
                    $item = User::onlyTrashed()->findOrFail($request->id);
                    $itemName = $item->first_name . ' ' . $item->last_name;
                    $item->deleted_by = null;
                    $item->archive_reason = null;
                    $item->save();
                    $item->restore();
                    break;

                case 'household':
                    $item = Household::onlyTrashed()->findOrFail($request->id);
                    $itemName = $item->code;
                    // The household and the people it had come back together (those
                    // who are still free to be linked).
                    $relinked = \Illuminate\Support\Facades\DB::transaction(function () use ($item) {
                        $item->deleted_by = null;
                    $item->archive_reason = null;
                        $item->save();
                        $item->restore();

                        return $item->relinkDissolvedMembers();
                    });
                    $logExtra = $relinked['linked'] || $relinked['skipped']
                        ? " ({$relinked['linked']} member(s) linked back" . ($relinked['skipped'] ? ", {$relinked['skipped']} could not be" : '') . ')'
                        : '';
                    break;
            }

            // Events log their own (more detailed) entries above; every other kind is logged here.
            if ($itemName !== '') {
                $this->createLog(
                    'Unarchive',
                    'Archive',
                    "Restored " . self::TYPE_LABELS[$request->type] . " '{$itemName}' from the archive" . ($logExtra ?? '') . " — Reason: {$reason}"
                );
            }

            return response()->json(['message' => 'Item restored successfully'] + (isset($relinked) ? ['relinked' => $relinked['linked'], 'not_relinked' => $relinked['skipped']] : []));

        } catch (\Exception $e) {
            return response()->json(['message' => $this->safeError($e)], 500);
        }
    }

    public function forceDelete(Request $request)
    {
        // Permanent deletion is switched off for everyone, Head Staff included:
        // archived records are kept for transparency.
        return response()->json(['message' => 'Permanent deletion is disabled. Records are archived and kept.'], 403);

        // --- previous implementation, intentionally unreachable ---
        if (auth()->user()?->role !== 'Staff') {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $request->validate([
            'type' => 'required|string|in:membership,event,resident,age_bracket,civil_status,current_status,inventory_item,expense,household',
            'id'   => 'required|integer',
        ]);

        try {
            $itemName = '';

            switch ($request->type) {

                case 'inventory_item':
                    $item = InventoryItem::onlyTrashed()->findOrFail($request->id);
                    $itemName = $item->name;
                    $item->forceDelete();
                    break;

                case 'expense':
                    $item = EventExpense::onlyTrashed()->findOrFail($request->id);
                    $itemName = $item->item;
                    $item->forceDelete();
                    break;

                case 'age_bracket':
                    $item = AgeBracket::onlyTrashed()->findOrFail($request->id);
                    $itemName = $item->label;
                    $item->forceDelete();
                    AgeBracket::forgetCache();
                    break;

                case 'civil_status':
                    $item = CivilStatus::onlyTrashed()->findOrFail($request->id);
                    $itemName = $item->label;
                    $item->forceDelete();
                    CivilStatus::forgetCache();
                    break;

                case 'current_status':
                    $item = CurrentStatus::onlyTrashed()->findOrFail($request->id);
                    $itemName = $item->label;
                    $item->forceDelete();
                    CurrentStatus::forgetCache();
                    break;

                case 'membership':
                    $item = Membership::onlyTrashed()->findOrFail($request->id);
                    $itemName = $item->name;
                    $item->forceDelete();
                    break;

                case 'event':
                    $item = Event::onlyTrashed()->findOrFail($request->id);
                    $itemName = $item->name;
                    $item->forceDelete();
                    break;

                case 'resident':
                    $item = User::onlyTrashed()->findOrFail($request->id);
                    $itemName = $item->first_name . ' ' . $item->last_name;
                    $item->forceDelete();
                    break;

                case 'household':
                    $item = Household::onlyTrashed()->findOrFail($request->id);
                    $itemName = $item->code;
                    $item->forceDelete();
                    break;
            }

            $this->createLog(
                'Force Delete',
                'Archive',
                "Deleted {$request->type} '{$itemName}'"
            );

            return response()->json(['message' => 'Item permanently deleted']);

        } catch (\Exception $e) {
            return response()->json(['message' => $this->safeError($e)], 500);
        }
    }
}

