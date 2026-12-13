<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    /**
     * Tidy the Current Status list:
     *  - "4Ps Beneficiary" repeats the "Pantawid Pamilya" membership, and "Indigent" is not used by any
     *    feature (and is sensitive), so both are retired. They are soft-deleted, so nothing is lost
     *    and a resident's old pivot rows stay in the table.
     *  - "OFW" (employment) and "Living Alone" (household) are added, and every choice of the new form is made sure to exist.
     */
    public function up(): void
    {
        $retired = DB::table('current_statuses')->whereIn('label', ['Indigent', '4Ps Beneficiary'])->whereNull('deleted_at')->pluck('id');
        if ($retired->isNotEmpty()) {
            // A program that asked for one of these statuses would otherwise never accept anyone.
            DB::table('memberships')->whereIn('eligible_current_status_id', $retired)->update(['eligible_current_status_id' => null]);
            DB::table('current_statuses')->whereIn('id', $retired)->update(['deleted_at' => now(), 'deleted_by' => 'System']);
        }

        // The choices the Residents form shows (Employment, Household Status and Sector). A choice that is
        // missing is added, and one that was removed earlier is brought back.
        $wanted = [
            ['Employed', 'employment', 1], ['Self-employed', 'employment', 2], ['OFW', 'employment', 3],
            ['Unemployed', 'employment', 4], ['Student', 'employment', 5], ['Out-of-School Youth', 'employment', 6], ['Retired', 'employment', 7],
            ['Solo Parent', 'household', 1], ['Living Alone', 'household', 2], ['OFW Dependent', 'household', 3],
            ['Person with Disability (PWD)', 'sector', 1], ['Indigenous Person', 'sector', 2],
        ];
        foreach ($wanted as [$label, $category, $order]) {
            $existing = DB::table('current_statuses')->where('label', $label)->first();
            if ($existing) {
                DB::table('current_statuses')->where('id', $existing->id)->update(['category' => $category, 'sort_order' => $order, 'deleted_at' => null, 'deleted_by' => null]);
            } else {
                DB::table('current_statuses')->insert([
                    'label' => $label, 'category' => $category, 'sort_order' => $order,
                    'created_at' => now(), 'updated_at' => now(),
                ]);
            }
        }
    }

    public function down(): void
    {
        DB::table('current_statuses')->whereIn('label', ['Indigent', '4Ps Beneficiary'])->update(['deleted_at' => null, 'deleted_by' => null]);
        DB::table('current_statuses')->whereIn('label', ['OFW', 'Living Alone'])->update(['deleted_at' => now(), 'deleted_by' => 'System']); // the others are left as they are
    }
};
