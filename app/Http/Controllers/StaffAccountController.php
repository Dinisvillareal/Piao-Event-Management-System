<?php

namespace App\Http\Controllers;

use App\Models\ActivityLog;
use App\Models\HeadStaffTransfer;
use App\Models\SecurityAlert;
use App\Models\StaffRecoveryCode;
use App\Models\User;
use App\Rules\StrongPassword;
use App\Services\SecurityService;
use App\Support\Paged;
use App\Support\Totp;
use App\Services\ActivationSlipService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\RateLimiter;

/**
 * Staff account management and account-security features.
 *
 * Routes are guarded in routes/web.php:
 *   - Head Staff only: list / promote / demote / suspend / reset password /
 *     transfer / recovery codes.
 *   - Any Staff: own alerts, own two-step login, accepting a Head Staff
 *     transfer addressed to them, the keep-alive ping.
 * Every sensitive action also re-asks for the caller's own password.
 */
class StaffAccountController extends Controller
{
    protected $logModule = 'Staff Accounts';

    private const TRANSFER_HOURS = 48;
    private const RECOVERY_CODE_COUNT = 8;

    public function __construct(private SecurityService $security)
    {
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    private function fullName(User $u): string
    {
        return trim(preg_replace('/\s+/', ' ', "{$u->first_name} {$u->middle_name} {$u->last_name} {$u->suffix}"));
    }

    private function staffTarget($id): User
    {
        return User::where('role', 'Staff')->findOrFail($id);
    }

    private function pendingTransfer(): ?HeadStaffTransfer
    {
        HeadStaffTransfer::where('status', 'pending')->where('expires_at', '<=', now())->update(['status' => 'expired']);
        return HeadStaffTransfer::where('status', 'pending')->with(['from', 'to'])->latest('id')->first();
    }

    private function row(User $u): array
    {
        return [
            'id' => $u->id,
            'user_code' => $u->user_code,
            'name' => $this->fullName($u),
            'barangay_position' => $u->barangay_position,
            'is_head_staff' => (bool) $u->is_head_staff,
            'suspended_at' => $u->suspended_at,
            'last_login_at' => $u->last_login_at,
            'must_change_password' => (bool) $u->must_change_password,
            'pending_activation' => (bool) $u->pending_activation,
            'two_factor_enabled' => $u->two_factor_enabled,
            'active_sessions' => $this->security->activeSessionCount($u),
        ];
    }

    // ------------------------------------------------------------------
    // Head Staff: overview
    // ------------------------------------------------------------------

    public function index()
    {
        $staff = User::where('role', 'Staff')
            ->orderByDesc('is_head_staff')->orderBy('first_name')->get()
            ->map(fn ($u) => $this->row($u))->values();

        $transfer = $this->pendingTransfer();

        return response()->json([
            'staff' => $staff,
            'transfer' => $transfer ? [
                'id' => $transfer->id,
                'to_user_id' => $transfer->to_user_id,
                'to_name' => $transfer->to ? $this->fullName($transfer->to) : null,
                'expires_at' => $transfer->expires_at,
            ] : null,
            'recovery_codes_remaining' => StaffRecoveryCode::where('user_id', auth()->id())->whereNull('used_at')->count(),
            'transfer_hours' => self::TRANSFER_HOURS,
        ]);
    }

    /**
     * One page of the staff team list, filtered and sorted by the database.
     * tab: all | active | suspended | no-2fa; search: name or ID; sort: head | name-az | name-za | signin.
     */
    public function team(Request $request)
    {
        $base = User::where('role', 'Staff');
        foreach (Paged::tokens($request->input('search')) as $word) {
            $like = Paged::like($word);
            $base->where(fn ($q) => $q->whereRaw("LOWER(CONCAT_WS(' ', first_name, middle_name, last_name, suffix)) LIKE ?", [$like])
                ->orWhereRaw('LOWER(user_code) LIKE ?', [$like]));
        }

        $apply = function ($q, string $tab) {
            if ($tab === 'active') {
                $q->whereNull('suspended_at');
            } elseif ($tab === 'suspended') {
                $q->whereNotNull('suspended_at');
            } elseif ($tab === 'no-2fa') {
                $q->whereNull('two_factor_confirmed_at')->whereNull('suspended_at');
            }
        };
        $counts = [];
        foreach (['all' => 'all', 'active' => 'active', 'suspended' => 'suspended', 'no2fa' => 'no-2fa'] as $key => $tab) {
            $q = clone $base;
            $apply($q, $tab);
            $counts[$key] = $q->count();
        }

        $query = clone $base;
        $apply($query, (string) $request->input('tab', 'all'));
        $name = "CONCAT_WS(' ', first_name, middle_name, last_name, suffix)";
        switch ($request->input('sort')) {
            case 'name-az':
                $query->orderByRaw("{$name} ASC");
                break;
            case 'name-za':
                $query->orderByRaw("{$name} DESC");
                break;
            case 'signin':
                $query->orderByRaw('last_login_at IS NULL')->orderByDesc('last_login_at');
                break;
            default:
                $query->orderByDesc('is_head_staff')->orderByRaw("{$name} ASC");
        }

        $paginator = $query->orderBy('id')->paginate(Paged::perPage($request, 5), ['*'], 'page', Paged::page($request));

        return response()->json(Paged::body($paginator, $paginator->getCollection()->map(fn ($u) => $this->row($u))->values(), ['counts' => $counts]));
    }

    /** Residents who could be promoted (must already have a portal account). */
    public function candidates(Request $request)
    {
        $term = trim((string) $request->query('search', ''));

        $q = User::where('role', 'Resident')->where('has_account', 1)->whereNotNull('password')->whereNull('suspended_at');
        if ($term !== '') {
            $like = '%' . str_replace(['%', '_'], ['\\%', '\\_'], $term) . '%';
            $q->where(fn ($w) => $w->where('first_name', 'like', $like)
                ->orWhere('last_name', 'like', $like)
                ->orWhere('user_code', 'like', $like));
        }

        return response()->json(
            $q->orderBy('first_name')->limit(15)->get()->map(fn ($u) => [
                'id' => $u->id,
                'user_code' => $u->user_code,
                'name' => $this->fullName($u),
                'barangay_position' => $u->barangay_position,
            ])->values()
        );
    }

    // ------------------------------------------------------------------
    // Head Staff: promote / demote / suspend / sign out / reset password
    // ------------------------------------------------------------------

    public function promote(Request $request)
    {
        $request->validate(['user_id' => 'required|integer', 'password' => 'required|string']);
        $me = $request->user();
        $this->security->requirePassword($me, $request->password);

        $target = User::where('role', 'Resident')->where('has_account', 1)->whereNotNull('password')->findOrFail($request->user_id);

        $target->role = 'Staff';
        $target->save();

        $this->createLog('Promote Staff', "Granted Staff access to {$target->user_code}");
        $this->security->alertAllStaff('staff_promoted', 'New staff member',
            "{$this->fullName($target)} ({$target->user_code}) was given Staff access by the Head Staff.");
        $this->security->alert($target, 'staff_promoted', 'You are now Staff',
            'The Head Staff gave you Staff access. Sign in again to see the staff pages.');

        return response()->json(['message' => 'Staff access granted.', 'staff' => $this->row($target)]);
    }

    public function demote(Request $request, $id)
    {
        $request->validate(['password' => 'required|string', 'otp' => 'nullable|string|max:20']);
        $me = $request->user();
        $this->security->requireSensitive($me, $request->password, $request->otp);

        $target = $this->staffTarget($id);
        if ($target->id === $me->id || $target->is_head_staff) {
            return response()->json(['message' => 'The Head Staff cannot be removed. Transfer the role first.'], 422);
        }

        // Conditional UPDATE: only applies while the person is STILL not the
        // Head Staff. If a hand-over to them lands at the same moment, this
        // does nothing instead of demoting the brand-new Head Staff.
        $changed = User::where('id', $target->id)->where('role', 'Staff')->where('is_head_staff', false)
            ->update(['role' => 'Resident', 'two_factor_secret' => null, 'two_factor_confirmed_at' => null]);
        if (!$changed) {
            return response()->json(['message' => 'The Head Staff cannot be removed. Transfer the role first.'], 422);
        }
        $this->security->revokeSessions($target);

        $this->createLog('Remove Staff', "Removed Staff access from {$target->user_code}");
        $this->security->alertAllStaff('staff_removed', 'Staff access removed',
            "{$this->fullName($target)} ({$target->user_code}) no longer has Staff access.", $target->id);

        return response()->json(['message' => 'Staff access removed.']);
    }

    public function suspend(Request $request, $id)
    {
        $request->validate(['password' => 'required|string', 'otp' => 'nullable|string|max:20']);
        $me = $request->user();
        $this->security->requireSensitive($me, $request->password, $request->otp);

        $target = $this->staffTarget($id);
        if ($target->id === $me->id || $target->is_head_staff) {
            return response()->json(['message' => 'The Head Staff cannot be suspended.'], 422);
        }

        // suspending someone who is already suspended keeps the time they were first suspended (the database does not let it be re-dated)
        $changed = User::where('id', $target->id)->where('is_head_staff', false)
            ->update(['suspended_at' => $target->suspended_at ?? now()]);
        if (!$changed) {
            return response()->json(['message' => 'The Head Staff cannot be suspended.'], 422);
        }
        $this->security->revokeSessions($target);

        $this->createLog('Suspend Staff', "Suspended {$target->user_code}");
        $this->security->alertAllStaff('staff_suspended', 'Account suspended',
            "{$this->fullName($target)} ({$target->user_code}) was suspended and signed out.", $target->id);

        return response()->json(['message' => 'Account suspended.']);
    }

    public function unsuspend(Request $request, $id)
    {
        $request->validate(['password' => 'required|string']);
        $this->security->requirePassword($request->user(), $request->password);

        $target = $this->staffTarget($id);
        $target->suspended_at = null;
        $target->failed_login_attempts = 0;
        $target->locked_until = null;
        $target->save();

        $this->createLog('Unsuspend Staff', "Reactivated {$target->user_code}");
        $this->security->alertAllStaff('staff_unsuspended', 'Account reactivated',
            "{$this->fullName($target)} ({$target->user_code}) was reactivated.", $target->id);

        return response()->json(['message' => 'Account reactivated.']);
    }

    public function signOut(Request $request, $id)
    {
        $target = $this->staffTarget($id);
        $keep = $target->id === $request->user()->id ? $request->session()->getId() : null;
        $this->security->revokeSessions($target, $keep);

        $this->createLog('Sign Out Staff', "Signed {$target->user_code} out of all devices");
        if ($target->id !== $request->user()->id) {
            $this->security->alert($target, 'signed_out', 'Signed out everywhere',
                'The Head Staff signed your account out of all devices.');
        }

        return response()->json(['message' => 'Signed out of all devices.']);
    }

    public function resetPassword(Request $request, $id)
    {
        $request->validate(['password' => 'required|string', 'otp' => 'nullable|string|max:20']);
        $me = $request->user();
        $this->security->requireSensitive($me, $request->password, $request->otp);

        $target = $this->staffTarget($id);
        if ($target->id === $me->id) {
            return response()->json(['message' => 'Change your own password from My Account.'], 422);
        }

        // No password is made or shown: the old one stops working and a one-time activation
        // slip is printed. The staff member chooses their own password with it.
        $target->forceFill([
            'has_account' => 1,
            'failed_login_attempts' => 0,
            'locked_until' => null,
        ])->save();
        $slip = app(ActivationSlipService::class)->issue($target, $me);

        $this->createLog('Reset Staff Password', "Reset the password of {$target->user_code}: the old password no longer works and an activation slip was issued (code is hidden on screen, printed only)");
        $this->security->alert($target, 'password_reset', 'Password reset',
            'The Head Staff reset your password and printed an activation slip for you. Use "Activate my account" on the sign-in page to choose a new password.');
        $this->security->alertAllStaff('password_reset', 'Staff password reset',
            "The password of {$this->fullName($target)} ({$target->user_code}) was reset by the Head Staff.", $target->id);

        // Shown to the Head Staff exactly once, to be printed.
        return response()->json(['message' => 'Activation slip ready.', 'activation_slip' => $slip]);
    }

    // ------------------------------------------------------------------
    // Head Staff transfer
    // ------------------------------------------------------------------

    public function startTransfer(Request $request)
    {
        $request->validate(['to_user_id' => 'required|integer', 'password' => 'required|string', 'otp' => 'nullable|string|max:20']);
        $me = $request->user();
        $this->security->requireSensitive($me, $request->password, $request->otp);

        $target = $this->staffTarget($request->to_user_id);
        if ($target->id === $me->id || $target->suspended_at) {
            return response()->json(['message' => 'Choose another active staff member.'], 422);
        }

        HeadStaffTransfer::where('status', 'pending')->update(['status' => 'cancelled']);
        try {
            $transfer = HeadStaffTransfer::create([
                'from_user_id' => $me->id,
                'to_user_id' => $target->id,
                'status' => 'pending',
                'expires_at' => now()->addHours(self::TRANSFER_HOURS),
            ]);
        } catch (\Illuminate\Database\QueryException $e) {
            // Two requests at the same moment: the database lets only one pending offer exist
            // (head_staff_transfers_one_pending). The other one gets a plain answer, not a server error.
            if (str_contains($e->getMessage(), 'head_staff_transfers_one_pending') || str_contains($e->getMessage(), 'head_staff_transfers.status')) {
                return response()->json(['message' => 'A transfer is already waiting.'], 409);
            }
            throw $e;
        }

        $this->createLog('Head Staff Transfer', "Offered the Head Staff role to {$target->user_code}");
        $this->security->alert($target, 'transfer_offered', 'Head Staff transfer waiting',
            'You were offered the Head Staff role. Open Staff Accounts to accept it with your password. The offer ends in ' . self::TRANSFER_HOURS . ' hours.');
        $this->security->alertAllStaff('transfer_offered', 'Head Staff transfer started',
            "The Head Staff offered the role to {$this->fullName($target)} ({$target->user_code}).", $target->id);

        return response()->json(['message' => 'Transfer offered.', 'id' => $transfer->id]);
    }

    public function cancelTransfer(Request $request)
    {
        $updated = HeadStaffTransfer::where('status', 'pending')->update(['status' => 'cancelled']);
        if ($updated) {
            $this->createLog('Head Staff Transfer', 'Cancelled the pending Head Staff transfer');
        }
        return response()->json(['message' => 'Transfer cancelled.']);
    }

    /** Any staff member: is there a transfer offered to ME? */
    public function myTransfer(Request $request)
    {
        $t = $this->pendingTransfer();
        if (!$t || $t->to_user_id !== $request->user()->id) {
            return response()->json(['transfer' => null]);
        }
        return response()->json(['transfer' => [
            'id' => $t->id,
            'from_name' => $t->from ? $this->fullName($t->from) : null,
            'expires_at' => $t->expires_at,
        ]]);
    }

    public function acceptTransfer(Request $request)
    {
        $request->validate(['password' => 'required|string', 'otp' => 'nullable|string|max:20']);
        $me = $request->user();
        $this->security->requireSensitive($me, $request->password, $request->otp);

        $transfer = $this->pendingTransfer();
        if (!$transfer || $transfer->to_user_id !== $me->id) {
            return response()->json(['message' => 'There is no transfer waiting for you.'], 404);
        }

        $from = User::where('role', 'Staff')->whereNull('suspended_at')->find($transfer->from_user_id);
        if (!$from || !$from->is_head_staff) {
            $transfer->update(['status' => 'cancelled']);
            return response()->json(['message' => 'This transfer is no longer valid.'], 422);
        }

        // Claim the offer and swap the role in one transaction. The claim is a
        // conditional UPDATE (pending -> accepted), so if the sender cancels at
        // the same moment, or the offer is accepted twice, exactly one wins and
        // the role can never end up with two Head Staff or none.
        try {
            $accepted = DB::transaction(function () use ($from, $me, $transfer) {
                $claimed = HeadStaffTransfer::where('id', $transfer->id)->where('status', 'pending')
                    ->update(['status' => 'accepted']);
                if (!$claimed) {
                    return false;
                }

                // Lock both rows and re-check the current roles under the lock.
                $locked = User::whereIn('id', [$from->id, $me->id])->orderBy('id')->lockForUpdate()->get()->keyBy('id');
                $fromRow = $locked->get($from->id);
                $meRow = $locked->get($me->id);
                if (!$fromRow || !$meRow || !$fromRow->is_head_staff || $meRow->suspended_at) {
                    throw new \App\Exceptions\TransferNoLongerValidException();
                }

                $fromRow->is_head_staff = false;
                $fromRow->save();
                $meRow->is_head_staff = true;
                $meRow->save();
                return true;
            });
        } catch (\App\Exceptions\TransferNoLongerValidException) {
            HeadStaffTransfer::where('id', $transfer->id)->where('status', 'pending')->update(['status' => 'cancelled']);
            $accepted = false;
        }

        if (!$accepted) {
            return response()->json(['message' => 'This transfer is no longer valid.'], 422);
        }

        $this->security->revokeSessions($from);

        $this->createLog('Head Staff Transfer', "{$me->user_code} accepted the Head Staff role from {$from->user_code}");
        $this->security->alertAllStaff('head_changed', 'New Head Staff',
            "{$this->fullName($me)} ({$me->user_code}) is now the Head Staff.");

        return response()->json(['message' => 'You are now the Head Staff.']);
    }

    // ------------------------------------------------------------------
    // Recovery codes (Head Staff)
    // ------------------------------------------------------------------

    public function regenerateRecoveryCodes(Request $request)
    {
        $request->validate(['password' => 'required|string', 'otp' => 'nullable|string|max:20']);
        $me = $request->user();
        $this->security->requireSensitive($me, $request->password, $request->otp);

        $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        $codes = [];
        DB::transaction(function () use ($me, $alphabet, &$codes) {
            StaffRecoveryCode::where('user_id', $me->id)->delete();
            for ($i = 0; $i < self::RECOVERY_CODE_COUNT; $i++) {
                $raw = '';
                for ($j = 0; $j < 10; $j++) {
                    $raw .= $alphabet[random_int(0, strlen($alphabet) - 1)];
                }
                StaffRecoveryCode::create(['user_id' => $me->id, 'code_hash' => Hash::make($raw)]);
                $codes[] = substr($raw, 0, 5) . '-' . substr($raw, 5);
            }
        });

        $this->createLog('Recovery Codes', 'Generated new recovery codes for the Head Staff account');
        $this->security->alert($me, 'recovery_codes', 'New recovery codes created',
            'New recovery codes were generated. Any older codes no longer work.');

        // The ONLY time the codes are ever shown.
        return response()->json(['codes' => $codes]);
    }

    /**
     * PUBLIC (login page): use a recovery code to reset the Head Staff
     * password. Heavily rate-limited; every failure looks the same.
     */
    public function recoverHeadAccess(Request $request)
    {
        $request->validate([
            'user_code' => 'required|string|max:50',
            'recovery_code' => 'required|string|max:40',
            'new_password' => ['required', 'string', 'confirmed', new StrongPassword()],
        ]);

        $fail = fn () => response()->json(['message' => 'Those recovery details are not valid.'], 422);

        $key = 'recover:' . $request->ip();
        // Count first (atomic), then judge, so parallel guesses can't skip the cap.
        if (RateLimiter::hit($key, 900) > SecurityService::MAX_WRONG_TRIES) {
            return response()->json(['message' => 'Too many attempts. Please wait 15 minutes and try again.'], 429);
        }

        $head = User::where('user_code', trim($request->user_code))
            ->where('role', 'Staff')->where('is_head_staff', true)->whereNull('suspended_at')->first();

        $normalized = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $request->recovery_code));
        $match = null;

