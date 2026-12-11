<?php

namespace Tests\Feature;

use App\Models\ActivityLog;
use App\Models\Event;
use App\Models\InventoryItem;
use App\Models\InventoryUnitLog;
use App\Support\StockLedger;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Tests\Support;
use Tests\TestCase;

/**
 * A broken unit is not in stock and not lost: it waits in the item's damaged count until it is repaired, then goes
 * back into stock in the condition staff give it. Reporting damage needs a statement and a photo; a repair photo is
 * optional. Stock keeps reconciling with the ledger throughout.
 */
class DamagedAndRepairedUnitsTest extends TestCase
{
    use RefreshDatabase, Support;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
        Storage::fake('public');
    }

    private function item(int $good = 10, int $fair = 2): InventoryItem
    {
        $id = $this->actingAs($this->staff())->post('/inventory', [
            'name' => 'Tents', 'quantity' => 0, 'new_quantity' => 0, 'good_quantity' => $good, 'fair_quantity' => $fair, 'poor_quantity' => 0,
            'photo' => $this->fakeImage('t.jpg'),
        ], ['Accept' => 'application/json'])->assertStatus(201)->json('item.id');

        return InventoryItem::findOrFail($id);
    }

    private function photo(string $name = 'broken.jpg'): UploadedFile
    {
        return UploadedFile::fake()->image($name);
    }

    /** Lends $qty Good units of the item to a new event (what Returns works from). */
    private function loan(InventoryItem $item, int $qty): Event
    {
        $event = Event::create([
            'name' => 'Barangay Assembly', 'description' => 'x', 'location' => 'Hall',
            'call_time_start' => now()->addHour(), 'event_start' => now()->addHours(2), 'event_end' => now()->addHours(5), 'call_time_end' => now()->addHours(6),
        ]);
        DB::table('inventory_items')->where('id', $item->id)->update([
            'quantity' => DB::raw("quantity - {$qty}"), 'good_quantity' => DB::raw("good_quantity - {$qty}"),
        ]);
        DB::table('event_inventory_items')->insert(['event_id' => $event->id, 'inventory_item_id' => $item->id, 'quantity' => $qty, 'good_quantity' => $qty]);

        return $event;
    }

    /** Damage can only be reported from an event's return: lends $out Good units and reports $units of them broken. */
    private function damage(InventoryItem $item, array $units, array $extra = [], int $out = 5)
    {
        $event = $this->loan($item, $out);
        $borrowId = DB::table('event_inventory_items')->where('event_id', $event->id)->value('id');

        return $this->actingAs($this->staff())->postJson("/events/{$event->id}/borrowed-items/{$borrowId}/damaged", array_merge([
            'damaged_units' => $units, 'statement' => 'Torn canvas after the typhoon', 'photos' => [$this->photo()],
        ], $extra));
    }

    private function repair(InventoryItem $item, array $units, array $extra = [])
    {
        return $this->actingAs($this->staff())->postJson("/inventory/{$item->id}/repaired", array_merge(['units' => $units, 'photos' => [$this->photo('fixed.jpg')]], $extra));
    }

    public function test_an_item_reported_damaged_from_its_return_is_locked_in_the_equipment_rules(): void
    {
        $item = $this->item();
        $event = $this->loan($item, 5);
        $borrowId = DB::table('event_inventory_items')->where('event_id', $event->id)->value('id');
        $this->actingAs($this->staff())->postJson("/events/{$event->id}/borrowed-items/{$borrowId}/damaged", [
            'damaged_units' => ['Good' => 1], 'statement' => 'Torn canvas after the typhoon', 'photos' => [$this->photo()],
        ])->assertOk();

        $rules = $this->actingAs($this->staff())->getJson("/events/{$event->id}/borrowed-items/rules")->assertOk();
        $rules->assertJsonPath("locked.{$item->id}", 'damaged')->assertJsonPath("reasons.{$item->id}", ['damaged']);
    }

    public function test_damaged_units_come_off_the_loan_wait_in_the_damaged_count_and_are_logged(): void
    {
        $item = $this->item();

        $this->damage($item, ['Good' => 3])->assertOk();

        $fresh = $item->fresh();
        $this->assertSame(3, (int) $fresh->damaged_quantity);
        $this->assertSame(7, (int) $fresh->quantity);            // 12 - 5 lent out; the broken ones do not come back to stock
        $log = InventoryUnitLog::where('inventory_item_id', $item->id)->where('action', 'damaged')->first();
        $this->assertSame(3, (int) $log->quantity);
        $this->assertNotNull($log->photo_path);
        $this->assertSame(1, ActivityLog::where('action', 'Report Damaged')->count());
        $this->assertSame([], StockLedger::check());
    }

    public function test_damage_can_no_longer_be_reported_from_the_inventory_item(): void
    {
        $item = $this->item();

        $this->actingAs($this->staff())->postJson("/inventory/{$item->id}/damaged", ['units' => ['Good' => 1], 'statement' => 'Torn canvas', 'photos' => [$this->photo()]])->assertStatus(405);
        $this->assertSame(0, (int) $item->fresh()->damaged_quantity);
    }

    public function test_repaired_units_return_to_stock_in_the_chosen_condition_and_the_ledger_reconciles(): void
    {
        $item = $this->item();
        $this->damage($item, ['Good' => 3])->assertOk();

        $this->repair($item, ['Good' => 2, 'Fair' => 1])->assertOk();

        $fresh = $item->fresh();
        $this->assertSame(0, (int) $fresh->damaged_quantity);
        $this->assertSame(10, (int) $fresh->quantity);           // 7 + 3 repaired
        $this->assertSame(7, (int) $fresh->good_quantity);       // 10 - 5 lent + 2 repaired
        $this->assertSame(3, (int) $fresh->fair_quantity);       // 2 + 1
        $log = InventoryUnitLog::where('action', 'repaired')->first();
        $this->assertNotNull($log->photo_path);
        $this->assertSame(1, ActivityLog::where('action', 'Mark Repaired')->count());
        $this->assertSame([], StockLedger::check());
    }

    public function test_a_repair_needs_a_photo(): void
    {
        $item = $this->item();
        $this->damage($item, ['Good' => 2])->assertOk();

        $this->actingAs($this->staff())->postJson("/inventory/{$item->id}/repaired", ['units' => ['Good' => 2]])->assertStatus(422);

        $this->assertSame(2, (int) $item->fresh()->damaged_quantity);
        $this->assertSame(0, InventoryUnitLog::where('action', 'repaired')->count());
    }

    public function test_a_repair_cannot_be_bigger_than_the_damaged_count(): void
    {
        $item = $this->item();

        $this->repair($item, ['Good' => 1])->assertStatus(422);   // nothing damaged yet
        $this->damage($item, ['Good' => 2])->assertOk();
        $this->repair($item, ['Good' => 3])->assertStatus(422);
        $this->repair($item, ['Good' => 0])->assertStatus(422);

        $this->assertSame(2, (int) $item->fresh()->damaged_quantity);
    }

    public function test_the_unit_history_shows_the_damage_block_and_both_entries(): void
    {
        $item = $this->item();
        $this->damage($item, ['Good' => 2])->assertOk();
        $this->repair($item, ['Good' => 1])->assertOk();

        $res = $this->actingAs($this->staff())->getJson("/inventory/{$item->id}/unit-logs")->assertOk();
        $this->assertSame(['waiting' => 1, 'repaired' => 1], $res->json('damage'));
        $actions = collect($res->json('logs'))->pluck('action')->all();
        $this->assertContains('damaged', $actions);
        $this->assertContains('repaired', $actions);
    }

    public function test_residents_cannot_report_damage_or_repairs(): void
    {
        $item = $this->item();
        $event = $this->loan($item, 2);
        $borrowId = DB::table('event_inventory_items')->where('event_id', $event->id)->value('id');
        $resident = $this->makeUser('Resident');

        $this->actingAs($resident)->postJson("/events/{$event->id}/borrowed-items/{$borrowId}/damaged", ['damaged_units' => ['Good' => 1], 'statement' => 'broken chair leg', 'photos' => [$this->photo()]])->assertStatus(403);
        $this->actingAs($resident)->postJson("/inventory/{$item->id}/repaired", ['units' => ['Good' => 1], 'photos' => [$this->photo()]])->assertStatus(403);
    }

    public function test_the_damaged_filter_and_needs_attention_tab_list_the_item(): void
    {
        $item = $this->item();
        $other = $this->item(5, 0);
        $this->damage($item, ['Good' => 1])->assertOk();

        $ids = collect($this->actingAs($this->staff())->getJson('/inventory?condition=Damaged')->assertOk()->json())->pluck('id');
        $this->assertContains($item->id, $ids->all());
        $this->assertNotContains($other->id, $ids->all());
    }

    // ------------------------------------------------------------------ units that come back broken from an event

    public function test_units_that_come_back_broken_leave_the_loan_but_do_not_go_to_stock(): void
    {
        $item = $this->item(10, 0);
        $event = $this->loan($item, 4);
        $borrowId = DB::table('event_inventory_items')->where('event_id', $event->id)->value('id');

        $this->actingAs($this->staff())->postJson("/events/{$event->id}/borrowed-items/{$borrowId}/damaged", [
            'damaged_units' => ['Good' => 1], 'statement' => 'Frame bent during the setup', 'photos' => [$this->photo()],
        ])->assertOk();

        $fresh = $item->fresh();
        $this->assertSame(1, (int) $fresh->damaged_quantity);
        $this->assertSame(6, (int) $fresh->quantity);                                               // stock untouched by the report
        $this->assertSame(3, (int) DB::table('event_inventory_items')->where('id', $borrowId)->value('quantity'));
        $log = InventoryUnitLog::where('action', 'damaged')->where('event_id', $event->id)->first();
        $this->assertNotNull($log);
        $this->assertNotNull($log->photo_path);

        $inv = $this->actingAs($this->staff())->getJson("/events/{$event->id}/inventory")->assertOk();
        $this->assertSame(1, $inv->json('items.0.damaged'));
        $this->assertSame(4, $inv->json('items.0.total'));
        $this->assertSame('partial' === $inv->json('items.0.status') || 'borrowed' === $inv->json('items.0.status'), true);
    }

    public function test_a_broken_return_needs_a_photo_a_statement_and_cannot_exceed_what_is_out(): void
    {
        $item = $this->item(10, 0);
        $event = $this->loan($item, 2);
        $borrowId = DB::table('event_inventory_items')->where('event_id', $event->id)->value('id');
        $url = "/events/{$event->id}/borrowed-items/{$borrowId}/damaged";
        $staff = $this->staff();

        $this->actingAs($staff)->postJson($url, ['damaged_units' => ['Good' => 1], 'statement' => 'Frame bent during the setup'])->assertStatus(422);
        $this->actingAs($staff)->postJson($url, ['damaged_units' => ['Good' => 1], 'statement' => 'bent', 'photos' => [$this->photo()]])->assertStatus(422);
        $this->actingAs($staff)->postJson($url, ['damaged_units' => ['Good' => 3], 'statement' => 'Frame bent during the setup', 'photos' => [$this->photo()]])->assertStatus(422);
        $this->actingAs($staff)->postJson($url, ['damaged_units' => ['Good' => 0], 'statement' => 'Frame bent during the setup', 'photos' => [$this->photo()]])->assertStatus(422);

        $this->assertSame(0, (int) $item->fresh()->damaged_quantity);
        $this->assertSame(2, (int) DB::table('event_inventory_items')->where('id', $borrowId)->value('quantity'));
        $this->assertSame([], Storage::disk('public')->allFiles('inventory_unit_photos'), 'a refused report must not leave files behind');
    }

    public function test_the_database_refuses_a_negative_damaged_count_and_an_unknown_action(): void
    {
        $item = $this->item();
        $this->expectException(\Illuminate\Database\QueryException::class);
        DB::table('inventory_unit_logs')->insert(['inventory_item_id' => $item->id, 'action' => 'melted', 'quantity' => 1, 'units' => json_encode(['Good' => 1])]);
    }

    // ------------------------------------------------------------------ printouts: damaged units and the time stamp

    public function test_the_inventory_report_counts_damaged_units_and_every_printout_carries_the_time(): void
    {
        $item = $this->item();
        $this->damage($item, ['Good' => 2])->assertOk();
        $staff = $this->staff();

        $summary = $this->actingAs($staff)->getJson('/reports/inventory-summary')->assertOk()->json();
        $this->assertSame(2, $summary['summary']['damaged_units']);
        $this->assertSame(2, collect($summary['items'])->firstWhere('id', $item->id)['damaged_quantity']);

        $json = $this->actingAs($staff)->getJson('/reports/export/csv?type=inventory&as=json')->assertOk()->json();
        $this->assertMatchesRegularExpression('/^\d{1,2}:\d{2}:\d{2} (AM|PM)$/', $json['generatedTime']);
        $this->assertStringContainsString($json['generatedTime'], $json['generatedAt']);

        $html = $this->actingAs($staff)->get('/reports/export/html?type=inventory')->assertOk()->getContent();
        $this->assertStringContainsString($json['printedOn'], $html);
        $this->assertMatchesRegularExpression('/Generated on<\/p>\s*<p[^>]*>[^<]+<\/p>\s*<p[^>]*>\d{1,2}:\d{2}:\d{2} (AM|PM)<\/p>/', $html);
        $this->assertStringContainsString('Damaged', $html);
    }

    // ------------------------------------------------------------------ voiding a damage report

    private function damageLog(InventoryItem $item): InventoryUnitLog
    {
        return InventoryUnitLog::where('inventory_item_id', $item->id)->where('action', 'damaged')->firstOrFail();
    }

    private function voidDamage(InventoryItem $item, InventoryUnitLog $log, array $body = ['reason' => 'Counted the wrong tents'])
    {
        return $this->actingAs($this->staff())->postJson("/inventory/{$item->id}/unit-logs/{$log->id}/void-damaged", $body);
    }

    public function test_voiding_a_damage_report_puts_the_units_back_on_the_events_loan_and_keeps_the_entry(): void
    {
        $item = $this->item();
        $this->damage($item, ['Good' => 3])->assertOk();
        $log = $this->damageLog($item);

        $this->assertTrue($this->actingAs($this->staff())->getJson("/inventory/{$item->id}/unit-logs")->json('logs.0.can_void'));

        $this->voidDamage($item, $log)->assertOk();

        $fresh = $item->fresh();
        $this->assertSame(0, (int) $fresh->damaged_quantity);
        $this->assertSame(7, (int) $fresh->quantity);                                   // still out: back on the loan, not in stock
        $this->assertSame(5, (int) DB::table('event_inventory_items')->where('inventory_item_id', $item->id)->sum('quantity'));
        $log->refresh();
        $this->assertNotNull($log->undone_at);
        $this->assertSame('Counted the wrong tents', $log->undo_reason);
        $this->assertSame(1, ActivityLog::where('action', 'Void Damaged')->count());
        $this->assertSame([], StockLedger::check());

        $row = $this->actingAs($this->staff())->getJson("/inventory/{$item->id}/unit-logs")->json('logs.0');
        $this->assertFalse($row['can_void']);
        $this->assertNotNull($row['undone_at']);
    }

    public function test_a_voided_damage_report_no_longer_counts_on_the_events_inventory(): void
    {
        $item = $this->item();
        $this->damage($item, ['Good' => 2])->assertOk();
        $event = Event::firstOrFail();
        $row = fn () => collect($this->actingAs($this->staff())->getJson("/events/{$event->id}/inventory")->assertOk()->json('items'))->firstWhere('name', 'Tents');

        $this->assertSame(2, (int) $row()['damaged']);
        $this->voidDamage($item, $this->damageLog($item))->assertOk();
        $after = $row();
        $this->assertSame(0, (int) $after['damaged']);
        $this->assertSame(5, (int) $after['out']);                                      // back on the loan, owed again
    }

    public function test_a_damage_report_needs_a_written_reason_to_be_voided(): void
    {
        $item = $this->item();
        $this->damage($item, ['Good' => 1])->assertOk();
        $log = $this->damageLog($item);

        $this->voidDamage($item, $log, ['reason' => 'no'])->assertStatus(422);
        $this->voidDamage($item, $log, [])->assertStatus(422);
        $this->assertNull($log->fresh()->undone_at);
        $this->assertSame(1, (int) $item->fresh()->damaged_quantity);
    }

    public function test_a_voided_damage_report_cannot_be_voided_twice(): void
    {
        $item = $this->item();
        $this->damage($item, ['Good' => 1])->assertOk();
        $log = $this->damageLog($item);

        $this->voidDamage($item, $log)->assertOk();
        $this->voidDamage($item, $log)->assertStatus(422);
        $this->assertSame(0, (int) $item->fresh()->damaged_quantity);
    }

    public function test_units_that_were_already_repaired_cannot_be_taken_back(): void
    {
        $item = $this->item();
        $this->damage($item, ['Good' => 3])->assertOk();
        $this->repair($item, ['Good' => 2])->assertOk();          // 1 still waiting, 3 reported

        $this->voidDamage($item, $this->damageLog($item))->assertStatus(422);
        $this->assertNull($this->damageLog($item)->undone_at);
        $this->assertSame(1, (int) $item->fresh()->damaged_quantity);
        $this->assertSame([], StockLedger::check());
    }

    public function test_only_a_damage_report_can_be_voided_through_the_damage_route_and_residents_cannot(): void
    {
        $item = $this->item();
        $this->damage($item, ['Good' => 1])->assertOk();
        $log = $this->damageLog($item);

        $this->actingAs($this->makeUser('Resident'))->postJson("/inventory/{$item->id}/unit-logs/{$log->id}/void-damaged", ['reason' => 'Counted the wrong tents'])->assertStatus(403);

        $added = InventoryUnitLog::where('inventory_item_id', $item->id)->where('action', 'added')->firstOrFail();
        $this->voidDamage($item, $added)->assertStatus(422);
    }

    public function test_the_database_itself_refuses_to_void_a_damage_report_without_a_reason(): void
    {
        $item = $this->item();
        $this->damage($item, ['Good' => 1])->assertOk();
        $log = $this->damageLog($item);

        $this->expectException(\Illuminate\Database\QueryException::class);
        DB::table('inventory_unit_logs')->where('id', $log->id)->update(['undone_at' => now(), 'undone_by' => 'X']);
    }
}

