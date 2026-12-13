<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class Membership extends Model
{
    use SoftDeletes;

    protected $fillable = ['name', 'description', 'is_active', 'deactivated_reason','deleted_by', 'eligible_gender', 'managed_by', 'agency_name', 'list_source'];

    public $timestamps = false;

    public const MANAGED_BY_BARANGAY = 'barangay';
    public const MANAGED_BY_AGENCY = 'agency';

    /** True when a national agency (DSWD, DOLE, ...) decides who joins: no eligibility rules apply. */
    public function isAgencyManaged(): bool
    {
        return $this->managed_by === self::MANAGED_BY_AGENCY;
    }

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

    /** Civil statuses this program is open to (empty = any). A resident needs to match one. */
    public function eligibleCivilStatuses(): BelongsToMany
    {
        return $this->belongsToMany(CivilStatus::class, 'membership_civil_status', 'membership_id', 'civil_status_id')
            ->withTrashed()
            ->orderBy('civil_statuses.sort_order');
    }

    /** Current statuses this program is open to (empty = any). A resident needs to have one. */
    public function eligibleCurrentStatuses(): BelongsToMany
    {
        return $this->belongsToMany(CurrentStatus::class, 'membership_current_status', 'membership_id', 'current_status_id')
            ->withTrashed()
            ->orderBy('current_statuses.sort_order');
    }

    public function eligibleCivilStatusIds(): array
    {
        return $this->eligibleCivilStatuses->pluck('id')->map(fn ($v) => (int) $v)->all();
    }

    public function eligibleCurrentStatusIds(): array
    {
        return $this->eligibleCurrentStatuses->pluck('id')->map(fn ($v) => (int) $v)->all();
    }

    /** True when the program has at least one eligibility rule. */
    public function hasEligibilityRules(): bool
    {
        return $this->eligibleAgeBrackets->isNotEmpty()
            || $this->eligibleCivilStatuses->isNotEmpty()
            || $this->eligibleCurrentStatuses->isNotEmpty()
            || !empty($this->eligible_gender);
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