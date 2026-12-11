<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Photos of an item as it is handed out to an event.
 *
 * event_inventory_items.lend_photo_paths holds 1 to 5 photo paths (a JSON list, folder event_lend_photos) taken when
 * the item is added to an event's borrowed items, as proof of the condition it left in. The Returns page shows them
 * beside the item so it can be compared when it comes back.
 *
 * The database holds the new column to the same file-type and path-shape rule as every other attachment (the two lock
 * migrations list it too), so this migration lays the two triggers of this one column now that it exists. Needs the TRIGGER
 * privilege, like they do.
 */
return new class extends Migration
{
    private const TABLE = 'event_inventory_items';
    private const COLUMN = 'lend_photo_paths';

    public function up(): void
    {
        if (!Schema::hasColumn(self::TABLE, self::COLUMN)) {
            Schema::table(self::TABLE, function (Blueprint $table) {
                $table->json(self::COLUMN)->nullable();
            });
        }

        // Only this column's two triggers are laid; every other trigger is left exactly as it is.
        (require database_path('migrations/2026_11_19_000004_lock_upload_file_types.php'))->lockOnly(self::TABLE, self::COLUMN);
        (require database_path('migrations/2026_11_19_000005_lock_upload_path_shape.php'))->lockOnly(self::TABLE, self::COLUMN);
    }

    public function down(): void
    {
        foreach (['i', 'u'] as $suffix) {
            DB::unprepared('DROP TRIGGER IF EXISTS lock_' . self::TABLE . '_' . self::COLUMN . '_' . $suffix);
        }

        if (Schema::hasColumn(self::TABLE, self::COLUMN)) {
            Schema::table(self::TABLE, function (Blueprint $table) {
                $table->dropColumn(self::COLUMN);
            });
        }
    }
};
