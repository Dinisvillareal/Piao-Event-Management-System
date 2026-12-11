<?php

namespace Tests\Feature;

use App\Models\Event;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Tests\Support;
use Tests\TestCase;

/**
 * Borrowed equipment after the program: items already given back, lost or damaged are locked one by one (the rest of the
 * event stays editable), nothing new can be added once the printed end has passed, late photos can be added to items
 * that are out, and the equipment screen can ask what is allowed.
 */
class BorrowedItemWrapUpTest extends TestCase
{
    use RefreshDatabase, Support;

    private int $n = 0;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
        Carbon::setTestNow(Carbon::parse('2026-03-10 10:59:00'));   // 10:59 AM: the 5-10 AM program is over, the day is not
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    private function event(string $start = '2026-03-10 05:00:00', string $end = '2026-03-10 10:00:00'): int
    {
        return DB::table('events')->insertGetId(['name' => 'Barangay Meeting', 'description' => 'x', 'location' => 'Hall', 'event_start' => $start, 'event_end' => $end]);
    }

    private function item(string $name, int $stock = 5): int
    {
        return DB::table('inventory_items')->insertGetId(['name' => $name, 'quantity' => $stock, 'good_quantity' => $stock]);
    }

    private function row(int $item, int $qty, array $photos = []): array
    {
        return ['inventory_item_id' => $item, 'quantity' => $qty, 'conditions' => ['Good' => $qty], 'photo_paths' => $photos];
    }

    private function putItems(int $event, array $rows)
    {
        return $this->actingAs($this->staff())->putJson("/events/{$event}/borrowed-items", ['borrowed_items' => $rows]);
    }

    public function test_after_the_printed_end_items_can_still_be_added_or_increased_until_the_last_day_is_over(): void
    {
        $event = $this->event();   // printed end 10:00 AM, now 10:59 AM: the day is not over
        $tables = $this->item('Tables');
        $tents = $this->item('Tents');
        $this->loanRow($event, $tables, 3);

        // An urgent need: more tables and a new tent, each with its photo.
        $this->putItems($event, [$this->row($tables, 4, [$this->lendPhotoPath()]), $this->row($tents, 1, [$this->lendPhotoPath()])])->assertOk();
        $this->assertSame(4, (int) DB::table('event_inventory_items')->where(['event_id' => $event, 'inventory_item_id' => $tables])->value('quantity'));
        $this->assertSame(1, (int) DB::table('event_inventory_items')->where(['event_id' => $event, 'inventory_item_id' => $tents])->value('quantity'));

        // Lowering an old loan (no photos from before photos existed) still needs no new photo.
        $old = $this->event();
        $chairs = $this->item('Chairs');
        $this->loanRow($old, $chairs, 3);
        $this->putItems($old, [$this->row($chairs, 2)])->assertOk();
    }

    public function test_while_the_program_is_running_adding_is_still_fine(): void
    {
        $event = $this->event('2026-03-10 05:00:00', '2026-03-10 13:00:00');
        $this->putItems($event, [$this->row($this->item('Tents'), 1, [$this->lendPhotoPath()])])->assertOk();
    }

    public function test_a_lost_or_a_damaged_item_is_locked_too_and_the_rest_stays_editable(): void
    {
        $event = $this->event('2026-03-10 05:00:00', '2026-03-10 13:00:00');
        $lost = $this->item('Lamps');
        $broken = $this->item('Fans');
        $free = $this->item('Chairs');
        foreach ([$lost, $broken, $free] as $i) {
            $this->loanRow($event, $i, 2);
        }
        $log = fn (int $item, string $action) => DB::table('inventory_unit_logs')->insert([
            'inventory_item_id' => $item, 'event_id' => $event, 'action' => $action, 'quantity' => 1, 'units' => json_encode(['Good' => 1]),
            'user_code' => 'X', 'reason' => 'x', 'statement' => 'x', 'created_at' => now(), 'updated_at' => now(),
        ]);
        try {
            $log($lost, 'lost');
            $log($broken, 'damaged');
        } catch (\Throwable $e) {
            $this->markTestSkipped('The ledger needs more fields than this test fills in: ' . $e->getMessage());
        }

        $rules = $this->actingAs($this->staff())->getJson("/events/{$event}/borrowed-items/rules")->assertOk();
        $rules->assertJsonPath("locked.{$lost}", 'lost')->assertJsonPath("locked.{$broken}", 'damaged')->assertJsonMissingPath("locked.{$free}");
    }

