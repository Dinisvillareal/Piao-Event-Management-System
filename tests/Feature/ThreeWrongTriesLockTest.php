<?php

namespace Tests\Feature;

use App\Models\StaffRecoveryCode;
use App\Services\SecurityService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\RateLimiter;
use Tests\Support;
use Tests\TestCase;

/** Brute-force guard: three wrong passwords or codes close the door, everywhere. */
class ThreeWrongTriesLockTest extends TestCase
{
    use RefreshDatabase, Support;

    private const PASSWORD = 'Passw0rd!Strong#1';

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
    }

    public function test_the_limit_is_three(): void
    {
        $this->assertSame(3, SecurityService::MAX_WRONG_TRIES);
    }

    public function test_head_staff_sign_in_locks_after_three_wrong_passwords_even_for_the_right_one(): void
    {
        $head = $this->headStaff();

        for ($i = 0; $i < 3; $i++) {
            $this->postJson('/login', ['username' => $head->user_code, 'password' => 'wrong'])->assertStatus(401);
        }

        $this->postJson('/login', ['username' => $head->user_code, 'password' => self::PASSWORD])
            ->assertStatus(429)->assertJson(['code' => 'too_many_attempts']);
        $this->assertGuest();
    }

    public function test_the_account_itself_is_locked_for_five_minutes_so_other_networks_cannot_keep_guessing(): void
    {
        $head = $this->headStaff();

        for ($i = 0; $i < 3; $i++) {
            $this->postJson('/login', ['username' => $head->user_code, 'password' => 'wrong'], ['REMOTE_ADDR' => '10.0.0.' . ($i + 1)])->assertStatus(401);
        }

        $fresh = $head->fresh();
        $this->assertNotNull($fresh->locked_until);
        $this->assertTrue($fresh->locked_until->isFuture());
        $this->assertTrue($fresh->locked_until->greaterThan(now()->addMinutes(4)));

        // a fourth network is refused as well, with the right password
        $this->postJson('/login', ['username' => $head->user_code, 'password' => self::PASSWORD], ['REMOTE_ADDR' => '10.0.0.99'])->assertStatus(429);
    }

    public function test_two_wrong_tries_are_still_allowed_and_a_right_one_clears_them(): void
    {
        $head = $this->headStaff();

        for ($i = 0; $i < 2; $i++) {
            $this->postJson('/login', ['username' => $head->user_code, 'password' => 'wrong'])->assertStatus(401);
        }
        $this->postJson('/login', ['username' => $head->user_code, 'password' => self::PASSWORD])->assertOk();
        $this->assertSame(0, (int) $head->fresh()->failed_login_attempts);
    }

    public function test_re_entering_the_password_for_a_head_staff_action_locks_after_three_wrong_tries(): void
    {
        $head = $this->headStaff();

        for ($i = 0; $i < 3; $i++) {
            $this->actingAs($head)->postJson('/two-factor/setup', ['password' => 'nope'])->assertStatus(422);
        }

        $res = $this->actingAs($head)->postJson('/two-factor/setup', ['password' => self::PASSWORD]);
        $res->assertStatus(422);
        $this->assertStringContainsString('Too many', $res->json('errors.password.0'));
    }

    public function test_changing_a_password_locks_after_three_wrong_current_passwords(): void
    {
        $u = $this->makeUser('Resident');
        $body = fn ($current) => [
            'current_password' => $current,
            'new_password' => 'Br4nd!New#Password99', 'new_password_confirmation' => 'Br4nd!New#Password99',
        ];

        for ($i = 0; $i < 3; $i++) {
            $this->actingAs($u)->patchJson("/users/{$u->id}/change-password", $body('wrong'))->assertStatus(422);
        }

        $res = $this->actingAs($u)->patchJson("/users/{$u->id}/change-password", $body(self::PASSWORD));
        $res->assertStatus(422);
        $this->assertStringContainsString('Too many', json_encode($res->json()));
    }

    public function test_the_recovery_code_form_locks_after_three_wrong_codes(): void
    {
        $head = $this->headStaff();
        StaffRecoveryCode::create(['user_id' => $head->id, 'code_hash' => bcrypt('ABCDE23456')]);
        $payload = fn ($code) => [
            'user_code' => $head->user_code, 'recovery_code' => $code,
            'new_password' => 'Br4nd!New#Password99', 'new_password_confirmation' => 'Br4nd!New#Password99',
        ];

        for ($i = 0; $i < 3; $i++) {
            $this->postJson('/recover-head-access', $payload('ZZZZZ-ZZZZZ'))->assertStatus(422);
        }

        // even the real code is refused now
        $this->postJson('/recover-head-access', $payload('ABCDE-23456'))->assertStatus(429);
    }

    public function test_the_authenticator_code_gate_locks_after_three_wrong_codes(): void
    {
        $head = $this->headStaff();
        $this->enableTwoFactor($head);

        for ($i = 0; $i < 3; $i++) {
            $this->actingAs($head)->postJson('/staff-accounts/recovery-codes', ['password' => self::PASSWORD, 'otp' => '000000'])->assertStatus(422);
        }

        $res = $this->actingAs($head)->postJson('/staff-accounts/recovery-codes', ['password' => self::PASSWORD, 'otp' => '000000']);
        $res->assertStatus(422);
        $this->assertTrue(RateLimiter::attempts('reauth-otp:' . $head->id) > 3);
    }
}
