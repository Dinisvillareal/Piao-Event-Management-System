<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

// Every record that can be archived now keeps WHY it was archived (the person who did it and the time
// were already stored in deleted_by / deleted_at). The reason is shown on the Archive page and is
// cleared again when the record is restored; the reasons for archiving AND restoring are kept for good
// in the Activity Log.
return new class extends Migration
{
    private const TABLES = [
        'memberships', 'events', 'users', 'age_brackets', 'civil_statuses',
        'current_statuses', 'inventory_items', 'event_expenses', 'households',
    ];

    public function up(): void
    {
        foreach (self::TABLES as $name) {
            if (!Schema::hasTable($name) || Schema::hasColumn($name, 'archive_reason')) {
                continue;
            }
            Schema::table($name, function (Blueprint $table) {
                $table->string('archive_reason', 255)->nullable();
            });
        }
    }

    public function down(): void
    {
        foreach (self::TABLES as $name) {
            if (!Schema::hasTable($name) || !Schema::hasColumn($name, 'archive_reason')) {
                continue;
            }
            Schema::table($name, function (Blueprint $table) {
                $table->dropColumn('archive_reason');
            });
        }
    }
};
