<?php

namespace Tests\Feature;

use Illuminate\Database\QueryException;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Database\Schema\Grammars\PostgresGrammar;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;
use Tests\TestCase;

class PayrollSourcePricingSnapshotMigrationTest extends TestCase
{
    use RefreshDatabase;

    public function test_one_slip_keeps_source_revisions_separate_across_rate_versions(): void
    {
        $payrollSlipId = $this->createPayrollSlip();
        $firstRateVersionId = $this->createRateVersion();
        $secondRateVersionId = $this->createRateVersion('64.00000000', '2.000000');
        $firstAllocationId = $this->createSourceAllocation($payrollSlipId, 8101);
        $secondAllocationId = $this->createSourceAllocation($payrollSlipId, 8102);

        DB::table('payroll_source_pricing_snapshots')->insert([
            $this->snapshotAttributes($firstAllocationId, $firstRateVersionId, 1),
            $this->snapshotAttributes($secondAllocationId, $secondRateVersionId, 1, '64.00000000', '2.000000', '128.00000000000000', '1280.00000000000000'),
        ]);
        $firstRevisionBefore = DB::table('payroll_source_pricing_snapshots')
            ->where('payroll_slip_production_source_id', $firstAllocationId)
            ->where('revision_number', 1)
            ->first();
        DB::table('payroll_source_pricing_snapshots')->insert(
            $this->snapshotAttributes($firstAllocationId, $secondRateVersionId, 2, '64.00000000', '2.000000', '128.00000000000000', '1280.00000000000000'),
        );

        $this->assertDatabaseCount('payroll_source_pricing_snapshots', 3);
        $this->assertDatabaseHas('payroll_source_pricing_snapshots', [
            'payroll_slip_production_source_id' => $firstAllocationId,
            'revision_number' => 1,
            'payroll_box_rate_version_id' => $firstRateVersionId,
            'class_a_big_hands_quantity' => 10,
        ]);
        $this->assertDatabaseHas('payroll_source_pricing_snapshots', [
            'payroll_slip_production_source_id' => $firstAllocationId,
            'revision_number' => 2,
            'payroll_box_rate_version_id' => $secondRateVersionId,
        ]);
        $this->assertDatabaseHas('payroll_source_pricing_snapshots', [
            'payroll_slip_production_source_id' => $secondAllocationId,
            'revision_number' => 1,
            'payroll_box_rate_version_id' => $secondRateVersionId,
        ]);

        $firstRevisionAfter = DB::table('payroll_source_pricing_snapshots')
            ->where('payroll_slip_production_source_id', $firstAllocationId)
            ->where('revision_number', 1)
            ->first();
        $this->assertSame($firstRateVersionId, (int) $firstRevisionAfter->payroll_box_rate_version_id);
        $this->assertSame((int) $firstRevisionBefore->class_a_big_hands_quantity, (int) $firstRevisionAfter->class_a_big_hands_quantity);
        $this->assertSame(63.0, (float) $firstRevisionAfter->class_a_big_hands_php_unit_rate_snapshot);
        $this->assertSame(630.0, (float) $firstRevisionAfter->class_a_big_hands_php_earnings);
    }

    public function test_duplicate_revision_numbers_for_one_allocation_are_rejected(): void
    {
        $payrollSlipId = $this->createPayrollSlip();
        $rateVersionId = $this->createRateVersion();
        $allocationId = $this->createSourceAllocation($payrollSlipId, 8201);
        DB::table('payroll_source_pricing_snapshots')->insert(
            $this->snapshotAttributes($allocationId, $rateVersionId, 1),
        );

        $this->expectException(QueryException::class);

        DB::table('payroll_source_pricing_snapshots')->insert(
            $this->snapshotAttributes($allocationId, $rateVersionId, 1),
        );
    }

    public function test_saved_snapshots_reject_updates_and_deletes(): void
    {
        $payrollSlipId = $this->createPayrollSlip();
        $rateVersionId = $this->createRateVersion();
        $allocationId = $this->createSourceAllocation($payrollSlipId, 8251);
        DB::table('payroll_source_pricing_snapshots')->insert(
            $this->snapshotAttributes($allocationId, $rateVersionId, 1),
        );

        try {
            DB::table('payroll_source_pricing_snapshots')
                ->where('payroll_slip_production_source_id', $allocationId)
                ->where('revision_number', 1)
                ->update(['class_a_big_hands_quantity' => 99]);
            $this->fail('A saved pricing snapshot must not be overwritten.');
        } catch (QueryException) {
            $this->assertDatabaseHas('payroll_source_pricing_snapshots', [
                'payroll_slip_production_source_id' => $allocationId,
                'revision_number' => 1,
                'class_a_big_hands_quantity' => 10,
            ]);
        }

        try {
            DB::table('payroll_source_pricing_snapshots')
                ->where('payroll_slip_production_source_id', $allocationId)
                ->where('revision_number', 1)
                ->delete();
            $this->fail('A saved pricing snapshot must not be deleted.');
        } catch (QueryException) {
            $this->assertDatabaseHas('payroll_source_pricing_snapshots', [
                'payroll_slip_production_source_id' => $allocationId,
                'revision_number' => 1,
                'payroll_box_rate_version_id' => $rateVersionId,
            ]);
        }
    }

