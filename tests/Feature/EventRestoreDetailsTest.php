<?php

namespace Tests\Feature;

use App\Models\Event;
use App\Models\Notification;
use App\Services\SmsService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Mockery;
use Tests\Support;
use Tests\TestCase;

/**
 * Bringing an event back from the Archive: the venue, the message to members and the description can be corrected on the
 * way, a field that is not sent stays as it was, and the SMS (and the in-app notice) carry the venue and the message.
 */
class EventRestoreDetailsTest extends TestCase
{
    use RefreshDatabase, Support;

    private function archivedEvent(array $extra = []): Event
    {
        $e = Event::create(array_merge([
            'name' => 'Clean-up Drive', 'description' => 'Old description', 'location' => 'Barangay Hall',
            'notification_message' => 'Old message',
            'event_start' => now()->addDays(2), 'event_end' => now()->addDays(2)->addHours(2),
        ], $extra));
        $this->actingAs($this->staff())->deleteJson("/events/{$e->id}", ['reason' => 'Test reason'])->assertOk();

        return $e;
    }

    private function restore(Event $e, array $extra = [])
    {
        return $this->actingAs($this->staff())->postJson('/api/archive/restore', array_merge(['reason' => 'Test reason', 'type' => 'event', 'id' => $e->id], $extra));
    }

    public function test_the_venue_message_and_description_can_be_changed_while_restoring(): void
    {
        $e = $this->archivedEvent();
        Notification::create(['user_id' => $this->makeUser('Resident')->id, 'event_id' => $e->id, 'type' => 'event_deleted', 'title' => 'Event Cancelled: Clean-up Drive', 'message' => 'm', 'read' => false]);

        $sms = [];
        $this->mock(SmsService::class)->shouldReceive('broadcastToAllHouseholdHeads')
            ->andReturnUsing(function ($eventId, $text) use (&$sms) { $sms[] = $text; return []; });

        $this->restore($e, ['location' => 'Covered Court', 'notification_message' => 'Bring umbrellas', 'description' => 'New description'])->assertOk();

        $e->refresh();
        $this->assertSame('Covered Court', $e->location);
        $this->assertSame('Bring umbrellas', $e->notification_message);
        $this->assertSame('New description', $e->description);

        $this->assertCount(1, $sms);
        $this->assertStringContainsString('Covered Court', $sms[0]);
        $this->assertStringContainsString('Bring umbrellas', $sms[0]);

        $note = Notification::where('event_id', $e->id)->firstOrFail();
        $this->assertStringContainsString('Venue: Covered Court.', $note->message);
    }

    public function test_a_field_that_is_not_sent_stays_as_it_was(): void
    {
        $e = $this->archivedEvent();

        $this->restore($e)->assertOk();

        $e->refresh();
        $this->assertSame('Barangay Hall', $e->location);
        $this->assertSame('Old message', $e->notification_message);
        $this->assertSame('Old description', $e->description);
    }

    public function test_the_message_is_optional_and_can_be_cleared(): void
    {
        $e = $this->archivedEvent();

        $this->restore($e, ['notification_message' => ''])->assertOk();

        $this->assertNull($e->refresh()->notification_message);
    }

    public function test_an_empty_venue_or_description_and_a_too_long_message_are_refused(): void
    {
        $e = $this->archivedEvent();

        $this->restore($e, ['location' => ''])->assertStatus(422);
        $this->restore($e, ['description' => '  '])->assertStatus(422);
        $this->restore($e, ['notification_message' => str_repeat('x', 501)])->assertStatus(422);

        $this->assertNotNull(Event::withTrashed()->find($e->id)->deleted_at, 'still archived');
    }

    public function test_a_venue_that_another_event_holds_at_that_time_is_refused(): void
    {
        $e = $this->archivedEvent();
        Event::create([
            'name' => 'Basketball League', 'description' => 'x', 'location' => 'Covered Court',
            'event_start' => $e->event_start, 'event_end' => $e->event_end,
        ]);

        $this->restore($e, ['location' => 'covered-court'])->assertStatus(422)->assertJsonFragment(['message' => '"covered-court" is already booked for "Basketball League" during that time. Please choose a different venue.']);

        $this->assertNotNull(Event::withTrashed()->find($e->id)->deleted_at);
    }

    public function test_an_event_whose_date_passed_in_the_archive_can_be_restored_with_a_new_date(): void
    {
        $e = $this->archivedEvent();
        // Its date passes while it sits in the Archive.
        \Illuminate\Support\Facades\DB::table('events')->where('id', $e->id)->update([
            'event_start' => now()->subDays(3)->toDateTimeString(), 'event_end' => now()->subDays(3)->addHours(2)->toDateTimeString(),
        ]);

        $newStart = now()->addDays(5)->setTime(8, 0);
        $this->restore($e, ['event_start' => $newStart->toDateTimeString(), 'event_end' => $newStart->copy()->addHours(2)->toDateTimeString()])->assertOk();

        $e->refresh();
        $this->assertNull($e->deleted_at);
        $this->assertSame($newStart->toDateTimeString(), $e->event_start->toDateTimeString());
    }

    public function test_an_upcoming_archived_event_can_be_moved_to_a_new_date_and_time_while_restoring(): void
    {
        $e = $this->archivedEvent();
        $newStart = now()->addDays(9)->setTime(13, 0);
        $newEnd = $newStart->copy()->setTime(16, 30);

        $this->restore($e, ['event_start' => $newStart->toDateTimeString(), 'event_end' => $newEnd->toDateTimeString()])->assertOk();

        $e->refresh();
        $this->assertNull($e->deleted_at);
        $this->assertSame($newStart->toDateTimeString(), $e->event_start->toDateTimeString());
        $this->assertSame($newEnd->toDateTimeString(), $e->event_end->toDateTimeString());
    }

    public function test_an_upcoming_archived_event_keeps_its_schedule_when_none_is_sent(): void
    {
        $e = $this->archivedEvent();
        $start = $e->event_start->toDateTimeString();
        $end = $e->event_end->toDateTimeString();

        $this->restore($e)->assertOk();

        $e->refresh();
        $this->assertSame($start, $e->event_start->toDateTimeString());
        $this->assertSame($end, $e->event_end->toDateTimeString());
    }

    public function test_a_new_schedule_in_the_past_or_ending_before_it_starts_is_refused(): void
    {
        $e = $this->archivedEvent();

        $this->restore($e, ['event_start' => now()->subHour()->toDateTimeString(), 'event_end' => now()->addHour()->toDateTimeString()])->assertStatus(422);
        $this->restore($e, ['event_start' => now()->addDays(3)->toDateTimeString(), 'event_end' => now()->addDays(3)->subHour()->toDateTimeString()])->assertStatus(422);

        $this->assertNotNull(Event::withTrashed()->find($e->id)->deleted_at);
    }

    public function test_the_venue_is_checked_at_the_new_time_when_an_upcoming_event_is_moved(): void
    {
        $e = $this->archivedEvent();
        $newStart = now()->addDays(12)->setTime(9, 0);
        Event::create([
            'name' => 'Basketball League', 'description' => 'x', 'location' => 'Barangay Hall',
            'event_start' => $newStart->copy()->subHour(), 'event_end' => $newStart->copy()->addHours(3),
        ]);

        $this->restore($e, ['event_start' => $newStart->toDateTimeString(), 'event_end' => $newStart->copy()->addHours(2)->toDateTimeString()])->assertStatus(422);

        $this->assertNotNull(Event::withTrashed()->find($e->id)->deleted_at);
    }
}
