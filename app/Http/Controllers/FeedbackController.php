<?php

namespace App\Http\Controllers;

use Illuminate\Support\Facades\DB;
use App\Models\AbsenceReason;
use App\Models\AppSetting;
use App\Models\Event;
use App\Models\Feedback;
use App\Models\FeedbackEdit;
use App\Models\EventAttendance;
use App\Models\Notification;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;

class FeedbackController extends Controller
{
    /**
     * English label of each "couldn't attend" reason. Staff alerts carry the label and the
     * screens map it back to the reader's own language (see resources/js/lib/absence.ts).
     */
    private const REASON_LABELS = [
        'schedule'       => 'Schedule conflict',
        'sick'           => 'Sick or unwell',
        'not_informed'   => "Didn't know about it",
        'no_transport'   => 'No transportation',
        'work_family'    => 'Work or family duties',
        'not_interested' => 'Not interested',
        'other'          => 'Other',
    ];

    /*
     * NOTIFICATION CONTRACT. The staff bell, the Notifications page and the member's inbox read
     * these notifications by their SHAPE and write the wording themselves, in the reader's
     * language (verbs, "on", reason labels all come from the interface dictionaries):
     *   staff:  title "<Name> sent feedback" | "<Name> updated their feedback" |
     *                 "<Name> sent a reason for not attending" |
     *                 "<Name> liked your reply on their feedback|response"
     *           message "\"<Event>\" - 4/5" (or "- <Reason label>"), then the comment on line 2
     *   member: title "Barangay staff liked|replied to your feedback|response",
     *           message "\"<Event>\"", then the staff reply on line 2
     * Changing the title or message text here breaks that reading, so keep to this shape.
     */
    private function personName($user): string
    {
        return trim(($user->first_name ?? '') . ' ' . ($user->last_name ?? '')) ?: 'A member';
    }

    // ------------------------------------------------------------------
    // Window helpers
    // ------------------------------------------------------------------

    private function attendanceIsReviewable(EventAttendance $attendance): bool
    {
        if ($attendance->status === 'Complete') {
            return true;
        }
        $event = $attendance->event;
        return $event && $event->event_end && now()->greaterThan($event->event_end);
    }

    private function attendedScope($query)
    {
        return $query->where(fn ($q) => $q->whereNotNull('time_in')->orWhereNotNull('time_out'));
    }

    private function submitClosesAtFor(Event $event): ?Carbon
    {
        $rules = AppSetting::feedbackRules();
        $end = $event->event_end ?? $event->event_start;
        if (!$end) {
            return null;
        }
        return Carbon::parse($end)->addHours((int) $rules['close_after_hours']);
    }

    // ------------------------------------------------------------------
    // Settings
    // ------------------------------------------------------------------

    public function rules()
    {
        return response()->json(AppSetting::feedbackRules());
    }

    public function updateRules(Request $request)
    {
        $request->validate([
            'close_after_hours'   => 'required|integer|min:1|max:168',
            'edit_window_minutes' => 'required|integer|min:1|max:120',
            'void_window_hours'   => 'sometimes|integer|min:1|max:168',
            'return_edit_days'    => 'sometimes|integer|min:1|max:90',
            'password'            => 'required|string',
        ]);

        app(\App\Services\SecurityService::class)
            ->requirePassword(auth()->user(), $request->password);

        $rules = AppSetting::saveFeedbackRules(
            (int) $request->close_after_hours,
            (int) $request->edit_window_minutes,
            $request->filled('void_window_hours') ? (int) $request->void_window_hours : null,
            $request->filled('return_edit_days') ? (int) $request->return_edit_days : null,
        );

        $this->createLog(
            'Update Settings',
            'Feedback',
            "Updated time rules: submit window {$rules['close_after_hours']}h, edit window {$rules['edit_window_minutes']}m, loss void window {$rules['void_window_hours']}h, return edit window {$rules['return_edit_days']}d"
        );

        return response()->json($rules);
    }

    // ------------------------------------------------------------------
    // Submit / edit / remove (Resident)
    // ------------------------------------------------------------------

