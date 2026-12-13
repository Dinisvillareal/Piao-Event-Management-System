<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * A membership can now be open to SEVERAL civil statuses and SEVERAL current
 * statuses (the same way it already can for age brackets). A resident matches a
 * field when they fit any one of its choices, and a membership when they match
 * every field that has choices.
 *
 * The old single columns are copied into the new link tables first, then
 * dropped, so no group loses its rule.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('membership_civil_status', function (Blueprint $table) {
            $table->id();
            $table->foreignId('membership_id')->constrained('memberships')->cascadeOnDelete();
            $table->foreignId('civil_status_id')->constrained('civil_statuses')->cascadeOnDelete();
            $table->unique(['membership_id', 'civil_status_id']);
        });

        Schema::create('membership_current_status', function (Blueprint $table) {
            $table->id();
            $table->foreignId('membership_id')->constrained('memberships')->cascadeOnDelete();
            $table->foreignId('current_status_id')->constrained('current_statuses')->cascadeOnDelete();
            $table->unique(['membership_id', 'current_status_id']);
        });

        DB::table('memberships')->whereNotNull('eligible_civil_status_id')->orderBy('id')
            ->get(['id', 'eligible_civil_status_id'])
            ->each(fn ($m) => DB::table('membership_civil_status')->insert([
                'membership_id'   => $m->id,
                'civil_status_id' => $m->eligible_civil_status_id,
            ]));

        DB::table('memberships')->whereNotNull('eligible_current_status_id')->orderBy('id')
            ->get(['id', 'eligible_current_status_id'])
            ->each(fn ($m) => DB::table('membership_current_status')->insert([
                'membership_id'     => $m->id,
                'current_status_id' => $m->eligible_current_status_id,
            ]));

        Schema::table('memberships', function (Blueprint $table) {
            $table->dropConstrainedForeignId('eligible_civil_status_id');
            $table->dropConstrainedForeignId('eligible_current_status_id');
        });
    }

    public function down(): void
    {
        Schema::table('memberships', function (Blueprint $table) {
            $table->foreignId('eligible_civil_status_id')->nullable()->after('description')
                ->constrained('civil_statuses')->nullOnDelete();
            $table->foreignId('eligible_current_status_id')->nullable()->after('eligible_civil_status_id')
                ->constrained('current_statuses')->nullOnDelete();
        });

        // Keep the first choice of each list so a rollback keeps a (single) rule.
        DB::table('membership_civil_status')->orderBy('id')->get()->each(function ($row) {
            DB::table('memberships')->where('id', $row->membership_id)->whereNull('eligible_civil_status_id')
                ->update(['eligible_civil_status_id' => $row->civil_status_id]);
        });
        DB::table('membership_current_status')->orderBy('id')->get()->each(function ($row) {
            DB::table('memberships')->where('id', $row->membership_id)->whereNull('eligible_current_status_id')
                ->update(['eligible_current_status_id' => $row->current_status_id]);
        });

        Schema::dropIfExists('membership_current_status');
        Schema::dropIfExists('membership_civil_status');
    }
};
