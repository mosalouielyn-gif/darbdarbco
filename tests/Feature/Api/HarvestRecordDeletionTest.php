<?php

namespace Tests\Feature\Api;

use App\Models\User;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class HarvestRecordDeletionTest extends TestCase
{
    use RefreshDatabase;

    public function test_unlinked_harvest_record_is_deleted_and_audit_metadata_is_saved(): void
    {
        $actor = $this->actAsProductionClerk();
        $beneficiaryId = $this->createBeneficiary();
        $harvesterId = $this->createHarvester();
        $recordId = $this->createHarvestRecord($beneficiaryId, $harvesterId, $actor->id);

        $this->deleteJson("/api/harvest-records/{$recordId}", [
            'user_id' => User::factory()->create()->id,
            'user_name' => 'Untrusted client actor',
        ])
            ->assertOk()
            ->assertJsonPath('message', 'Harvest record deleted successfully.');

        $this->assertDatabaseMissing('harvest_records', ['id' => $recordId]);
        $this->assertDatabaseHas('beneficiaries', ['id' => $beneficiaryId]);
        $this->assertDatabaseHas('harvesters', ['id' => $harvesterId]);

        $audit = DB::table('audit_logs')->where('action', 'Deleted')->first();
        $this->assertNotNull($audit);
        $this->assertSame($actor->id, (int) $audit->user_id);
        $this->assertSame($actor->name, $audit->user_name);
        $this->assertSame('Production', $audit->module);
        $this->assertStringContainsString("harvest record #{$recordId}", $audit->description);
        $this->assertStringContainsString("beneficiary ID {$beneficiaryId}", $audit->description);
        $this->assertStringContainsString("harvester ID {$harvesterId}", $audit->description);
        $this->assertStringContainsString('harvest date 2026-11-30', $audit->description);
        $this->assertNotNull($audit->logged_at);
    }

    public function test_existing_details_and_created_at_audit_schema_supports_deletion(): void
    {
        $actor = $this->actAsProductionClerk();
        $beneficiaryId = $this->createBeneficiary();
        $harvesterId = $this->createHarvester();
        $recordId = $this->createHarvestRecord($beneficiaryId, $harvesterId, $actor->id);

        Schema::dropIfExists('audit_logs');
        Schema::create('audit_logs', function (Blueprint $table): void {
            $table->id();
            $table->integer('user_id')->nullable();
            $table->string('action');
            $table->timestamp('created_at');
            $table->text('details');
            $table->string('ip_address')->nullable();
            $table->string('module');
            $table->string('target_id')->nullable();
            $table->string('target_type')->nullable();
        });

        $this->deleteJson("/api/harvest-records/{$recordId}")
            ->assertOk()
            ->assertJsonPath('message', 'Harvest record deleted successfully.');

        $this->assertDatabaseMissing('harvest_records', ['id' => $recordId]);
        $audit = DB::table('audit_logs')->where('action', 'Deleted')->first();
        $this->assertNotNull($audit);
        $this->assertSame($actor->id, (int) $audit->user_id);
        $this->assertSame('Production', $audit->module);
        $this->assertStringContainsString("harvest record #{$recordId}", $audit->details);
        $this->assertStringContainsString("beneficiary ID {$beneficiaryId}", $audit->details);
        $this->assertStringContainsString("harvester ID {$harvesterId}", $audit->details);
        $this->assertNotNull($audit->created_at);
    }

    public function test_audit_write_failure_rolls_back_harvest_deletion(): void
    {
        $actor = $this->actAsProductionClerk();
        $beneficiaryId = $this->createBeneficiary();
        $harvesterId = $this->createHarvester();
        $recordId = $this->createHarvestRecord($beneficiaryId, $harvesterId, $actor->id);

        DB::unprepared("CREATE TRIGGER reject_audit_insert BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit insert blocked'); END");

        $this->deleteJson("/api/harvest-records/{$recordId}")
            ->assertServiceUnavailable()
            ->assertJsonPath('message', 'Audit logging failed. The harvest record was not deleted.');

        $this->assertDatabaseHas('harvest_records', ['id' => $recordId]);
        $this->assertDatabaseCount('audit_logs', 0);
    }

    public function test_payroll_source_allocations_block_deletion_regardless_of_payroll_status(): void
    {
        $this->actAsProductionClerk();
        $beneficiaryId = $this->createBeneficiary();
        $statuses = [
            ['Draft', 'Pending Approval'],
            ['Submitted for Validation', 'Pending Approval'],
            ['Returned for Correction', 'Pending Approval'],
            ['Validated', 'Pending Approval'],
            ['Validated', 'Approved'],
        ];

        foreach ($statuses as $index => [$validationStatus, $approvalStatus]) {
            $harvesterId = $this->createHarvester();
            $recordId = $this->createHarvestRecord($beneficiaryId, $harvesterId, null, $index + 1);
            $payrollSlipId = $this->createPayrollSlip($beneficiaryId, $validationStatus, $approvalStatus, $index + 1);

            DB::table('payroll_slip_production_sources')->insert([
                'payroll_slip_id' => $payrollSlipId,
                'source_table' => 'harvest_records',
                'source_record_id' => $recordId,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $this->deleteJson("/api/harvest-records/{$recordId}")
                ->assertConflict()
                ->assertJsonPath('message', 'This harvest record cannot be deleted because it is linked to another record.');

            $this->assertDatabaseHas('harvest_records', ['id' => $recordId]);
            $this->assertDatabaseHas('payroll_slip_production_sources', [
                'payroll_slip_id' => $payrollSlipId,
                'source_table' => 'harvest_records',
                'source_record_id' => $recordId,
            ]);
            $this->assertDatabaseHas('payroll_slips', [
                'id' => $payrollSlipId,
                'validation_status' => $validationStatus,
                'approval_status' => $approvalStatus,
            ]);
        }

        $this->assertDatabaseCount('audit_logs', 0);
    }

    public function test_legacy_payroll_harvest_reference_blocks_deletion(): void
    {
        $actor = $this->actAsProductionClerk();
        $beneficiaryId = $this->createBeneficiary();
        $harvesterId = $this->createHarvester();
        $recordId = $this->createHarvestRecord($beneficiaryId, $harvesterId, $actor->id);

        Schema::table('payroll_slips', function (Blueprint $table): void {
            $table->unsignedBigInteger('harvest_record_id')->nullable();
        });

        $payrollSlipId = $this->createPayrollSlip($beneficiaryId, 'Validated', 'Approved');
        DB::table('payroll_slips')->where('id', $payrollSlipId)->update(['harvest_record_id' => $recordId]);

        $this->deleteJson("/api/harvest-records/{$recordId}")
            ->assertConflict()
            ->assertJsonPath('message', 'This harvest record cannot be deleted because it is linked to another record.');

        $this->assertDatabaseHas('harvest_records', ['id' => $recordId]);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $payrollSlipId,
            'harvest_record_id' => $recordId,
        ]);
    }

    public function test_payroll_allocation_for_a_different_source_table_does_not_block_deletion(): void
    {
        $actor = $this->actAsProductionClerk();
        $beneficiaryId = $this->createBeneficiary();
        $harvesterId = $this->createHarvester();
        $recordId = $this->createHarvestRecord($beneficiaryId, $harvesterId, $actor->id);
        $payrollSlipId = $this->createPayrollSlip($beneficiaryId, 'Draft', 'Pending Approval');

        DB::table('payroll_slip_production_sources')->insert([
            'payroll_slip_id' => $payrollSlipId,
            'source_table' => 'production_records',
            'source_record_id' => $recordId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->deleteJson("/api/harvest-records/{$recordId}")
            ->assertOk()
            ->assertJsonPath('message', 'Harvest record deleted successfully.');

        $this->assertDatabaseMissing('harvest_records', ['id' => $recordId]);
        $this->assertDatabaseHas('payroll_slip_production_sources', [
            'payroll_slip_id' => $payrollSlipId,
            'source_table' => 'production_records',
            'source_record_id' => $recordId,
        ]);
    }

    public function test_deletion_fails_closed_when_payroll_source_tracking_is_unavailable(): void
    {
        $actor = $this->actAsProductionClerk();
        $beneficiaryId = $this->createBeneficiary();
        $harvesterId = $this->createHarvester();
        $recordId = $this->createHarvestRecord($beneficiaryId, $harvesterId, $actor->id);

        Schema::dropIfExists('payroll_slip_production_sources');

        $this->deleteJson("/api/harvest-records/{$recordId}")
            ->assertServiceUnavailable()
            ->assertJsonPath('message', 'Payroll source tracking is unavailable. The harvest record cannot be safely deleted.');

        $this->assertDatabaseHas('harvest_records', ['id' => $recordId]);
        $this->assertDatabaseCount('audit_logs', 0);
    }

    public function test_deletion_fails_closed_when_audit_logging_is_unavailable(): void
    {
        $actor = $this->actAsProductionClerk();
        $beneficiaryId = $this->createBeneficiary();
        $harvesterId = $this->createHarvester();
        $recordId = $this->createHarvestRecord($beneficiaryId, $harvesterId, $actor->id);

        Schema::dropIfExists('audit_logs');

        $this->deleteJson("/api/harvest-records/{$recordId}")
            ->assertServiceUnavailable()
            ->assertJsonPath('message', 'Audit logging is unavailable. The harvest record cannot be safely deleted.');

        $this->assertDatabaseHas('harvest_records', ['id' => $recordId]);
    }

    public function test_other_roles_cannot_delete_harvest_records(): void
    {
        $actor = User::factory()->create([
            'role' => 'inventory_bookkeeper',
            'active' => true,
        ]);
        $this->actingAs($actor, 'web');
        $beneficiaryId = $this->createBeneficiary();
        $harvesterId = $this->createHarvester();
        $recordId = $this->createHarvestRecord($beneficiaryId, $harvesterId, $actor->id);

        $this->deleteJson("/api/harvest-records/{$recordId}")->assertForbidden();

        $this->assertDatabaseHas('harvest_records', ['id' => $recordId]);
    }

    public function test_missing_harvest_record_returns_not_found_without_audit_entry(): void
    {
        $this->actAsProductionClerk();

        $this->deleteJson('/api/harvest-records/999999')->assertNotFound();

        $this->assertDatabaseCount('audit_logs', 0);
    }

    private function actAsProductionClerk(): User
    {
        $user = User::factory()->create([
            'role' => 'production_clerk',
            'active' => true,
        ]);

        $this->actingAs($user, 'web');

        return $user;
    }

    private function createBeneficiary(): int
    {
        return (int) DB::table('beneficiaries')->insertGetId([
            'beneficiary_code' => 'BEN-HARVEST-DELETE-'.(DB::table('beneficiaries')->count() + 1),
            'name' => 'Test Beneficiary',
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function createHarvester(): int
    {
        return (int) DB::table('harvesters')->insertGetId([
            'code' => 'HAR-HARVEST-DELETE-'.(DB::table('harvesters')->count() + 1),
            'full_name' => 'Test Harvester',
            'is_active' => true,
            'source_user_id' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function createHarvestRecord(int $beneficiaryId, int $harvesterId, ?int $actorId, int $day = 30): int
    {
        return (int) DB::table('harvest_records')->insertGetId([
            'harvest_date' => sprintf('2026-11-%02d', $day),
            'beneficiary_id' => $beneficiaryId,
            'beneficiary_name' => 'Test Beneficiary',
            'harvester_id' => $harvesterId,
            'harvester_name' => 'Test Harvester',
            'buligs_11_weeks' => 1,
            'buligs_12_weeks' => 2,
            'buligs_13_weeks' => 3,
            'buligs_14_weeks' => 4,
            'total_buligs' => 10,
            'created_by' => $actorId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function createPayrollSlip(int $beneficiaryId, string $validationStatus, string $approvalStatus, int $sequence = 1): int
    {
        return (int) DB::table('payroll_slips')->insertGetId([
            'slip_no' => "BP-HARVEST-DELETE-{$sequence}-".str_replace(' ', '-', strtoupper($validationStatus)),
            'beneficiary_id' => $beneficiaryId,
            'beneficiary_name' => 'Test Beneficiary',
            'payroll_period' => 'November 16-30, 2026',
            'validation_status' => $validationStatus,
            'approval_status' => $approvalStatus,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }
}
