<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The sign-in / sign-out rule is now the "event day" rule the scan screen and the API apply
 * (EventAttendanceController::timeIn / timeOut):
 *
 *   Sign-in   from event_start up to the end of the event's start day.
 *   Sign-out  from event_start up to the end of the event's last day (event_end, or the start day when there is none).
 *
 * The triggers added in 2026_11_19_000009 still judged the older call-time windows (sign-in only from call_time_start
 * up to event_start; sign-out only from event_end), so a sign-in after the event had started, or a sign-out before it
 * ended, was refused by the database even though the API allowed it. This replaces those four triggers with the new rule.
 * The borrow-stock triggers from the same migration are left alone.
 *
 * A row is judged only when it is added or when that time is changed, so earlier records never block an unrelated edit.
 * Works on MySQL, MariaDB and SQLite (the tests).
 */
return new class extends Migration
{
    private const NAMES = [
        'attendances_time_in_window_chk_insert'  => ['INSERT', null],
        'attendances_time_in_window_chk_update'  => ['UPDATE', 'time_in'],
        'attendances_time_out_window_chk_insert' => ['INSERT', null],
        'attendances_time_out_window_chk_update' => ['UPDATE', 'time_out'],
    ];

    public function up(): void
    {
        $this->dropWindowTriggers();
        $sqlite = DB::getDriverName() === 'sqlite';

        // Sign-in is refused before the event starts or after the end of its start day.
        $inBad = "NEW.time_in IS NOT NULL AND EXISTS (SELECT 1 FROM events e WHERE e.id = NEW.event_id"
            . " AND (NEW.time_in < e.event_start OR DATE(NEW.time_in) > DATE(e.event_start)))";
        $inChanged = $sqlite ? 'NEW.time_in IS NOT OLD.time_in' : 'NOT (NEW.time_in <=> OLD.time_in)';
        $msgIn = 'Sign-in is outside the sign-in window of the event.';
        $this->trigger('attendances_time_in_window_chk_insert', 'INSERT', null, $inBad, $msgIn, $sqlite);
        $this->trigger('attendances_time_in_window_chk_update', 'UPDATE', 'time_in', "{$inChanged} AND {$inBad}", $msgIn, $sqlite);

        // Sign-out is refused before the event starts or after the end of its last day.
        $outBad = "NEW.time_out IS NOT NULL AND EXISTS (SELECT 1 FROM events e WHERE e.id = NEW.event_id"
            . " AND (NEW.time_out < e.event_start OR DATE(NEW.time_out) > DATE(COALESCE(e.event_end, e.event_start))))";
        $outChanged = $sqlite ? 'NEW.time_out IS NOT OLD.time_out' : 'NOT (NEW.time_out <=> OLD.time_out)';
        $msgOut = 'Sign-out is outside the sign-out window of the event.';
        $this->trigger('attendances_time_out_window_chk_insert', 'INSERT', null, $outBad, $msgOut, $sqlite);
        $this->trigger('attendances_time_out_window_chk_update', 'UPDATE', 'time_out', "{$outChanged} AND {$outBad}", $msgOut, $sqlite);
    }

    public function down(): void
    {
        // Put the earlier call-time window triggers (and the unchanged borrow-stock ones) back.
        (require __DIR__ . '/2026_11_19_000009_lock_borrow_stock_and_sign_in_window.php')->up();
    }

    private function dropWindowTriggers(): void
    {
        foreach (array_keys(self::NAMES) as $name) {
            DB::unprepared("DROP TRIGGER IF EXISTS {$name}");
        }
    }

    private function trigger(string $name, string $event, ?string $updateOf, string $bad, string $message, bool $sqlite): void
    {
        if ($sqlite) {
            $on = $event === 'UPDATE' && $updateOf ? "UPDATE OF {$updateOf}" : $event;
            DB::unprepared("CREATE TRIGGER {$name} BEFORE {$on} ON attendances FOR EACH ROW WHEN {$bad} BEGIN SELECT RAISE(ABORT, '{$message}'); END");
            return;
        }

        DB::unprepared("CREATE TRIGGER {$name} BEFORE {$event} ON attendances FOR EACH ROW BEGIN IF {$bad} THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '{$message}'; END IF; END");
    }
};
