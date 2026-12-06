<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        Schema::create('payroll_box_rate_versions', function (Blueprint $table): void {
            $table->id();
            $table->uuid('version_id')->unique();
            $table->decimal('usd_to_php_rate', 18, 8);
            $table->decimal('class_a_big_hands_usd_price', 18, 6);
            $table->decimal('class_a_small_hands_usd_price', 18, 6);
            $table->decimal('class_a_cps_usd_price', 18, 6);
            $table->decimal('class_b_big_hands_usd_price', 18, 6);
            $table->decimal('class_b_small_hands_usd_price', 18, 6);
            $table->decimal('class_b_cps_usd_price', 18, 6);
            $table->decimal('special_usd_price', 18, 6);
            $table->date('effective_date');
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->string('created_by_name');
            $table->string('change_reason', 1000)->nullable();
            $table->timestamp('created_at')->useCurrent();
        });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        if (Schema::hasTable('payroll_box_rate_versions') && DB::table('payroll_box_rate_versions')->exists()) {
            throw new RuntimeException('Box rate history cannot be rolled back after versions have been created.');
        }

        Schema::dropIfExists('payroll_box_rate_versions');
    }
};
