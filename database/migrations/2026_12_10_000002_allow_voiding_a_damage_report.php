<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * A damage report entered by mistake can be VOIDED, the same way a loss can: staff only, no time limit, a written
 * reason of at least 5 characters, and the entry itself is never changed or deleted (it gets the undo marker:
 * undone_at, undone_by, undo_reason). Before, the database allowed only found reports and losses to be undone.
 *
 * Works on MySQL, MariaDB and SQLite (the tests).
 */
return new class extends Migration
{
    private const TABLE = 'inventory_unit_logs';
    private const UNDO_ACTIONS = 'inventory_unit_logs_undo_found_update';
    private const VOID_RULES = 'inventory_unit_logs_void_rules_update';

    public function up(): void
    {
        $this->rebuild("('found', 'lost', 'damaged')", "('lost', 'damaged')",
            'Only a found report, a reported loss or a damage report can be undone.',
            'A loss or a damage report can be voided only with a written reason.');
    }

    public function down(): void
    {
        $this->rebuild("('found', 'lost')", "('lost')",
            'Only a found report or a reported loss can be undone.',
            'A loss can be voided only with a written reason.');
    }

    private function rebuild(string $undoable, string $needsReason, string $undoMessage, string $reasonMessage): void
    {
        $sqlite = DB::getDriverName() === 'sqlite';
        $changed = fn (string $c) => $sqlite ? "NEW.{$c} IS NOT OLD.{$c}" : "NOT (NEW.{$c} <=> OLD.{$c})";

        foreach ([self::UNDO_ACTIONS, self::VOID_RULES] as $name) {
            DB::unprepared("DROP TRIGGER IF EXISTS {$name}");
        }

        $this->trigger(self::UNDO_ACTIONS, 'undone_at, action',
            "{$changed('undone_at')} AND NEW.undone_at IS NOT NULL AND NEW.action NOT IN {$undoable}", $undoMessage, $sqlite);

        $noReason = '(NEW.undo_reason IS NULL OR LENGTH(TRIM(NEW.undo_reason)) < 5)';
        $this->trigger(self::VOID_RULES, 'undone_at, undo_reason',
            "{$changed('undone_at')} AND NEW.undone_at IS NOT NULL AND NEW.action IN {$needsReason} AND {$noReason}", $reasonMessage, $sqlite);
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
