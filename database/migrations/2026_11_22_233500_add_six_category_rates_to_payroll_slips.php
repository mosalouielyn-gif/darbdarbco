<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('payroll_slips')) {
            return;
        }

        Schema::table('payroll_slips', function (Blueprint $table): void {
            foreach (self::rateColumns() as $column) {
                if (! Schema::hasColumn('payroll_slips', $column)) {
                    $table->decimal($column, 12, 2)->nullable();
                }
            }
        });
    }

    public function down(): void
    {
        if (! Schema::hasTable('payroll_slips')) {
            return;
        }

        $columns = array_values(array_filter(
            self::rateColumns(),
            static fn (string $column): bool => Schema::hasColumn('payroll_slips', $column),
        ));

        if ($columns === []) {
            return;
        }

        Schema::table('payroll_slips', function (Blueprint $table) use ($columns): void {
            $table->dropColumn($columns);
        });
    }

    /** @return array<int, string> */
    private static function rateColumns(): array
    {
        return [
            'class_a_big_hands_price',
            'class_a_small_hands_price',
            'class_a_cps_price',
            'class_b_big_hands_price',
            'class_b_small_hands_price',
            'class_b_cps_price',
        ];
    }
};
