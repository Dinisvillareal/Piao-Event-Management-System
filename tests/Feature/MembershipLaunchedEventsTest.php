<?php

namespace Tests\Feature;

use App\Models\Event;
use App\Models\Membership;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Tests\Support;
use Tests\TestCase;

/** Each membership card lists the events launched for that group, and only those. */
class MembershipLaunchedEventsTest extends TestCase
{
    use RefreshDatabase, Support;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
    }

    private function event(string $name, array $groups, $start): Event
    {
        return Event::create([
            'name' => $name, 'description' => 'x', 'location' => 'Hall',
            'event_start' => $start, 'event_end' => (clone $start)->addHours(2),
            'membership_ids' => $groups,
        ]);
    }

    private function card(string $name)
    {
        $res = $this->actingAs($this->staff())->getJson('/api/memberships?paged=1&per_page=50')->assertOk();
        return collect($res->json('data'))->firstWhere('name', $name);
    }

    private function listed(Membership $m)
    {
        return $this->actingAs($this->staff())->getJson("/memberships/{$m->id}/events?per_page=50")->assertOk()->json('data');
    }

    public function test_the_card_carries_the_count_and_the_modal_lists_only_events_that_target_the_group(): void
    {
        $seniors = Membership::create(['name' => 'Seniors', 'description' => 'x']);
        $pwd = Membership::create(['name' => 'PWD', 'description' => 'x']);

        $this->event('Senior Pension Day', [$seniors->id], now()->addDays(3));
        $this->event('Seniors and PWD Checkup', [$seniors->id, $pwd->id], now()->addDays(5));
        $this->event('Barangay Clean-up', [], now()->addDays(2));            // open to everyone: no single group
        $this->event('PWD Livelihood', [$pwd->id], now()->subDays(10));

        $this->assertSame(2, $this->card('Seniors')['events_count']);
        $this->assertSame(2, $this->card('PWD')['events_count']);

        $this->assertSame(['Seniors and PWD Checkup', 'Senior Pension Day'], array_column($this->listed($seniors), 'name'));
        $this->assertSame(['Seniors and PWD Checkup', 'PWD Livelihood'], array_column($this->listed($pwd), 'name'));
    }

    public function test_a_group_with_no_event_has_a_zero_count_and_an_empty_list(): void
    {
        $g = Membership::create(['name' => 'Solo Parent', 'description' => 'x']);
        $this->assertSame(0, $this->card('Solo Parent')['events_count']);
        $this->assertSame([], $this->listed($g));
    }

    public function test_the_modal_lists_every_event_newest_first_with_a_status(): void
    {
        $g = Membership::create(['name' => '4Ps', 'description' => 'x']);
        $this->event('Old', [$g->id], now()->subDays(30));
        $this->event('Mid', [$g->id], now()->subDays(10));
        $this->event('Soon', [$g->id], now()->addDays(4));
        $this->event('Later', [$g->id], now()->addDays(9));

        $rows = $this->listed($g);
        $this->assertSame(4, $this->card('4Ps')['events_count']);
        $this->assertSame(['Later', 'Soon', 'Mid', 'Old'], array_column($rows, 'name'));
        $this->assertSame(['upcoming', 'upcoming', 'ended', 'ended'], array_column($rows, 'status'));
    }

    public function test_deleted_events_are_not_listed(): void
    {
        $g = Membership::create(['name' => 'Youth', 'description' => 'x']);
        $e = $this->event('Gone', [$g->id], now()->addDays(2));
        $e->update(['deleted_by' => 'Staff']);
        $e->delete();

        $this->assertSame(0, $this->card('Youth')['events_count']);
        $this->assertSame([], $this->listed($g));
    }

    public function test_residents_cannot_open_the_events_list(): void
    {
        $g = Membership::create(['name' => 'Youth', 'description' => 'x']);
        $this->actingAs($this->makeUser('Resident'))->getJson("/memberships/{$g->id}/events")->assertStatus(403);
    }

    public function test_the_modal_list_is_paged_five_at_a_time(): void
    {
        $g = Membership::create(['name' => 'Big Group', 'description' => 'x']);
        foreach (range(1, 12) as $i) {
            $this->event("Event {$i}", [$g->id], now()->addDays($i));
        }
        $s = $this->staff();

        $p1 = $this->actingAs($s)->getJson("/memberships/{$g->id}/events")->assertOk()->json();
        $this->assertCount(5, $p1['data']);
        $this->assertSame(12, $p1['meta']['total']);
        $this->assertSame(3, $p1['meta']['last_page']);
        $this->assertSame('Event 12', $p1['data'][0]['name']);

        $p3 = $this->actingAs($s)->getJson("/memberships/{$g->id}/events?page=3")->assertOk()->json();
        $this->assertSame(['Event 2', 'Event 1'], array_column($p3['data'], 'name'));
        $this->assertSame(3, $p3['meta']['page']);
    }
}
