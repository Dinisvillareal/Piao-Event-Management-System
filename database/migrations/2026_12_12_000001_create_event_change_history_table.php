<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    // A readable history of the changes staff make to an event's approved budget and borrowed inventory:
    // who changed it, when, what changed, and (for the budget) why.
    public function up(): void
    {
        Schema::create('event_change_history', function (Blueprint $table) {
            $table->id();
            $table->foreignId('event_id')->constrained('events')->cascadeOnDelete();
            $table->string('kind', 20);            // 'budget' or 'inventory'
            $table->string('user_code')->nullable();
            $table->string('summary', 500);
            $table->string('reason', 255)->nullable();
            $table->timestamps();

            $table->index(['event_id', 'kind']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('event_change_history');
    }
};
