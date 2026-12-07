<?php

namespace Tests\Feature;

use App\Models\Event;
use App\Models\Notification;
use App\Services\SmsService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Support;
use Tests\TestCase;

/**
 * Cancelling an event (archiving it with a written reason) and postponing it (changing its date) both reach the
 * members in words: the cancel notice carries the reason, and a moved event says where it moved from and to.
 */
class EventCancelAndRescheduleNoticeTest extends TestCase
{
    use RefreshDatabase, Support;

    /** Hours from tomorrow 00:00, so the tests never depend on the clock. */
    private function at(float $hour, int $days = 1): string
    {
        return now()->addDays($days)->startOfDay()->addMinutes((int) round($hour * 60))->toDateTimeString();
    }

    private function payload(array $extra = []): array
    {
        return array_merge([
            'name' => 'Clean-up Drive', 'description' => 'x', 'location' => 'Covered Court',
            'event_start' => $this->at(8), 'event_end' => $this->at(10),
            'notification_message' => 'Bring gloves.',
        ], $extra);
    }

    private function posted(): array
    {
        $staff = $this->staff();
        $resident = $this->makeUser('Resident');
        $id = $this->actingAs($staff)->postJson('/events', $this->payload())->assertSuccessful()->json('event.id');

        return [$staff, $resident, Event::findOrFail($id)];
    }

    public function test_the_cancel_notice_carries_the_written_reason(): void
    {
        [$staff, $resident, $event] = $this->posted();

        $this->actingAs($staff)->deleteJson("/events/{$event->id}", ['reason' => 'Typhoon warning'])->assertOk();

        $note = Notification::where('event_id', $event->id)->where('user_id', $resident->id)->firstOrFail();
        $this->assertSame('event_deleted', $note->type);
        $this->assertStringStartsWith('Event Cancelled:', $note->title);
        $this->assertStringContainsString('Reason: Typhoon warning', $note->message);
    }

    public function test_a_moved_event_says_where_it_moved_from_and_to(): void
    {
        [$staff, $resident, $event] = $this->posted();

        $this->actingAs($staff)->putJson("/events/{$event->id}", $this->payload([
            'event_start' => $this->at(8, 8), 'event_end' => $this->at(10, 8),
        ]))->assertOk();

        $note = Notification::where('event_id', $event->id)->where('user_id', $resident->id)->firstOrFail();
        $this->assertSame('event_updated', $note->type);
        $this->assertStringStartsWith('Event Rescheduled:', $note->title);
        $from = \Illuminate\Support\Carbon::parse($this->at(8))->format('M j, Y g:i A');
        $to = \Illuminate\Support\Carbon::parse($this->at(8, 8))->format('M j, Y g:i A');
        $this->assertStringContainsString("Moved from {$from} to {$to}.", $note->message);
    }

    public function test_a_changed_venue_is_named_and_a_message_only_edit_is_just_updated(): void
    {
        [$staff, $resident, $event] = $this->posted();

        $this->actingAs($staff)->putJson("/events/{$event->id}", $this->payload(['location' => 'Barangay Hall']))->assertOk();
        $note = Notification::where('event_id', $event->id)->where('user_id', $resident->id)->firstOrFail();
        $this->assertStringStartsWith('Event Updated:', $note->title);   // the date did not move
        $this->assertStringContainsString('Venue changed from Covered Court to Barangay Hall.', $note->message);

        $this->actingAs($staff)->putJson("/events/{$event->id}", $this->payload(['location' => 'Barangay Hall', 'notification_message' => 'Bring water.']))->assertOk();
        $note->refresh();
        $this->assertStringStartsWith('Event Updated:', $note->title);
        $this->assertStringNotContainsString('Moved from', $note->message);
        $this->assertStringContainsString('Bring water.', $note->message);
    }

    /** Every SMS text sent while $do runs. */
    private function smsSentDuring(callable $do): array
    {
        $sent = [];
        $this->mock(SmsService::class)->shouldReceive('broadcastToAllHouseholdHeads')
            ->andReturnUsing(function ($eventId, $text) use (&$sent) { $sent[] = $text; return []; });
        $do();

        return $sent;
    }

    public function test_the_sms_for_a_cancelled_event_carries_the_reason(): void
    {
        [$staff, , $event] = $this->posted();

        $sent = $this->smsSentDuring(fn () => $this->actingAs($staff)->deleteJson("/events/{$event->id}", ['reason' => 'Typhoon warning'])->assertOk());

        $this->assertCount(1, $sent);
        $this->assertStringStartsWith('CANCELLED: Clean-up Drive', $sent[0]);
        $this->assertStringContainsString('Reason: Typhoon warning', $sent[0]);
    }

    public function test_the_sms_for_a_moved_event_says_rescheduled_and_where_it_moved(): void
    {
        [$staff, , $event] = $this->posted();

        $sent = $this->smsSentDuring(fn () => $this->actingAs($staff)->putJson("/events/{$event->id}", $this->payload([
            'event_start' => $this->at(8, 8), 'event_end' => $this->at(10, 8),
        ]))->assertOk());

        $this->assertCount(1, $sent);
        $this->assertStringStartsWith('RESCHEDULED: Clean-up Drive', $sent[0]);
        $this->assertStringContainsString('Moved from', $sent[0]);
    }
}
