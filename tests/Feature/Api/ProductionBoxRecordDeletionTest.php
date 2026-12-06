<?php

namespace Tests\Feature\Api;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class ProductionBoxRecordDeletionTest extends TestCase
{
    use RefreshDatabase;

    public function test_unallocated_record_is_deleted_and_audit_metadata_is_saved(): void
    {
        $user = $this->actAsProductionClerk();
        $beneficiaryId = $this->createBeneficiary();
        $recordId = $this->createProductionRecord($beneficiaryId, 'PBR-DELETE-001', '2026-11-30');

        $this->deleteJson("/api/production-box-records/{$recordId}")
            ->assertOk()
            ->assertJsonPath('message', 'Production record deleted successfully.');

        $this->assertDatabaseMissing('production_box_records', ['id' => $recordId]);

        $audit = DB::table('audit_logs')->where('action', 'Deleted')->first();
        $this->assertNotNull($audit);
        $this->assertSame($user->id, (int) $audit->user_id);
        $this->assertSame($user->name, $audit->user_name);
        $this->assertStringContainsString('PBR-DELETE-001', $audit->description);
        $this->assertStringContainsString("record ID {$recordId}", $audit->description);
        $this->assertStringContainsString("beneficiary ID {$beneficiaryId}", $audit->description);
        $this->assertNotNull($audit->logged_at);
    }

    public function test_any_payroll_source_allocation_state_blocks_production_record_deletion(): void
    {
        $this->actAsProductionClerk();
        $beneficiaryId = $this->createBeneficiary();
        $linkedStates = [
            'Draft' => ['Draft', 'Pending Approval'],
            'Submitted for Validation' => ['Submitted for Validation', 'Pending Approval'],
            'Returned for Correction' => ['Returned for Correction', 'Pending Approval'],
            'Validated' => ['Validated', 'Pending Approval'],
            'Approved' => ['Validated', 'Approved'],
        ];

        $dayOfMonth = 1;
        foreach ($linkedStates as $state => [$validationStatus, $approvalStatus]) {
            $recordId = $this->createProductionRecord(
                $beneficiaryId,
                'PBR-LINKED-'.str_replace(' ', '-', strtoupper($state)),
                sprintf('2026-11-%02d', $dayOfMonth),
            );
            $dayOfMonth++;
            $payrollSlipId = $this->createPayrollSlip($beneficiaryId, $state, $validationStatus, $approvalStatus);

            DB::table('payroll_slip_production_sources')->insert([
                'payroll_slip_id' => $payrollSlipId,
                'source_table' => 'production_box_records',
                'source_record_id' => $recordId,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $this->deleteJson("/api/production-box-records/{$recordId}")
                ->assertConflict()
                ->assertJsonPath('message', 'This production record cannot be deleted because it is already linked to a payroll slip.');

            $this->assertDatabaseHas('production_box_records', ['id' => $recordId]);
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
    }

    public function test_source_allocated_from_another_table_with_the_same_id_does_not_block_deletion(): void
    {
        $this->actAsProductionClerk();
        $beneficiaryId = $this->createBeneficiary();
        $recordId = $this->createProductionRecord($beneficiaryId, 'PBR-OTHER-TABLE-001', '2026-11-30');
        $payrollSlipId = $this->createPayrollSlip($beneficiaryId, 'other source table', 'Draft', 'Pending Approval');

        DB::table('payroll_slip_production_sources')->insert([
            'payroll_slip_id' => $payrollSlipId,
            'source_table' => 'production_records',
            'source_record_id' => $recordId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->deleteJson("/api/production-box-records/{$recordId}")
            ->assertOk()
            ->assertJsonPath('message', 'Production record deleted successfully.');

        $this->assertDatabaseMissing('production_box_records', ['id' => $recordId]);
        $this->assertDatabaseHas('payroll_slip_production_sources', [
            'payroll_slip_id' => $payrollSlipId,
            'source_table' => 'production_records',
            'source_record_id' => $recordId,
        ]);
    }

    public function test_legacy_payroll_source_foreign_key_blocks_production_record_deletion(): void
    {
        $this->actAsProductionClerk();
        $beneficiaryId = $this->createBeneficiary();
        $recordId = $this->createProductionRecord($beneficiaryId, 'PBR-LEGACY-LINK-001', '2026-11-30');
        $payrollSlipId = $this->createPayrollSlip(
            $beneficiaryId,
            'Legacy linked payroll',
            'Approved',
            'Approved',
            productionBoxRecordId: $recordId,
        );

        $this->deleteJson("/api/production-box-records/{$recordId}")
            ->assertConflict()
            ->assertJsonPath('message', 'This production record cannot be deleted because it is already linked to a payroll slip.');

        $this->assertDatabaseHas('production_box_records', ['id' => $recordId]);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $payrollSlipId,
            'production_box_record_id' => $recordId,
        ]);
    }

    public function test_non_production_clerk_cannot_delete_production_box_record(): void
    {
        $this->actAsRole('inventory_bookkeeper');
        $beneficiaryId = $this->createBeneficiary();
        $recordId = $this->createProductionRecord($beneficiaryId, 'PBR-FORBIDDEN-001', '2026-11-30');

        $this->deleteJson("/api/production-box-records/{$recordId}")->assertForbidden();

        $this->assertDatabaseHas('production_box_records', ['id' => $recordId]);
    }

    public function test_missing_production_box_record_returns_404(): void
    {
        $this->actAsProductionClerk();

        $this->deleteJson('/api/production-box-records/999999')->assertNotFound();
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
            'beneficiary_code' => 'BEN-DELETE-001',
            'name' => 'Test Beneficiary',
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function createProductionRecord(int $beneficiaryId, string $recordNo, string $productionDate): int
    {
        return (int) DB::table('production_box_records')->insertGetId([
            'record_no' => $recordNo,
            'production_date' => $productionDate,
            'beneficiary_id' => $beneficiaryId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function createPayrollSlip(
        int $beneficiaryId,
        string $suffix,
        string $validationStatus,
        string $approvalStatus,
        ?int $productionBoxRecordId = null,
    ): int {
        return (int) DB::table('payroll_slips')->insertGetId([
            'slip_no' => 'BP-DELETE-'.str_replace(' ', '-', strtoupper($suffix)),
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
}
