<?php

use Illuminate\Database\Migrations\Migration;

/**
 * The puroks table (2026_11_28_141506) was added after the time locks of 2026_11_19, so its created/updated times were
 * not covered. Those three migrations decide what to lock by looking at the tables that exist when they run (and
 * 000014 now lists `puroks`), and each one removes its own triggers before it adds them, so running them again is safe
 * and gives the new table the same three rules as every other record table:
 *
 *   000014  a recorded time cannot be in the future
 *   000017  updated_at is not before created_at
 *   000018  created_at is written once
 */
return new class extends Migration
{
    private const LOCKS = [
        '2026_11_19_000014_lock_recorded_times_against_the_future.php',
        '2026_11_19_000017_lock_time_order.php',
        '2026_11_19_000018_lock_recorded_times_and_activity_log.php',
    ];

    public function up(): void
    {
        foreach (self::LOCKS as $file) {
            (require __DIR__ . '/' . $file)->up();
        }
    }

    public function down(): void
    {
        // Nothing to undo: the earlier migrations own these triggers and remove them in their own down().
    }
};
