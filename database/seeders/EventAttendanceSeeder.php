<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use App\Models\EventAttendance;
use App\Models\Event;
use Carbon\Carbon;

class EventAttendanceSeeder extends Seeder
{
    /**
     * Mirrors what Event::createAttendanceRecords() does in real usage
     * (triggered from EventController::store() the moment staff creates an
     * event) -- but EventSeeder builds its events with Event::create()
     * directly, which bypasses that controller hook entirely. Without this
     * seeder, every seeded event would sit at zero attendance rows, which
     * is not what a barangay that has actually been running this system
     * for a few months would look like.
     *
     * For every event, every eligible resident (same getEligibleResidents()
     * rule the real app uses, so membership-scoped events only seed rows
     * for residents who actually qualify) gets a baseline row. Events that
     * have already started by the time THIS seeder runs get a realistic
     * mix of Complete / Incomplete / missed outcomes with real time_in and
     * time_out values pulled from that event's own schedule -- events that
     * are still upcoming are left as pure 'missed' placeholders, exactly
     * like a real event nobody has attended yet. An event that is in progress
     * right now only has sign-ins (no sign-outs yet).
     */
    public function run(): void
    {
        $now = Carbon::now();

        Event::withoutTrashed()->get()->each(function (Event $event) use ($now) {
            $residents = $event->getEligibleResidents();

            if ($residents->isEmpty()) {
                return;
            }

            $eventStart = Carbon::parse($event->event_start);
            $hasHappened = $eventStart->lessThanOrEqualTo($now);
            // An event that has started but not finished yet (ongoing right now):
            // people have signed in, but nobody can have signed out.
            $hasEnded = Carbon::parse($event->event_end ?? $event->event_start)->lessThanOrEqualTo($now);

            $rows = [];

            foreach ($residents->values() as $index => $resident) {
                $outcome = $hasHappened ? $this->rollOutcome($index) : 'missed';
                if ($hasHappened && !$hasEnded && $outcome === 'complete') {
                    $outcome = 'incomplete';
                }
                [$timeIn, $timeOut, $status] = $this->timesFor($event, $outcome, $now);

                $rows[] = [
                    'event_id' => $event->id,
                    'user_id' => $resident->id,
                    'time_in' => $timeIn,
                    'time_out' => $timeOut,
                    'status' => $status,
                    'created_at' => $now,
                    'updated_at' => $now,
                ];
            }

            EventAttendance::insert($rows);
        });
    }

    /**
     * Realistic attendance mix for an event that has already happened --
     * roughly 70% Complete (signed in and out), 15% Incomplete (signed in,
     * left early / forgot to tap out), 15% missed entirely despite being
     * eligible. Picked off the resident's position in the eligible list
     * rather than pure random, so the split stays close to those ratios
     * even for events with only a handful of eligible residents.
     */
    private function rollOutcome(int $index): string
    {
        $bucket = $index % 20;
        if ($bucket < 14) return 'complete';
        if ($bucket < 17) return 'incomplete';
        return 'missed';
    }

    private function timesFor(Event $event, string $outcome, Carbon $now): array
    {
        if ($outcome === 'missed') {
            return [null, null, 'missed'];
        }

        // Times must follow the same "event day" windows the scan screen and the database enforce:
        // sign-in from the event start to the end of its first day, sign-out from the event start to the end of its last day,
        // and no time is ever in the future.
        $start = Carbon::parse($event->event_start);
        $end = Carbon::parse($event->event_end ?? $event->event_start);
        $signInClose = $start->copy()->endOfDay();
        $signOutClose = $end->copy()->endOfDay();
        $latest = $now->copy()->subMinute();

        // A believable spread of arrival times after the event starts,
        // instead of every attendee clocking in at the exact same second.
        $arrivalOffsets = [0, 3, 8, 12, 18, 25, 30, 40];
        $timeIn = $start->copy()->addMinutes($arrivalOffsets[array_rand($arrivalOffsets)]);
        if ($timeIn->greaterThan($signInClose)) {
            $timeIn = $signInClose->copy();
        }
        if ($timeIn->greaterThan($latest)) {
            $timeIn = $latest->greaterThan($start) ? $latest->copy() : $start->copy();
        }

        if ($outcome === 'incomplete') {
            return [$timeIn->format('Y-m-d H:i:s'), null, 'Incomplete'];
        }

        $departureOffsets = [0, 5, 10, 15, 20, 25];
        $timeOut = $end->copy()->addMinutes($departureOffsets[array_rand($departureOffsets)]);
        if ($timeOut->greaterThan($signOutClose)) {
            $timeOut = $signOutClose->copy();
        }
        if ($timeOut->greaterThan($latest)) {
            $timeOut = $latest->copy();
        }
        if ($timeOut->lessThan($timeIn)) {
            $timeOut = $timeIn->copy();
        }

        return [$timeIn->format('Y-m-d H:i:s'), $timeOut->format('Y-m-d H:i:s'), 'Complete'];
    }
}
