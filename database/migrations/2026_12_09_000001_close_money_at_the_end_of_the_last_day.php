<?php

use Illuminate\Database\Migrations\Migration;

/**
 * An event's money (expenses and approved budget) used to lock at the exact end time. It now locks at 11:59:59 PM
 * of the event's last day, the same moment Event::hasEnded() uses, so staff can still add, correct and delete
 * expenses while the event is running. Re-installs the triggers of 2026_11_19_000013 (which now holds the new rule).
 */
return new class extends Migration
{
    public function up(): void
    {
        (require __DIR__ . '/2026_11_19_000013_lock_ended_event_budget_schedule_and_delete.php')->up();
    }

    public function down(): void
    {
        // The rule itself is part of the earlier migration; nothing to undo here.
    }
};
