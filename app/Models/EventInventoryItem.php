<?php

namespace App\Models;

use App\Models\Concerns\HasConditionUnits;
use Illuminate\Database\Eloquent\Model;

class EventInventoryItem extends Model
{
    use HasConditionUnits;

    protected $fillable = [
        'event_id',
        'inventory_item_id',
        'quantity',
        'lend_photo_paths',
    ];

    protected $casts = [
        'quantity' => 'integer',
        'lend_photo_paths' => 'array',
    ];

    protected $appends = ['lend_photo_urls'];

    /** Public URLs of the photos taken when this item was handed out. */
    public function getLendPhotoUrlsAttribute(): array
    {
        return array_map(
            fn ($p) => \Illuminate\Support\Facades\Storage::disk('public')->url($p),
            array_values(array_filter($this->lend_photo_paths ?? []))
        );
    }

    public function event()
    {
        // withTrashed -- a cancelled (archived) event can still hold items that have not come back yet.
        return $this->belongsTo(Event::class)->withTrashed();
    }

    public function inventoryItem()
    {
        // withTrashed -- a borrow record made before an item was later
        // soft-deleted should still show what it was, not go null.
        return $this->belongsTo(InventoryItem::class)->withTrashed();
    }
}