    public function test_decimal_columns_declare_precision_without_selecting_a_rounding_rule(): void
    {
        $columns = collect(DB::select('PRAGMA table_info(payroll_source_pricing_snapshots)'))
            ->keyBy('name');

        $this->assertSame('numeric', strtolower($columns->get('usd_to_php_rate_snapshot')->type));
        $this->assertSame('numeric', strtolower($columns->get('class_a_big_hands_usd_price_snapshot')->type));
        $this->assertSame('numeric', strtolower($columns->get('class_a_big_hands_php_unit_rate_snapshot')->type));
        $this->assertSame('numeric', strtolower($columns->get('class_a_big_hands_php_earnings')->type));
        $this->assertSame('numeric', strtolower($columns->get('source_gross_php')->type));
        $this->assertFalse(Schema::hasColumn('payroll_source_pricing_snapshots', 'updated_at'));

        $migration = require database_path('migrations/2026_12_02_232455_create_payroll_source_pricing_snapshots_table.php');
        $connection = DB::connection();
        $originalGrammar = $connection->getSchemaGrammar();

        try {
            $connection->setSchemaGrammar(new PostgresGrammar($connection));
            $blueprint = new Blueprint($connection, 'payroll_source_pricing_snapshots');
            $blueprint->create();
            $migration->defineSnapshotSchema($blueprint);
            $compiledSql = implode("\n", $blueprint->toSql());

            foreach ([
                'decimal(18, 8)',
                'decimal(18, 6)',
                'decimal(36, 14)',
                'decimal(46, 14)',
                'decimal(47, 14)',
            ] as $precision) {
                $this->assertStringContainsString($precision, $compiledSql);
            }
        } finally {
            $connection->setSchemaGrammar($originalGrammar);
        }
    }

