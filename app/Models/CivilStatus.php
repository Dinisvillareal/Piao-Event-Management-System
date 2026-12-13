<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class CivilStatus extends Model
{
    use SoftDeletes;

    protected $fillable = ['label', 'sort_order', 'deleted_by'];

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

    public function users()
    {
        return $this->hasMany(User::class);
    }

    public function memberships()
    {
        return $this->belongsToMany(Membership::class, 'membership_civil_status', 'civil_status_id', 'membership_id');
    }
}