        if ($head) {
            foreach (StaffRecoveryCode::where('user_id', $head->id)->whereNull('used_at')->get() as $code) {
                if (Hash::check($normalized, $code->code_hash)) {
                    $match = $code;
                    break;
                }
            }
        } else {
            Hash::check($normalized, Hash::make('timing-pad')); // keep timing similar
        }

        if (!$head || !$match) {
            return $fail();
        }

        $reset = DB::transaction(function () use ($head, $match) {
            // Burn the code with a conditional UPDATE: of two requests using the
            // same code at the same moment, only one changes a row and goes on.
            $burned = StaffRecoveryCode::where('id', $match->id)->whereNull('used_at')
                ->update(['used_at' => now()]);
            if (!$burned) {
                return false;
            }
            $head->password = Hash::make(request('new_password'));
            $head->must_change_password = false;
            $head->password_changed_at = now();
            $head->failed_login_attempts = 0;
            $head->locked_until = null;
            // Using the break-glass code also resets the authenticator, in case
            // the phone was lost together with the password.
            $head->two_factor_secret = null;
            $head->two_factor_confirmed_at = null;
            $head->save();
            return true;
        });
        if (!$reset) {
            return $fail();
        }
        $this->security->revokeSessions($head);
        RateLimiter::clear($key);

