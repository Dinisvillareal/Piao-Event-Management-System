<?php

namespace Tests\Feature;

use App\Models\ActivityLog;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Tests\Support;
use Tests\TestCase;

/** The slip code is never shown on screen, so every step of its life is written to the activity log. */
class ActivationSlipAuditTest extends TestCase
{
    use RefreshDatabase, Support;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
    }

    private function issue(User $staff): User
    {
        $res = $this->actingAs($staff)->postJson('/users', [
            'first_name' => 'Juan', 'last_name' => 'Dela Cruz', 'contact_number' => '09171234567', 'role' => 'Resident',
            'has_account' => true, 'birth_date' => '1990-05-05',
        ])->assertStatus(201);

        return User::where('user_code', $res->json('activation_slip.user_code'))->firstOrFail();
    }

    private function outcome(User $by, User $slipFor, string $outcome)
    {
        return $this->actingAs($by)->postJson('/users/activation-slip/outcome', ['user_code' => $slipFor->user_code, 'outcome' => $outcome]);
    }

    public function test_issuing_a_slip_is_logged_as_issued_not_printed(): void
    {
        $staff = $this->staff();
        $user = $this->issue($staff);

        $log = ActivityLog::where('action', 'Activation Slip')->latest('id')->first();
        $this->assertNotNull($log);
        $this->assertStringContainsString("Issued an activation slip for {$user->user_code}", $log->description);
    }

    public function test_opening_the_print_dialog_and_confirming_are_logged_once_each(): void
    {
        $staff = $this->staff();
        $user = $this->issue($staff);

        $this->outcome($staff, $user, 'print_opened')->assertNoContent();
        $this->outcome($staff, $user, 'print_opened')->assertNoContent();   // a repeat adds nothing
        $this->outcome($staff, $user, 'confirmed')->assertNoContent();

        $this->assertSame(1, ActivityLog::where('description', 'like', 'Opened the print dialog%')->count());
        $this->assertSame(1, ActivityLog::where('description', 'like', 'Activation slip of%printed successfully%')->count());
    }

    public function test_closing_without_printing_is_logged(): void
    {
        $staff = $this->staff();
        $user = $this->issue($staff);

        $this->outcome($staff, $user, 'discarded')->assertNoContent();

        $this->assertSame(1, ActivityLog::where('description', 'like', '%without printing%')->count());
    }

    public function test_only_the_staff_member_who_issued_the_slip_can_write_its_log(): void
    {
        $staff = $this->staff(['user_code' => 'PR-9101']);
        $other = $this->staff(['user_code' => 'PR-9102']);
        $user = $this->issue($staff);

        $this->outcome($other, $user, 'confirmed')->assertStatus(403);
        $this->assertSame(0, ActivityLog::where('description', 'like', 'Activation slip of%printed successfully%')->count());
    }

    public function test_residents_cannot_write_slip_log_entries(): void
    {
        $user = $this->issue($this->staff());
        $this->outcome($this->makeUser('Resident', ['user_code' => 'PR-9103']), $user, 'confirmed')->assertStatus(403);
    }

    public function test_a_slip_that_is_already_used_cannot_be_logged_against(): void
    {
        $staff = $this->staff();
        $user = $this->issue($staff);
        $user->forceFill(['activation_code_hash' => null])->save();

        $this->outcome($staff, $user, 'confirmed')->assertStatus(403);
    }

    public function test_an_unknown_outcome_is_refused(): void
    {
        $staff = $this->staff();
        $user = $this->issue($staff);
        $this->outcome($staff, $user, 'whatever')->assertStatus(422);
    }
}