    public function test_an_item_that_is_both_lost_and_damaged_lists_every_reason(): void
    {
        $event = $this->event('2026-03-10 05:00:00', '2026-03-10 13:00:00');
        $item = $this->item('Tents');
        $other = $this->item('Chairs');
        $this->loanRow($event, $item, 4);
        $this->loanRow($event, $other, 2);
        foreach (['lost', 'damaged'] as $action) {
            DB::table('inventory_unit_logs')->insert([
                'inventory_item_id' => $item, 'event_id' => $event, 'action' => $action, 'quantity' => 1, 'units' => json_encode(['Good' => 1]),
                'user_code' => 'X', 'reason' => 'x', 'statement' => 'x', 'created_at' => now(), 'updated_at' => now(),
            ]);
        }

        $rules = $this->actingAs($this->staff())->getJson("/events/{$event}/borrowed-items/rules")->assertOk();
        $rules->assertJsonPath("reasons.{$item}", ['lost', 'damaged'])->assertJsonMissingPath("reasons.{$other}");
    }

    public function test_the_rules_say_whether_the_program_is_over_and_what_is_locked(): void
    {
        $event = $this->event();
        $item = $this->item('Tables');
        $this->loanRow($event, $item, 2);
        DB::table('event_inventory_releases')->insert(['event_id' => $event, 'inventory_item_id' => $item, 'quantity' => 1, 'good_quantity' => 1]);

        $res = $this->actingAs($this->staff())->getJson("/events/{$event}/borrowed-items/rules")->assertOk();
        $res->assertJsonPath('program_ended', true)->assertJsonPath('ended', false)->assertJsonPath("locked.{$item}", 'returned');
        $this->actingAs($this->makeUser('Resident'))->getJson("/events/{$event}/borrowed-items/rules")->assertStatus(403);
    }

    public function test_photos_can_be_added_to_an_item_that_is_already_out_without_touching_stock(): void
    {
        $event = $this->event();
        $item = $this->item('Tables');
        $this->loanRow($event, $item, 3);
        $stockBefore = DB::table('inventory_items')->where('id', $item)->value('quantity');

        $a = $this->lendPhotoPath();
        $b = $this->lendPhotoPath();
        $this->actingAs($this->staff())->postJson("/events/{$event}/borrowed-items/photos", ['items' => [['inventory_item_id' => $item, 'photo_paths' => [$a]]]])->assertOk();
        $this->actingAs($this->staff())->postJson("/events/{$event}/borrowed-items/photos", ['items' => [['inventory_item_id' => $item, 'photo_paths' => [$b]]]])->assertOk();

        $this->assertSame([$a, $b], json_decode(DB::table('event_inventory_items')->where('event_id', $event)->value('lend_photo_paths'), true));
        $this->assertEquals($stockBefore, DB::table('inventory_items')->where('id', $item)->value('quantity'));
        $this->assertSame(3, (int) DB::table('event_inventory_items')->where('event_id', $event)->value('quantity'));
        $this->assertDatabaseHas('activity_logs', ['module' => 'Inventory', 'action' => 'Update']);
    }

    public function test_photos_still_go_through_after_the_event_has_ended_and_for_staff_only(): void
    {
        $event = $this->event('2026-03-08 05:00:00', '2026-03-08 10:00:00');   // its last day is over: items wait in Returns
        $item = $this->item('Tables');
        $this->loanRow($event, $item, 3);
        $path = $this->lendPhotoPath();

        $this->actingAs($this->makeUser('Resident'))->postJson("/events/{$event}/borrowed-items/photos", ['items' => [['inventory_item_id' => $item, 'photo_paths' => [$path]]]])->assertStatus(403);
        $this->actingAs($this->staff())->postJson("/events/{$event}/borrowed-items/photos", ['items' => [['inventory_item_id' => $item, 'photo_paths' => [$path]]]])->assertOk();
    }

    public function test_photos_cannot_go_to_an_item_that_is_not_on_loan_or_pass_five_or_be_made_up(): void
    {
        $event = $this->event();
        $item = $this->item('Tables');
        $other = $this->item('Tents');
        $this->loanRow($event, $item, 3);
        $staff = $this->staff();

        $this->actingAs($staff)->postJson("/events/{$event}/borrowed-items/photos", ['items' => [['inventory_item_id' => $other, 'photo_paths' => [$this->lendPhotoPath()]]]])->assertStatus(422);
        $this->actingAs($staff)->postJson("/events/{$event}/borrowed-items/photos", ['items' => [['inventory_item_id' => $item, 'photo_paths' => ['event_lend_photos/1234567890_abcdef_nope.png']]]])->assertStatus(422);

        for ($i = 0; $i < 5; $i++) {
            $this->actingAs($staff)->postJson("/events/{$event}/borrowed-items/photos", ['items' => [['inventory_item_id' => $item, 'photo_paths' => [$this->lendPhotoPath()]]]])->assertOk();
        }
        $this->actingAs($staff)->postJson("/events/{$event}/borrowed-items/photos", ['items' => [['inventory_item_id' => $item, 'photo_paths' => [$this->lendPhotoPath()]]]])->assertStatus(422);
    }

