<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        foreach (['payroll_slip_production_sources', 'payroll_slips', 'users'] as $tableName) {
            if (! Schema::hasTable($tableName)) {
                throw new RuntimeException("The {$tableName} table must exist before production settlement metadata can be added.");
            }
        }

        foreach (['approval_status', 'approved_at', 'approved_by'] as $column) {
            if (! Schema::hasColumn('payroll_slips', $column)) {
                throw new RuntimeException("The payroll_slips.{$column} column is required to preserve production settlement history.");
            }
        }

        if (Schema::hasColumn('payroll_slip_production_sources', 'settled_at')
            || Schema::hasColumn('payroll_slip_production_sources', 'settled_by')) {
            throw new RuntimeException('Production settlement metadata columns already exist.');
        }

        Schema::table('payroll_slip_production_sources', function (Blueprint $table): void {
            $table->timestamp('settled_at')->nullable();
            $table->foreignId('settled_by')->nullable()->constrained('users')->nullOnDelete();
        });

        DB::table('payroll_slips')
            ->select(['id', 'approved_at', 'approved_by'])
            ->where('approval_status', 'Approved')
            ->whereNotNull('approved_at')
            ->orderBy('id')
            ->chunkById(100, function (Collection $approvedSlips): void {
                foreach ($approvedSlips as $approvedSlip) {
                    DB::table('payroll_slip_production_sources')
                        ->where('payroll_slip_id', $approvedSlip->id)
                        ->update([
                            'settled_at' => $approvedSlip->approved_at,
                            'settled_by' => $approvedSlip->approved_by,
                        ]);
                }
            });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        if (! Schema::hasTable('payroll_slip_production_sources')
            || ! Schema::hasColumn('payroll_slip_production_sources', 'settled_at')) {
            return;
        }

        if (DB::table('payroll_slip_production_sources')->whereNotNull('settled_at')->exists()) {
            throw new RuntimeException('Production settlement history exists and cannot be removed by rolling back this migration.');
        }

        Schema::table('payroll_slip_production_sources', function (Blueprint $table): void {
            $table->dropConstrainedForeignId('settled_by');
            $table->dropColumn('settled_at');
        });
    }
};
