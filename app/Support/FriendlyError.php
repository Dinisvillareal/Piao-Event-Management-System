<?php

namespace App\Support;

use Illuminate\Database\QueryException;

/**
 * Turns a database failure into a short, exact sentence a staff member can act on
 * ("Location is required.") instead of a generic "Something went wrong".
 * Only known, harmless wording is ever returned: no SQL, table names or file paths.
 * Anything it does not recognise returns null and the caller keeps its generic line.
 */
class FriendlyError
{
    /** Column => the name people see on the form. */
    private const LABELS = [
        'name' => 'Name',
        'location' => 'Location (venue)',
        'event_start' => 'Start time',
        'event_end' => 'End time',
        'call_time_start' => 'Call time',
        'call_time_end' => 'Call time end',
        'first_name' => 'First name',
        'middle_name' => 'Middle name',
        'last_name' => 'Last name',
        'birth_date' => 'Birth date',
        'contact_number' => 'Contact number',
        'user_code' => 'ID code',
        'civil_status_id' => 'Civil status',
        'household_id' => 'Household',
        'membership_id' => 'Membership',
        'event_id' => 'Event',
        'user_id' => 'Resident',
        'inventory_item_id' => 'Inventory item',
        'label' => 'Label',
        'description' => 'Description',
        'address' => 'Address',
        'gender' => 'Gender',
        'quantity' => 'Quantity',
        'amount' => 'Amount',
        'item' => 'Item',
        'approved_budget' => 'Approved budget',
        'archive_reason' => 'Reason',
    ];

    /**
     * @return array{0:string,1:int}|null [message, http status] or null when the error is not a known one
     */
    public static function from(\Throwable $e): ?array
    {
        if (! $e instanceof QueryException && ! $e instanceof \PDOException) {
            return null;
        }
        $m = $e->getMessage();

        // A rule written into the database itself (trigger) already carries a plain sentence.
        if (preg_match('/\b1644\s+(.+?)(?:\s+\(Connection:|\s*$)/s', $m, $x) && trim($x[1]) !== '') {
            return [trim($x[1]), 422];
        }
        if (preg_match("/Column '([^']+)' cannot be null/", $m, $x) || preg_match("/Field '([^']+)' doesn't have a default value/", $m, $x)) {
            return [self::label($x[1]) . ' is required. Fill it in and try again.', 422];
        }
        if (preg_match("/Duplicate entry '(.*?)' for key '([^']+)'/s", $m, $x)) {
            return ['A record with this ' . mb_strtolower(self::labelFromKey($x[2])) . ' already exists (' . $x[1] . ').', 409];
        }
        if (preg_match("/Data too long for column '([^']+)'/", $m, $x)) {
            return [self::label($x[1]) . ' is too long. Shorten it and try again.', 422];
        }
        if (preg_match('/(?:Incorrect|Truncated incorrect)[^`\']*(?:value|datetime value|date value|integer value|decimal value)[^`\']*(?:\'[^\']*\')?[^`\']*for column [`\']?(?:[A-Za-z0-9_]+\.)*([A-Za-z0-9_]+)[`\']?/i', $m, $x)
            || preg_match("/Out of range value for column '([^']+)'/", $m, $x)) {
            return [self::label($x[1]) . ' has a value the system cannot accept. Check it and try again.', 422];
        }
        if (stripos($m, 'Cannot add or update a child row') !== false) {
            return ['A linked record (such as the household, membership or event) was removed or does not exist. Refresh the page and try again.', 409];
        }
        if (stripos($m, 'Cannot delete or update a parent row') !== false) {
            return ['This record is still in use by other records, so it cannot be removed. Archive it instead.', 409];
        }
        if (preg_match('/CONSTRAINT `[^`]+` failed/i', $m)) {
            return ['One of the values is not allowed by the system rules. Check the form and try again.', 422];
        }
        if (stripos($m, 'Deadlock found') !== false || stripos($m, 'Lock wait timeout') !== false) {
            return ['The system was busy with another change. Please try again in a moment.', 409];
        }
        if (preg_match('/SQLSTATE\[HY000\] \[(?:2002|2006|2013)\]|server has gone away|Connection refused|Lost connection/i', $m)) {
            return ['The database is not reachable right now. Please try again in a moment.', 503];
        }

        return null;
    }

    public static function message(\Throwable $e): ?string
    {
        return self::from($e)[0] ?? null;
    }

    private static function label(string $column): string
    {
        $column = trim($column, "` .");
        if (str_contains($column, '.')) {
            $column = substr($column, (int) strrpos($column, '.') + 1);
        }
        if (isset(self::LABELS[$column])) {
            return self::LABELS[$column];
        }
        $base = preg_replace('/_id$/', '', $column);

        return ucfirst(str_replace('_', ' ', (string) $base));
    }

    /** users.users_contact_number_unique  =>  Contact number */
    private static function labelFromKey(string $key): string
    {
        $table = '';
        if (str_contains($key, '.')) {
            [$table, $key] = explode('.', $key, 2);
        }
        $key = preg_replace('/_(unique|uq|idx|index)$/', '', $key);
        if ($table !== '' && str_starts_with($key, $table . '_')) {
            $key = substr($key, strlen($table) + 1);
        }
        if ($key === 'PRIMARY' || $key === '') {
            return 'record';
        }

        return self::label($key);
    }
}
