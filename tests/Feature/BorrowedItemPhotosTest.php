<?php

namespace Tests\Feature;

use App\Models\Event;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Tests\Support;
use Tests\TestCase;

/**
 * Every item lent to an event carries 1 to 5 photos of how it looked as it left. They are uploaded first
 * (POST /events/borrowed-items/photo), the borrow form sends their paths, and the Returns page shows them.
 */
class BorrowedItemPhotosTest extends TestCase
{
    use RefreshDatabase, Support;

    private int $n = 0;

    private function item(int $stock = 10): int
    {
        return DB::table('inventory_items')->insertGetId(['name' => 'Tents ' . ++$this->n, 'quantity' => $stock, 'good_quantity' => $stock]);
    }

    private function eventBody(array $borrowed): array
    {
        return [
            'name' => 'Clean-up ' . ++$this->n, 'description' => 'Drive', 'location' => 'Plaza ' . $this->n,
            'event_start' => now()->addHours(4)->toDateTimeString(), 'event_end' => now()->addHours(6)->toDateTimeString(),
            'call_time_start' => now()->addHour()->toDateTimeString(), 'call_time_end' => now()->addHours(7)->toDateTimeString(),
            'borrowed_items' => $borrowed,
        ];
    }

    private function row(int $item, int $qty, array $photos): array
    {
        return ['inventory_item_id' => $item, 'quantity' => $qty, 'conditions' => ['Good' => $qty], 'photo_paths' => $photos];
    }

    public function test_a_photo_is_uploaded_and_its_path_comes_back(): void
    {
        Storage::fake('public');
        $res = $this->actingAs($this->staff())->post('/events/borrowed-items/photo', ['photo' => $this->fakeImage('tent.png')], ['Accept' => 'application/json'])->assertStatus(201);

        $this->assertMatchesRegularExpression('#^event_lend_photos/\d{10}_[A-Za-z0-9]{6}_tent\.png$#', $res->json('path'));
        Storage::disk('public')->assertExists($res->json('path'));
        $this->assertNotEmpty($res->json('url'));
    }

    public function test_only_staff_can_upload_and_only_a_jpg_or_png(): void
    {
        Storage::fake('public');
        $this->actingAs($this->makeUser('Resident'))->post('/events/borrowed-items/photo', ['photo' => $this->fakeImage()], ['Accept' => 'application/json'])->assertStatus(403);
        $this->actingAs($this->staff())->post('/events/borrowed-items/photo', ['photo' => UploadedFile::fake()->create('x.pdf', 10, 'application/pdf')], ['Accept' => 'application/json'])->assertStatus(422);
    }

    public function test_an_event_cannot_be_created_with_a_borrowed_item_that_has_no_photo(): void
    {
        $item = $this->item();
        $res = $this->actingAs($this->staff())->postJson('/events', $this->eventBody([$this->row($item, 2, [])]));

        $res->assertStatus(422);
        $this->assertSame('Attach at least one photo of each borrowed item (up to 5).', $res->json('message'));
        $this->assertSame(0, Event::count());
        $this->assertSame(10, (int) DB::table('inventory_items')->where('id', $item)->value('quantity'));   // nothing left the shelf
    }

    public function test_the_photos_are_saved_with_the_borrow_and_reach_the_returns_page(): void
    {
        $item = $this->item();
        $paths = [$this->lendPhotoPath(), $this->lendPhotoPath()];

        $this->actingAs($this->staff())->postJson('/events', $this->eventBody([$this->row($item, 2, $paths)]))->assertStatus(201);

        $borrow = DB::table('event_inventory_items')->where('inventory_item_id', $item)->first();
        $this->assertSame($paths, json_decode($borrow->lend_photo_paths, true));

        // Once the event has ended without the item coming back, Returns lists it with its photos.
        DB::table('events')->update(['event_start' => now()->subDays(3), 'event_end' => now()->subDays(2), 'call_time_start' => null, 'call_time_end' => null]);
        $rows = $this->actingAs($this->staff())->getJson('/events/overdue-borrows')->assertOk()->json();
        $this->assertCount(2, $rows[0]['items'][0]['lend_photo_urls']);
    }

