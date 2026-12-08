<?php

namespace Tests\Feature;

use App\Models\AttendanceScan;
use App\Models\CurrentStatus;
use App\Models\Event;
use App\Models\EventAttendance;
use App\Models\EventExpense;
use App\Models\Membership;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Tests\Support;
use Tests\TestCase;

/**
 * Number-checking tests for the figures added to the Reports page: who is active, how people checked in (QR or
 * manual), when they arrived, purok and group turnout, who to follow up, expected turnout, and cost per attendee.
 */
class ReportInsightsTest extends TestCase
{
    use RefreshDatabase, Support;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
    }

    private function person(int $age, array $extra = []): User
    {
        return $this->makeUser('Resident', array_merge(['birth_date' => now()->subYears($age)->subDays(3)->toDateString()], $extra));
    }

    private function event(string $name, Membership $m, int $daysAgo = 10): Event
    {
        return Event::create([
            'name' => $name, 'description' => 'x', 'location' => 'Hall',
            'event_start' => now()->subDays($daysAgo)->setTime(8, 0),
            'event_end' => now()->subDays($daysAgo)->setTime(10, 0),
            'membership_ids' => [$m->id],
        ]);
    }

    private function row(Event $e, User $u, bool $attended, ?string $method = null, string $at = '08:05'): void
    {
        EventAttendance::create([
            'event_id' => $e->id, 'user_id' => $u->id,
            'time_in' => $attended ? $e->event_start->copy()->setTimeFromTimeString($at) : null,
            'status' => $attended ? 'Incomplete' : 'missed',
        ]);
        if ($attended) {
            AttendanceScan::create([
                'event_id' => $e->id, 'user_id' => $u->id, 'kind' => 'in', 'source' => 'scan', 'method' => $method,
                'scanned_at' => $e->event_start->copy()->setTimeFromTimeString($at)->toDateTimeString(), 'recorded_by' => 'TEST',
            ]);
        }
    }

    private function attendance(array $q = []): array
    {
        return $this->actingAs($this->staff())->getJson('/reports/attendance-summary?' . http_build_query($q))->assertOk()->json();
    }

    private function group(string $name = 'Farmers'): Membership
    {
        return Membership::create(['name' => $name, 'description' => 'x']);
    }

    private function enroll(Membership $m, User ...$users): void
    {
        foreach ($users as $u) {
            $u->memberships()->attach($m->id);
        }
    }

    public function test_check_in_methods_and_arrival_times_are_counted_exactly(): void
    {
        $m = $this->group();
        $e = $this->event('Assembly', $m);
        $people = [$this->person(20), $this->person(30), $this->person(40), $this->person(50), $this->person(60)];
        $this->enroll($m, ...$people);
        $this->row($e, $people[0], true, 'qr', '08:02');
        $this->row($e, $people[1], true, 'qr', '08:10');
        $this->row($e, $people[2], true, 'manual', '08:20');
        $this->row($e, $people[3], true, null, '08:50');
        $this->row($e, $people[4], false);

        $i = $this->attendance()['insights'];

        $this->assertSame(['qr' => 2, 'manual' => 1, 'unrecorded' => 1], $i['check_in']);
        $this->assertSame(15, $i['arrivals']['step']);
        $counts = collect($i['arrivals']['points'])->pluck('count', 'label')->all();
        $this->assertSame(['8:00 AM' => 2, '8:15 AM' => 1, '8:30 AM' => 0, '8:45 AM' => 1], $counts);   // 08:02 + 08:10, 08:20, none, 08:50
    }

    public function test_a_voided_check_in_is_not_counted_and_old_check_ins_stay_unrecorded(): void
    {
        $m = $this->group();
        $e = $this->event('Assembly', $m);
        $a = $this->person(20);
        $b = $this->person(30);
        $this->enroll($m, $a, $b);
        $this->row($e, $a, true, 'qr');
        $this->row($e, $b, true, null);
        \App\Support\AttendanceLedger::void($e->id, $a->id);

        $i = $this->attendance()['insights'];

        $this->assertSame(['qr' => 0, 'manual' => 0, 'unrecorded' => 1], $i['check_in']);
    }

    public function test_rate_counts_only_events_that_have_started(): void
    {
        $m = $this->group();
        $past = $this->event('Past', $m);
        $a = $this->person(20);
        $b = $this->person(30);
        $this->enroll($m, $a, $b);
        $this->row($past, $a, true);
        $this->row($past, $b, false);
        Event::create(['name' => 'Soon', 'description' => 'x', 'location' => 'Hall', 'event_start' => now()->addDays(3)->setTime(8, 0), 'event_end' => now()->addDays(3)->setTime(10, 0), 'membership_ids' => [$m->id]]);

        $d = $this->attendance();

        $this->assertSame(4, $d['summary']['total_eligible']);              // two people at each event
        $this->assertEquals(50.0, $d['summary']['attendance_percentage']);   // 1 of the 2 expected at the event that has happened
        $this->assertSame(2, $d['insights']['held_eligible']);
        $this->assertSame(1, $d['summary']['active_people']);
        $this->assertSame(1, $d['summary']['inactive_people']);
    }

    public function test_purok_and_group_turnout(): void
    {
        $m = $this->group();
        $e = $this->event('Assembly', $m);
        $pwd = CurrentStatus::create(['label' => 'Person with Disability (PWD)', 'category' => 'sector', 'sort_order' => 1]);
        $solo = CurrentStatus::create(['label' => 'Solo Parent', 'category' => 'household', 'sort_order' => 2]);
        $senior = $this->person(70, ['address' => 'Purok 1']);
        $youth = $this->person(22, ['address' => 'Purok 1']);
        $adult = $this->person(40, ['address' => 'Purok 2']);
        $other = $this->person(41, ['address' => 'Sitio Mabini']);
        $pwd->users()->attach($adult->id);
        $solo->users()->attach($adult->id);
        $this->enroll($m, $senior, $youth, $adult, $other);
        $this->row($e, $senior, true);
        $this->row($e, $youth, false);
        $this->row($e, $adult, true);
        $this->row($e, $other, false);

        $i = $this->attendance()['insights'];

        $purok = collect($i['by_purok'])->keyBy('label');
        $this->assertEquals([2, 1, 50.0], [$purok['Purok 1']['eligible'], $purok['Purok 1']['attended'], $purok['Purok 1']['rate']]);
        $this->assertEquals([1, 1, 100.0], [$purok['Purok 2']['eligible'], $purok['Purok 2']['attended'], $purok['Purok 2']['rate']]);
        $this->assertEquals([1, 0, 0.0], [$purok['No purok']['eligible'], $purok['No purok']['attended'], $purok['No purok']['rate']]);
        $this->assertSame('Purok 2', $i['by_purok'][0]['label']);          // best turnout first

        $sector = collect($i['by_sector'])->keyBy('label');
        $this->assertSame([1, 1], [$sector['Senior Citizens']['eligible'], $sector['Senior Citizens']['attended']]);
        $this->assertSame([1, 0], [$sector['Youth (15–30)']['eligible'], $sector['Youth (15–30)']['attended']]);
        $this->assertSame([1, 1], [$sector['Persons with Disability']['eligible'], $sector['Persons with Disability']['attended']]);
        $this->assertSame([1, 1], [$sector['Solo Parents']['eligible'], $sector['Solo Parents']['attended']]);
        $this->assertArrayNotHasKey('4Ps Beneficiaries', $sector->all());   // nobody in that group, so it is not listed
    }

    public function test_follow_up_lists_and_expected_turnout(): void
    {
        $m = $this->group();
        $first = $this->event('March Assembly', $m, 20);
        $second = $this->event('June Assembly', $m, 10);
        $never = $this->person(30, ['address' => 'Purok 3']);
        $some = $this->person(31);
        $manual = $this->person(32);
        $this->enroll($m, $never, $some, $manual);
        $this->row($first, $never, false);
        $this->row($second, $never, false);
        $this->row($first, $some, true, 'qr');
        $this->row($second, $some, false);
        $this->row($first, $manual, true, 'manual');
        $this->row($second, $manual, true, 'manual');
        Event::create(['name' => 'December Assembly', 'description' => 'x', 'location' => 'Hall', 'event_start' => now()->addDays(4)->setTime(8, 0), 'event_end' => now()->addDays(4)->setTime(10, 0), 'membership_ids' => [$m->id]]);

        $i = $this->attendance()['insights'];

        $this->assertSame(1, $i['absentees']['total']);                    // only the resident who attended none of 2 finished events
        $this->assertEquals(['missed' => 2, 'purok' => 'Purok 3', 'user_code' => $never->user_code], collect($i['absentees']['rows'][0])->only(['missed', 'purok', 'user_code'])->all());
        $this->assertSame(1, $i['manual_users']['total']);
        $this->assertSame(2, $i['manual_users']['rows'][0]['count']);
        $this->assertSame($manual->user_code, $i['manual_users']['rows'][0]['user_code']);

        // 6 places were open at the two past events and 3 were used (50%): 3 expected at the next one.
        $f = $i['forecast'][0];
        $this->assertEquals([3, 2, 50.0], [$f['registered'], $f['based_on'], $f['rate']]);
        $this->assertSame(2, $f['expected']);                              // 3 registered x 50% = 1.5, rounded
    }

    public function test_forecast_says_nothing_when_no_event_has_happened_yet(): void
    {
        $m = $this->group();
        $this->enroll($m, $this->person(30));
        Event::create(['name' => 'First Ever', 'description' => 'x', 'location' => 'Hall', 'event_start' => now()->addDays(4)->setTime(8, 0), 'event_end' => now()->addDays(4)->setTime(10, 0), 'membership_ids' => [$m->id]]);

        $f = $this->attendance()['insights']['forecast'][0];

        $this->assertNull($f['expected']);
        $this->assertSame(0, $f['based_on']);
    }

    public function test_cost_per_attendee(): void
    {
        $m = $this->group();
        $open = ['event_start' => now()->addDays(10)->setTime(8, 0), 'event_end' => now()->addDays(10)->setTime(10, 0)];
        $e = Event::create(['name' => 'Fiesta', 'description' => 'x', 'location' => 'Hall', 'approved_budget' => 5000, 'membership_ids' => [$m->id]] + $open);
        EventExpense::create(['event_id' => $e->id, 'item' => 'Food', 'amount' => 3000]);
        $e = $this->endEvent($e);
        $people = [$this->person(20), $this->person(30), $this->person(40), $this->person(50)];
        $this->enroll($m, ...$people);
        foreach ($people as $n => $p) {
            $this->row($e, $p, $n < 3);   // 3 of 4 attended
        }

        $d = $this->actingAs($this->staff())->getJson('/reports/budget-summary')->assertOk()->json();

        $this->assertSame(3, $d['per_event'][0]['attended']);
        $this->assertEquals(1000.0, $d['per_event'][0]['cost_per_attendee']);
        $this->assertEquals(1000.0, $d['summary']['cost_per_attendee']);
    }

    public function test_usable_stock_and_storage_locations(): void
    {
        \App\Models\InventoryItem::create(['name' => 'Chairs', 'quantity' => 10, 'condition' => 'Good', 'good_quantity' => 8, 'poor_quantity' => 2, 'storage_location' => 'Hall']);
        \App\Models\InventoryItem::create(['name' => 'Tents', 'quantity' => 5, 'condition' => 'New', 'new_quantity' => 5, 'storage_location' => 'Hall']);

        $d = $this->actingAs($this->staff())->getJson('/reports/inventory-summary')->assertOk()->json();

        $this->assertSame(13, $d['summary']['usable_units']);               // 8 good + 5 new
        $this->assertEquals(86.7, $d['summary']['usable_percentage']);      // 13 of 15
        $this->assertSame([['label' => 'Hall', 'items' => 2, 'units' => 15]], $d['by_location']);
    }
}
