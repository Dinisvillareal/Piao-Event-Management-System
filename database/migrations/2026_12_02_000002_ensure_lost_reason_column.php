<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * A reported loss stores its reason (not_returned, damaged, stolen, or unknown) in inventory_unit_logs.reason.
 * An older migration (2026_10_27_000004) dropped that column, and nothing added it back, so a database built
 * from the migrations alone could be missing it. Add it back when it is missing; leave it alone when it is there.
 *
 * Safe to run more than once. No data is changed.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('inventory_unit_logs') || Schema::hasColumn('inventory_unit_logs', 'reason')) {
            return;
        }

        Schema::table('inventory_unit_logs', function (Blueprint $table) {
            $table->string('reason', 255)->nullable()->after('units');
        });
    }

    public function down(): void
    {
        // The column stays: the application writes to it.
    }
};
