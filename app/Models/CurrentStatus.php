<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class CurrentStatus extends Model
{
    use SoftDeletes;

    public const CATEGORIES = ['employment', 'household', 'economic', 'sector', 'other'];

    protected $fillable = ['label', 'category', 'sort_order', 'deleted_by'];

    protected $casts = [
        'sort_order' => 'integer',
    ];

    /**
     * Plain per-request static cache (NOT Laravel's Cache facade) -- this
     * project has no `cache` table migration, so Cache::remember() would
     * throw on the "database" cache store used in .env.
     */
    private static ?\Illuminate\Support\Collection $cached = null;

    public static function allCached()
    {
        if (self::$cached === null) {
            self::$cached = self::orderBy('label')->get();
        }
        return self::$cached;
    }

    public static function forgetCache(): void
    {
        self::$cached = null;
    }

    public static function employmentIds(): array
    {
        return self::where('category', 'employment')->pluck('id')->map(fn ($v) => (int) $v)->all();
    }

    /**
     * Pairs of status labels that cannot be held at the same time.
     * Allows working students (Employed/Self-employed + Student) and
     * Unemployed + Out-of-School Youth, while blocking true contradictions.
     */
    public static function conflictMessage(array $statusIds): ?string
    {
        if (count($statusIds) < 2) {
            return null;
        }

        $statuses = static::whereIn('id', $statusIds)->pluck('label', 'id');
        $byLower = [];
        foreach ($statuses as $id => $label) {
            $byLower[mb_strtolower(trim($label))] = $label;
        }

        $incompatiblePairs = [
            ['employed', 'self-employed'],
            ['employed', 'unemployed'],
            ['employed', 'retired'],
            ['employed', 'out-of-school youth'],
            ['self-employed', 'unemployed'],
            ['self-employed', 'retired'],
            ['self-employed', 'out-of-school youth'],
            ['retired', 'unemployed'],
            ['retired', 'student'],
            ['retired', 'out-of-school youth'],
            ['unemployed', 'student'],
            ['student', 'out-of-school youth'],
            ['ofw', 'employed'],
            ['ofw', 'self-employed'],
            ['ofw', 'unemployed'],
            ['ofw', 'retired'],
            ['ofw', 'out-of-school youth'],
        ];

        foreach ($incompatiblePairs as [$a, $b]) {
            if (isset($byLower[$a], $byLower[$b])) {
                return "{$byLower[$a]} and {$byLower[$b]} cannot be selected at the same time.";
            }
        }

        return null;
    }

    public function users()
    {
        return $this->belongsToMany(User::class, 'current_status_user');
    }

    public function memberships()
    {
        return $this->belongsToMany(Membership::class, 'membership_current_status', 'current_status_id', 'membership_id');
    }
}