    public function test_more_than_five_photos_a_made_up_path_or_a_missing_file_is_refused(): void
    {
        $item = $this->item();
        $s = $this->staff();
        $six = array_map(fn () => $this->lendPhotoPath(), range(1, 6));

        $this->actingAs($s)->postJson('/events', $this->eventBody([$this->row($item, 1, $six)]))->assertStatus(422);

        foreach (['hello.png', '../.env', 'inventory_photos/1731900000_Ab3xYz_a.png', 'event_lend_photos/1731900000_Ab3xYz_never-uploaded.png'] as $bad) {
            $res = $this->actingAs($s)->postJson('/events', $this->eventBody([$this->row($item, 1, [$bad])]));
            $res->assertStatus(422);
            $this->assertSame('One of the photos of the borrowed items is not valid. Upload it again.', $res->json('message'), $bad);
        }
        $this->assertSame(0, Event::count());
    }

    public function test_every_item_needs_its_own_photo(): void
    {
        $a = $this->item();
        $b = $this->item();

        $this->actingAs($this->staff())->postJson('/events', $this->eventBody([
            $this->row($a, 1, [$this->lendPhotoPath()]),
            $this->row($b, 1, []),
        ]))->assertStatus(422);
        $this->assertSame(0, Event::count());
    }

    public function test_editing_keeps_the_photos_and_deletes_the_ones_that_were_dropped(): void
    {
        Storage::fake('public');
        $item = $this->item();
        $s = $this->staff();
        $keep = $this->uploaded();
        $drop = $this->uploaded();

        $id = $this->actingAs($s)->postJson('/events', $this->eventBody([$this->row($item, 2, [$keep, $drop])]))->assertStatus(201)->json('event.id');

        $body = $this->eventBody([$this->row($item, 2, [$keep])]);
        $this->actingAs($s)->putJson("/events/{$id}", $body)->assertOk();

        $this->assertSame([$keep], json_decode(DB::table('event_inventory_items')->where('event_id', $id)->value('lend_photo_paths'), true));
        Storage::disk('public')->assertExists($keep);
        Storage::disk('public')->assertMissing($drop);
    }

    private function uploaded(): string
    {
        return $this->actingAs($this->staff())->post('/events/borrowed-items/photo', ['photo' => $this->fakeImage('p' . ++$this->n . '.png')], ['Accept' => 'application/json'])->assertStatus(201)->json('path');
    }

    public function test_an_item_lent_before_photos_existed_can_stay_or_shrink_without_a_photo_but_not_grow(): void
    {
        $item = $this->item(10);
        $s = $this->staff();
        $event = DB::table('events')->insertGetId([
            'name' => 'Old event', 'description' => 'x', 'location' => 'Hall', 'event_start' => now()->subHour(), 'event_end' => now()->addHours(3),
        ]);
        $this->loanRow($event, $item, 3);                                    // no photos: lent before this feature

        // Same units, no photo: still accepted (the equipment-only route works while the event runs).
        $this->actingAs($s)->putJson("/events/{$event}/borrowed-items", ['borrowed_items' => [$this->row($item, 3, [])]])->assertOk();

        // Taking some back (fewer units) corrects the record, so it needs no photo either.
        $this->actingAs($s)->putJson("/events/{$event}/borrowed-items", ['borrowed_items' => [$this->row($item, 2, [])]])->assertOk();

        // Taking MORE than was lent is a new hand-out and needs a photo.
        $this->actingAs($s)->putJson("/events/{$event}/borrowed-items", ['borrowed_items' => [$this->row($item, 4, [])]])->assertStatus(422);
        $this->actingAs($s)->putJson("/events/{$event}/borrowed-items", ['borrowed_items' => [$this->row($item, 4, [$this->lendPhotoPath()])]])->assertOk();
    }

    public function test_the_database_refuses_a_lend_photo_that_is_not_a_jpg_or_png_the_app_saved(): void
    {
        $item = $this->item();
        $event = DB::table('events')->insertGetId(['name' => 'E', 'description' => 'x', 'location' => 'Hall', 'event_start' => now()->addDay(), 'event_end' => now()->addDays(2)]);

        $this->expectException(\Illuminate\Database\QueryException::class);
        DB::table('event_inventory_items')->insert([
            'event_id' => $event, 'inventory_item_id' => $item, 'quantity' => 1, 'good_quantity' => 1,
            'lend_photo_paths' => json_encode(['event_lend_photos/not-the-app-shape.gif']),
        ]);
    }
}
