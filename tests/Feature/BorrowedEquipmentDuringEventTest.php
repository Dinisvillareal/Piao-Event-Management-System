<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\Support;
use Tests\TestCase;

/**
 * The borrowed equipment of an event can be changed until 11:59:59 PM of the event's last day (the same moment the
 * budget locks), even while the event is running. An item is "overdue" only after that moment.
 */
class BorrowedEquipmentDuringEventTest extends TestCase
{
    use RefreshDatabase, Support;

    private int $n = 0;

    private function event(string $start, string $end): int
    {
        return DB::table('events')->insertGetId([
            'name' => 'Clean-Up Drive ' . ++$this->n, 'description' => 'x', 'location' => 'Hall ' . $this->n,
            'event_start' => $start, 'event_end' => $end,
        ]);
    }

    private function item(int $stock = 5): int
    {
        return DB::table('inventory_items')->insertGetId([
            'name' => 'Chairs ' . ++$this->n, 'quantity' => $stock, 'good_quantity' => $stock,
        ]);
    }

    private function body(int $item, int $qty): array
    {
        return ['borrowed_items' => [['inventory_item_id' => $item, 'quantity' => $qty, 'conditions' => ['Good' => $qty], 'photo_paths' => [$this->lendPhotoPath()]]]];
    }

    public function test_the_list_can_be_changed_while_the_event_is_running(): void
    {
        $staff = $this->staff();
        $event = $this->event(now()->subHour()->toDateTimeString(), now()->addHours(2)->toDateTimeString());
        $item = $this->item(5);
        $this->loanRow($event, $item, 3);

        $this->actingAs($staff)->putJson("/events/{$event}/borrowed-items", $this->body($item, 2))->assertOk();

        $this->assertSame(2, (int) DB::table('event_inventory_items')->where('event_id', $event)->value('quantity'));
        $this->assertSame(6, (int) DB::table('inventory_items')->where('id', $item)->value('quantity'));   // 5 on the shelf + 3 back - 2 out
    }

    public function test_it_stays_open_until_the_end_of_the_last_day(): void
    {
        $staff = $this->staff();
        // Started and ended earlier today: the last day is not over yet.
        $event = $this->event(now()->startOfDay()->toDateTimeString(), now()->startOfDay()->addSecond()->toDateTimeString());
        $item = $this->item(5);

        // The program is over (printed end passed) but the day is not: staff can still add equipment (an urgent need).
        $this->actingAs($staff)->putJson("/events/{$event}/borrowed-items", $this->body($item, 2))->assertOk();
        $this->assertSame(3, (int) DB::table('inventory_items')->where('id', $item)->value('quantity'));
    }

    public function test_it_is_closed_once_the_last_day_is_over(): void
    {
        $staff = $this->staff();
        $event = $this->event(now()->subDays(2)->toDateTimeString(), now()->subDay()->toDateTimeString());
        $item = $this->item(5);

        $this->actingAs($staff)->putJson("/events/{$event}/borrowed-items", $this->body($item, 2))->assertStatus(409);
        $this->assertSame(5, (int) DB::table('inventory_items')->where('id', $item)->value('quantity'));
        $this->assertSame(0, DB::table('event_inventory_items')->where('event_id', $event)->count());
    }

    public function test_an_item_already_given_back_is_not_rebuilt_but_the_others_still_are(): void
    {
        $staff = $this->staff();
        $event = $this->event(now()->subHour()->toDateTimeString(), now()->addHours(2)->toDateTimeString());
        $item = $this->item(5);
        $other = $this->item(5);
        $this->loanRow($event, $item, 3);
        $this->loanRow($event, $other, 2);
        DB::table('event_inventory_releases')->insert(['event_id' => $event, 'inventory_item_id' => $item, 'quantity' => 1, 'good_quantity' => 1]);

        // Changing the item that was already given back is refused...
        $this->actingAs($staff)->putJson("/events/{$event}/borrowed-items", $this->body($item, 2))->assertStatus(409);
        $this->assertSame(3, (int) DB::table('event_inventory_items')->where(['event_id' => $event, 'inventory_item_id' => $item])->value('quantity'));

        // ...but the other item of the same event can still be changed, and the locked one is left exactly as it was.
        $body = ['borrowed_items' => [
            ['inventory_item_id' => $item, 'quantity' => 3, 'conditions' => ['Good' => 3]],
            ['inventory_item_id' => $other, 'quantity' => 1, 'conditions' => ['Good' => 1]],
        ]];
        $this->actingAs($staff)->putJson("/events/{$event}/borrowed-items", $body)->assertOk();
        $this->assertSame(3, (int) DB::table('event_inventory_items')->where(['event_id' => $event, 'inventory_item_id' => $item])->value('quantity'));
        $this->assertSame(1, (int) DB::table('event_inventory_items')->where(['event_id' => $event, 'inventory_item_id' => $other])->value('quantity'));
    }

