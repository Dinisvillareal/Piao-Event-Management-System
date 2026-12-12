<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Schema;

/** One line of an event's budget / inventory change history. */
class EventChange extends Model
{
    protected $table = 'event_change_history';

    protected $fillable = ['event_id', 'kind', 'user_code', 'summary', 'reason'];

    /**
     * Write one history line. Never breaks the change it describes: if the table is not there yet
     * (migration not run) or the write fails, the change itself still goes through.
     */
    public static function record(int $eventId, string $kind, string $summary, ?string $reason = null): void
    {
        try {
            if (!Schema::hasTable('event_change_history')) {
                return;
            }
            static::create([
                'event_id'  => $eventId,
                'kind'      => $kind,
                'user_code' => auth()->user()?->user_code,
                'summary'   => mb_substr($summary, 0, 500),
                'reason'    => $reason !== null && trim($reason) !== '' ? mb_substr(trim($reason), 0, 255) : null,
            ]);
        } catch (\Throwable $e) {
            report($e);
        }
    }
}