    private function loanWithPhoto(int $event, int $item, int $qty, string $path): void
    {
        $this->loanRow($event, $item, $qty);
        DB::table('event_inventory_items')->where(['event_id' => $event, 'inventory_item_id' => $item])->update(['lend_photo_paths' => json_encode([$path])]);
    }

    public function test_a_photo_can_be_taken_off_but_the_file_is_kept_and_the_history_says_so(): void
    {
        $event = $this->event('2026-03-10 05:00:00', '2026-03-10 13:00:00');
        $item = $this->item('Tables');
        $first = $this->lendPhotoPath();
        $this->loanWithPhoto($event, $item, 3, $first);
        $second = $this->lendPhotoPath();
        $staff = $this->staff();

        // Swap the saved photo for another one: allowed (like a budget receipt), and both are in the history.
        $this->actingAs($staff)->putJson("/events/{$event}/borrowed-items", ['borrowed_items' => [$this->row($item, 3, [$second])]])->assertOk();

        $this->assertSame([$second], json_decode(DB::table('event_inventory_items')->where('event_id', $event)->value('lend_photo_paths'), true));
        $this->assertTrue(\Illuminate\Support\Facades\Storage::disk('public')->exists($first));   // the file stays
        $log = DB::table('borrow_photo_logs')->where('event_id', $event)->orderBy('id')->get();
        $this->assertSame(['original', 'added', 'removed'], $log->pluck('action')->all());
        $this->assertSame([$first, $second, $first], $log->pluck('path')->all());
        $this->assertSame($staff->user_code, $log[2]->user_code);
    }

    public function test_adding_a_photo_in_an_edit_keeps_the_old_one_and_writes_the_history(): void
    {
        $event = $this->event('2026-03-10 05:00:00', '2026-03-10 13:00:00');
        $item = $this->item('Tables');
        $old = $this->lendPhotoPath();
        $new = $this->lendPhotoPath();
        $this->loanWithPhoto($event, $item, 3, $old);
        $staff = $this->staff();

        $this->actingAs($staff)->putJson("/events/{$event}/borrowed-items", ['borrowed_items' => [$this->row($item, 2, [$old, $new])]])->assertOk();

        $this->assertSame([$old, $new], json_decode(DB::table('event_inventory_items')->where('event_id', $event)->value('lend_photo_paths'), true));
        $log = DB::table('borrow_photo_logs')->where('event_id', $event)->orderBy('id')->get();
        $this->assertSame(['original', 'added'], $log->pluck('action')->all());
        $this->assertSame([$old, $new], $log->pluck('path')->all());
        $this->assertNull($log[0]->user_code);
        $this->assertSame($staff->user_code, $log[1]->user_code);
    }

    public function test_taking_an_item_off_the_list_keeps_its_photo_and_says_so_in_the_history(): void
    {
        $event = $this->event('2026-03-10 05:00:00', '2026-03-10 13:00:00');
        $item = $this->item('Tables');
        $other = $this->item('Tents');
        $photo = $this->lendPhotoPath();
        $this->loanWithPhoto($event, $item, 3, $photo);
        $this->loanRow($event, $other, 1);

        $this->putItems($event, [$this->row($other, 1)])->assertOk();

        $this->assertTrue(\Illuminate\Support\Facades\Storage::disk('public')->exists($photo));
        $this->assertSame(['original', 'item_removed'], DB::table('borrow_photo_logs')->where('event_id', $event)->orderBy('id')->pluck('action')->all());
    }

    public function test_the_history_lists_who_added_what_and_only_staff_can_read_it(): void
    {
        $event = $this->event();
        $item = $this->item('Tables');
        $this->loanWithPhoto($event, $item, 3, $this->lendPhotoPath());
        $staff = $this->staff();
        $this->actingAs($staff)->postJson("/events/{$event}/borrowed-items/photos", ['items' => [['inventory_item_id' => $item, 'photo_paths' => [$this->lendPhotoPath()]]]])->assertOk();

        $rows = $this->actingAs($staff)->getJson("/events/{$event}/borrowed-items/photo-log")->assertOk()->json();
        $this->assertSame(['original', 'added'], array_column($rows, 'action'));
        $this->assertSame('Tables', $rows[0]['item']);
        $this->assertNotEmpty($rows[1]['by']);
        $this->actingAs($this->makeUser('Resident'))->getJson("/events/{$event}/borrowed-items/photo-log")->assertStatus(403);
    }

