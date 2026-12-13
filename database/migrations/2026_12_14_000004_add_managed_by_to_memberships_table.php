<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Who runs a membership group.
     *
     *  - barangay: the barangay decides who joins, so the optional eligibility
     *    rules (age, civil status, current status, gender) apply.
     *  - agency:   a national agency (DSWD, DOLE, ...) decides who joins. Staff
     *    only copy the agency's official list into the roster, so no
     *    eligibility rules are used. `list_source` notes which list the names
     *    came from, e.g. "DSWD masterlist, Oct 2026".
     */
    public function up(): void
    {
        Schema::table('memberships', function (Blueprint $table) {
            $table->string('managed_by', 10)->default('barangay')->after('description');
            $table->string('agency_name', 100)->nullable()->after('managed_by');
            $table->string('list_source', 150)->nullable()->after('agency_name');
        });

        // Well-known national programs that were already created are marked as
        // agency-run and lose any eligibility rule staff once guessed for them.
        $known = [
            ['%pantawid%', 'DSWD'],
            ['%4ps%', 'DSWD'],
            ['%walang gutom%', 'DSWD'],
            ['%tupad%', 'DOLE'],
        ];
        foreach ($known as [$like, $agency]) {
            $ids = DB::table('memberships')
                ->whereRaw('LOWER(name) LIKE ?', [$like])
                ->pluck('id');
            if ($ids->isEmpty()) continue;

            DB::table('memberships')->whereIn('id', $ids)->update([
                'managed_by' => 'agency',
                'agency_name' => $agency,
                'eligible_civil_status_id' => null,
                'eligible_current_status_id' => null,
                'eligible_gender' => null,
            ]);
            DB::table('membership_age_bracket')->whereIn('membership_id', $ids)->delete();
        }
    }

    public function down(): void
    {
        Schema::table('memberships', function (Blueprint $table) {
            $table->dropColumn(['managed_by', 'agency_name', 'list_source']);
        });
    }
};
