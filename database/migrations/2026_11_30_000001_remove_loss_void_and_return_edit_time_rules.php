<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Time Rules no longer has a "loss void window" or a "return edit window" (a recorded loss can be voided,
 * and a return edited or moved back, with no time limit). Remove those two saved values from the
 * 'feedback_rules' setting so only the two feedback rules remain.
 *
 * Data only: no table or column changes. Safe to run more than once (a row without those keys is left as is).
 */
return new class extends Migration
{
    private const REMOVED = ['void_window_hours', 'return_edit_days'];

    public function up(): void
    {
        if (!Schema::hasTable('app_settings')) {
            return;
        }

        $row = DB::table('app_settings')->where('key', 'feedback_rules')->first();
        if (!$row || $row->value === null) {
            return;
        }

        $value = json_decode($row->value, true);
        if (!is_array($value)) {
            return;
        }

        $cleaned = array_diff_key($value, array_flip(self::REMOVED));
        if ($cleaned === $value) {
            return;
        }

        DB::table('app_settings')->where('key', 'feedback_rules')->update([
            'value' => json_encode($cleaned),
            'updated_at' => now(),
        ]);
    }

    public function down(): void
    {
        // The removed values are not brought back: the app no longer reads them.
    }
};
