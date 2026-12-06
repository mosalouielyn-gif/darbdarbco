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
        if (! Schema::hasTable('payroll_box_rate_versions')) {
            throw new RuntimeException('The payroll_box_rate_versions table must exist before active rate selections can be created.');
        }

        $effectiveDates = DB::table('payroll_box_rate_versions')
            ->select('effective_date')
            ->selectRaw('COUNT(*) as version_count, MIN(id) as only_version_id')
            ->groupBy('effective_date')
            ->get();

        Schema::create('payroll_box_rate_effective_versions', function (Blueprint $table): void {
            $table->date('effective_date')->primary();
            $table->foreignId('active_version_id')
                ->nullable()
                ->unique()
                ->constrained('payroll_box_rate_versions')
                ->restrictOnDelete();
        });

        Schema::create('payroll_box_rate_version_supersessions', function (Blueprint $table): void {
            $table->unsignedBigInteger('superseded_rate_version_id')->primary();
            $table->unsignedBigInteger('replacement_rate_version_id')->index();
            $table->timestamp('created_at')->useCurrent();

            $table->foreign('superseded_rate_version_id', 'box_rate_supersessions_previous_fk')
                ->references('id')
                ->on('payroll_box_rate_versions')
                ->restrictOnDelete();
            $table->foreign('replacement_rate_version_id', 'box_rate_supersessions_replacement_fk')
                ->references('id')
                ->on('payroll_box_rate_versions')
                ->restrictOnDelete();
        });

        foreach ($effectiveDates as $effectiveDate) {
            DB::table('payroll_box_rate_effective_versions')->insert([
                'effective_date' => $effectiveDate->effective_date,
                'active_version_id' => (int) $effectiveDate->version_count === 1
                    ? (int) $effectiveDate->only_version_id
                    : null,
            ]);
        }
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        if (Schema::hasTable('payroll_box_rate_version_supersessions')
            && DB::table('payroll_box_rate_version_supersessions')->exists()) {
            throw new RuntimeException('Box rate correction history cannot be rolled back after corrections have been created.');
        }

        if (Schema::hasTable('payroll_box_rate_effective_versions')
            && DB::table('payroll_box_rate_effective_versions')->exists()) {
            throw new RuntimeException('Active box rate selections cannot be rolled back after they have been created.');
        }

        if (Schema::hasTable('payroll_box_rate_versions') && DB::table('payroll_box_rate_versions')->exists()) {
            throw new RuntimeException('Active box rate selection cannot be rolled back after rate versions have been saved.');
        }

        Schema::dropIfExists('payroll_box_rate_version_supersessions');
        Schema::dropIfExists('payroll_box_rate_effective_versions');
    }
};