        $left = StaffRecoveryCode::where('user_id', $head->id)->whereNull('used_at')->count();
        ActivityLog::create([
            'user_code' => $head->user_code,
            'action' => 'Recovery Code Used',
            'module' => 'Authentication',
            'description' => "A recovery code was used to reset the Head Staff password ({$left} left)",
        ]);
        $this->security->alertAllStaff('recovery_used', 'Recovery code used',
            "A recovery code was used to reset the Head Staff password. {$left} recovery codes remain. If this wasn't planned, act now.");

        return response()->json(['message' => 'Password reset. You can sign in now.']);
    }

    // ------------------------------------------------------------------
    // Two-step login (any staff member, for their own account)
    // ------------------------------------------------------------------

    public function twoFactorSetup(Request $request)
    {
        $request->validate(['password' => 'required|string']);
        $me = $request->user();
        $this->security->requirePassword($me, $request->password);

        if ($me->two_factor_confirmed_at) {
            return response()->json(['message' => 'Two-step login is already on.'], 422);
        }

        $secret = Totp::generateSecret();
        $me->two_factor_secret = Crypt::encryptString($secret);
        $me->save();

        return response()->json([
            'secret' => $secret,
            'uri' => Totp::uri($secret, $me->user_code),
        ]);
    }

    public function twoFactorConfirm(Request $request)
    {
        $request->validate(['code' => 'required|string|max:12']);
        $me = $request->user();

        if ($me->two_factor_confirmed_at || !$me->two_factor_secret) {
            return response()->json(['message' => 'Start the setup first.'], 422);
        }
        $key = 'tfa-confirm:' . $me->id;
        if (RateLimiter::tooManyAttempts($key, SecurityService::MAX_WRONG_TRIES)) {
            return response()->json(['message' => 'Too many attempts. Please wait a few minutes.'], 429);
        }

        if (Totp::verify(Crypt::decryptString($me->two_factor_secret), $request->code) === null) {
            RateLimiter::hit($key, 600);
            return response()->json(['errors' => ['code' => ['That code is not valid. Check the time on your phone and try again.']]], 422);
        }

        RateLimiter::clear($key);
        $me->two_factor_confirmed_at = now();
        $me->save();

        $this->createLog('Two-Step Login', "{$me->user_code} turned on two-step login");
        $this->security->alert($me, 'two_factor_on', 'Two-step login is on',
            'Signing in now needs a code from your authenticator app.');

        return response()->json(['message' => 'Two-step login is on.']);
    }

    public function twoFactorDisable(Request $request)
    {
        $request->validate(['password' => 'required|string', 'code' => 'required|string|max:12']);
        $me = $request->user();
        $this->security->requirePassword($me, $request->password);

        if (!$me->two_factor_confirmed_at || !$me->two_factor_secret) {
            return response()->json(['message' => 'Two-step login is not on.'], 422);
        }
        if (Totp::verify(Crypt::decryptString($me->two_factor_secret), $request->code) === null) {
            return response()->json(['errors' => ['code' => ['That code is not valid.']]], 422);
        }

        $me->two_factor_secret = null;
        $me->two_factor_confirmed_at = null;
        $me->save();

        $this->createLog('Two-Step Login', "{$me->user_code} turned off two-step login");
        $this->security->alert($me, 'two_factor_off', 'Two-step login turned off',
            'Two-step login was turned off for your account.');
        $this->security->alertHead('two_factor_off', 'Two-step login turned off',
            "{$me->user_code} turned off two-step login.", $me->id);

        return response()->json(['message' => 'Two-step login is off.']);
    }

    // ------------------------------------------------------------------
    // Own security alerts + keep-alive
    // ------------------------------------------------------------------

    public function alerts(Request $request)
    {
        $base = SecurityAlert::where('user_id', $request->user()->id);

        return response()->json([
            'unread_count' => (clone $base)->where('read', false)->count(),
            'data' => (clone $base)->orderByDesc('id')->limit(50)->get(),
        ]);
    }

    public function markAlertRead(Request $request, $id)
    {
        SecurityAlert::where('user_id', $request->user()->id)->where('id', $id)->update(['read' => true]);
        return response()->json(['message' => 'ok']);
    }

    public function markAllAlertsRead(Request $request)
    {
        SecurityAlert::where('user_id', $request->user()->id)->where('read', false)->update(['read' => true]);
        return response()->json(['message' => 'ok']);
    }

    /** The page pings this while someone is really using it (see SessionGuard). */
    public function keepAlive()
    {
        return response()->json(['ok' => true]);
    }
}