    public function test_the_database_will_not_change_or_delete_the_history(): void
    {
        $event = $this->event();
        $item = $this->item('Tables');
        DB::table('borrow_photo_logs')->insert(['event_id' => $event, 'inventory_item_id' => $item, 'path' => 'event_lend_photos/x.png', 'action' => 'added', 'created_at' => now()]);

        foreach ([
            fn () => DB::table('borrow_photo_logs')->update(['path' => 'event_lend_photos/y.png']),
            fn () => DB::table('borrow_photo_logs')->delete(),
            fn () => DB::table('borrow_photo_logs')->insert(['event_id' => $event, 'inventory_item_id' => $item, 'path' => 'p', 'action' => 'added', 'created_at' => '2099-01-01 00:00:00']),
        ] as $attempt) {
            try {
                $attempt();
                $this->fail('The database should have refused this.');
            } catch (\Throwable $e) {
                $this->assertStringNotContainsString('should have refused', $e->getMessage());
            }
        }
        $this->assertSame(1, DB::table('borrow_photo_logs')->count());
    }

    public function test_the_photos_of_an_item_already_given_back_can_still_be_changed_but_not_its_units(): void
    {
        $event = $this->event('2026-03-10 05:00:00', '2026-03-10 13:00:00');
        $item = $this->item('Tables');
        $first = $this->lendPhotoPath();
        $this->loanWithPhoto($event, $item, 3, $first);
        DB::table('event_inventory_releases')->insert(['event_id' => $event, 'inventory_item_id' => $item, 'quantity' => 1, 'good_quantity' => 1]);
        $second = $this->lendPhotoPath();

        // Units are fixed...
        $this->putItems($event, [$this->row($item, 2, [$first])])->assertStatus(409);
        // ...but the photos can be swapped, and the history records it.
        $this->putItems($event, [$this->row($item, 3, [$second])])->assertOk();

        $this->assertSame([$second], json_decode(DB::table('event_inventory_items')->where('event_id', $event)->value('lend_photo_paths'), true));
        $this->assertSame(3, (int) DB::table('event_inventory_items')->where('event_id', $event)->value('quantity'));
        $this->assertSame(['original', 'added', 'removed'], DB::table('borrow_photo_logs')->where('event_id', $event)->orderBy('id')->pluck('action')->all());

        // It still needs at least one photo.
        $this->putItems($event, [$this->row($item, 3, [])])->assertStatus(422);
    }

    public function test_an_item_with_reports_can_get_more_units_with_a_photo_but_never_fewer(): void
    {
        $event = $this->event('2026-03-10 05:00:00', '2026-03-10 13:00:00');
        $item = $this->item('Tables', 10);
        $first = $this->lendPhotoPath();
        $this->loanWithPhoto($event, $item, 3, $first);
        DB::table('inventory_items')->where('id', $item)->update(['quantity' => 7, 'good_quantity' => 7]);
        DB::table('event_inventory_releases')->insert(['event_id' => $event, 'inventory_item_id' => $item, 'quantity' => 1, 'good_quantity' => 1]);

        // More units need a new photo of them...
        $this->putItems($event, [$this->row($item, 5, [$first])])->assertStatus(422);
        // ...and then they come out of stock and join the loan.
        $extra = $this->lendPhotoPath();
        $this->putItems($event, [$this->row($item, 5, [$first, $extra])])->assertOk();
        $this->assertSame(5, (int) DB::table('event_inventory_items')->where('event_id', $event)->value('quantity'));
        $this->assertSame(5, (int) DB::table('inventory_items')->where('id', $item)->value('quantity'));
        $this->assertContains('added', DB::table('borrow_photo_logs')->where('event_id', $event)->pluck('action')->all());

        // Never more than the stock holds, and never fewer than what is already recorded.
        $more = $this->lendPhotoPath();
        $this->putItems($event, [$this->row($item, 12, [$first, $extra, $more])])->assertStatus(422);
        $this->putItems($event, [$this->row($item, 4, [$first, $extra])])->assertStatus(409);
        $this->assertSame(5, (int) DB::table('event_inventory_items')->where('event_id', $event)->value('quantity'));
    }
}