    public function test_it_cannot_take_more_than_the_stock_and_residents_cannot_use_it(): void
    {
        $staff = $this->staff();
        $event = $this->event(now()->subHour()->toDateTimeString(), now()->addHours(2)->toDateTimeString());
        $item = $this->item(5);

        $this->actingAs($staff)->putJson("/events/{$event}/borrowed-items", $this->body($item, 9))->assertStatus(422);
        $this->assertSame(5, (int) DB::table('inventory_items')->where('id', $item)->value('quantity'));

        $this->actingAs($this->makeUser('Resident'))->putJson("/events/{$event}/borrowed-items", $this->body($item, 1))->assertStatus(403);
    }

    public function test_an_item_is_overdue_only_after_the_last_day_is_over(): void
    {
        $staff = $this->staff();
        $item = $this->item(5);
        $today = $this->event(now()->startOfDay()->toDateTimeString(), now()->startOfDay()->addSecond()->toDateTimeString());
        $old = $this->event(now()->subDays(3)->toDateTimeString(), now()->subDays(2)->toDateTimeString());
        $this->loanRow($today, $item, 1);
        $this->loanRow($old, $item, 1);

        $ids = collect($this->actingAs($staff)->getJson('/events/overdue-borrows')->assertOk()->json())->pluck('id')->all();
        $this->assertSame([$old], $ids);

        $row = collect($this->actingAs($staff)->getJson('/inventory')->assertOk()->json())->firstWhere('id', $item);
        $this->assertSame($old, $row['overdue_borrow_event']['id'] ?? null);
    }

    public function test_the_returns_list_can_include_events_that_are_still_running(): void
    {
        \Illuminate\Support\Facades\Storage::fake('public');
        $staff = $this->staff();
        $item = $this->item(5);
        $running = $this->event(now()->subHour()->toDateTimeString(), now()->addHours(2)->toDateTimeString());
        $upcoming = $this->event(now()->addDay()->toDateTimeString(), now()->addDay()->addHours(2)->toDateTimeString());
        $old = $this->event(now()->subDays(3)->toDateTimeString(), now()->subDays(2)->toDateTimeString());
        $loan = $this->loanRow($running, $item, 3);
        $this->loanRow($upcoming, $item, 1);
        $this->loanRow($old, $item, 1);

        // The Dashboard card keeps asking for overdue events only.
        $this->assertSame([$old], collect($this->actingAs($staff)->getJson('/events/overdue-borrows')->json())->pluck('id')->all());

        // The Returns page also gets the running one (flagged), never an event that has not started.
        $rows = collect($this->actingAs($staff)->getJson('/events/overdue-borrows?include_ongoing=1')->json())->keyBy('id');
        $this->assertEqualsCanonicalizing([$running, $old], $rows->keys()->all());
        $this->assertTrue($rows[$running]['ongoing']);
        $this->assertFalse($rows[$old]['ongoing']);

        // ...and an item can be returned from there while the event runs.
        $this->actingAs($staff)->post("/events/{$running}/borrowed-items/{$loan}/release", [
            'quantity' => 2, 'conditions' => ['Good' => 2], 'photos' => [$this->fakeImage('back.jpg')],
        ], ['Accept' => 'application/json'])->assertOk();
        $this->assertSame(7, (int) DB::table('inventory_items')->where('id', $item)->value('quantity'));
    }
}
