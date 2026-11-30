<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Lost units are now reported with a reason and a written statement, and a loss entered by mistake can be
 * VOIDED by staff within the void window set in Settings -> Time Rules (24 hours by default). The ledger stays add-only:
 *
 *   reason, statement   written once with the entry (a loss needs both; a found / added entry has neither).
 *   void                the entry itself is never changed or deleted. It gets the same undo marker a found
 *                       entry has (undone_at, undone_by) plus undo_reason, all set together, once.
 *                       The database refuses a void with no written reason. The time limit is a setting
 *                       (Time Rules, Head Staff) that the server checks, so it can change without a migration
 *                       (after it passes, only "Found" with photos can bring units back).
 *
 * Works on MySQL, MariaDB and SQLite (the tests).
 */
return new class extends Migration
{
    public const TABLE = 'inventory_unit_logs';

    /** Columns written once (the ones this database has). statement joins the earlier list. */
    private const CORE = ['inventory_item_id', 'event_id', 'action', 'quantity', 'units', 'reason', 'statement', 'photo_path', 'extra_photo_paths', 'user_code', 'prev_hash', 'row_hash'];

    private const NAMES = [
        'inventory_unit_logs_ledger_core_update',
        'inventory_unit_logs_undo_found_update',
        'inventory_unit_logs_undo_reason_fixed_update',
        'inventory_unit_logs_void_rules_update',
    ];

    public function up(): void
    {
        Schema::table(self::TABLE, function (Blueprint $table) {
            if (!Schema::hasColumn(self::TABLE, 'statement')) {
                $table->text('statement')->nullable();
            }
            if (!Schema::hasColumn(self::TABLE, 'undo_reason')) {
                $table->string('undo_reason', 255)->nullable();
            }
        });

        $this->down(false);
        $sqlite = DB::getDriverName() === 'sqlite';
        $changed = fn (string $c) => $sqlite ? "NEW.{$c} IS NOT OLD.{$c}" : "NOT (NEW.{$c} <=> OLD.{$c})";

        $columns = array_column(Schema::getColumns(self::TABLE), 'name');
        $core = array_values(array_intersect(self::CORE, $columns));
        $this->trigger(self::NAMES[0], implode(', ', $core), implode(' OR ', array_map(fn ($c) => $changed($c), $core)),
            'A ledger entry cannot be changed. Undo it and add a new entry instead.', $sqlite);

        // A found report or a loss can be undone / voided; nothing else.
        $this->trigger(self::NAMES[1], 'undone_at, action', "{$changed('undone_at')} AND NEW.undone_at IS NOT NULL AND NEW.action NOT IN ('found', 'lost')",
            'Only a found report or a reported loss can be undone.', $sqlite);

        // The written reason of a void is fixed once it is set.
        $this->trigger(self::NAMES[2], 'undo_reason', "OLD.undo_reason IS NOT NULL AND {$changed('undo_reason')}",
            'The reason for a void cannot be changed.', $sqlite);

        // Voiding a loss: a written reason is required (the time limit is enforced by the server from Time Rules).
        $noReason = "(NEW.undo_reason IS NULL OR LENGTH(TRIM(NEW.undo_reason)) < 5)";
        $this->trigger(self::NAMES[3], 'undone_at, undo_reason',
            "{$changed('undone_at')} AND NEW.undone_at IS NOT NULL AND NEW.action = 'lost' AND {$noReason}",
            'A loss can be voided only with a written reason.', $sqlite);
    }

    public function down(bool $dropColumns = true): void
    {
        foreach (self::NAMES as $name) {
            DB::unprepared("DROP TRIGGER IF EXISTS {$name}");
        }

        // Put the earlier two ledger triggers back to their previous wording (found-only undo; no statement column).
        if ($dropColumns) {
            $sqlite = DB::getDriverName() === 'sqlite';
            $changed = fn (string $c) => $sqlite ? "NEW.{$c} IS NOT OLD.{$c}" : "NOT (NEW.{$c} <=> OLD.{$c})";
            $old = ['inventory_item_id', 'event_id', 'action', 'quantity', 'units', 'reason', 'photo_path', 'extra_photo_paths', 'user_code', 'prev_hash', 'row_hash'];
            $core = array_values(array_intersect($old, array_column(Schema::getColumns(self::TABLE), 'name')));
            $this->trigger(self::NAMES[0], implode(', ', $core), implode(' OR ', array_map(fn ($c) => $changed($c), $core)),
                'A ledger entry cannot be changed. Undo it and add a new entry instead.', $sqlite);
            $this->trigger(self::NAMES[1], 'undone_at, action', "{$changed('undone_at')} AND NEW.undone_at IS NOT NULL AND NEW.action <> 'found'",
                'Only a found report can be undone.', $sqlite);

            Schema::table(self::TABLE, function (Blueprint $table) {
                foreach (['statement', 'undo_reason'] as $c) {
                    if (Schema::hasColumn(self::TABLE, $c)) {
                        $table->dropColumn($c);
                    }
                }
            });
        }
    }

    private function trigger(string $name, string $updateOf, string $bad, string $message, bool $sqlite): void
    {
        $table = self::TABLE;
        if ($sqlite) {
            DB::unprepared("CREATE TRIGGER {$name} BEFORE UPDATE OF {$updateOf} ON {$table} FOR EACH ROW WHEN {$bad} BEGIN SELECT RAISE(ABORT, '{$message}'); END");

            return;
        }
        DB::unprepared("CREATE TRIGGER {$name} BEFORE UPDATE ON {$table} FOR EACH ROW BEGIN IF {$bad} THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '{$message}'; END IF; END");
    }
};
