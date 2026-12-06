<?php

namespace Tests\Feature;

use App\Models\User;
use Brick\Math\BigDecimal;
use Illuminate\Database\QueryException;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class PayrollProductionReconciliationTest extends TestCase
{
    use RefreshDatabase;

    private ?array $managerRateFixture = null;

    public function test_a_production_source_cannot_be_allocated_to_another_slip_or_swapped_in_during_an_edit(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-ALLOC-001', 'Allocation Beneficiary');
        $firstProductionId = $this->createProductionRecord($beneficiaryId);
        $secondProductionId = $this->createProductionRecord($beneficiaryId, ['production_date' => '2026-12-02']);
        $this->actAsPayrollPersonnel();

        $firstSlipId = (int) $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $firstProductionId]],
        ))->assertCreated()->json('id');

        $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $firstProductionId]],
        ))->assertConflict()->assertJsonPath(
            'message',
            'A payroll slip already exists for this beneficiary and period. Edit that slip to preserve one consolidated payroll.',
        );
        $this->assertDatabaseCount('payroll_slips', 1);

        $secondSlipPayload = $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $secondProductionId]],
            ['payroll_period' => 'December 1-15, 2026'],
        );
        $secondSlipId = (int) $this->postJson('/api/payroll-slips', $secondSlipPayload)->assertCreated()->json('id');

        $secondSlipPayload['production_sources'] = [['source_table' => 'production_box_records', 'id' => $firstProductionId]];
        $this->putJson("/api/payroll-slips/{$secondSlipId}", $secondSlipPayload)
            ->assertUnprocessable()
            ->assertJsonPath(
                'message',
                'This production source is already allocated to another payroll slip.',
            );

        $this->assertDatabaseCount('payroll_slips', 2);
        $this->assertDatabaseHas('payroll_slip_production_sources', [
            'payroll_slip_id' => $firstSlipId,
            'source_table' => 'production_box_records',
            'source_record_id' => $firstProductionId,
        ]);
        $this->assertDatabaseHas('payroll_slip_production_sources', [
            'payroll_slip_id' => $secondSlipId,
            'source_table' => 'production_box_records',
            'source_record_id' => $secondProductionId,
        ]);
    }

    public function test_payroll_creation_rolls_back_when_source_allocation_synchronization_fails(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-ALLOC-ROLLBACK', 'Allocation Rollback Beneficiary');
        $productionId = $this->createProductionRecord($beneficiaryId);
        $this->actAsPayrollPersonnel();

        DB::unprepared(<<<'SQL'
            CREATE TRIGGER fail_payroll_source_allocation_insert
            BEFORE INSERT ON payroll_slip_production_sources
            BEGIN
                SELECT RAISE(ABORT, 'payroll_source_allocation_unique');
            END
            SQL);

        try {
            $this->postJson('/api/payroll-slips', $this->payrollPayload(
                $beneficiaryId,
                [['source_table' => 'production_box_records', 'id' => $productionId]],
            ))->assertUnprocessable()->assertJsonValidationErrors('production_sources');

            $this->assertDatabaseCount('payroll_slips', 0);
            $this->assertDatabaseCount('payroll_slip_production_sources', 0);
        } finally {
            DB::unprepared('DROP TRIGGER IF EXISTS fail_payroll_source_allocation_insert');
        }
    }

    public function test_different_unallocated_sources_can_be_used_for_different_periods(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-ALLOC-002', 'Future Period Beneficiary');
        $novemberSourceId = $this->createProductionRecord($beneficiaryId);
        $decemberSourceId = $this->createProductionRecord($beneficiaryId, ['production_date' => '2026-12-02']);
        $this->actAsPayrollPersonnel();

        $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $novemberSourceId]],
        ))->assertCreated();

        $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $decemberSourceId]],
            ['payroll_period' => 'December 1-15, 2026'],
        ))->assertCreated();

        $this->assertDatabaseCount('payroll_slips', 2);
        $this->assertDatabaseCount('payroll_slip_production_sources', 2);
    }

    public function test_authorized_draft_deletion_releases_only_that_draft_source(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-ALLOC-007', 'Draft Release Beneficiary');
        $productionId = $this->createProductionRecord($beneficiaryId);
        $this->actAsPayrollPersonnel();
        $slipId = $this->insertLegacyPayrollSlip($beneficiaryId, $productionId, 'BP-ALLOC-DRAFT-DELETE', '100.00');

        $this->assertDatabaseCount('payroll_source_pricing_snapshots', 0);

        $this->deleteJson("/api/payroll-slips/{$slipId}")->assertOk();
        $this->assertDatabaseMissing('payroll_slip_production_sources', [
            'payroll_slip_id' => $slipId,
            'source_table' => 'production_box_records',
            'source_record_id' => $productionId,
        ]);

        $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $productionId]],
        ))->assertCreated();
    }

    public function test_snapshot_backed_draft_deletion_returns_409_without_changing_pricing_records(): void
    {
        $this->assertSame(1, (int) DB::selectOne('PRAGMA foreign_keys')->foreign_keys);

        $beneficiaryId = $this->createBeneficiary('BEN-ALLOC-SNAPSHOT-DELETE', 'Snapshot Protected Beneficiary');
        $productionId = $this->createProductionRecord($beneficiaryId);
        $this->actAsPayrollPersonnel();
        $slipId = (int) $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $productionId]],
        ))->assertCreated()->json('id');

        $payrollBefore = (array) DB::table('payroll_slips')->where('id', $slipId)->first();
        $allocationsBefore = DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $slipId)
            ->orderBy('id')
            ->get()
            ->map(static fn (object $allocation): array => (array) $allocation)
            ->all();
        $snapshotRowsBefore = DB::table('payroll_source_pricing_snapshots')
            ->whereIn('payroll_slip_production_source_id', array_column($allocationsBefore, 'id'))
            ->orderBy('revision_number')
            ->get()
            ->map(static fn (object $snapshot): array => (array) $snapshot)
            ->all();

        $this->assertCount(1, $allocationsBefore);
        $this->assertCount(1, $snapshotRowsBefore);
        $this->assertSame('Draft', $payrollBefore['validation_status']);
        $rateVersionId = (int) $snapshotRowsBefore[0]['payroll_box_rate_version_id'];
        $rateVersionBefore = (array) DB::table('payroll_box_rate_versions')->where('id', $rateVersionId)->first();

        $manager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $this->actingAs($manager, 'web')
            ->deleteJson("/api/payroll-slips/{$slipId}")
            ->assertForbidden();

        $this->actAsPayrollPersonnel();
        $this->deleteJson("/api/payroll-slips/{$slipId}")
            ->assertConflict()
            ->assertJsonPath('message', 'This Draft has saved pricing snapshots and cannot be permanently deleted.');

        $this->assertSame($payrollBefore, (array) DB::table('payroll_slips')->where('id', $slipId)->first());
        $this->assertSame(
            $allocationsBefore,
            DB::table('payroll_slip_production_sources')
                ->where('payroll_slip_id', $slipId)
                ->orderBy('id')
                ->get()
                ->map(static fn (object $allocation): array => (array) $allocation)
                ->all(),
        );
        $this->assertSame(
            $snapshotRowsBefore,
            DB::table('payroll_source_pricing_snapshots')
                ->whereIn('payroll_slip_production_source_id', array_column($allocationsBefore, 'id'))
                ->orderBy('revision_number')
                ->get()
                ->map(static fn (object $snapshot): array => (array) $snapshot)
                ->all(),
        );
        $this->assertSame($rateVersionBefore, (array) DB::table('payroll_box_rate_versions')->where('id', $rateVersionId)->first());
    }

    public function test_non_draft_payroll_statuses_remain_protected_from_deletion(): void
    {
        $this->actAsPayrollPersonnel();

        foreach ([
            ['validation_status' => 'Submitted for Validation', 'approval_status' => 'Pending Approval'],
            ['validation_status' => 'Validated', 'approval_status' => 'Pending Manager Approval'],
            ['validation_status' => 'Validated', 'approval_status' => 'Approved'],
        ] as $index => $statuses) {
            $beneficiaryId = $this->createBeneficiary(
                'BEN-ALLOC-LOCKED-'.($index + 1),
                'Locked Payroll Beneficiary '.($index + 1),
            );
            $productionId = $this->createProductionRecord($beneficiaryId);
            $slipId = (int) $this->postJson('/api/payroll-slips', $this->payrollPayload(
                $beneficiaryId,
                [['source_table' => 'production_box_records', 'id' => $productionId]],
            ))->assertCreated()->json('id');
            DB::table('payroll_slips')->where('id', $slipId)->update($statuses);

            $this->deleteJson("/api/payroll-slips/{$slipId}")
                ->assertUnprocessable()
                ->assertJsonPath('message', 'Only draft payroll slips can be deleted.');

            $this->assertDatabaseHas('payroll_slips', [
                'id' => $slipId,
                ...$statuses,
            ]);
            $this->assertDatabaseHas('payroll_slip_production_sources', [
                'payroll_slip_id' => $slipId,
                'source_table' => 'production_box_records',
                'source_record_id' => $productionId,
            ]);
        }
    }

    public function test_returned_payroll_correction_and_resubmission_keep_the_same_source_allocation(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-ALLOC-003', 'Returned Allocation Beneficiary');
        $productionId = $this->createProductionRecord($beneficiaryId);
        $payload = $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $productionId]],
        );
        $this->actAsPayrollPersonnel();
        $slipId = (int) $this->postJson('/api/payroll-slips', $payload)->assertCreated()->json('id');
        $allocationId = (int) DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $slipId)
            ->value('id');
        $this->submitPayrollSlip($slipId)->assertOk();

        $this->actAsFinanceOfficer();
        $this->putJson("/api/payroll-slips/{$slipId}/return", [
            'category' => 'Correction',
            'reason' => 'Correct the payroll details.',
            'manual_assessments' => $this->financeAssessments('beneficiary'),
        ])->assertOk()->assertJsonPath('validation_status', 'Returned for Correction');
        $this->assertDatabaseHas('payroll_slip_production_sources', [
            'payroll_slip_id' => $slipId,
            'source_table' => 'production_box_records',
            'source_record_id' => $productionId,
        ]);

        $this->actAsPayrollPersonnel();
        $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $productionId]],
        ))->assertConflict()->assertJsonPath(
            'message',
            'A payroll slip already exists for this beneficiary and period. Edit that slip to preserve one consolidated payroll.',
        );
        $this->putJson("/api/payroll-slips/{$slipId}", $payload)
            ->assertOk()->assertJsonPath('validation_status', 'Returned for Correction');
        $this->assertSame($allocationId, (int) DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $slipId)
            ->value('id'));
        $payload['validation_status'] = 'Submitted for Validation';
        $this->putJson("/api/payroll-slips/{$slipId}", $payload)
            ->assertOk()->assertJsonPath('validation_status', 'Submitted for Validation');

        $this->assertDatabaseCount('payroll_slips', 1);
        $this->assertDatabaseCount('payroll_slip_production_sources', 1);
        $this->assertSame($allocationId, (int) DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $slipId)
            ->value('id'));
        $this->assertDatabaseHas('payroll_slip_production_sources', [
            'payroll_slip_id' => $slipId,
            'source_table' => 'production_box_records',
            'source_record_id' => $productionId,
        ]);
    }

    public function test_approved_payroll_retains_ownership_of_its_production_source(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-ALLOC-004', 'Approved Allocation Beneficiary');
        $productionId = $this->createProductionRecord($beneficiaryId);
        $this->actAsPayrollPersonnel();
        $slipId = (int) $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $productionId]],
        ))->assertCreated()->json('id');
        $this->submitPayrollSlip($slipId)->assertOk();

        $this->actAsFinanceOfficer();
        $this->putJson("/api/payroll-slips/{$slipId}/validate", ['manual_assessments' => $this->financeAssessments()])
            ->assertOk()->assertJsonPath('validation_status', 'Validated');
        $this->assertDatabaseHas('payroll_slip_production_sources', [
            'payroll_slip_id' => $slipId,
            'source_table' => 'production_box_records',
            'source_record_id' => $productionId,
        ]);

        $manager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $this->actingAs($manager, 'web');
        $this->putJson("/api/payroll-slips/{$slipId}/manager-approve", [])->assertOk()
            ->assertJsonPath('approval_status', 'Approved');

        $this->actAsPayrollPersonnel();
        $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $productionId]],
        ))->assertConflict()->assertJsonPath(
            'message',
            'A payroll slip already exists for this beneficiary and period. Edit that slip to preserve one consolidated payroll.',
        );
        $this->deleteJson("/api/payroll-slips/{$slipId}")->assertUnprocessable();

        $this->assertDatabaseHas('payroll_slips', ['id' => $slipId, 'approval_status' => 'Approved']);
        $this->assertDatabaseHas('payroll_slip_production_sources', [
            'payroll_slip_id' => $slipId,
            'source_table' => 'production_box_records',
            'source_record_id' => $productionId,
        ]);
    }

    public function test_same_numeric_source_id_in_different_source_tables_is_distinct(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-ALLOC-005', 'Mixed Source Beneficiary');
        $productionBoxId = $this->createProductionRecord($beneficiaryId);
        Schema::create('production_records', function (Blueprint $table): void {
            $table->id();
            $table->string('record_no')->nullable();
            $table->foreignId('beneficiary_id');
            $table->date('harvest_date')->nullable();
            $table->date('packing_date')->nullable();
            $table->unsignedInteger('class_a_big_hands')->default(0);
            $table->unsignedInteger('class_a_small_hands')->default(0);
            $table->unsignedInteger('class_a_cps')->default(0);
            $table->unsignedInteger('class_b_big_hands')->default(0);
            $table->unsignedInteger('class_b_small_hands')->default(0);
            $table->unsignedInteger('class_b_cps')->default(0);
            $table->unsignedInteger('special_total')->default(0);
            $table->timestamps();
        });

        try {
            DB::table('production_records')->insert([
                'id' => $productionBoxId,
                'record_no' => 'PR-ALLOC-001',
                'beneficiary_id' => $beneficiaryId,
                'harvest_date' => '2026-11-19',
                'packing_date' => '2026-11-20',
                'class_a_big_hands' => 1,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $this->actAsPayrollPersonnel();

            $payload = $this->payrollPayload(
                $beneficiaryId,
                [
                    ['source_table' => 'production_box_records', 'id' => $productionBoxId],
                    ['source_table' => 'production_records', 'id' => $productionBoxId],
                ],
                ['class_a_boxes' => 2, 'gross_amount' => 200, 'net_amount' => 200],
            );
            $slipId = (int) $this->postJson('/api/payroll-slips', $payload)
                ->assertCreated()
                ->assertJsonCount(2, 'production_sources')
                ->json('id');

            $allocationsBefore = DB::table('payroll_slip_production_sources')
                ->where('payroll_slip_id', $slipId)
                ->orderBy('source_table')
                ->orderBy('source_record_id')
                ->get(['id', 'source_table', 'source_record_id'])
                ->map(static fn (object $allocation): array => [
                    'id' => (int) $allocation->id,
                    'source_table' => (string) $allocation->source_table,
                    'source_record_id' => (int) $allocation->source_record_id,
                ])
                ->all();
            $this->assertCount(2, $allocationsBefore);
            $snapshotRowsBefore = DB::table('payroll_source_pricing_snapshots')
                ->whereIn('payroll_slip_production_source_id', array_column($allocationsBefore, 'id'))
                ->orderBy('payroll_slip_production_source_id')
                ->orderBy('revision_number')
                ->get()
                ->map(static fn (object $snapshot): array => (array) $snapshot)
                ->all();
            $this->assertCount(2, $snapshotRowsBefore);
            $this->assertSame(
                ['production_box_records', 'production_records'],
                DB::table('payroll_slip_production_sources as allocations')
                    ->join('payroll_source_pricing_snapshots as snapshots', 'snapshots.payroll_slip_production_source_id', '=', 'allocations.id')
                    ->where('allocations.payroll_slip_id', $slipId)
                    ->orderBy('allocations.source_table')
                    ->pluck('allocations.source_table')
                    ->all(),
            );
            $payrollTotalsBefore = DB::table('payroll_slips')
                ->where('id', $slipId)
                ->first(['gross_amount', 'total_deductions', 'net_amount']);

            $this->putJson("/api/payroll-slips/{$slipId}", $payload)
                ->assertOk()
                ->assertJsonCount(2, 'production_sources');

            $allocationsAfter = DB::table('payroll_slip_production_sources')
                ->where('payroll_slip_id', $slipId)
                ->orderBy('source_table')
                ->orderBy('source_record_id')
                ->get(['id', 'source_table', 'source_record_id'])
                ->map(static fn (object $allocation): array => [
                    'id' => (int) $allocation->id,
                    'source_table' => (string) $allocation->source_table,
                    'source_record_id' => (int) $allocation->source_record_id,
                ])
                ->all();

            $this->assertSame($allocationsBefore, $allocationsAfter);
            $this->assertSame(
                $snapshotRowsBefore,
                DB::table('payroll_source_pricing_snapshots')
                    ->whereIn('payroll_slip_production_source_id', array_column($allocationsBefore, 'id'))
                    ->orderBy('payroll_slip_production_source_id')
                    ->orderBy('revision_number')
                    ->get()
                    ->map(static fn (object $snapshot): array => (array) $snapshot)
                    ->all(),
            );
            $this->assertEquals(
                $payrollTotalsBefore,
                DB::table('payroll_slips')
                    ->where('id', $slipId)
                    ->first(['gross_amount', 'total_deductions', 'net_amount']),
            );

            $this->assertDatabaseCount('payroll_slip_production_sources', 2);
            $this->assertDatabaseCount('payroll_source_pricing_snapshots', 2);
        } finally {
            Schema::dropIfExists('production_records');
        }
    }

    public function test_database_unique_index_rejects_cross_slip_allocation_and_migration_refuses_legacy_conflicts(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-ALLOC-006', 'Database Guard Beneficiary');
        $firstProductionId = $this->createProductionRecord($beneficiaryId);
        $secondProductionId = $this->createProductionRecord($beneficiaryId, ['production_date' => '2026-12-02']);
        $this->actAsPayrollPersonnel();
        $firstSlipId = (int) $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $firstProductionId]],
        ))->assertCreated()->json('id');
        $secondSlipId = (int) $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $secondProductionId]],
            ['payroll_period' => 'December 1-15, 2026'],
        ))->assertCreated()->json('id');

        try {
            DB::table('payroll_slip_production_sources')->insert([
                'payroll_slip_id' => $secondSlipId,
                'source_table' => 'production_box_records',
                'source_record_id' => $firstProductionId,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $this->fail('The database must reject a source already owned by another slip.');
        } catch (QueryException) {
            $this->assertDatabaseCount('payroll_slip_production_sources', 2);
        }

        Schema::table('payroll_slip_production_sources', function (Blueprint $table): void {
            $table->dropUnique('payroll_source_allocation_unique');
        });
        DB::table('payroll_slip_production_sources')->insert([
            'payroll_slip_id' => $secondSlipId,
            'source_table' => 'production_box_records',
            'source_record_id' => $firstProductionId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $migration = require database_path('migrations/2026_11_30_003437_add_unique_allocation_to_payroll_slip_production_sources_table.php');
        try {
            $migration->up();
            $this->fail('The migration must stop when legacy cross-slip allocations exist.');
        } catch (\RuntimeException $exception) {
            $this->assertStringContainsString('Duplicate payroll production source allocations', $exception->getMessage());
        }

        $this->assertDatabaseCount('payroll_slip_production_sources', 3);
        $this->assertDatabaseHas('payroll_slip_production_sources', [
            'payroll_slip_id' => $secondSlipId,
            'source_table' => 'production_box_records',
            'source_record_id' => $firstProductionId,
        ]);
        $this->assertDatabaseHas('payroll_slip_production_sources', [
            'payroll_slip_id' => $firstSlipId,
            'source_table' => 'production_box_records',
            'source_record_id' => $firstProductionId,
        ]);
    }

    public function test_similar_beneficiary_names_cannot_use_each_others_production_records(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-SOURCE-001', 'Rowena C. Mendoza');
        $similarBeneficiaryId = $this->createBeneficiary('BEN-SOURCE-002', 'Mendoza, Rowena C.');
        $otherProductionId = $this->createProductionRecord($similarBeneficiaryId, ['class_a_big_hands' => 4]);
        $this->actAsPayrollPersonnel();

        $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $otherProductionId]],
        ))->assertUnprocessable()->assertJsonValidationErrors('production_sources.0');

        $this->assertDatabaseCount('payroll_slips', 0);
        $this->assertDatabaseCount('payroll_slip_production_sources', 0);
    }

    public function test_multiple_source_records_use_seven_independent_rates_and_full_credit_deduction(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-SOURCE-003', 'Registered Beneficiary');
        $firstProductionId = $this->createProductionRecord($beneficiaryId, [
            'class_a_big_hands' => 1,
            'class_a_small_hands' => 1,
            'class_b_big_hands' => 1,
            'special_product' => 1,
        ]);
        $secondProductionId = $this->createProductionRecord($beneficiaryId, [
            'production_date' => '2026-11-20',
            'class_a_big_hands' => 0,
            'class_a_cps' => 3,
            'class_b_small_hands' => 2,
            'special_product' => 2,
        ]);
        $this->createCreditTransaction('BEN-SOURCE-003', 40.00);
        $this->createCreditTransaction('BEN-SOURCE-003', 15.00);
        $this->actAsPayrollPersonnel();

        $response = $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [
                ['source_table' => 'production_box_records', 'id' => $firstProductionId],
                ['source_table' => 'production_box_records', 'id' => $secondProductionId],
            ],
            [
                'class_a_boxes' => 5,
                'class_b_boxes' => 3,
                'special_boxes' => 3,
                'class_a_price' => 100,
                'class_b_price' => 50,
                'class_a_big_hands_price' => 100,
                'class_a_small_hands_price' => 100,
                'class_a_cps_price' => 100,
                'class_b_big_hands_price' => 50,
                'class_b_small_hands_price' => 50,
                'class_b_cps_price' => 50,
                'special_price' => 25,
                'labor_cost' => 20,
                'other_deduction_items' => [['type' => 'Authorized deduction', 'amount' => 10]],
            ],
        ))->assertCreated()
            ->assertJsonPath('beneficiary_id', $beneficiaryId)
            ->assertJsonPath('class_a_boxes', 5)
            ->assertJsonPath('class_b_boxes', 3)
            ->assertJsonPath('special_boxes', 3)
            ->assertJsonPath('gross_amount', 725)
            ->assertJsonPath('credit_deduction', 55)
            ->assertJsonPath('previous_balance', 0)
            ->assertJsonPath('total_deductions', 85)
            ->assertJsonPath('net_amount', 640)
            ->assertJsonCount(2, 'production_sources');

        $payrollSlipId = (int) $response->json('id');
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $payrollSlipId,
            'beneficiary_id' => $beneficiaryId,
            'class_a_boxes' => 5,
            'class_b_boxes' => 3,
            'special_boxes' => 3,
        ]);
        $savedSlip = DB::table('payroll_slips')->where('id', $payrollSlipId)->first();
        $this->assertEquals(0.0, (float) $savedSlip->class_a_price);
        $this->assertEquals(0.0, (float) $savedSlip->class_b_price);
        foreach ([
            'class_a_big_hands_price',
            'class_a_small_hands_price',
            'class_a_cps_price',
            'class_b_big_hands_price',
            'class_b_small_hands_price',
            'class_b_cps_price',
        ] as $legacyRateColumn) {
            $this->assertNull($savedSlip->{$legacyRateColumn});
        }
        $this->assertSame(0.0, (float) $savedSlip->special_price);
        $this->assertEquals(725.0, (float) $savedSlip->gross_amount);
        $this->assertEquals(55.0, (float) $savedSlip->credit_deduction);
        $this->assertEquals(0.0, (float) $savedSlip->previous_balance);
        $this->assertEquals(20.0, (float) $savedSlip->labor_cost);
        $this->assertEquals(10.0, (float) $savedSlip->other_deductions);
        $this->assertEquals(85.0, (float) $savedSlip->total_deductions);
        $this->assertEquals(640.0, (float) $savedSlip->net_amount);
        $this->assertDatabaseCount('payroll_slip_production_sources', 2);
        $allocationIds = DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $payrollSlipId)
            ->pluck('id');
        $snapshots = DB::table('payroll_source_pricing_snapshots')
            ->whereIn('payroll_slip_production_source_id', $allocationIds)
            ->orderBy('payroll_slip_production_source_id')
            ->get();
        $this->assertCount(2, $snapshots);
        foreach ([
            'class_a_big_hands' => '100.00000000000000',
            'class_a_small_hands' => '100.00000000000000',
            'class_a_cps' => '100.00000000000000',
            'class_b_big_hands' => '50.00000000000000',
            'class_b_small_hands' => '50.00000000000000',
            'class_b_cps' => '50.00000000000000',
            'special' => '25.00000000000000',
        ] as $category => $expectedUnitRate) {
            $this->assertDecimalEqual($expectedUnitRate, $snapshots[0]->{"{$category}_php_unit_rate_snapshot"});
            $this->assertDecimalEqual($expectedUnitRate, $snapshots[1]->{"{$category}_php_unit_rate_snapshot"});
        }
        $this->assertDatabaseCount('credit_deductions', 0);

        $this->getJson('/api/app-data')
            ->assertOk()
            ->assertJsonPath('payrollSlips.0.gross_amount', 725)
            ->assertJsonCount(2, 'payrollSlips.0.production_sources')
            ->assertJsonPath('payrollSlips.0.production_reconciliation.status', 'matched')
            ->assertJsonPath('payrollSlips.0.production_reconciliation.source_quantities.class_a_boxes', 5)
            ->assertJsonPath('payrollSlips.0.production_reconciliation.source_quantities.class_a_cps', 3)
            ->assertJsonPath('payrollSlips.0.production_reconciliation.source_quantities.class_b_small_hands', 2)
            ->assertJsonPath('payrollSlips.0.production_reconciliation.source_quantities.class_b_boxes', 3)
            ->assertJsonPath('payrollSlips.0.production_reconciliation.source_quantities.special_boxes', 3)
            ->assertJsonCount(2, 'payrollSlips.0.production_reconciliation.source_records')
            ->assertJsonPath('payrollSlips.0.production_reconciliation.financial.calculated_gross_amount', '725.00')
            ->assertJsonPath('payrollSlips.0.production_reconciliation.financial.status', 'matched');
    }

    public function test_new_payroll_rejects_a_forged_previous_unpaid_balance(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-PREVIOUS-NEW-001', 'New Payroll Beneficiary');
        $productionId = $this->createProductionRecord($beneficiaryId);
        $this->actAsPayrollPersonnel();

        $newPayrollPayload = $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $productionId]],
        );
        unset($newPayrollPayload['previous_balance']);
        $newSlipId = (int) $this->postJson('/api/payroll-slips', $newPayrollPayload)
            ->assertCreated()
            ->assertJsonPath('previous_balance', 0)
            ->json('id');
        $this->assertDatabaseHas('payroll_slips', ['id' => $newSlipId, 'previous_balance' => '0.00']);

        $forgedBeneficiaryId = $this->createBeneficiary('BEN-PREVIOUS-NEW-002', 'Forged Balance Beneficiary');
        $forgedProductionId = $this->createProductionRecord($forgedBeneficiaryId);
        $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $forgedBeneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $forgedProductionId]],
            ['previous_balance' => 25, 'total_deductions' => 25, 'net_amount' => 75],
        ))->assertUnprocessable()->assertJsonValidationErrors('previous_balance');

        $forgedPayload = $this->payrollPayload(
            $forgedBeneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $forgedProductionId]],
            ['previous_balance' => 0.001],
        );
        $this->postJson('/api/payroll-slips', $forgedPayload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('previous_balance');

        $this->assertDatabaseCount('payroll_slips', 1);
    }

    public function test_eligible_edit_preserves_an_existing_previous_balance_and_rejects_changes(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-PREVIOUS-EDIT-001', 'Existing Payroll Beneficiary');
        $productionId = $this->createProductionRecord($beneficiaryId);
        $this->actAsPayrollPersonnel();
        $payload = $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $productionId]],
        );
        $slipId = (int) $this->postJson('/api/payroll-slips', $payload)->assertCreated()->json('id');

        DB::table('payroll_slips')->where('id', $slipId)->update([
            'previous_balance' => 17,
            'total_deductions' => 17,
            'net_amount' => 83,
        ]);
        unset($payload['previous_balance']);

        $this->putJson("/api/payroll-slips/{$slipId}", $payload)
            ->assertOk()
            ->assertJsonPath('previous_balance', 17)
            ->assertJsonPath('total_deductions', 17)
            ->assertJsonPath('net_amount', 83);

        $payload['previous_balance'] = 5;
        $this->putJson("/api/payroll-slips/{$slipId}", $payload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('previous_balance');

        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'previous_balance' => '17.00',
            'total_deductions' => '17.00',
            'net_amount' => '83.00',
        ]);
    }

    public function test_production_record_source_table_is_supported(): void
    {
        Schema::create('production_records', function ($table): void {
            $table->id();
            $table->string('record_no')->nullable();
            $table->foreignId('beneficiary_id');
            $table->date('harvest_date')->nullable();
            $table->date('packing_date')->nullable();
            $table->unsignedInteger('class_a_big_hands')->default(0);
            $table->unsignedInteger('class_a_small_hands')->default(0);
            $table->unsignedInteger('class_a_cps')->default(0);
            $table->unsignedInteger('class_b_big_hands')->default(0);
            $table->unsignedInteger('class_b_small_hands')->default(0);
            $table->unsignedInteger('class_b_cps')->default(0);
            $table->unsignedInteger('special_total')->default(0);
            $table->timestamps();
        });

        try {
            $beneficiaryId = $this->createBeneficiary('BEN-SOURCE-004', 'Legacy production beneficiary');
            $productionId = DB::table('production_records')->insertGetId([
                'record_no' => 'PR-TEST-001',
                'beneficiary_id' => $beneficiaryId,
                'harvest_date' => '2026-11-19',
                'packing_date' => '2026-11-20',
                'class_a_big_hands' => 2,
                'class_a_small_hands' => 1,
                'class_b_cps' => 3,
                'special_total' => 4,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $this->actAsPayrollPersonnel();

            $this->postJson('/api/payroll-slips', $this->payrollPayload(
                $beneficiaryId,
                [['source_table' => 'production_records', 'id' => $productionId]],
                [
                    'class_a_boxes' => 3,
                    'class_b_boxes' => 3,
                    'special_boxes' => 4,
                    'class_a_price' => 10,
                    'class_b_price' => 20,
                    'class_a_big_hands_price' => 10,
                    'class_a_small_hands_price' => 10,
                    'class_a_cps_price' => 10,
                    'class_b_big_hands_price' => 20,
                    'class_b_small_hands_price' => 20,
                    'class_b_cps_price' => 20,
                    'special_price' => 30,
                    'gross_amount' => 210,
                    'net_amount' => 210,
                ],
            ))->assertCreated()
                ->assertJsonPath('class_a_boxes', 3)
                ->assertJsonPath('class_b_boxes', 3)
                ->assertJsonPath('special_boxes', 4)
                ->assertJsonPath('gross_amount', 210)
                ->assertJsonPath('production_sources.0.source_table', 'production_records')
                ->assertJsonPath('production_sources.0.id', $productionId);
        } finally {
            Schema::dropIfExists('production_records');
        }
    }

    public function test_period_and_forged_quantities_or_financial_totals_are_rejected(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-SOURCE-005', 'Period beneficiary');
        $outsideProductionId = $this->createProductionRecord($beneficiaryId, [
            'production_date' => '2026-11-15',
            'class_a_big_hands' => 1,
        ]);
        $validProductionId = $this->createProductionRecord($beneficiaryId, ['class_a_big_hands' => 1]);
        $this->actAsPayrollPersonnel();

        $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $outsideProductionId]],
        ))->assertUnprocessable()->assertJsonValidationErrors('production_sources.0');

        $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => 999999]],
        ))->assertUnprocessable()->assertJsonValidationErrors('production_sources.0');

        $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $validProductionId]],
            ['class_a_boxes' => 9],
        ))->assertUnprocessable()->assertJsonValidationErrors('class_a_boxes');

        $forgedGrossPayload = $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $validProductionId]],
        );
        $forgedGrossPayload['gross_amount'] = 999;
        $this->postJson('/api/payroll-slips', $forgedGrossPayload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('gross_amount');

        $forgedDeductionsPayload = $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $validProductionId]],
        );
        $forgedDeductionsPayload['total_deductions'] = 1;
        $this->postJson('/api/payroll-slips', $forgedDeductionsPayload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('total_deductions');

        $forgedNetPayload = $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $validProductionId]],
        );
        $forgedNetPayload['net_amount'] = 99;
        $this->postJson('/api/payroll-slips', $forgedNetPayload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('net_amount');

        $forgedCreditPayload = $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $validProductionId]],
        );
        $forgedCreditPayload['credit_deduction'] = 1;
        $forgedCreditPayload['material_deduction'] = 1;
        $this->postJson('/api/payroll-slips', $forgedCreditPayload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('credit_deduction');

        $this->assertDatabaseCount('payroll_slips', 0);
    }

    public function test_finance_cannot_validate_when_a_linked_source_belongs_to_another_beneficiary(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-SOURCE-FINANCE-001', 'Payroll Beneficiary');
        $otherBeneficiaryId = $this->createBeneficiary('BEN-SOURCE-FINANCE-002', 'Other Beneficiary');
        $validProductionId = $this->createProductionRecord($beneficiaryId);
        $otherProductionId = $this->createProductionRecord($otherBeneficiaryId);
        $this->actAsPayrollPersonnel();

        $slipId = (int) $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $validProductionId]],
        ))->assertCreated()->json('id');
        DB::table('payroll_slips')->where('id', $slipId)->update(['validation_status' => 'Submitted for Validation']);
        DB::table('payroll_slip_production_sources')->where('payroll_slip_id', $slipId)->update(['source_record_id' => $otherProductionId]);

        $this->actAsFinanceOfficer();
        $this->putJson("/api/payroll-slips/{$slipId}/validate", ['manual_assessments' => $this->financeAssessments()])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('production_sources.0');
        $this->assertDatabaseHas('payroll_slips', ['id' => $slipId, 'validation_status' => 'Submitted for Validation']);
    }

    public function test_finance_cannot_validate_a_historical_slip_with_missing_source_references(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-SOURCE-FINANCE-003', 'Historical Beneficiary');
        $productionId = $this->createProductionRecord($beneficiaryId);
        $this->actAsPayrollPersonnel();
        $slipId = $this->insertLegacyPayrollSlip(
            $beneficiaryId,
            $productionId,
            'BP-HISTORY-MISSING-SOURCE',
            '100.00',
        );
        DB::table('payroll_slips')->where('id', $slipId)->update(['validation_status' => 'Submitted for Validation']);
        DB::table('payroll_slip_production_sources')->where('payroll_slip_id', $slipId)->delete();
        $legacyReferences = [];
        foreach (['production_record_id', 'production_box_record_id'] as $column) {
            if (Schema::hasColumn('payroll_slips', $column)) {
                $legacyReferences[$column] = null;
            }
        }
        DB::table('payroll_slips')->where('id', $slipId)->update($legacyReferences);

        $this->actAsFinanceOfficer();
        $this->putJson("/api/payroll-slips/{$slipId}/validate", ['manual_assessments' => $this->financeAssessments()])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('production_sources');
        $this->assertDatabaseHas('payroll_slips', ['id' => $slipId, 'validation_status' => 'Submitted for Validation']);
    }

    public function test_finance_rejects_forged_saved_financial_amounts(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-SOURCE-FINANCE-004', 'Financial Check Beneficiary');
        $productionId = $this->createProductionRecord($beneficiaryId);
        $this->actAsPayrollPersonnel();
        $slipId = (int) $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $productionId]],
        ))->assertCreated()->json('id');
        DB::table('payroll_slips')->where('id', $slipId)->update([
            'validation_status' => 'Submitted for Validation',
            'gross_amount' => 999,
        ]);

        $this->actAsFinanceOfficer();
        $this->putJson("/api/payroll-slips/{$slipId}/validate", ['manual_assessments' => $this->financeAssessments()])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('gross_amount');
        $this->assertDatabaseHas('payroll_slips', ['id' => $slipId, 'validation_status' => 'Submitted for Validation']);
    }

    public function test_forged_category_quantity_and_negative_category_rate_are_rejected(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-SOURCE-PRICE-001', 'Category Rates Beneficiary');
        $productionId = $this->createProductionRecord($beneficiaryId, [
            'class_a_big_hands' => 2,
            'class_a_small_hands' => 1,
        ]);
        $this->actAsPayrollPersonnel();

        $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $productionId]],
            ['class_a_boxes' => 3, 'class_b_boxes' => 0, 'class_a_big_hands' => 99],
        ))->assertUnprocessable()->assertJsonValidationErrors('class_a_big_hands');

        $this->postJson('/api/payroll-slips', $this->payrollPayload(
            $beneficiaryId,
            [['source_table' => 'production_box_records', 'id' => $productionId]],
            ['class_a_big_hands_price' => -1],
        ))->assertUnprocessable()->assertJsonValidationErrors('class_a_big_hands_price');

        $this->assertDatabaseCount('payroll_slips', 0);
    }

    public function test_category_rates_are_stored_per_slip_when_another_payroll_is_edited(): void
    {
        $firstBeneficiaryId = $this->createBeneficiary('BEN-RATE-001', 'First Rate Beneficiary');
        $secondBeneficiaryId = $this->createBeneficiary('BEN-RATE-002', 'Second Rate Beneficiary');
        $firstProductionId = $this->createProductionRecord($firstBeneficiaryId);
        $secondProductionId = $this->createProductionRecord($secondBeneficiaryId);
        $this->actAsPayrollPersonnel();

        $firstSlipId = $this->insertLegacyPayrollSlip($firstBeneficiaryId, $firstProductionId, 'BP-RATE-LEGACY-001', '120.00');
        $secondSlipId = $this->insertLegacyPayrollSlip($secondBeneficiaryId, $secondProductionId, 'BP-RATE-LEGACY-002', '85.00');

        $this->putJson("/api/payroll-slips/{$firstSlipId}", $this->legacyPayrollPayload(
            $firstBeneficiaryId,
            $firstProductionId,
            '135.00',
        ))->assertOk();

        $this->assertDatabaseHas('payroll_slips', ['id' => $firstSlipId, 'class_a_big_hands_price' => '135.00']);
        $this->assertDatabaseHas('payroll_slips', ['id' => $secondSlipId, 'class_a_big_hands_price' => '85.00']);
    }

    public function test_legacy_three_rate_slips_remain_readable_but_cannot_be_finance_validated(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-SOURCE-LEGACY-001', 'Legacy Payroll Beneficiary');
        $productionId = $this->createProductionRecord($beneficiaryId);
        $this->actAsPayrollPersonnel();
        $slipId = $this->insertLegacyPayrollSlip($beneficiaryId, $productionId, 'BP-LEGACY-PRICE-001', '100.00');
        DB::table('payroll_slips')->where('id', $slipId)->update([
            'validation_status' => 'Submitted for Validation',
            'class_a_big_hands_price' => null,
            'class_a_small_hands_price' => null,
            'class_a_cps_price' => null,
            'class_b_big_hands_price' => null,
            'class_b_small_hands_price' => null,
            'class_b_cps_price' => null,
        ]);

        $this->actAsFinanceOfficer();
        $this->getJson('/api/app-data?role=finance_officer')
            ->assertOk()
            ->assertJsonPath('payrollSlips.0.production_reconciliation.financial.pricing_mode', 'legacy_three_rate')
            ->assertJsonPath('payrollSlips.0.production_reconciliation.financial.status', 'mismatch')
            ->assertJsonPath('payrollSlips.0.production_reconciliation.status', 'mismatch');

        $this->putJson("/api/payroll-slips/{$slipId}/validate", ['manual_assessments' => $this->financeAssessments()])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('category_rates');
        $this->assertDatabaseHas('payroll_slips', ['id' => $slipId, 'validation_status' => 'Submitted for Validation']);
    }

    private function payrollPayload(int $beneficiaryId, array $productionSources, array $overrides = [], ?int $currentPayrollSlipId = null): array
    {
        $beneficiary = DB::table('beneficiaries')->where('id', $beneficiaryId)->first();
        $nameColumn = Schema::hasColumn('beneficiaries', 'full_name') ? 'full_name' : 'name';
        $codeColumn = Schema::hasColumn('beneficiaries', 'code') ? 'code' : 'beneficiary_code';
        $payload = array_replace([
            'slip_no' => 'BP-RECON-'.strtoupper(bin2hex(random_bytes(4))),
            'beneficiary_id' => $beneficiaryId,
            'beneficiary_name' => $beneficiary->{$nameColumn},
            'beneficiary_code' => $beneficiary->{$codeColumn},
            'production_sources' => $productionSources,
            'payroll_period' => 'November 16-30, 2026',
            'class_a_boxes' => 1,
            'class_b_boxes' => 0,
            'special_boxes' => 0,
            'class_a_price' => 100,
            'class_b_price' => 0,
            'class_a_big_hands_price' => 100,
            'class_a_small_hands_price' => 0,
            'class_a_cps_price' => 0,
            'class_b_big_hands_price' => 0,
            'class_b_small_hands_price' => 0,
            'class_b_cps_price' => 0,
            'special_price' => 0,
            'material_deduction' => 0,
            'previous_balance' => 0,
            'labor_cost' => 0,
            'other_deductions' => 0,
            'other_deduction_items' => [],
            'gross_amount' => 100,
            'credit_deduction' => 0,
            'total_deductions' => 0,
            'net_amount' => 100,
            'validation_status' => 'Draft',
        ], $overrides);

        $rateFields = [
            'class_a_big_hands_price' => 'class_a_big_hands_usd_price',
            'class_a_small_hands_price' => 'class_a_small_hands_usd_price',
            'class_a_cps_price' => 'class_a_cps_usd_price',
            'class_b_big_hands_price' => 'class_b_big_hands_usd_price',
            'class_b_small_hands_price' => 'class_b_small_hands_usd_price',
            'class_b_cps_price' => 'class_b_cps_usd_price',
            'special_price' => 'special_usd_price',
        ];
        $defaultRateValues = [
            'class_a_big_hands_price' => '100',
            'class_a_small_hands_price' => '1',
            'class_a_cps_price' => '1',
            'class_b_big_hands_price' => '1',
            'class_b_small_hands_price' => '1',
            'class_b_cps_price' => '1',
            'special_price' => '1',
        ];
        $ratePrices = [];
        $invalidRateAttempts = [];
        foreach ($rateFields as $payloadField => $databaseField) {
            $value = trim((string) ($payload[$payloadField] ?? $defaultRateValues[$payloadField]));
            if (str_starts_with($value, '-')) {
                $invalidRateAttempts[$payloadField] = $payload[$payloadField];
                $value = $defaultRateValues[$payloadField];
            } elseif (preg_match('/^0+(?:\.0*)?$/D', $value)) {
                $value = $defaultRateValues[$payloadField];
            }

            $ratePrices[$databaseField] = $this->normalizeFixtureDecimal($value);
        }
        $this->ensureManagerRateVersion($ratePrices);

        foreach ([
            'class_a_price',
            'class_b_price',
            ...array_keys($rateFields),
            'material_deduction',
            'other_deductions',
            'gross_amount',
            'credit_deduction',
            'total_deductions',
            'net_amount',
        ] as $legacyField) {
            unset($payload[$legacyField]);
        }
        $payload['pricing_mode'] = 'manager_usd';
        $payload['source_eligibility_fingerprint'] = $this->sourceEligibilityFingerprint(
            $beneficiaryId,
            (string) $payload['payroll_period'],
            $productionSources,
            $currentPayrollSlipId,
        );

        return array_replace($payload, $invalidRateAttempts);
    }

    /** @param array<int, array{source_table: string, id: int}> $productionSources */
    private function sourceEligibilityFingerprint(
        int $beneficiaryId,
        string $payrollPeriod,
        array $productionSources,
        ?int $currentPayrollSlipId = null,
    ): string {
        $payrollPersonnel = auth('web')->user();
        if (! $payrollPersonnel instanceof User || $payrollPersonnel->getAttribute('role') !== 'payroll_personnel') {
            $payrollPersonnel = User::query()->where('role', 'payroll_personnel')->first()
                ?? User::factory()->create(['role' => 'payroll_personnel', 'active' => true]);
        }

        $previewPayload = [
            'beneficiary_id' => $beneficiaryId,
            'payroll_period' => $payrollPeriod,
            'production_sources' => $productionSources,
        ];
        if ($currentPayrollSlipId !== null) {
            $previewPayload['current_payroll_slip_id'] = $currentPayrollSlipId;
        }

        $preview = $this->actingAs($payrollPersonnel, 'web')->postJson('/api/payroll-pricing-preview', $previewPayload);
        if ($preview->getStatusCode() >= 200 && $preview->getStatusCode() < 300) {
            return (string) $preview->json('eligibility_fingerprint');
        }

        return str_repeat('0', 64);
    }

    private function submitPayrollSlip(int $payrollSlipId): TestResponse
    {
        $slip = DB::table('payroll_slips')->where('id', $payrollSlipId)->first();
        $productionSources = DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $payrollSlipId)
            ->orderBy('id')
            ->get(['source_table', 'source_record_id'])
            ->map(static fn (object $source): array => [
                'source_table' => (string) $source->source_table,
                'id' => (int) $source->source_record_id,
            ])
            ->all();

        return $this->actingAs(User::query()->where('role', 'payroll_personnel')->firstOrFail(), 'web')
            ->putJson("/api/payroll-slips/{$payrollSlipId}/submit", [
                'source_eligibility_fingerprint' => $this->sourceEligibilityFingerprint(
                    (int) $slip->beneficiary_id,
                    (string) $slip->payroll_period,
                    $productionSources,
                    $payrollSlipId,
                ),
            ]);
    }

    private function ensureManagerRateVersion(array $ratePrices): void
    {
        if ($this->managerRateFixture !== null) {
            if ($this->managerRateFixture !== $ratePrices) {
                throw new \LogicException('A test must not create ambiguous rate versions for the same effective date.');
            }

            return;
        }

        $manager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $rateVersionId = (int) DB::table('payroll_box_rate_versions')->insertGetId([
            'version_id' => (string) Str::uuid(),
            'usd_to_php_rate' => '1.00000000',
            ...$ratePrices,
            'effective_date' => '2026-01-01',
            'created_by' => $manager->id,
            'created_by_name' => $manager->name,
            'change_reason' => 'Isolated test payroll pricing fixture',
            'created_at' => now(),
        ]);
        DB::table('payroll_box_rate_effective_versions')->insert([
            'effective_date' => '2026-01-01',
            'active_version_id' => $rateVersionId,
        ]);
        $this->managerRateFixture = $ratePrices;
    }

    private function normalizeFixtureDecimal(string $value): string
    {
        if (! preg_match('/^\d+(?:\.\d{0,6})?$/D', $value)) {
            throw new \LogicException('A test Box Rate price must be a nonnegative decimal with at most six fractional digits.');
        }

        [$whole, $fraction] = array_pad(explode('.', $value, 2), 2, '');
        $whole = ltrim($whole, '0');

        return ($whole === '' ? '0' : $whole).'.'.str_pad($fraction, 6, '0');
    }

    private function insertLegacyPayrollSlip(int $beneficiaryId, int $productionId, string $slipNo, string $bigHandsRate): int
    {
        $payload = $this->legacyPayrollPayload($beneficiaryId, $productionId, $bigHandsRate);
        $values = array_replace($payload, [
            'approval_status' => 'Pending Approval',
            'prepared_by' => auth('web')->id(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $values['slip_no'] = $slipNo;

        foreach ([
            'production_record_id' => null,
            'production_box_record_id' => $productionId,
        ] as $column => $value) {
            if (Schema::hasColumn('payroll_slips', $column)) {
                $values[$column] = $value;
            }
        }
        foreach (['gross_income' => $values['gross_amount'], 'net_income' => $values['net_amount']] as $column => $value) {
            if (Schema::hasColumn('payroll_slips', $column)) {
                $values[$column] = $value;
            }
        }
        foreach (array_keys($values) as $column) {
            if (! Schema::hasColumn('payroll_slips', $column)) {
                unset($values[$column]);
            }
        }

        $slipId = (int) DB::table('payroll_slips')->insertGetId($values);
        DB::table('payroll_slip_production_sources')->insert([
            'payroll_slip_id' => $slipId,
            'source_table' => 'production_box_records',
            'source_record_id' => $productionId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $slipId;
    }

    private function legacyPayrollPayload(int $beneficiaryId, int $productionId, string $bigHandsRate): array
    {
        $beneficiary = DB::table('beneficiaries')->where('id', $beneficiaryId)->first();
        $nameColumn = Schema::hasColumn('beneficiaries', 'full_name') ? 'full_name' : 'name';
        $codeColumn = Schema::hasColumn('beneficiaries', 'code') ? 'code' : 'beneficiary_code';

        return [
            'slip_no' => 'BP-LEGACY-'.strtoupper(bin2hex(random_bytes(4))),
            'beneficiary_id' => $beneficiaryId,
            'beneficiary_name' => $beneficiary->{$nameColumn},
            'beneficiary_code' => $beneficiary->{$codeColumn},
            'production_sources' => [['source_table' => 'production_box_records', 'id' => $productionId]],
            'payroll_period' => 'November 16-30, 2026',
            'class_a_boxes' => 1,
            'class_b_boxes' => 0,
            'special_boxes' => 0,
            'class_a_price' => $bigHandsRate,
            'class_b_price' => '0.00',
            'class_a_big_hands_price' => $bigHandsRate,
            'class_a_small_hands_price' => '0.00',
            'class_a_cps_price' => '0.00',
            'class_b_big_hands_price' => '0.00',
            'class_b_small_hands_price' => '0.00',
            'class_b_cps_price' => '0.00',
            'special_price' => '0.00',
            'material_deduction' => '0.00',
            'previous_balance' => '0.00',
            'labor_cost' => '0.00',
            'other_deductions' => '0.00',
            'other_deduction_items' => [],
            'gross_amount' => $bigHandsRate,
            'credit_deduction' => '0.00',
            'total_deductions' => '0.00',
            'net_amount' => $bigHandsRate,
            'validation_status' => 'Draft',
        ];
    }

    private function createBeneficiary(string $code, string $name): int
    {
        $codeColumn = Schema::hasColumn('beneficiaries', 'code') ? 'code' : 'beneficiary_code';
        $nameColumn = Schema::hasColumn('beneficiaries', 'full_name') ? 'full_name' : 'name';
        $activeColumn = Schema::hasColumn('beneficiaries', 'is_active') ? 'is_active' : 'active';

        return DB::table('beneficiaries')->insertGetId([
            $codeColumn => $code,
            $nameColumn => $name,
            $activeColumn => true,
            'created_at' => now(),
        ]);
    }

    private function createProductionRecord(int $beneficiaryId, array $overrides = []): int
    {
        return DB::table('production_box_records')->insertGetId(array_replace([
            'production_date' => '2026-11-19',
            'beneficiary_id' => $beneficiaryId,
            'class_a_big_hands' => 1,
            'class_a_small_hands' => 0,
            'class_a_cps' => 0,
            'class_b_big_hands' => 0,
            'class_b_small_hands' => 0,
            'class_b_cps' => 0,
            'special_product' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ], $overrides));
    }

    private function createSnapshotRateVersion(): int
    {
        return (int) DB::table('payroll_box_rate_versions')->insertGetId([
            'version_id' => (string) Str::uuid(),
            'usd_to_php_rate' => '63.00000000',
            'class_a_big_hands_usd_price' => '2.000000',
            'class_a_small_hands_usd_price' => '1.000000',
            'class_a_cps_usd_price' => '0.500000',
            'class_b_big_hands_usd_price' => '1.500000',
            'class_b_small_hands_usd_price' => '0.750000',
            'class_b_cps_usd_price' => '0.250000',
            'special_usd_price' => '3.000000',
            'effective_date' => '2026-11-19',
            'created_by' => null,
            'created_by_name' => 'Snapshot Preservation Test',
            'change_reason' => null,
            'created_at' => now(),
        ]);
    }

    private function createPricingSnapshot(int $allocationId, int $rateVersionId): int
    {
        $categories = [
            'class_a_big_hands' => [1, '2.000000', '126.00000000000000', '126.00000000000000'],
            'class_a_small_hands' => [0, '1.000000', '63.00000000000000', '0.00000000000000'],
            'class_a_cps' => [0, '0.500000', '31.50000000000000', '0.00000000000000'],
            'class_b_big_hands' => [0, '1.500000', '94.50000000000000', '0.00000000000000'],
            'class_b_small_hands' => [0, '0.750000', '47.25000000000000', '0.00000000000000'],
            'class_b_cps' => [0, '0.250000', '15.75000000000000', '0.00000000000000'],
            'special' => [0, '3.000000', '189.00000000000000', '0.00000000000000'],
        ];
        $snapshot = [
            'payroll_slip_production_source_id' => $allocationId,
            'revision_number' => 1,
            'source_production_date' => '2026-11-19',
            'payroll_box_rate_version_id' => $rateVersionId,
            'usd_to_php_rate_snapshot' => '63.00000000',
            'source_gross_php' => '126.00000000000000',
            'calculation_rule_id' => 'exact-unrounded-per-harvest-v1',
            'created_by' => null,
            'created_by_name' => 'Payroll Personnel',
            'correction_reason' => null,
            'created_at' => now(),
        ];

        foreach ($categories as $category => [$quantity, $usdPrice, $phpUnitRate, $phpEarnings]) {
            $snapshot["{$category}_quantity"] = $quantity;
            $snapshot["{$category}_usd_price_snapshot"] = $usdPrice;
            $snapshot["{$category}_php_unit_rate_snapshot"] = $phpUnitRate;
            $snapshot["{$category}_php_earnings"] = $phpEarnings;
        }

        return (int) DB::table('payroll_source_pricing_snapshots')->insertGetId($snapshot);
    }

    private function createCreditTransaction(string $beneficiaryCode, float $balance): int
    {
        return DB::table('credit_transactions')->insertGetId([
            'credit_no' => 'CR-'.$beneficiaryCode.'-'.strtoupper(bin2hex(random_bytes(3))),
            'beneficiary_name' => 'Registered Beneficiary',
            'beneficiary_account_id' => $beneficiaryCode,
            'material_name' => 'Test material',
            'quantity' => 1,
            'unit' => 'unit',
            'unit_cost' => $balance,
            'amount' => $balance,
            'remaining_balance' => $balance,
            'status' => 'Pending',
            'credit_date' => '2026-11-19',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function actAsPayrollPersonnel(): void
    {
        $user = User::factory()->create(['role' => 'payroll_personnel', 'active' => true]);
        $this->actingAs($user, 'web');
    }

    private function actAsFinanceOfficer(): void
    {
        $user = User::factory()->create(['role' => 'finance_officer', 'active' => true]);
        $this->actingAs($user, 'web');
    }

    private function financeAssessments(?string $mismatchKey = null): array
    {
        return array_map(static fn (string $key): array => [
            'key' => $key,
            'result' => $key === $mismatchKey ? 'Not Matched' : 'Matched',
        ], [
            'beneficiary', 'production', 'classification', 'prices', 'gross', 'credits', 'labor', 'other', 'deductions', 'net',
        ]);
    }

    private function assertDecimalEqual(string $expected, mixed $actual): void
    {
        $this->assertTrue(is_string($actual) || is_int($actual), 'Expected an exact decimal string or an SQLite integer representation.');
        $this->assertTrue(
            BigDecimal::of($expected)->isEqualTo((string) $actual),
            "Expected decimal {$expected}, got {$actual}.",
        );
    }
}
