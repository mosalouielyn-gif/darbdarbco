<?php

namespace Tests\Feature\Api;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class PayrollProductionAvailabilityTest extends TestCase
{
    use RefreshDatabase;

    public function test_payroll_personnel_get_period_scoped_unallocated_source_counts_and_saved_slips(): void
    {
        $this->createLegacyProductionTable();
        try {
            $firstBeneficiaryId = $this->createBeneficiary('BEN-AVAIL-001', 'Alpha Beneficiary');
            $secondBeneficiaryId = $this->createBeneficiary('BEN-AVAIL-002', 'Beta Beneficiary');
            $thirdBeneficiaryId = $this->createBeneficiary('BEN-AVAIL-003', 'Charlie Beneficiary');
            $fourthBeneficiaryId = $this->createBeneficiary('BEN-AVAIL-004', 'Delta Beneficiary');
            $fifthBeneficiaryId = $this->createBeneficiary('BEN-AVAIL-005', 'Echo Beneficiary');
            $sixthBeneficiaryId = $this->createBeneficiary('BEN-AVAIL-006', 'Foxtrot Beneficiary');

            $this->createProductionBoxRecord($firstBeneficiaryId, '2026-12-03', 'PBR-AVAIL-A-01');
            $this->createProductionBoxRecord($firstBeneficiaryId, '2026-12-04', 'PBR-AVAIL-A-02');
            $allocatedRecordId = $this->createProductionBoxRecord($firstBeneficiaryId, '2026-12-06', 'PBR-AVAIL-A-03');
            $this->createProductionBoxRecord($firstBeneficiaryId, '2026-11-30', 'PBR-AVAIL-A-OUTSIDE');
            DB::table('production_records')->insert([
                'record_no' => 'PR-AVAIL-A-01',
                'beneficiary_id' => $firstBeneficiaryId,
                'harvest_date' => '2026-12-03',
                'packing_date' => '2026-12-03',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $draftSlipId = $this->createPayrollSlip($firstBeneficiaryId, 'BP-AVAIL-A-DRAFT', 'Draft', 'Pending Approval');
            $this->createPayrollSlip($firstBeneficiaryId, 'BP-AVAIL-A-APPROVED', 'Validated', 'Approved');
            DB::table('payroll_slip_production_sources')->insert([
                'payroll_slip_id' => $draftSlipId,
                'source_table' => 'production_box_records',
                'source_record_id' => $allocatedRecordId,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $this->createProductionBoxRecord($secondBeneficiaryId, '2026-12-03', 'PBR-AVAIL-B-01');

            $this->createProductionBoxRecord($thirdBeneficiaryId, '2026-12-03', 'PBR-AVAIL-C-01');
            $this->createProductionBoxRecord($thirdBeneficiaryId, '2026-12-05', 'PBR-AVAIL-C-02');
            $this->createPayrollSlip($thirdBeneficiaryId, 'BP-AVAIL-C-SUBMITTED', 'Submitted for Validation', 'Pending Approval');

            $this->createProductionBoxRecord($fourthBeneficiaryId, '2026-12-03', 'PBR-AVAIL-D-01');
            $this->createPayrollSlip($fourthBeneficiaryId, 'BP-AVAIL-D-VALIDATED', 'Validated', 'Pending Approval');
            $this->createProductionBoxRecord($fifthBeneficiaryId, '2026-11-30', 'PBR-AVAIL-E-OUTSIDE');
            $legacyAllocatedRecordId = (int) DB::table('production_records')->insertGetId([
                'record_no' => 'PR-AVAIL-F-LEGACY',
                'beneficiary_id' => $sixthBeneficiaryId,
                'harvest_date' => '2026-12-07',
                'packing_date' => '2026-12-07',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $legacyDraftSlipId = $this->createPayrollSlip($sixthBeneficiaryId, 'BP-AVAIL-F-LEGACY', 'Draft', 'Pending Approval');
            DB::table('payroll_slips')->where('id', $legacyDraftSlipId)->update([
                'production_record_id' => $legacyAllocatedRecordId,
            ]);
            $this->actAsPayrollPersonnel();

            $response = $this->getJson('/api/payroll-production-availability?'.http_build_query([
                'payroll_period' => 'December 1-15, 2026',
            ]))->assertOk()->assertJsonPath('payroll_period', 'December 1-15, 2026');

            $rows = collect($response->json('data'))->keyBy('beneficiary_id');
            $this->assertCount(5, $rows);
            $this->assertSame(3, $rows[$firstBeneficiaryId]['available_record_count']);
            $this->assertSame('2026-12-04', $rows[$firstBeneficiaryId]['latest_production_date']);
            $this->assertTrue($rows[$firstBeneficiaryId]['requires_review']);
            $this->assertSame(['Draft', 'Validated'], array_column($rows[$firstBeneficiaryId]['existing_slips'], 'validation_status'));
            $this->assertSame('Approved', $rows[$firstBeneficiaryId]['existing_slips'][1]['approval_status']);

            $this->assertSame(1, $rows[$secondBeneficiaryId]['available_record_count']);
            $this->assertFalse($rows[$secondBeneficiaryId]['requires_review']);
            $this->assertSame([], $rows[$secondBeneficiaryId]['existing_slips']);

            $this->assertSame(2, $rows[$thirdBeneficiaryId]['available_record_count']);
            $this->assertSame('Submitted for Validation', $rows[$thirdBeneficiaryId]['existing_slips'][0]['validation_status']);
            $this->assertSame(1, $rows[$fourthBeneficiaryId]['available_record_count']);
            $this->assertSame('Validated', $rows[$fourthBeneficiaryId]['existing_slips'][0]['validation_status']);
            $this->assertArrayNotHasKey($fifthBeneficiaryId, $rows->all());
            $this->assertSame(0, $rows[$sixthBeneficiaryId]['available_record_count']);
            $this->assertSame('Draft', $rows[$sixthBeneficiaryId]['existing_slips'][0]['validation_status']);

            $sourceRequest = [
                'beneficiary_id' => $firstBeneficiaryId,
                'payroll_period' => 'December 1-15, 2026',
            ];
            $unallocatedSources = $this->getJson('/api/payroll-production-sources?'.http_build_query($sourceRequest))
                ->assertOk()
                ->json('data');
            $this->assertNotContains([
                'source_table' => 'production_box_records',
                'id' => $allocatedRecordId,
            ], array_map(static fn (array $source): array => [
                'source_table' => $source['source_table'],
                'id' => $source['id'],
            ], $unallocatedSources));

            $draftSources = $this->getJson('/api/payroll-production-sources?'.http_build_query([
                ...$sourceRequest,
                'current_payroll_slip_id' => $draftSlipId,
            ]))->assertOk()->json('data');
            $this->assertContains([
                'source_table' => 'production_box_records',
                'id' => $allocatedRecordId,
            ], array_map(static fn (array $source): array => [
                'source_table' => $source['source_table'],
                'id' => $source['id'],
            ], $draftSources));

            $legacySources = $this->getJson('/api/payroll-production-sources?'.http_build_query([
                'beneficiary_id' => $sixthBeneficiaryId,
                'payroll_period' => 'December 1-15, 2026',
            ]))->assertOk()->json('data');
            $this->assertSame([], $legacySources);

            $legacyDraftSources = $this->getJson('/api/payroll-production-sources?'.http_build_query([
                'beneficiary_id' => $sixthBeneficiaryId,
                'payroll_period' => 'December 1-15, 2026',
                'current_payroll_slip_id' => $legacyDraftSlipId,
            ]))->assertOk()->json('data');
            $this->assertContains([
                'source_table' => 'production_records',
                'id' => $legacyAllocatedRecordId,
            ], array_map(static fn (array $source): array => [
                'source_table' => $source['source_table'],
                'id' => $source['id'],
            ], $legacyDraftSources));

            $this->assertSame(5, DB::table('payroll_slips')->count());
        } finally {
            Schema::dropIfExists('production_records');
        }
    }

    public function test_payroll_personnel_availability_returns_more_than_one_hundred_beneficiaries_without_per_beneficiary_pagination(): void
    {
        $timestamps = now();
        $beneficiaries = [];
        for ($index = 1; $index <= 101; $index++) {
            $beneficiaries[] = [
                'beneficiary_code' => sprintf('BEN-AVAIL-%03d', $index),
                'name' => sprintf('Availability Beneficiary %03d', $index),
                'active' => true,
                'created_at' => $timestamps,
                'updated_at' => $timestamps,
            ];
        }
        DB::table('beneficiaries')->insert($beneficiaries);
        $beneficiaryIds = DB::table('beneficiaries')
            ->whereIn('beneficiary_code', array_column($beneficiaries, 'beneficiary_code'))
            ->pluck('id')
            ->all();
        $productionRecords = [];
        foreach ($beneficiaryIds as $index => $beneficiaryId) {
            $productionRecords[] = [
                'record_no' => sprintf('PBR-AVAIL-PAGE-%03d', $index + 1),
                'production_date' => '2026-12-08',
                'beneficiary_id' => $beneficiaryId,
                'created_at' => $timestamps,
                'updated_at' => $timestamps,
            ];
        }
        DB::table('production_box_records')->insert($productionRecords);
        $this->actAsPayrollPersonnel();

        $response = $this->getJson('/api/payroll-production-availability?'.http_build_query([
            'payroll_period' => 'December 1-15, 2026',
        ]))->assertOk()->assertJsonCount(101, 'data');

        $this->assertSame(1, $response->json('data.0.available_record_count'));
    }

    public function test_payroll_personnel_can_load_an_existing_slip_for_review_without_changing_it(): void
    {
        $beneficiaryId = $this->createBeneficiary('BEN-AVAIL-DETAIL', 'Saved Slip Beneficiary');
        $slipId = $this->createPayrollSlip($beneficiaryId, 'BP-AVAIL-DETAIL', 'Draft', 'Pending Approval');
        $this->actAsPayrollPersonnel();

        $this->getJson("/api/payroll-slips/$slipId")
            ->assertOk()
            ->assertJsonPath('id', $slipId)
            ->assertJsonPath('validation_status', 'Draft');

        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'slip_no' => 'BP-AVAIL-DETAIL',
            'validation_status' => 'Draft',
        ]);
    }

    public function test_payroll_availability_and_slip_details_are_forbidden_to_other_roles(): void
    {
        $user = User::factory()->create([
            'role' => 'inventory_bookkeeper',
            'active' => true,
        ]);
        $this->actingAs($user, 'web');

        $this->getJson('/api/payroll-production-availability?payroll_period=December%201-15%2C%202026')
            ->assertForbidden();
        $this->getJson('/api/payroll-slips/1')->assertForbidden();
    }

    private function createLegacyProductionTable(): void
    {
        if (Schema::hasTable('production_records')) {
            return;
        }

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
    }

    private function createBeneficiary(string $code, string $name): int
    {
        $codeColumn = Schema::hasColumn('beneficiaries', 'code') ? 'code' : 'beneficiary_code';
        $nameColumn = Schema::hasColumn('beneficiaries', 'full_name') ? 'full_name' : 'name';
        $activeColumn = Schema::hasColumn('beneficiaries', 'is_active') ? 'is_active' : 'active';

        return (int) DB::table('beneficiaries')->insertGetId([
            $codeColumn => $code,
            $nameColumn => $name,
            $activeColumn => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function createProductionBoxRecord(int $beneficiaryId, string $date, string $recordNo): int
    {
        return (int) DB::table('production_box_records')->insertGetId([
            'record_no' => $recordNo,
            'production_date' => $date,
            'beneficiary_id' => $beneficiaryId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function createPayrollSlip(int $beneficiaryId, string $slipNo, string $validationStatus, string $approvalStatus): int
    {
        return (int) DB::table('payroll_slips')->insertGetId([
            'slip_no' => $slipNo,
            'beneficiary_id' => $beneficiaryId,
            'beneficiary_name' => 'Availability Test Beneficiary',
            'payroll_period' => 'December 1-15, 2026',
            'validation_status' => $validationStatus,
            'approval_status' => $approvalStatus,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function actAsPayrollPersonnel(): void
    {
        $user = User::factory()->create([
            'role' => 'payroll_personnel',
            'active' => true,
        ]);

        $this->actingAs($user, 'web');
    }
}
