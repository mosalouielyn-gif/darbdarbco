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
        if (! Schema::hasTable('payroll_slip_production_sources')
            || ! Schema::hasColumn('payroll_slip_production_sources', 'source_table')
            || ! Schema::hasColumn('payroll_slip_production_sources', 'source_record_id')) {
            throw new RuntimeException('The payroll production source pivot schema is not compatible with the source allocation uniqueness safeguard. No changes were made.');
        }

        $hasDuplicateAllocations = DB::table('payroll_slip_production_sources')
            ->select('source_table', 'source_record_id')
            ->selectRaw('COUNT(*) AS allocation_count')
            ->groupBy('source_table', 'source_record_id')
            ->havingRaw('COUNT(*) > 1')
            ->exists();

        if ($hasDuplicateAllocations) {
            throw new RuntimeException('Duplicate payroll production source allocations already exist. Resolve ownership through an explicitly approved data correction before applying this migration. No allocations were changed.');
        }

        Schema::table('payroll_slip_production_sources', function (Blueprint $table): void {
            $table->unique(['source_table', 'source_record_id'], 'payroll_source_allocation_unique');
        });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        Schema::table('payroll_slip_production_sources', function (Blueprint $table): void {
            $table->dropUnique('payroll_source_allocation_unique');
        });
    }
};
