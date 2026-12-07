<?php

use Illuminate\Database\Migrations\Migration;

/**
 * "Restore & Reschedule" brings back a cancelled event whose date has passed while it sat in the Archive. An archived
 * event was cancelled before it began, so it holds no sign-ins, but the schedule lock of 2026_11_19_000013 refused the
 * move ("The schedule of an event that has ended cannot be changed") and the restore failed. That migration now leaves
 * an archived event's schedule alone (a live ended event stays locked). It removes its own triggers before it adds
 * them, so running it again replaces the old schedule trigger on a database that already has it.
 */
return new class extends Migration
{
    public function up(): void
    {
        (require __DIR__ . '/2026_11_19_000013_lock_ended_event_budget_schedule_and_delete.php')->up();
    }

    public function down(): void
    {
        // Nothing to undo: 2026_11_19_000013 owns these triggers and removes them in its own down().
    }
};
