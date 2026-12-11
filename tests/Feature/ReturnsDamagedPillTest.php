<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Tests\Support;
use Tests\TestCase;

/** Returns shows the same damaged units Inventory does, even when they were reported on another event. */
class ReturnsDamagedPillTest extends TestCase
{
    use RefreshDatabase, Support;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
        Carbon::setTestNow(Carbon::parse('2026-03-10 10:59:00'));
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    public function test_returns_rows_carry_the_damaged_units_shown_in_inventory(): void
    {
        $event = DB::table('events')->insertGetId(['name' => 'Barangay Meeting', 'description' => 'x', 'location' => 'Hall', 'event_start' => '2026-03-10 05:00:00', 'event_end' => '2026-03-10 18:00:00']);
        $item = DB::table('inventory_items')->insertGetId(['name' => 'Tents', 'quantity' => 5, 'good_quantity' => 4, 'damaged_quantity' => 1]);
        $this->loanRow($event, $item, 2);

        foreach (['/events/overdue-borrows?include_ongoing=1', '/events/overdue-borrows?paged=1&include_ongoing=1'] as $url) {
            $json = $this->actingAs($this->staff())->getJson($url)->assertOk()->json();
            $rows = collect($json['data'] ?? $json['events'] ?? $json);
            $row = $rows->firstWhere('id', $event);
            $this->assertNotNull($row, $url);
            $this->assertSame(1, $row['items'][0]['damaged_elsewhere'], $url);
        }
    }
}
