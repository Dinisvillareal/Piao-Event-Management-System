<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Resident profile details (all optional): where the resident was born, citizenship,
     * the actual job (the "Employed" status only says the type of work) and the highest
     * level of schooling.
     */
    public function up(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->string('place_of_birth', 100)->nullable()->after('birth_date');
            $table->string('citizenship', 50)->nullable()->after('place_of_birth');
            $table->string('occupation', 100)->nullable()->after('citizenship');
            $table->string('education_level', 30)->nullable()->after('occupation');
        });
    }

    public function down(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->dropColumn(['place_of_birth', 'citizenship', 'occupation', 'education_level']);
        });
    }
};
