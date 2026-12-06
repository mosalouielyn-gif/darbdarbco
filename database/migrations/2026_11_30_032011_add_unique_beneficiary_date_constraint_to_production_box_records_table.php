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
        if (! Schema::hasTable('production_box_records')
            || ! Schema::hasColumn('production_box_records', 'beneficiary_id')
            || ! Schema::hasColumn('production_box_records', 'production_date')) {
            throw new RuntimeException('The production box table does not contain the beneficiary/date columns required for the one-record-per-day safeguard. No changes were made.');
        }

        $hasDuplicateBeneficiaryDates = DB::table('production_box_records')
            ->select('beneficiary_id', 'production_date')
            ->whereNotNull('beneficiary_id')
            ->groupBy('beneficiary_id', 'production_date')
            ->havingRaw('COUNT(*) > 1')
            ->exists();

        if ($hasDuplicateBeneficiaryDates) {
            throw new RuntimeException('Duplicate Production Boxes records already exist for beneficiary/date pairs. Resolve those records through a separately approved correction before applying this migration. No production records were changed.');
        }

        Schema::table('production_box_records', function (Blueprint $table): void {
            $table->unique(
                ['beneficiary_id', 'production_date'],
                'production_box_records_beneficiary_date_unique',
            );
        });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        Schema::table('production_box_records', function (Blueprint $table): void {
            $table->dropUnique('production_box_records_beneficiary_date_unique');
        });
    }
};
