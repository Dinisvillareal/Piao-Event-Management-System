<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Damaged and repaired units.
 *
 * A broken unit is neither in stock nor lost: it is still owned, waiting for a repair. inventory_items.damaged_quantity
 * counts those units, and the ledger (inventory_unit_logs) gets two new actions:
 *
 *   damaged    units taken out of stock (or off an event's loan) because they are broken; evidence photos required
 *   repaired   units that were fixed and go back into stock, in the condition they now have
 *
 * Database rules added with it (same style as 2026_11_19_000006 and 000011):
 *   - the stock-log action may also be 'damaged' or 'repaired'
 *   - damaged_quantity cannot be negative
 *   - a damage report from an event cannot name more units than the event still has on loan
 */
return new class extends Migration
{
    private const ACTIONS = "'added','adjusted','lost','found','disposed','restored','damaged','repaired'";
    private const OLD_ACTIONS = "'added','adjusted','lost','found','disposed','restored'";
    private const LOAN_OUT = '(SELECT COALESCE(SUM(l.quantity), 0) FROM event_inventory_items l WHERE l.event_id = NEW.event_id AND l.inventory_item_id = NEW.inventory_item_id)';

    public function up(): void
    {
        if (!Schema::hasColumn('inventory_items', 'damaged_quantity')) {
            Schema::table('inventory_items', function (Blueprint $table) {
                $table->unsignedInteger('damaged_quantity')->default(0)->after('lost_quantity');
            });
        }

        $this->replaceActionRule(self::ACTIONS);

        $this->dropRule('inventory_items_damaged_not_negative_chk');
        $this->addRule('inventory_items_damaged_not_negative_chk', 'inventory_items', ['damaged_quantity'], 'NEW.damaged_quantity >= 0', 'damaged_quantity >= 0', 'Inventory counts cannot be negative.');

        $this->dropTrigger('inventory_unit_logs_damaged_chk_insert');
        $this->createTrigger('inventory_unit_logs_damaged_chk_insert', 'inventory_unit_logs', 'INSERT',
            "NEW.action = 'damaged' AND NEW.event_id IS NOT NULL AND NEW.quantity > " . self::LOAN_OUT,
            'Cannot report more units damaged than the event still has on loan.');
    }

    public function down(): void
    {
        $this->dropTrigger('inventory_unit_logs_damaged_chk_insert');
        $this->dropRule('inventory_items_damaged_not_negative_chk');
        $this->replaceActionRule(self::OLD_ACTIONS);

        if (Schema::hasColumn('inventory_items', 'damaged_quantity')) {
            Schema::table('inventory_items', function (Blueprint $table) {
                $table->dropColumn('damaged_quantity');
            });
        }
    }

    // ------------------------------------------------------------------ the action rule

    private function replaceActionRule(string $list): void
    {
        $name = 'inventory_unit_logs_action_values_chk';
        $this->dropRule($name);
        $this->addRule($name, 'inventory_unit_logs', ['action'], "NEW.action IN ({$list})", "action IN ({$list})", 'Stock log action is not recognised.');
    }

    // ------------------------------------------------------------------ rule helpers (CHECK, or triggers where CHECK is not enforced)

    private function sqlite(): bool
    {
        return DB::getDriverName() === 'sqlite';
    }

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
        $v = preg_replace('/^5\.5\.5-/', '', $this->version());
        preg_match('/\d+\.\d+\.\d+/', $v, $m);

        return $m[0] ?? '0.0.0';
    }

    private function supportsCheck(): bool
    {
        return $this->isMariaDb()
            ? version_compare($this->versionNumber(), '10.2.1', '>=')
            : version_compare($this->versionNumber(), '8.0.16', '>=');
    }

    private function addRule(string $name, string $table, array $columns, string $newExpr, string $plainExpr, string $message): void
    {
        if ($this->sqlite()) {
            $of = implode(', ', $columns);
            DB::unprepared("CREATE TRIGGER {$name}_insert BEFORE INSERT ON {$table} FOR EACH ROW WHEN NOT ({$newExpr}) BEGIN SELECT RAISE(ABORT, '{$message}'); END");
            DB::unprepared("CREATE TRIGGER {$name}_update BEFORE UPDATE OF {$of} ON {$table} FOR EACH ROW WHEN NOT ({$newExpr}) BEGIN SELECT RAISE(ABORT, '{$message}'); END");

            return;
        }

        if ($this->supportsCheck()) {
            DB::statement("ALTER TABLE {$table} ADD CONSTRAINT {$name} CHECK ({$plainExpr})");

            return;
        }

        foreach (['insert' => 'BEFORE INSERT', 'update' => 'BEFORE UPDATE'] as $suffix => $event) {
            DB::unprepared("CREATE TRIGGER {$name}_{$suffix} {$event} ON {$table} FOR EACH ROW BEGIN IF NOT ({$newExpr}) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '{$message}'; END IF; END");
        }
    }

    private function dropRule(string $name): void
    {
        $table = str_starts_with($name, 'inventory_items_') ? 'inventory_items' : 'inventory_unit_logs';

        if (!$this->sqlite() && $this->supportsCheck()) {
            try {
                $how = $this->isMariaDb() || version_compare($this->versionNumber(), '8.0.19', '>=') ? 'CONSTRAINT' : 'CHECK';
                DB::statement("ALTER TABLE {$table} DROP {$how} {$name}");
            } catch (Throwable $e) {
                // not there yet
            }

            return;
        }

        DB::unprepared("DROP TRIGGER IF EXISTS {$name}_insert");
        DB::unprepared("DROP TRIGGER IF EXISTS {$name}_update");
    }

    private function createTrigger(string $name, string $table, string $event, string $bad, string $message): void
    {
        if ($this->sqlite()) {
            DB::unprepared("CREATE TRIGGER {$name} BEFORE {$event} ON {$table} FOR EACH ROW WHEN {$bad} BEGIN SELECT RAISE(ABORT, '{$message}'); END");

            return;
        }

        DB::unprepared("CREATE TRIGGER {$name} BEFORE {$event} ON {$table} FOR EACH ROW BEGIN IF {$bad} THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '{$message}'; END IF; END");
    }

    private function dropTrigger(string $name): void
    {
        DB::unprepared("DROP TRIGGER IF EXISTS {$name}");
    }
};
