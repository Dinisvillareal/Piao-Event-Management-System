<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class Membership extends Model
{
    use SoftDeletes;

    protected $fillable = ['name', 'description', 'is_active', 'deactivated_reason','deleted_by', 'eligible_civil_status_id', 'eligible_current_status_id', 'eligible_gender'];

    public $timestamps = false;

    protected $casts = [
        'is_active' => 'boolean',  // ✅ ADD THIS
        'deactivated_at' => 'datetime',  // ✅ ADD THIS
    ];

    /**
     * Relationship: A membership can belong to many users.
     */
    public function users(): BelongsToMany
    {
        return $this->belongsToMany(
            User::class, 
            'membership_residents',
            'membership_id',  // Foreign key on pivot table
            'user_id'         // Related key on pivot table
        );
    }

    /**
     * Check if membership has any assigned residents
     */
    public function hasResidentsAssigned(): bool
    {
        return $this->users()->count() > 0;
    }

    /**
     * Adviser example (Senior Citizen eligibility) -- optional age/status
     * gate Staff can attach to a membership under Settings -> Profiling.
     * Null on either side means "no restriction" (open to everyone).
     */
    public function eligibleAgeBrackets(): BelongsToMany
    {
        // withTrashed(): a bracket archived later must still show on (and keep
        // gating) the programs that use it, instead of silently vanishing and
        // turning the program into "any age".
        return $this->belongsToMany(AgeBracket::class, 'membership_age_bracket', 'membership_id', 'age_bracket_id')
            ->withTrashed()
            ->orderBy('age_brackets.sort_order')
            ->orderBy('age_brackets.min_age');
    }

    /** Ids of the age brackets this program is open to (empty = any age). */
    public function eligibleAgeBracketIds(): array
    {
        return $this->eligibleAgeBrackets->pluck('id')->map(fn ($v) => (int) $v)->all();
    }

    public function eligibleCivilStatus()
    {
        return $this->belongsTo(CivilStatus::class, 'eligible_civil_status_id');
    }

    public function eligibleCurrentStatus()
    {
        return $this->belongsTo(CurrentStatus::class, 'eligible_current_status_id');
    }

    // ✅ ADD THIS METHOD - Archive (soft delete)
    public function archive(?string $reason = null, ?string $deletedBy = null): void
    {
        if ($this->hasResidentsAssigned()) {
            throw new \App\Exceptions\UserFacingException('Archive failed: Membership is currently in use');
        }
        
        $this->update([
            'is_active' => false,
            'deactivated_at' => $this->deactivated_at ?? now(),   // an archive time is never re-dated
            'deactivated_reason' => $reason,
            'deleted_by' => $deletedBy ?? auth()->user()?->user_code ?? 'SYSTEM',
        ]);
        $this->delete();
        // The reason is stored right after the soft delete: the database only allows a reason on an archived row.
        if ($reason !== null && $reason !== '') {
            $this->archive_reason = $reason;
            $this->save();
        }
    }
    
    // ✅ ADD THIS METHOD - Restore
    public function unarchive(): void
    {
        $this->archive_reason = null;
        $this->update([
            'is_active' => true,
            'deactivated_at' => null,
            'deactivated_reason' => null,
        ]);
        $this->restore();
    }
}