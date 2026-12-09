<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Records HOW a resident was checked in: "qr" (the QR code was scanned) or "manual" (staff looked the resident up
 * and encoded the check-in, for example because the ID was forgotten). The Reports page uses it to show how many
 * check-ins were QR and how many were manual.
 *
 * Older check-ins do not have it (null = "not recorded"); they are reported as such and never guessed.
 * The column is not part of the ledger's hash chain (App\Support\AuditChain lists the fingerprinted fields), so
 * every existing fingerprint stays valid, and the ledger stays add-only: nothing is ever updated.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('attendance_scans') && !Schema::hasColumn('attendance_scans', 'method')) {
            Schema::table('attendance_scans', function (Blueprint $table) {
                $table->string('method', 6)->nullable()->after('source');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('attendance_scans', 'method')) {
            Schema::table('attendance_scans', function (Blueprint $table) {
                $table->dropColumn('method');
            });
        }
    }
};