    public function store(Request $request)
    {
        $request->validate([
            'event_id' => 'required|integer|exists:events,id',
            'rating'   => 'required|integer|min:1|max:5',
            'comment'  => 'nullable|string|max:1000',
        ]);

        $userId = auth()->id();

        // One submit per person per event at a time: a double-tap used to let
        // both requests see "no feedback yet" and race to insert (one then
        // failed on the unique index), or both log the same edit twice.
        return $this->exclusively(
            'feedback:' . (int) $request->event_id . ':' . $userId,
            fn () => $this->storeFeedback($request, $userId)
        );
    }

    private function storeFeedback(Request $request, $userId)
    {
        $attendance = $this->attendedScope(
            EventAttendance::with('event')
                ->where('event_id', $request->event_id)
                ->where('user_id', $userId)
        )->first();

        if (!$attendance) {
            return response()->json([
                'message' => 'Only members who attended this event (checked in at the entrance) can leave feedback.',
            ], 403);
        }

        if (!$this->attendanceIsReviewable($attendance)) {
            return response()->json([
                'message' => 'Feedback is only available after the event has ended.',
            ], 403);
        }

        $event = $attendance->event;

        $existing = Feedback::withTrashed()
            ->where('event_id', $request->event_id)
            ->where('user_id', $userId)
            ->first();

        // ---------- Edit path ----------
        if ($existing && !$existing->trashed()) {
            if ($existing->isEditLocked()) {
                return response()->json([
                    'message' => "Editing is closed. Feedback can only be changed within {$existing->edit_window_minutes} minute(s) after it was first sent.",
                    'code'    => 'edit_window_closed',
                ], 403);
            }

            FeedbackEdit::create([
                'kind'       => 'rating',
                'item_id'    => $existing->id,
                'rating'     => $existing->rating,
                'comment'    => $existing->comment,
                'written_at' => $existing->updated_at ?? $existing->created_at,
            ]);

            $existing->update([
                'rating'  => (int) $request->rating,
                'comment' => $request->comment,
            ]);

            $this->createLog(
                'Update',
                'Feedback',
                "Edited feedback for event '{$event->name}' (rating {$request->rating}/5)"
            );

            $this->notifyStaff($existing, $event, auth()->user(), true);

            return response()->json([
                'message'  => 'Feedback updated.',
                'feedback' => $this->shapeRow($existing->fresh()),
            ]);
        }

        // ---------- First-submit path ----------
        $closes = $this->submitClosesAtFor($event);
        if ($closes && now()->greaterThan($closes)) {
            $rules = AppSetting::feedbackRules();
            return response()->json([
                'message' => "Feedback for this event closed {$rules['close_after_hours']} hour(s) after it ended.",
                'code'    => 'submit_window_closed',
            ], 403);
        }

        $rules = AppSetting::feedbackRules();

        $feedback = Feedback::create([
            'event_id'            => $event->id,
            'user_id'             => $userId,
            'rating'              => (int) $request->rating,
            'comment'             => $request->comment,
            'close_after_hours'   => (int) $rules['close_after_hours'],
            'edit_window_minutes' => (int) $rules['edit_window_minutes'],
        ]);

        $this->createLog(
            'Create',
            'Feedback',
            "Submitted feedback for event '{$event->name}' (rating {$request->rating}/5)"
        );

        $this->notifyStaff($feedback, $event, auth()->user());

        return response()->json([
            'message'  => 'Thank you for your feedback!',
            'feedback' => $this->shapeRow($feedback->fresh()),
        ], 201);
    }

    public function destroy($id)
    {
        $userId = auth()->id();
        $feedback = Feedback::with('event')->findOrFail($id);

        if ((int) $feedback->user_id !== (int) $userId) {
            return response()->json(['message' => 'You can only remove your own feedback.'], 403);
        }

        if ($feedback->isEditLocked()) {
            return response()->json([
                'message' => "Removing feedback is closed. It can only be removed within {$feedback->edit_window_minutes} minute(s) after it was first sent.",
                'code'    => 'edit_window_closed',
            ], 403);
        }

        FeedbackEdit::create([
            'kind'       => 'rating',
            'item_id'    => $feedback->id,
            'rating'     => $feedback->rating,
            'comment'    => $feedback->comment,
            'written_at' => $feedback->updated_at ?? $feedback->created_at,
        ]);

        $feedback->deleted_by = auth()->user()->user_code;
        $feedback->save();
        $feedback->delete();

        $eventName = $feedback->event?->name ?? 'Unknown event';
        $this->createLog('Delete', 'Feedback', "Removed feedback for event '{$eventName}'");

        return response()->json(['message' => 'Feedback removed.']);
    }

