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
        foreach ([
            'users',
            'payroll_slips',
            'payroll_slip_production_sources',
            'payroll_finance_assessment_batches',
            'payroll_finance_assessments',
        ] as $dependency) {
            if (! Schema::hasTable($dependency)) {
                throw new RuntimeException("The {$dependency} table must exist before production correction requests can be created.");
            }
        }

        Schema::create('payroll_source_correction_requests', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('payroll_slip_id')->constrained('payroll_slips')->restrictOnDelete();
            $table->foreignId('assessment_batch_id')->constrained('payroll_finance_assessment_batches')->restrictOnDelete();
            $table->foreignId('assessment_id')->constrained('payroll_finance_assessments')->restrictOnDelete();
            $table->foreignId('allocation_id')->constrained('payroll_slip_production_sources')->restrictOnDelete();
            $table->string('source_table', 64);
            $table->unsignedBigInteger('source_record_id');
            $table->string('source_reference', 255);
            $table->foreignId('prepared_by')->nullable()->constrained('users')->nullOnDelete();
            $table->foreignId('requested_by')->nullable()->constrained('users')->nullOnDelete();
            $table->string('requested_by_name', 255);
            $table->text('finance_reason');
            $table->string('status', 32)->default('awaiting_correction');
            $table->json('source_before_quantities')->nullable();
            $table->json('source_after_quantities')->nullable();
            $table->text('source_correction_reason')->nullable();
            $table->foreignId('corrected_by')->nullable()->constrained('users')->nullOnDelete();
            $table->string('corrected_by_name', 255)->nullable();
            $table->timestamp('source_updated_at')->nullable();
            $table->timestamp('payroll_refreshed_at')->nullable();
            $table->timestamp('verified_at')->nullable();
            $table->timestamps();

            $table->unique(['assessment_id', 'allocation_id'], 'payroll_src_correction_assess_alloc_unique');
            $table->index(['payroll_slip_id', 'status'], 'payroll_src_correction_slip_status_idx');
            $table->index(['source_table', 'source_record_id', 'status'], 'payroll_src_correction_source_idx');
        });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        if (Schema::hasTable('payroll_source_correction_requests')
            && DB::table('payroll_source_correction_requests')->exists()) {
            throw new RuntimeException('Payroll source correction history cannot be rolled back after correction requests have been recorded.');
        }

        Schema::dropIfExists('payroll_source_correction_requests');
    }
};
