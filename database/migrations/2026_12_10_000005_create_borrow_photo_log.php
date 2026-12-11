<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * The history of the photos of borrowed items, kept as evidence. One row each time a photo is added to an item that
 * is out (or recorded as it was when the history started), and one when an item with photos is taken off the list.
 * The rows can only be added: the database refuses to change or delete them, and a time in the future. The photo
 * files themselves are never deleted by editing the equipment of a running event.
 */
return new class extends Migration
{
    public const TABLE = 'borrow_photo_logs';
    /** Recorded times (when something happened), so the "no future time" test classifies them. */
    public const RECORDED = ['borrow_photo_logs' => ['created_at']];

    private const NAMES = ['borrow_photo_logs_no_update', 'borrow_photo_logs_no_delete', 'borrow_photo_logs_not_future_chk', 'borrow_photo_logs_created_at_lock'];

    public function up(): void
    {
        if (!Schema::hasTable(self::TABLE)) {
            Schema::create(self::TABLE, function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('event_id')->index();
                $table->unsignedBigInteger('inventory_item_id')->index();
                $table->string('path', 255);
                $table->string('action', 20);          // original | added | removed | item_removed
                $table->string('user_code', 50)->nullable();
                $table->timestamp('created_at')->nullable();
            });
        }

        $this->dropTriggers();
        $sqlite = DB::getDriverName() === 'sqlite';
        $t = self::TABLE;
        $limit = $sqlite ? "datetime('now', '" . sprintf('%+d', now()->getOffset()) . " seconds', '+1 minutes')" : '(NOW() + INTERVAL 1 MINUTE)';

        $this->trigger(self::NAMES[0], 'UPDATE', 'TRUE', 'The history of the photos of borrowed items cannot be changed.', $sqlite);
        $this->trigger(self::NAMES[1], 'DELETE', 'TRUE', 'The history of the photos of borrowed items cannot be deleted.', $sqlite);
        // Same name and rule as every other table's recorded time (the lock migration lists a created_at lock per table).
        $changed = $sqlite ? 'NEW.created_at IS NOT OLD.created_at' : 'NOT (NEW.created_at <=> OLD.created_at)';
        $this->trigger(self::NAMES[3], 'UPDATE', "OLD.created_at IS NOT NULL AND {$changed}", 'Created at cannot be changed once it is saved.', $sqlite);
        $this->trigger(self::NAMES[2], 'INSERT', "NEW.created_at > {$limit}", 'A time that records when something happened cannot be in the future.', $sqlite);
    }

    public function down(): void
    {
        $this->dropTriggers();
        Schema::dropIfExists(self::TABLE);
    }

    private function dropTriggers(): void
    {
        foreach (self::NAMES as $name) {
            DB::unprepared("DROP TRIGGER IF EXISTS {$name}");
        }
    }

    private function trigger(string $name, string $event, string $bad, string $message, bool $sqlite): void
    {
        $t = self::TABLE;
        if ($sqlite) {
            DB::unprepared("CREATE TRIGGER {$name} BEFORE {$event} ON {$t} FOR EACH ROW WHEN {$bad} BEGIN SELECT RAISE(ABORT, '{$message}'); END");

            return;
        }
        DB::unprepared("CREATE TRIGGER {$name} BEFORE {$event} ON {$t} FOR EACH ROW BEGIN IF {$bad} THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '{$message}'; END IF; END");
    }
};