    private function shapeRow(Feedback $f): array
    {
        return array_merge($f->toArray(), [
            'edit_seconds_left'   => $f->editSecondsLeft(),
            'edit_window_minutes' => $f->edit_window_minutes,
            'close_after_hours'   => $f->close_after_hours,
            'is_locked'           => $f->isEditLocked(),
        ]);
    }

    // ------------------------------------------------------------------
    // Member reads
    // ------------------------------------------------------------------

    public function mine()
    {
        $feedback = Feedback::withCount('edits')
            ->where('user_id', auth()->id())
            ->get([
                'id', 'event_id', 'rating', 'comment',
                'staff_liked_at', 'staff_reply', 'staff_replied_at',
                'member_liked_reply_at', 'created_at',
                'edit_window_minutes', 'close_after_hours',
            ])
            ->map(fn ($f) => array_merge($f->toArray(), [
                'edit_seconds_left' => max(0, (int) floor(now()->diffInSeconds(
                    $f->created_at->copy()->addMinutes((int) $f->edit_window_minutes), false
                ))),
                'is_locked' => now()->greaterThan(
                    $f->created_at->copy()->addMinutes((int) $f->edit_window_minutes)
                ),
            ]));

        return response()->json($feedback);
    }

    public function pending()
    {
        $userId = auth()->id();

        $attended = $this->attendedScope(
            EventAttendance::with('event')->where('user_id', $userId)
        )->get()
            ->filter(fn ($a) => $a->event !== null)
            ->filter(fn ($a) => $this->attendanceIsReviewable($a))
            ->pluck('event')
            ->unique('id')
            ->reject(function ($event) {
                $closes = $this->submitClosesAtFor($event);
                return $closes && now()->greaterThan($closes);
            })
            ->values();

        $rated = Feedback::withTrashed()->where('user_id', $userId)->pluck('event_id');
        $pending = $attended->reject(fn ($event) => $rated->contains($event->id))->values();

        return response()->json($pending);
    }

