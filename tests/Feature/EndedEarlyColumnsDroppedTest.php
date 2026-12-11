<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

/** The "End event now" action was removed: its two columns are gone, and the migration also cleans up a database that still has them. */
class EndedEarlyColumnsDroppedTest extends TestCase
{
    use RefreshDatabase;

    public function test_the_events_table_has_no_early_end_columns(): void
    {
        $this->assertFalse(Schema::hasColumn('events', 'ended_early_at'));
        $this->assertFalse(Schema::hasColumn('events', 'ended_early_by'));
    }

    public function test_the_drop_migration_removes_the_columns_and_their_rules_from_a_database_that_still_has_them(): void
    {
        Schema::table('events', function ($table) {
            $table->timestamp('ended_early_at')->nullable();
            $table->string('ended_early_by', 50)->nullable();
        });
        DB::unprepared("CREATE TRIGGER events_ended_early_fixed_chk BEFORE UPDATE OF ended_early_at ON events FOR EACH ROW WHEN OLD.ended_early_at IS NOT NULL AND NEW.ended_early_at IS NOT OLD.ended_early_at BEGIN SELECT RAISE(ABORT, 'x'); END");
        $this->assertTrue(Schema::hasColumn('events', 'ended_early_at'));

        (require database_path('migrations/2026_12_10_000006_drop_ended_early_from_events.php'))->up();

        $this->assertFalse(Schema::hasColumn('events', 'ended_early_at'));
        $this->assertFalse(Schema::hasColumn('events', 'ended_early_by'));
        $this->assertSame(0, count(DB::select("select name from sqlite_master where type = 'trigger' and name like 'events_ended_early%'")));
    }
}
