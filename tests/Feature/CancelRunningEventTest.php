<?php

namespace Tests\Feature;

use App\Models\AttendanceScan;
use App\Models\Event;
use App\Models\EventAttendance;
use App\Models\Membership;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Tests\Support;
use Tests\TestCase;

/**
 * An event that is interrupted halfway can be cancelled like any other: archive and cancel are one action and
 * restoring is the undo. What was already recorded (sign-ins, expenses) stays and still shows in the reports, marked
 * as cancelled. Borrowed equipment that is really out must be given back first, so nothing disappears unchecked.
 */
class CancelRunningEventTest extends TestCase
{
    use RefreshDatabase, Support;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
    }

    private function running(array $extra = []): Event
    {
        $m = Membership::create(['name' => 'Farmers', 'description' => 'x']);

        return Event::create(array_merge([
            'name' => 'Clean-Up Drive', 'description' => 'x', 'location' => 'Hall',
            'event_start' => now()->subHour(), 'event_end' => now()->addHours(2),
            'membership_ids' => [$m->id],
        ], $extra));
    }

    private function cancel(Event $e)
    {
        return $this->actingAs($this->staff())->deleteJson("/events/{$e->id}", ['reason' => 'Heavy rain stopped the event']);
    }

    private function signIn(Event $e, string $first): void
    {
        $u = $this->makeUser('Resident', ['first_name' => $first]);
        EventAttendance::create(['event_id' => $e->id, 'user_id' => $u->id, 'time_in' => now()->subMinutes(30), 'status' => 'Incomplete']);
        AttendanceScan::create(['event_id' => $e->id, 'user_id' => $u->id, 'kind' => 'in', 'source' => 'scan', 'method' => 'qr',
            'scanned_at' => now()->subMinutes(30)->toDateTimeString(), 'recorded_by' => 'TEST']);
    }

    public function test_a_running_event_can_be_cancelled_and_keeps_its_records(): void
    {
        $e = $this->running();
        $this->signIn($e, 'Ana');
        $expense = DB::table('event_expenses')->insertGetId(['event_id' => $e->id, 'item' => 'Food', 'amount' => 500]);

        $this->cancel($e)->assertOk();

        $this->assertNotNull(Event::withTrashed()->find($e->id)->deleted_at);
        $this->assertSame(1, AttendanceScan::where('event_id', $e->id)->count());
        $this->assertSame(1, DB::table('event_expenses')->where('id', $expense)->whereNull('deleted_at')->count());
    }

    public function test_an_event_whose_last_day_is_over_still_cannot_be_cancelled(): void
    {
        $e = $this->running(['event_start' => now()->subDays(2), 'event_end' => now()->subDay()]);

        $this->cancel($e)->assertStatus(409);
        $this->assertNull(Event::find($e->id)->deleted_at);
    }

    public function test_equipment_that_is_out_stays_on_loan_and_the_cancel_goes_through(): void
    {
        $e = $this->running();
        $item = DB::table('inventory_items')->insertGetId(['name' => 'Chairs', 'quantity' => 2, 'good_quantity' => 2]);
        $this->loanRow($e->id, $item, 3);

        $this->cancel($e)->assertOk()->assertJson(['items_still_out' => 1]);

        $this->assertNotNull(Event::withTrashed()->find($e->id)->deleted_at);
        $this->assertSame(1, DB::table('event_inventory_items')->where('event_id', $e->id)->count());   // still on loan
        $this->assertSame(2, (int) DB::table('inventory_items')->where('id', $item)->value('quantity')); // stock not credited
        $this->assertSame(0, DB::table('event_inventory_releases')->where('event_id', $e->id)->count());  // nothing was "returned"
    }

    public function test_a_cancelled_event_with_items_out_stays_in_returns_and_can_be_returned(): void
    {
        $staff = $this->staff();
        $e = $this->running();
        $item = DB::table('inventory_items')->insertGetId(['name' => 'Chairs', 'quantity' => 2, 'good_quantity' => 2]);
        $loan = $this->loanRow($e->id, $item, 3);
        $this->cancel($e)->assertOk();

        // Listed for the Returns page, marked cancelled and not "ongoing"; not yet overdue on the day it was cancelled.
        $rows = collect($this->actingAs($staff)->getJson('/events/overdue-borrows?include_ongoing=1')->json())->keyBy('id');
        $this->assertTrue($rows->has($e->id));
        $this->assertTrue($rows[$e->id]['cancelled']);
        $this->assertFalse($rows[$e->id]['ongoing']);
        $this->assertSame([], $this->actingAs($staff)->getJson('/events/overdue-borrows')->json());

        // Returned with a photo, exactly as for any other event.
        $this->actingAs($staff)->post("/events/{$e->id}/borrowed-items/{$loan}/release", [
            'quantity' => 3, 'conditions' => ['Good' => 3], 'photos' => [$this->fakeImage('back.jpg')],
        ], ['Accept' => 'application/json'])->assertOk();
        $this->assertSame(5, (int) DB::table('inventory_items')->where('id', $item)->value('quantity'));
        $this->assertSame([], $this->actingAs($staff)->getJson('/events/overdue-borrows?include_ongoing=1')->json());
    }

    public function test_items_of_a_cancelled_event_become_overdue_the_day_after_the_cancel(): void
    {
        $staff = $this->staff();
        $e = $this->running();
        $item = DB::table('inventory_items')->insertGetId(['name' => 'Chairs', 'quantity' => 2, 'good_quantity' => 2]);
        $this->loanRow($e->id, $item, 3);
        $this->cancel($e)->assertOk();

        $this->assertSame([], $this->actingAs($staff)->getJson('/events/overdue-borrows')->json());

        $this->travel(1)->days();
        $this->assertSame([$e->id], collect($this->actingAs($staff)->getJson('/events/overdue-borrows')->json())->pluck('id')->all());
        $flag = collect($this->actingAs($staff)->getJson('/inventory?filter=attention')->json('data') ?? $this->actingAs($staff)->getJson('/inventory?filter=attention')->json())->firstWhere('id', $item);
        $this->assertNotNull($flag);
        $this->assertTrue((bool) $flag['overdue_borrow_event']['cancelled']);
    }

    public function test_an_item_on_loan_to_a_cancelled_event_still_cannot_be_archived(): void
    {
        $e = $this->running();
        $item = DB::table('inventory_items')->insertGetId(['name' => 'Chairs', 'quantity' => 2, 'good_quantity' => 2]);
        $this->loanRow($e->id, $item, 3);
        $this->cancel($e)->assertOk();

        $this->actingAs($this->staff())->deleteJson("/inventory/{$item}", ['reason' => 'Test reason'])->assertStatus(409);
        $this->assertNull(DB::table('inventory_items')->where('id', $item)->value('deleted_at'));
    }

    public function test_an_event_that_has_not_started_still_cancels_with_its_loan(): void
    {
        $e = $this->running(['event_start' => now()->addDay(), 'event_end' => now()->addDay()->addHours(2)]);
        $item = DB::table('inventory_items')->insertGetId(['name' => 'Chairs', 'quantity' => 2, 'good_quantity' => 2]);
        $this->loanRow($e->id, $item, 3);

        $this->cancel($e)->assertOk();
        $this->assertSame(0, DB::table('event_inventory_items')->where('event_id', $e->id)->count());
    }

    public function test_the_cancelled_event_stays_in_the_attendance_report_with_who_came(): void
    {
        $e = $this->running();
        $this->signIn($e, 'Ana');
        $this->actingAs($this->staff())->getJson('/reports/attendance-summary')->assertOk();   // warm-up: expected rows are never written
        $gone = $this->makeUser('Resident');                                                      // eligible but never came
        $this->cancel($e)->assertOk();

        $json = $this->actingAs($this->staff())->getJson('/reports/attendance-summary')->assertOk()->json();
        $row = collect($json['per_event'])->firstWhere('id', $e->id);

        $this->assertNotNull($row);
        $this->assertSame('Cancelled', $row['status']);
        $this->assertSame(1, $row['attended']);
        $this->assertSame(1, $row['eligible']);
        $this->assertSame(0, $row['absent']);
        $this->assertSame(0, EventAttendance::where('event_id', $e->id)->where('user_id', $gone->id)->count());
    }

    public function test_a_cancelled_event_with_no_records_stays_out_of_the_reports(): void
    {
        $e = $this->running(['event_start' => now()->addDay(), 'event_end' => now()->addDay()->addHours(2)]);
        $this->cancel($e)->assertOk();

        $json = $this->actingAs($this->staff())->getJson('/reports/attendance-summary')->assertOk()->json();
        $this->assertNull(collect($json['per_event'])->firstWhere('id', $e->id));
    }

    public function test_the_money_already_spent_still_shows_in_the_budget_report(): void
    {
        $e = $this->running(['approved_budget' => 2000]);
        DB::table('event_expenses')->insert(['event_id' => $e->id, 'item' => 'Food', 'amount' => 700]);
        $this->cancel($e)->assertOk();

        $json = $this->actingAs($this->staff())->getJson('/reports/budget-summary')->assertOk()->json();
        $row = collect($json['per_event'])->firstWhere('id', $e->id);

        $this->assertNotNull($row);
        $this->assertSame('Cancelled', $row['event_status']);
        $this->assertEquals(700, $row['total_spent'] ?? $row['spent'] ?? $row['total_expenses']);
    }

    public function test_a_cancelled_event_with_sign_ins_is_brought_back_as_a_copy(): void
    {
        $e = $this->running();
        $this->signIn($e, 'Ana');
        $this->cancel($e)->assertOk();

        // An event that already has sign-ins keeps its attendance: it cannot be brought back in place.
        $this->actingAs($this->staff())->postJson('/api/archive/restore', ['reason' => 'Test reason', 'type' => 'event', 'id' => $e->id])
            ->assertStatus(422)->assertJson(['requires_duplicate' => true]);
    }
}
