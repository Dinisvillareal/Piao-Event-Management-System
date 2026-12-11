<?php

namespace Tests\Feature;

use App\Models\Event;
use App\Models\EventAttendance;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Support;
use Tests\TestCase;

/** Attendance history never lists a "(deleted event)" row: records of deleted or cancelled events are left out. */
class DeletedEventHiddenInHistoryTest extends TestCase
{
    use RefreshDatabase, Support;

    private function makeEvent(array $a): Event
    {
        return Event::create($a + [
            'description' => 'x', 'location' => 'Hall',
            'call_time_start' => $a['event_start']->copy()->subHour(), 'call_time_end' => $a['event_end']->copy()->addHour(),
        ]);
    }

    private function seedHistory(): array
    {
        $resident = $this->makeUser('Resident');
        $staff = $this->staff();

        $live = $this->makeEvent(['name' => 'Live Assembly', 'event_start' => now()->subDays(3), 'event_end' => now()->subDays(3)->addHours(2)]);
        $gone = $this->makeEvent(['name' => 'Cancelled Fiesta', 'event_start' => now()->subDays(2), 'event_end' => now()->subDays(2)->addHours(2)]);

        foreach ([$live, $gone] as $e) {
            EventAttendance::where('event_id', $e->id)->where('user_id', $resident->id)->delete();
            EventAttendance::create(['event_id' => $e->id, 'user_id' => $resident->id, 'time_in' => $e->event_start, 'time_out' => $e->event_end, 'status' => 'complete']);
        }
        // one more record of the deleted event with nothing scanned (the old empty "Missed" row)
        $this->archived($gone);

        return [$resident, $staff, $live, $gone];
    }

    public function test_staff_history_leaves_out_deleted_events(): void
    {
        [$resident, $staff] = $this->seedHistory();

        $rows = $this->actingAs($staff)->getJson("/attendance/{$resident->id}")->assertOk()->json();

        $this->assertCount(1, $rows);
        $this->assertSame('Live Assembly', $rows[0]['eventTitle']);
        $this->assertFalse($rows[0]['isEventDeleted']);
    }

    public function test_member_paged_history_leaves_out_deleted_events(): void
    {
        [$resident, , , $gone] = $this->seedHistory();

        $res = $this->actingAs($resident)->getJson("/attendance/{$resident->id}?paged=1")->assertOk()->json();
        $titles = array_column($res['data'], 'eventTitle');

        $this->assertContains('Live Assembly', $titles);
        $this->assertNotContains('', $titles);
        $this->assertCount(1, $res['data']);
        $this->assertNotContains($gone->name, $titles);
    }
}
