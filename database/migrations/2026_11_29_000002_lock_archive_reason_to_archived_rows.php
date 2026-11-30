<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * A reason for archiving can only exist on a record that IS archived (deleted_at is set).
 * A record that is not archived has no archive reason -- enforced by the database itself, so no
 * route, script or manual edit can leave a stray reason on an active record:
 *
 *   deleted_at IS NOT NULL   OR   archive_reason IS NULL
 *
 * Restoring clears the reason in the same statement that clears deleted_at, and archiving stores
 * the reason right after the soft delete (see ArchiveReason and the destroy() methods).
 *
 * Any stray reason already sitting on an active record is cleared first. MySQL 8.0.16+ and MariaDB
 * 10.2.1+ get a CHECK constraint; older MySQL (which ignores CHECK) and SQLite get triggers instead.
 */
return new class extends Migration
{
    private const TABLES = [
        'memberships', 'events', 'users', 'age_brackets', 'civil_statuses',
        'current_statuses', 'inventory_items', 'event_expenses', 'households',
    ];

    private const CONDITION = '({deleted_at} IS NOT NULL OR {archive_reason} IS NULL)';
    private const MESSAGE = 'An archive reason is only allowed on an archived record.';

    public function up(): void
    {
        foreach (self::TABLES as $table) {
            if (!Schema::hasTable($table) || !Schema::hasColumn($table, 'archive_reason')) {
                continue;
            }
            DB::table($table)->whereNull('deleted_at')->whereNotNull('archive_reason')->update(['archive_reason' => null]);
            $this->lock($table);
        }
    }

    public function down(): void
    {
        foreach (self::TABLES as $table) {
            if (Schema::hasTable($table)) {
                $this->unlock($table);
            }
        }
    }

    // ------------------------------------------------------------------ building SQL

    private function expr(string $prefix): string
    {
        return preg_replace('/\{([a-z_]+)\}/', $prefix . '`$1`', self::CONDITION);
    }

    private function name(string $table): string
    {
        return "{$table}_arc_reason_chk";
    }

    private function lock(string $table): void
    {
        $name = $this->name($table);
        $new = $this->expr('NEW.');
        $message = self::MESSAGE;

        if (DB::getDriverName() === 'sqlite') {
            DB::unprepared("CREATE TRIGGER {$name}_insert BEFORE INSERT ON {$table} FOR EACH ROW WHEN NOT ({$new}) BEGIN SELECT RAISE(ABORT, '{$message}'); END");
            DB::unprepared("CREATE TRIGGER {$name}_update BEFORE UPDATE OF `deleted_at`, `archive_reason` ON {$table} FOR EACH ROW WHEN NOT ({$new}) BEGIN SELECT RAISE(ABORT, '{$message}'); END");
            return;
        }

        if ($this->supportsCheck()) {
            DB::statement("ALTER TABLE {$table} ADD CONSTRAINT {$name} CHECK (" . $this->expr('') . ')');
            return;
        }

        foreach (['insert' => 'BEFORE INSERT', 'update' => 'BEFORE UPDATE'] as $suffix => $event) {
            DB::unprepared("CREATE TRIGGER {$name}_{$suffix} {$event} ON {$table} FOR EACH ROW BEGIN IF NOT ({$new}) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '{$message}'; END IF; END");
        }
    }

    private function unlock(string $table): void
    {
        $name = $this->name($table);

        if (DB::getDriverName() !== 'sqlite' && $this->supportsCheck()) {
            try {
                $how = $this->isMariaDb() || version_compare($this->versionNumber(), '8.0.19', '>=') ? 'CONSTRAINT' : 'CHECK';
                DB::statement("ALTER TABLE {$table} DROP {$how} {$name}");
            } catch (Throwable $e) {
                // already gone
            }
            return;
        }

        DB::unprepared("DROP TRIGGER IF EXISTS {$name}_insert");
        DB::unprepared("DROP TRIGGER IF EXISTS {$name}_update");
    }

    // ------------------------------------------------------------------ server version

    private function version(): string
    {
        return (string) DB::scalar('SELECT VERSION()');
    }

    private function isMariaDb(): bool
    {
        return stripos($this->version(), 'mariadb') !== false;
    }

    private function versionNumber(): string
    {
        $v = preg_replace('/^5\.5\.5-/', '', $this->version());   // MariaDB's replication-compatible prefix
        preg_match('/\d+\.\d+\.\d+/', $v, $m);

        return $m[0] ?? '0.0.0';
    }

    private function supportsCheck(): bool
    {
        return $this->isMariaDb()
            ? version_compare($this->versionNumber(), '10.2.1', '>=')
            : version_compare($this->versionNumber(), '8.0.16', '>=');
    }
};