    public function forEvent($eventId)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        return response()->json(
            Feedback::withCount('edits')
                ->with(['user:id,first_name,last_name', 'repliedBy:id,first_name,last_name'])
                ->where('event_id', $eventId)
                ->latest()
                ->get()
        );
    }

    // ------------------------------------------------------------------
    // Absence reasons
    // ------------------------------------------------------------------

    // private function eventIsOver(Event $event): bool
    // {
    //     $end = $event->event_end ?? $event->event_start;
    //     return $end && now()->greaterThan($end);
    // }

    private function eventIsOver(Event $event): bool
    {
        $end = $event->event_end
            ?? $event->call_time_end
            ?? optional($event->event_start)->copy()->endOfDay();

        return $end && now()->greaterThan($end);
    }

    // public function storeAbsence(Request $request)
    // {
    //     $request->validate([
    //         'event_id' => 'required|integer|exists:events,id',
    //         'reason'   => 'required|string|max:40',
    //         'comment'  => 'nullable|string|max:1000',
    //     ]);

    //     $userId = auth()->id();
    //     $event  = Event::findOrFail($request->event_id);

    //     if (!$this->eventIsOver($event)) {
    //         return response()->json(['message' => 'You can tell us why you could not attend once the event has ended.'], 403);
    //     }

    //     $attended = $this->attendedScope(
    //         EventAttendance::where('event_id', $event->id)->where('user_id', $userId)
    //     )->exists();

    //     if ($attended) {
    //         return response()->json(['message' => 'You attended this event, so you can rate it instead.'], 403);
    //     }

    //     $existing = AbsenceReason::where('event_id', $event->id)->where('user_id', $userId)->first();
    //     $rules = AppSetting::feedbackRules();

    //     if ($existing) {
    //         $locked = $existing->created_at->copy()->addMinutes((int) $rules['edit_window_minutes']);
    //         if (now()->greaterThan($locked)) {
    //             return response()->json([
    //                 'message' => "You can only change your answer within {$rules['edit_window_minutes']} minute(s) after sending it.",
    //             ], 403);
    //         }
    //     } else {
    //         $closes = $event->event_end
    //             ? Carbon::parse($event->event_end)->addHours((int) $rules['close_after_hours'])
    //             : null;
    //         if ($closes && now()->greaterThan($closes)) {
    //             return response()->json([
    //                 'message' => "This closed {$rules['close_after_hours']} hour(s) after the event ended.",
    //             ], 403);
    //         }
    //     }

    //     $row = AbsenceReason::updateOrCreate(
    //         ['event_id' => $event->id, 'user_id' => $userId],
    //         ['reason' => $request->reason, 'comment' => $request->comment],
    //     );

    //     $this->createLog(
    //         $existing ? 'Update' : 'Create',
    //         'Feedback',
    //         ($existing ? 'Edited' : 'Submitted') . " non-attendance reason for event '{$event->name}' ({$request->reason})"
    //     );

    //     $this->notifyStaffAbsence($row, $event, auth()->user());

    //     return response()->json(['message' => 'Thank you for letting us know.', 'absence' => $row], 201);
    // }

    public function storeAbsence(Request $request)
{
    $userId = auth()->id();
    $event = Event::findOrFail($request->event_id);

    if (!$this->eventIsOver($event)) {
        return response()->json(['message' => 'You can tell us why you could not attend once the event has ended.'], 403);
    }

    $alreadyAttended = $this->attendedScope(
        EventAttendance::where('event_id', $event->id)->where('user_id', $userId)
    )->exists();

    if ($alreadyAttended) {
        return response()->json(['message' => 'You attended this event, so you can rate it instead.'], 403);
    }

    // Read-then-write in one locked transaction: a double-tap or two devices
    // sending at once can't both see "no answer yet" and both insert (the
    // second would hit the unique index), and an edit can't record the same
    // "previous version" twice. If the unique index still wins a true tie, the
    // loser simply retries and takes the edit path.
    $save = function () use ($event, $userId, $request) {
        return DB::transaction(function () use ($event, $userId, $request) {
            $existing = AbsenceReason::where('event_id', $event->id)->where('user_id', $userId)
                ->lockForUpdate()->first();

            $row = AbsenceReason::updateOrCreate(
                ['event_id' => $event->id, 'user_id' => $userId],
                ['reason' => $request->reason, 'comment' => $request->comment]
            );

            if ($existing) {
                // keep the pre-edit version for the edit history, same as the rating path
                FeedbackEdit::create([
                    'kind' => 'absence',
                    'item_id' => $row->id,
                    'reason' => $existing->reason,
                    'comment' => $existing->comment,
                    'written_at' => $existing->updated_at ?? $existing->created_at,
                ]);
            }

            return $row;
        });
    };

    try {
        $row = $save();
    } catch (\Illuminate\Database\UniqueConstraintViolationException $e) {
        $row = $save();
    }

    $this->notifyStaffAbsence($row, $event, auth()->user());

    return response()->json(['message' => 'Thank you for letting us know.', 'absence' => $row], 201);
}

    // public function mineAbsences()
    // {
    //     $rules = AppSetting::feedbackRules();

    //     return response()->json(
    //         AbsenceReason::withCount('edits')
    //             ->where('user_id', auth()->id())
    //             ->get([
    //                 'id', 'event_id', 'reason', 'comment',
    //                 'staff_liked_at', 'staff_reply', 'staff_replied_at',
    //                 'member_liked_reply_at', 'created_at',
    //             ])
    //             ->map(fn ($r) => array_merge($r->toArray(), [
    //                 'edit_seconds_left' => max(0, (int) floor(now()->diffInSeconds(
    //                     $r->created_at->copy()->addMinutes((int) $rules['edit_window_minutes']), false
    //                 ))),
    //             ]))
    //             ->values()
    //     );
    // }

    public function mineAbsences()
{
    return response()->json(
        AbsenceReason::withCount('edits')
            ->where('user_id', auth()->id())
            ->get([
                'id', 'event_id', 'reason', 'comment',
                'staff_liked_at', 'staff_reply', 'staff_replied_at',
                'member_liked_reply_at', 'created_at',
            ])
            ->values()
    );
}

    public function absencesForEvent($eventId)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        return response()->json(
            AbsenceReason::withCount('edits')
                ->with(['user:id,first_name,last_name', 'repliedBy:id,first_name,last_name'])
                ->where('event_id', $eventId)
                ->latest()
                ->get()
        );
    }

    // ------------------------------------------------------------------
    // Staff responses (heart / reply / member like-reply / history)
    // ------------------------------------------------------------------

    private function findResponseTarget(string $kind, $id)
    {
        return $kind === 'absence'
            ? AbsenceReason::with('event')->findOrFail($id)
            : Feedback::with('event')->findOrFail($id);
    }

    private function notifyMember($target, string $title, string $message): void
    {
        Notification::insert([[
            'user_id'    => $target->user_id,
            'event_id'   => $target->event_id,
            'type'       => 'feedback_reply',
            'title'      => $title,
            'message'    => $message,
            'read'       => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]]);
    }

    public function like(string $kind, $id)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $target = $this->findResponseTarget($kind, $id);
        $liking = $target->staff_liked_at === null;
        $target->staff_liked_at = $liking ? now() : null;
        $target->save();

        if ($liking && $target->wasChanged('staff_liked_at')) {
            $this->notifyMember(
                $target,
                'Barangay staff liked your ' . ($kind === 'absence' ? 'response' : 'feedback'),
                '"' . ($target->event->name ?? 'an event') . '"'
            );
        }

        // LOG: Staff likes feedback
        $eventName = $target->event ? $target->event->name : 'Unknown event';
        $action = $liking ? 'Like Feedback' : 'Unlike Feedback';
        $this->createLog($action, 'Feedback', "Staff {$action} for event '{$eventName}'");

        return response()->json(['staff_liked_at' => $target->staff_liked_at]);
    }

    public function likeReply(string $kind, $id)
    {
        $target = $this->findResponseTarget($kind, $id);

        if ((int) $target->user_id !== (int) auth()->id() || $target->staff_reply === null) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $liking = $target->member_liked_reply_at === null;
        $target->member_liked_reply_at = $liking ? now() : null;
        $target->save();

        if ($liking && $target->staff_replied_by) {
            $this->notifyReplyLike($target, $kind);
        }

        // LOG: Resident likes staff reply
        $eventName = $target->event ? $target->event->name : 'Unknown event';
        $action = $liking ? 'Like Reply' : 'Unlike Reply';
        $this->createLog($action, 'Feedback', "Resident {$action} on staff reply for event '{$eventName}'");

        return response()->json(['member_liked_reply_at' => $target->member_liked_reply_at]);
    }

    private function notifyReplyLike($target, string $kind): void
    {
        if (!$target->staff_replied_by) {
            return;
        }

        $title   = $this->personName(auth()->user()) . ' liked your reply on their ' . ($kind === 'absence' ? 'response' : 'feedback');
        $message = '"' . ($target->event->name ?? 'an event') . "\"\n" . $target->staff_reply;

        $exists = Notification::where('user_id', $target->staff_replied_by)
            ->where('type', 'reply_liked')
            ->where('event_id', $target->event_id)
            ->where('title', $title)
            ->where('message', $message)
            ->exists();

        if ($exists) {
            return;
        }

        Notification::insert([[
            'user_id'    => $target->staff_replied_by,
            'event_id'   => $target->event_id,
            'type'       => 'reply_liked',
            'title'      => $title,
            'message'    => $message,
            'read'       => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]]);
    }

    public function reply(Request $request, string $kind, $id)
    {
        if (!$this->isStaff()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $request->validate(['reply' => 'nullable|string|max:500']);

        $target = $this->findResponseTarget($kind, $id);
        $text   = trim((string) $request->reply);
        
        $wasEmpty = $target->staff_reply === null;
        $isDeleting = $text === '';

        $target->staff_reply      = $text !== '' ? $text : null;
        $target->staff_replied_at = $text !== '' ? now() : null;
        $target->staff_replied_by = $text !== '' ? auth()->id() : null;
        $target->save();

        if ($text !== '') {
            $this->notifyMember(
                $target,
                'Barangay staff replied to your ' . ($kind === 'absence' ? 'response' : 'feedback'),
                '"' . ($target->event->name ?? 'an event') . "\"\n" . $text
            );
        }

        // LOG: Staff reply actions
        $eventName = $target->event ? $target->event->name : 'Unknown event';
        if ($isDeleting) {
            $this->createLog('Delete Reply', 'Feedback', "Staff removed their reply on feedback for event '{$eventName}'");
        } elseif ($wasEmpty) {
            $this->createLog('Reply', 'Feedback', "Staff replied to feedback for event '{$eventName}'");
        } else {
            $this->createLog('Update Reply', 'Feedback', "Staff edited their reply on feedback for event '{$eventName}'");
        }

        $target->load('repliedBy:id,first_name,last_name');

        return response()->json([
            'staff_reply'      => $target->staff_reply,
            'staff_replied_at' => $target->staff_replied_at,
            'replied_by'       => $target->repliedBy,
        ]);
    }

    public function history(string $kind, $id)
    {
        $row = $kind === 'absence' ? AbsenceReason::findOrFail($id) : Feedback::withTrashed()->findOrFail($id);

        if (!$this->isStaff() && (int) $row->user_id !== (int) auth()->id()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $shape = fn ($r, $when, $current) => [
            'rating'  => $r->rating ?? null,
            'reason'  => $r->reason ?? null,
            'comment' => $r->comment,
            'at'      => optional($when)->toIso8601String(),
            'current' => $current,
        ];

        $versions = collect([$shape($row, $row->updated_at, true)]);
        FeedbackEdit::where('kind', $kind)->where('item_id', $row->id)->orderByDesc('id')->get()
            ->each(fn ($e) => $versions->push($shape($e, $e->written_at ?? $e->created_at, false)));

        return response()->json($versions->values());
    }

    // ------------------------------------------------------------------
    // Staff notifications
    // ------------------------------------------------------------------

    private function notifyStaff(Feedback $feedback, $event, $member, bool $edited = false): void
    {
        try {
            $staffIds = User::where('role', 'Staff')->where('id', '!=', $member->id)->pluck('id');
            if ($staffIds->isEmpty()) {
                return;
            }

            $comment = trim((string) $feedback->comment);
            $message = '"' . ($event->name ?? 'an event') . '" - ' . (int) $feedback->rating . '/5'
                . ($comment !== '' ? "\n" . $comment : '');
            $title = $this->personName($member) . ($edited ? ' updated their feedback' : ' sent feedback');
            $now = now();

            Notification::insert($staffIds->map(fn ($id) => [
                'user_id'    => $id,
                'event_id'   => $event->id,
                'type'       => 'feedback_received',
                'title'      => $title,
                'message'    => $message,
                'read'       => false,
                'created_at' => $now,
                'updated_at' => $now,
            ])->all());
        } catch (\Throwable $e) {
            \Log::warning('notifyStaff failed: ' . $e->getMessage());
        }
    }

    private function notifyStaffAbsence(AbsenceReason $row, Event $event, $member): void
    {
        try {
            $staffIds = User::where('role', 'Staff')->where('id', '!=', $member->id)->pluck('id');
            if ($staffIds->isEmpty()) {
                return;
            }

            $comment = trim((string) $row->comment);
            $message = '"' . ($event->name ?? 'an event') . '" - ' . (self::REASON_LABELS[$row->reason] ?? $row->reason)
                . ($comment !== '' ? "\n" . $comment : '');
            $now = now();

            Notification::insert($staffIds->map(fn ($id) => [
                'user_id'    => $id,
                'event_id'   => $event->id,
                'type'       => 'feedback_received',
                'title'      => $this->personName($member) . ' sent a reason for not attending',
                'message'    => $message,
                'read'       => false,
                'created_at' => $now,
                'updated_at' => $now,
            ])->all());
        } catch (\Throwable $e) {
            \Log::warning('notifyStaffAbsence failed: ' . $e->getMessage());
        }
    }
}