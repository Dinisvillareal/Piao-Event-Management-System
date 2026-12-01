<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Fixes "SQLSTATE[22003] BIGINT UNSIGNED value is out of range in 'NEW.quantity - OLD.quantity'".
 *
 * The borrow-stock trigger on event_inventory_items judged an update with (NEW.x - OLD.x) > stock.
 * The unit columns are unsigned, so whenever a loan SHRANK (for example when a return is edited and
 * units come out of what is still borrowed) MySQL could not hold the negative difference and refused
 * the save. The same rule is now written as NEW.x > OLD.x + stock, which means exactly the same thing
 * ("the loan grew by more than the item has in stock") but never subtracts.
 */
return new class extends Migration
{
    private const UNIT_COLUMNS = ['quantity', 'new_quantity', 'good_quantity', 'fair_quantity', 'poor_quantity'];
    private const NAME = 'event_inventory_items_stock_chk_update';

    public function up(): void
    {
        $sqlite = DB::getDriverName() === 'sqlite';
        $tooMuchMore = implode(' OR ', array_map(fn ($c) => "NEW.{$c} > OLD.{$c} + i.{$c}", self::UNIT_COLUMNS));
        $bad = "EXISTS (SELECT 1 FROM inventory_items i WHERE i.id = NEW.inventory_item_id AND ({$tooMuchMore}))";
        $msg = 'Cannot borrow more than the item has in stock.';
        $of = implode(', ', self::UNIT_COLUMNS);

        DB::unprepared('DROP TRIGGER IF EXISTS ' . self::NAME);

        if ($sqlite) {
            DB::unprepared("CREATE TRIGGER " . self::NAME . " BEFORE UPDATE OF {$of} ON event_inventory_items FOR EACH ROW WHEN {$bad} BEGIN SELECT RAISE(ABORT, '{$msg}'); END");
            return;
        }

        DB::unprepared("CREATE TRIGGER " . self::NAME . " BEFORE UPDATE ON event_inventory_items FOR EACH ROW BEGIN IF {$bad} THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '{$msg}'; END IF; END");
    }

    public function down(): void
    {
        // Nothing to undo: the earlier migration (2026_11_19_000009) re-creates the trigger on its own rollback.
    }
};
