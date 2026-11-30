<?php

namespace App\Support;

use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

/**
 * Archiving and restoring a record both need a written reason. One place reads it from the
 * request and checks it, so every module asks for it the same way. Call it BEFORE any
 * try/catch or transaction: a missing reason answers 422 with a plain message.
 */
class ArchiveReason
{
    public const MIN = 5;
    public const MAX = 255;

    public static function from(Request $request, string $what = 'archiving'): string
    {
        $reason = trim((string) preg_replace('/\s+/u', ' ', (string) $request->input('reason', '')));

        if (mb_strlen($reason) < self::MIN) {
            throw ValidationException::withMessages([
                'reason' => 'Please give a reason for ' . $what . ' (at least ' . self::MIN . ' characters).',
            ]);
        }
        if (mb_strlen($reason) > self::MAX) {
            throw ValidationException::withMessages([
                'reason' => 'The reason is too long (most ' . self::MAX . ' characters).',
            ]);
        }

        return $reason;
    }
}
