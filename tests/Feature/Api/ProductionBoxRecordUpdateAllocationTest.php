<?php

namespace Tests\Feature\Api;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class ProductionBoxRecordUpdateAllocationTest extends TestCase
{
    use RefreshDatabase;

    public function test_unallocated_production_box_record_remains_editable(): void
    {
        $this->actAsProductionClerk();
        $beneficiaryId = $this->createBeneficiary();
        $recordId = $this->createProductionRecord($beneficiaryId);

        $this->putJson("/api/production-box-records/{$recordId}", $this->updatePayload($beneficiaryId))
            ->assertOk()
            ->assertJsonPath('class_a_big_hands', 99)
            ->assertJsonPath('special_product', 7);

        $this->assertDatabaseHas('production_box_records', [
            'id' => $recordId,
            'class_a_big_hands' => 99,
            'special_product' => 7,
        ]);
    }

    #[DataProvider('allocatedPayrollStates')]
    public function test_returns_409_and_preserves_allocated_production_for_every_payroll_state(
        string $validationStatus,
        string $approvalStatus,
    ): void {
        $this->actAsProductionClerk();
        $beneficiaryId = $this->createBeneficiary();
        $recordId = $this->createProductionRecord($beneficiaryId);
        $payrollSlipId = $this->createPayrollSlip($beneficiaryId, $validationStatus, $approvalStatus);
        $this->allocateProductionRecord($payrollSlipId, $recordId);

        $this->putJson("/api/production-box-records/{$recordId}", $this->updatePayload($beneficiaryId))
            ->assertConflict()
            ->assertJsonPath('message', 'This production record is already used in payroll and cannot be directly edited.');

        $this->assertDatabaseHas('production_box_records', [
            'id' => $recordId,
            'production_date' => '2026-11-30',
            'class_a_big_hands' => 2,
            'class_b_cps' => 3,
            'special_product' => 4,
            'updated_at' => '2026-11-30 12:00:00',
        ]);
        $this->assertDatabaseHas('payroll_slip_production_sources', [
            'payroll_slip_id' => $payrollSlipId,
            'source_table' => 'production_box_records',
            'source_record_id' => $recordId,
        ]);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $payrollSlipId,
            'validation_status' => $validationStatus,
            'approval_status' => $approvalStatus,
        ]);
        $this->assertDatabaseCount('audit_logs', 0);
    }

    public function test_legacy_payroll_reference_blocks_production_box_record_update(): void
    {
        $this->actAsProductionClerk();
        $beneficiaryId = $this->createBeneficiary();
        $recordId = $this->createProductionRecord($beneficiaryId);
        $payrollSlipId = $this->createPayrollSlip(
            $beneficiaryId,
            'Validated',
            'Approved',
            productionBoxRecordId: $recordId,
        );

        $this->putJson("/api/production-box-records/{$recordId}", $this->updatePayload($beneficiaryId))
            ->assertConflict()
            ->assertJsonPath('message', 'This production record is already used in payroll and cannot be directly edited.');

        $this->assertDatabaseHas('production_box_records', [
            'id' => $recordId,
            'class_a_big_hands' => 2,
            'updated_at' => '2026-11-30 12:00:00',
        ]);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $payrollSlipId,
            'production_box_record_id' => $recordId,
        ]);
    }

    public function test_source_allocation_for_another_table_with_the_same_id_does_not_block_update(): void
    {
        $this->actAsProductionClerk();
        $beneficiaryId = $this->createBeneficiary();
        $recordId = $this->createProductionRecord($beneficiaryId);
        $payrollSlipId = $this->createPayrollSlip($beneficiaryId, 'Draft', 'Pending Approval');

        DB::table('payroll_slip_production_sources')->insert([
            'payroll_slip_id' => $payrollSlipId,
            'source_table' => 'production_records',
            'source_record_id' => $recordId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->putJson("/api/production-box-records/{$recordId}", $this->updatePayload($beneficiaryId))
            ->assertOk()
            ->assertJsonPath('class_a_big_hands', 99);

        $this->assertDatabaseHas('production_box_records', [
            'id' => $recordId,
            'class_a_big_hands' => 99,
        ]);
    }

    public function test_returns_503_and_preserves_record_when_payroll_source_tracking_is_unavailable(): void
    {
        $this->actAsProductionClerk();
        $beneficiaryId = $this->createBeneficiary();
        $recordId = $this->createProductionRecord($beneficiaryId);
        Schema::drop('payroll_slip_production_sources');

        $this->putJson("/api/production-box-records/{$recordId}", $this->updatePayload($beneficiaryId))
            ->assertStatus(503)
            ->assertJsonPath('message', 'Payroll source tracking is unavailable. The production record cannot be safely edited.');

        $this->assertDatabaseHas('production_box_records', [
            'id' => $recordId,
            'class_a_big_hands' => 2,
            'updated_at' => '2026-11-30 12:00:00',
        ]);
    }

    public function test_non_production_clerk_cannot_update_production_box_record(): void
    {
        $this->actAsRole('inventory_bookkeeper');
        $beneficiaryId = $this->createBeneficiary();
        $recordId = $this->createProductionRecord($beneficiaryId);

        $this->putJson("/api/production-box-records/{$recordId}", $this->updatePayload($beneficiaryId))
            ->assertForbidden();

        $this->assertDatabaseHas('production_box_records', [
            'id' => $recordId,
            'class_a_big_hands' => 2,
        ]);
    }

    public static function allocatedPayrollStates(): array
    {
        return [
            'draft' => ['Draft', 'Pending Approval'],
            'submitted' => ['Submitted for Validation', 'Pending Approval'],
            'returned' => ['Returned for Correction', 'Pending Approval'],
            'validated' => ['Validated', 'Pending Manager Approval'],
            'approved' => ['Validated', 'Approved'],
        ];
    }

    private function actAsProductionClerk(): User
    {
        return $this->actAsRole('production_clerk');
    }

    private function actAsRole(string $role): User
    {
        $user = User::factory()->create([
            'role' => $role,
            'active' => true,
        ]);

        $this->actingAs($user, 'web');

        return $user;
    }

    private function createBeneficiary(): int
    {
        return (int) DB::table('beneficiaries')->insertGetId([
            'beneficiary_code' => 'BEN-PROD-UPDATE-001',
            'name' => 'Test Beneficiary',
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function createProductionRecord(int $beneficiaryId): int
    {
        return (int) DB::table('production_box_records')->insertGetId([
            'record_no' => 'PBR-PROD-UPDATE-001',
            'production_date' => '2026-11-30',
            'beneficiary_id' => $beneficiaryId,
            'class_a_big_hands' => 2,
            'class_a_small_hands' => 0,
            'class_a_cps' => 0,
            'class_b_big_hands' => 0,
            'class_b_small_hands' => 0,
            'class_b_cps' => 3,
            'special_product' => 4,
            'created_at' => '2026-11-30 12:00:00',
            'updated_at' => '2026-11-30 12:00:00',
        ]);
    }

    private function createPayrollSlip(
        int $beneficiaryId,
        string $validationStatus,
        string $approvalStatus,
        ?int $productionBoxRecordId = null,
    ): int {
        return (int) DB::table('payroll_slips')->insertGetId([
            'slip_no' => 'BP-PROD-UPDATE-'.str_replace(' ', '-', strtoupper($validationStatus)).'-'.str_replace(' ', '-', strtoupper($approvalStatus)),
            'beneficiary_id' => $beneficiaryId,
            'beneficiary_name' => 'Test Beneficiary',
            'payroll_period' => 'November 16-30, 2026',
            'production_box_record_id' => $productionBoxRecordId,
            'validation_status' => $validationStatus,
            'approval_status' => $approvalStatus,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function allocateProductionRecord(int $payrollSlipId, int $recordId): void
    {
        DB::table('payroll_slip_production_sources')->insert([
            'payroll_slip_id' => $payrollSlipId,
            'source_table' => 'production_box_records',
            'source_record_id' => $recordId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function updatePayload(int $beneficiaryId): array
    {
        return [
            'beneficiary_id' => $beneficiaryId,
            'production_date' => '2026-11-30',
            'class_a_big_hands' => 99,
            'class_a_small_hands' => 1,
            'class_a_cps' => 1,
            'class_b_big_hands' => 1,
            'class_b_small_hands' => 1,
            'class_b_cps' => 88,
            'special_product' => 7,
            'edit_reason' => 'Corrected quantities',
        ];
    }
}
