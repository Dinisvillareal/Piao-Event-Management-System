<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * The "End event now" action was removed: an event ends at 11:59:59 PM of its last day, as before. This takes out
 * what the earlier version of that feature added to the events table (its two columns and their database rules).
 * Safe on every database: where those columns were never added, it does nothing.
 */
return new class extends Migration
{
    public function up(): void
    {
        foreach ([
            'events_ended_early_pair_chk', 'events_ended_early_pair_chk_insert', 'events_ended_early_pair_chk_update',
            'events_ended_early_after_start_chk', 'events_ended_early_after_start_chk_insert', 'events_ended_early_after_start_chk_update',
            'events_ended_early_fixed_chk', 'events_ended_early_not_future_chk_insert', 'events_ended_early_not_future_chk_update',
        ] as $trigger) {
            DB::unprepared("DROP TRIGGER IF EXISTS {$trigger}");
        }

        Schema::table('events', function (Blueprint $table) {
            foreach (['ended_early_by', 'ended_early_at'] as $column) {
                if (Schema::hasColumn('events', $column)) {
                    $table->dropColumn($column);
                }
            }
        });
    }

    public function down(): void
    {
        // The feature is gone; there is nothing to bring back.
    }
};
