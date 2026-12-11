<?php

namespace Tests\Feature;

use App\Models\InventoryItem;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Tests\Support;
use Tests\TestCase;

/**
 * The item's "Lost units & activity" list can be narrowed by a word (reason, statement, person, event), by one
 * kind of activity and by a from / to day, and says how many entries match out of how many there are.
 */
class InventoryUnitLogFilterTest extends TestCase
{
    use RefreshDatabase, Support;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
        Storage::fake('public');
    }

    private function item(): InventoryItem
    {
        $id = $this->actingAs($this->staff())->post('/inventory', [
            'name' => 'Monitor', 'quantity' => 0, 'new_quantity' => 0, 'good_quantity' => 5, 'fair_quantity' => 0, 'poor_quantity' => 0,
            'photo' => $this->fakeImage('t.jpg'),
        ], ['Accept' => 'application/json'])->assertStatus(201)->json('item.id');

        return InventoryItem::findOrFail($id);
    }

    private function log(InventoryItem $item, string $action, string $when, array $extra = []): void
    {
        DB::table('inventory_unit_logs')->insert(array_merge([
            'inventory_item_id' => $item->id, 'action' => $action, 'quantity' => 1,
            'units' => json_encode(['Good' => 1]), 'created_at' => $when, 'updated_at' => $when,
        ], $extra));
    }

    private function ids($response): array
    {
        return collect($response->json('logs'))->pluck('action')->all();
    }

    public function test_the_list_is_unfiltered_by_default_and_reports_the_counts(): void
    {
        $item = $this->item();
        $staff = $this->staff();
        $this->log($item, 'lost', '2026-11-01 09:00:00', ['reason' => 'stolen']);
        $this->log($item, 'found', '2026-11-05 09:00:00');

        $res = $this->actingAs($staff)->getJson("/inventory/{$item->id}/unit-logs")->assertOk();
        $this->assertSame($res->json('total'), $res->json('matching'));
        $this->assertGreaterThanOrEqual(2, $res->json('total'));
    }

    public function test_it_filters_by_kind_of_activity(): void
    {
        $item = $this->item();
        $this->log($item, 'lost', '2026-11-01 09:00:00');
        $this->log($item, 'found', '2026-11-05 09:00:00');

        $res = $this->actingAs($this->staff())->getJson("/inventory/{$item->id}/unit-logs?action=found")->assertOk();
        $this->assertSame(['found'], $this->ids($res));
        $this->assertSame(1, $res->json('matching'));
        $this->assertGreaterThan(1, $res->json('total'));
    }

    public function test_it_filters_by_a_from_to_range_and_includes_the_last_day(): void
    {
        $item = $this->item();
        $this->log($item, 'lost', '2026-11-01 09:00:00');
        $this->log($item, 'found', '2026-11-10 23:59:00');
        $this->log($item, 'adjusted', '2026-11-20 09:00:00');

        $staff = $this->staff();
        $res = $this->actingAs($staff)->getJson("/inventory/{$item->id}/unit-logs?from=2026-11-05&to=2026-11-10")->assertOk();
        $this->assertSame(['found'], $this->ids($res));

        $res = $this->actingAs($staff)->getJson("/inventory/{$item->id}/unit-logs?from=2026-11-11&to=2026-11-30")->assertOk();
        $this->assertSame(['adjusted'], $this->ids($res));

        $res = $this->actingAs($staff)->getJson("/inventory/{$item->id}/unit-logs?to=2026-11-01")->assertOk();
        $this->assertContains('lost', $this->ids($res));
        $this->assertNotContains('adjusted', $this->ids($res));
    }

    public function test_it_searches_the_reason_the_statement_and_the_person(): void
    {
        $item = $this->item();
        $maria = $this->staff(['first_name' => 'Maria', 'last_name' => 'Santos']);
        $this->log($item, 'lost', '2026-11-01 09:00:00', ['reason' => 'stolen']);
        $this->log($item, 'damaged', '2026-11-02 09:00:00', ['statement' => 'Dropped during the fiesta', 'user_code' => $maria->user_code]);
        $this->log($item, 'found', '2026-11-03 09:00:00');

        $staff = $this->staff();
        $this->assertSame(['lost'], $this->ids($this->actingAs($staff)->getJson("/inventory/{$item->id}/unit-logs?search=stolen")));
        $this->assertSame(['damaged'], $this->ids($this->actingAs($staff)->getJson("/inventory/{$item->id}/unit-logs?search=FIESTA")));
        $this->assertSame(['damaged'], $this->ids($this->actingAs($staff)->getJson("/inventory/{$item->id}/unit-logs?search=" . urlencode('maria santos'))));
        $this->assertSame(['damaged'], $this->ids($this->actingAs($staff)->getJson("/inventory/{$item->id}/unit-logs?search=santos")));
        $this->assertSame([], $this->ids($this->actingAs($staff)->getJson("/inventory/{$item->id}/unit-logs?search=zzzzz")));
    }

    public function test_wildcards_in_the_search_are_plain_characters(): void
    {
        $item = $this->item();
        $this->log($item, 'lost', '2026-11-01 09:00:00', ['reason' => 'stolen']);

        $res = $this->actingAs($this->staff())->getJson("/inventory/{$item->id}/unit-logs?search=" . urlencode('%'))->assertOk();
        $this->assertSame([], $this->ids($res));
    }

    public function test_a_bad_action_or_date_is_refused_and_residents_cannot_read_the_list(): void
    {
        $item = $this->item();
        $staff = $this->staff();
        $this->actingAs($staff)->getJson("/inventory/{$item->id}/unit-logs?action=bogus")->assertStatus(422);
        $this->actingAs($staff)->getJson("/inventory/{$item->id}/unit-logs?from=not-a-date")->assertStatus(422);
        $this->actingAs($this->makeUser('Resident'))->getJson("/inventory/{$item->id}/unit-logs")->assertStatus(403);
    }
}
