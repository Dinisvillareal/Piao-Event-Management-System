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
    ];

    protected $casts = [
        'quantity' => 'integer',
    ];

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
