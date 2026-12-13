<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * "Other (please specify)" under a resident's Sector: a short free-text
     * note for a sector that is not in the status list.
     */
    public function up(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->string('sector_other', 100)->nullable()->after('occupation');
        });
    }

    public function down(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->dropColumn('sector_other');
        });
    }
};
