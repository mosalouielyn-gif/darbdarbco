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
        if (! Schema::hasTable('payroll_finance_assessment_batches')
            || ! Schema::hasTable('payroll_finance_assessments')) {
            throw new RuntimeException('Finance assessment tables must exist before adding the consolidated assessment fields.');
        }

        if (! Schema::hasColumn('payroll_finance_assessment_batches', 'overall_result')) {
            Schema::table('payroll_finance_assessment_batches', function (Blueprint $table): void {
                $table->string('overall_result', 16)->nullable();
            });
        }

        if (! Schema::hasColumn('payroll_finance_assessments', 'reason')) {
            Schema::table('payroll_finance_assessments', function (Blueprint $table): void {
                $table->text('reason')->nullable();
            });
        }
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        if (Schema::hasColumn('payroll_finance_assessments', 'reason')) {
            Schema::table('payroll_finance_assessments', function (Blueprint $table): void {
                $table->dropColumn('reason');
            });
        }

        if (Schema::hasColumn('payroll_finance_assessment_batches', 'overall_result')) {
            Schema::table('payroll_finance_assessment_batches', function (Blueprint $table): void {
                $table->dropColumn('overall_result');
            });
        }
    }
};
