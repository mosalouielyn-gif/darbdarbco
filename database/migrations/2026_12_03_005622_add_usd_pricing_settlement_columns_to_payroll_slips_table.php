<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        if (! Schema::hasTable('payroll_slips')) {
            throw new RuntimeException('The payroll_slips table must exist before USD settlement details can be stored.');
        }

        Schema::table('payroll_slips', function (Blueprint $table): void {
            if (! Schema::hasColumn('payroll_slips', 'pricing_calculation_rule_id')) {
                $table->string('pricing_calculation_rule_id', 64)->nullable();
            }
            if (! Schema::hasColumn('payroll_slips', 'exact_gross_php')) {
                $table->decimal('exact_gross_php', 47, 14)->nullable();
            }
            if (! Schema::hasColumn('payroll_slips', 'gross_rounding_adjustment_php')) {
                $table->decimal('gross_rounding_adjustment_php', 47, 14)->nullable();
            }
        });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        if (! Schema::hasTable('payroll_slips')) {
            return;
        }

        $columns = array_values(array_filter(
            ['pricing_calculation_rule_id', 'exact_gross_php', 'gross_rounding_adjustment_php'],
            static fn (string $column): bool => Schema::hasColumn('payroll_slips', $column),
        ));
        if ($columns === []) {
            return;
        }

        Schema::table('payroll_slips', function (Blueprint $table) use ($columns): void {
            $table->dropColumn($columns);
        });
    }
};