    public function test_legacy_allocations_remain_valid_without_snapshots_or_payroll_changes(): void
    {
        $payrollSlipId = $this->createPayrollSlip([
            'gross_income' => '100.25',
            'total_deductions' => '5.00',
            'net_income' => '95.25',
            'gross_amount' => '100.25',
            'net_amount' => '95.25',
        ]);
        $this->createSourceAllocation($payrollSlipId, 8301);

        $this->assertDatabaseCount('payroll_source_pricing_snapshots', 0);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $payrollSlipId,
            'gross_income' => '100.25',
            'total_deductions' => '5.00',
            'net_income' => '95.25',
            'gross_amount' => '100.25',
            'net_amount' => '95.25',
        ]);
    }

    public function test_referenced_rate_versions_cannot_be_deleted(): void
    {
        $payrollSlipId = $this->createPayrollSlip();
        $rateVersionId = $this->createRateVersion();
        $allocationId = $this->createSourceAllocation($payrollSlipId, 8401);
        DB::table('payroll_source_pricing_snapshots')->insert(
            $this->snapshotAttributes($allocationId, $rateVersionId, 1),
        );

        $this->expectException(QueryException::class);

        DB::table('payroll_box_rate_versions')->where('id', $rateVersionId)->delete();
    }

    public function test_snapshot_prevents_allocation_deletion_and_slip_cascade(): void
    {
        $payrollSlipId = $this->createPayrollSlip();
        $rateVersionId = $this->createRateVersion();
        $allocationId = $this->createSourceAllocation($payrollSlipId, 8501);
        DB::table('payroll_source_pricing_snapshots')->insert(
            $this->snapshotAttributes($allocationId, $rateVersionId, 1),
        );

        try {
            DB::table('payroll_slips')->where('id', $payrollSlipId)->delete();
            $this->fail('Deleting the payroll slip must not cascade-delete its pricing snapshot.');
        } catch (QueryException) {
            $this->assertDatabaseHas('payroll_source_pricing_snapshots', [
                'payroll_slip_production_source_id' => $allocationId,
                'revision_number' => 1,
            ]);
            $this->assertDatabaseHas('payroll_slip_production_sources', ['id' => $allocationId]);
        }
    }

    public function test_snapshot_migration_refuses_to_drop_recorded_history(): void
    {
        $payrollSlipId = $this->createPayrollSlip();
        $rateVersionId = $this->createRateVersion();
        $allocationId = $this->createSourceAllocation($payrollSlipId, 8601);
        DB::table('payroll_source_pricing_snapshots')->insert(
            $this->snapshotAttributes($allocationId, $rateVersionId, 1),
        );
        $migration = require database_path('migrations/2026_12_02_232455_create_payroll_source_pricing_snapshots_table.php');

        try {
            $migration->down();
            $this->fail('Rolling back must not drop saved pricing history.');
        } catch (RuntimeException $exception) {
            $this->assertSame('Pricing snapshot history cannot be rolled back after revisions have been recorded.', $exception->getMessage());
        }

        $this->assertTrue(Schema::hasTable('payroll_source_pricing_snapshots'));
        $this->assertDatabaseCount('payroll_source_pricing_snapshots', 1);
    }

    /** @param array<string, mixed> $overrides */
    private function createPayrollSlip(array $overrides = []): int
    {
        return (int) DB::table('payroll_slips')->insertGetId(array_merge([
            'slip_no' => 'TEST-'.Str::uuid(),
            'beneficiary_name' => 'Snapshot Test Beneficiary',
            'payroll_period' => 'December 1-15, 2026',
            'gross_income' => '0.00',
            'total_deductions' => '0.00',
            'net_income' => '0.00',
            'gross_amount' => '0.00',
            'net_amount' => '0.00',
            'created_at' => now(),
            'updated_at' => now(),
        ], $overrides));
    }

    private function createRateVersion(string $exchangeRate = '63.00000000', string $usdPrice = '1.000000'): int
    {
        return (int) DB::table('payroll_box_rate_versions')->insertGetId([
            'version_id' => (string) Str::uuid(),
            'usd_to_php_rate' => $exchangeRate,
            'class_a_big_hands_usd_price' => $usdPrice,
            'class_a_small_hands_usd_price' => $usdPrice,
            'class_a_cps_usd_price' => $usdPrice,
            'class_b_big_hands_usd_price' => $usdPrice,
            'class_b_small_hands_usd_price' => $usdPrice,
            'class_b_cps_usd_price' => $usdPrice,
            'special_usd_price' => $usdPrice,
            'effective_date' => '2026-12-02',
            'created_by' => null,
            'created_by_name' => 'Snapshot Test Manager',
            'change_reason' => 'Isolated schema test only.',
            'created_at' => now(),
        ]);
    }

    private function createSourceAllocation(int $payrollSlipId, int $sourceRecordId): int
    {
        return (int) DB::table('payroll_slip_production_sources')->insertGetId([
            'payroll_slip_id' => $payrollSlipId,
            'source_table' => 'production_box_records',
            'source_record_id' => $sourceRecordId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    /** @return array<string, mixed> */
    private function snapshotAttributes(
        int $allocationId,
        int $rateVersionId,
        int $revisionNumber,
        string $exchangeRate = '63.00000000',
        string $usdPrice = '1.000000',
        string $phpUnitRate = '63.00000000000000',
        string $categoryEarnings = '630.00000000000000',
    ): array {
        return [
            'payroll_slip_production_source_id' => $allocationId,
            'revision_number' => $revisionNumber,
            'source_production_date' => '2026-12-02',
            'class_a_big_hands_quantity' => 10,
            'class_a_small_hands_quantity' => 0,
            'class_a_cps_quantity' => 0,
            'class_b_big_hands_quantity' => 0,
            'class_b_small_hands_quantity' => 0,
            'class_b_cps_quantity' => 0,
            'special_quantity' => 0,
            'payroll_box_rate_version_id' => $rateVersionId,
            'usd_to_php_rate_snapshot' => $exchangeRate,
            'class_a_big_hands_usd_price_snapshot' => $usdPrice,
            'class_a_big_hands_php_unit_rate_snapshot' => $phpUnitRate,
            'class_a_big_hands_php_earnings' => $categoryEarnings,
            'class_a_small_hands_usd_price_snapshot' => $usdPrice,
            'class_a_small_hands_php_unit_rate_snapshot' => $phpUnitRate,
            'class_a_small_hands_php_earnings' => '0.00000000000000',
            'class_a_cps_usd_price_snapshot' => $usdPrice,
            'class_a_cps_php_unit_rate_snapshot' => $phpUnitRate,
            'class_a_cps_php_earnings' => '0.00000000000000',
            'class_b_big_hands_usd_price_snapshot' => $usdPrice,
            'class_b_big_hands_php_unit_rate_snapshot' => $phpUnitRate,
            'class_b_big_hands_php_earnings' => '0.00000000000000',
            'class_b_small_hands_usd_price_snapshot' => $usdPrice,
            'class_b_small_hands_php_unit_rate_snapshot' => $phpUnitRate,
            'class_b_small_hands_php_earnings' => '0.00000000000000',
            'class_b_cps_usd_price_snapshot' => $usdPrice,
            'class_b_cps_php_unit_rate_snapshot' => $phpUnitRate,
            'class_b_cps_php_earnings' => '0.00000000000000',
            'special_usd_price_snapshot' => $usdPrice,
            'special_php_unit_rate_snapshot' => $phpUnitRate,
            'special_php_earnings' => '0.00000000000000',
            'source_gross_php' => $categoryEarnings,
            'calculation_rule_id' => 'exact-product-before-rounding-v1',
            'created_by' => null,
            'created_by_name' => 'Snapshot Test Payroll Personnel',
            'correction_reason' => null,
            'created_at' => now(),
        ];
    }
}
