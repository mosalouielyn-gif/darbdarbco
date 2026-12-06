<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class HarvesterMasterRecordManagementTest extends TestCase
{
    use RefreshDatabase;

    public function test_manager_list_returns_master_records_without_exposing_user_accounts(): void
    {
        $manager = $this->manager();
        $legacyUser = User::factory()->create([
            'name' => 'Legacy Login Harvester',
            'username' => 'LEGACY-LOGIN',
            'role' => 'harvester',
        ]);

        $this->masterHarvester('000041', 'Christine Ann A. Basul', [
            'source_user_id' => $legacyUser->id,
            'first_name' => 'Christine Ann',
            'middle_name' => 'A.',
            'last_name' => 'Basul',
            'contact_number' => '0999-000-2001',
            'address' => 'Davao City',
            'is_active' => true,
        ]);
        $this->masterHarvester('HAR-001', 'Daniel P. Flores', [
            'first_name' => 'Daniel',
            'middle_name' => 'P.',
            'last_name' => 'Flores',
        ]);
        $this->masterHarvester('HAR-002', 'Mark Anthony S. Reyes', [
            'first_name' => 'Mark Anthony',
            'middle_name' => 'S.',
            'last_name' => 'Reyes',
            'is_active' => false,
        ]);
        $this->masterHarvester('HAR-003', 'Joseph B. Garcia', [
            'first_name' => 'Joseph',
            'middle_name' => 'B.',
            'last_name' => 'Garcia',
        ]);

        $response = $this->actingAs($manager, 'web')
            ->getJson('/api/harvester-master-records')
            ->assertOk()
            ->assertJsonCount(4);

        $records = $response->json();
        $this->assertSame(['000041', 'HAR-001', 'HAR-003', 'HAR-002'], array_column($records, 'code'));
        $this->assertSame('Christine Ann A. Basul', $records[0]['full_name']);
        $this->assertSame('0999-000-2001', $records[0]['contact_number']);
        $this->assertSame(0, $records[3]['is_active']);
        $this->assertArrayNotHasKey('email', $records[0]);
        $this->assertArrayNotHasKey('password', $records[0]);
        $this->assertArrayNotHasKey('source_user_id', $records[0]);
    }

    public function test_edit_updates_the_master_record_without_changing_legacy_user_or_historical_snapshot(): void
    {
        $manager = $this->manager();
        $legacyUser = User::factory()->create([
            'name' => 'Saved Legacy Name',
            'username' => 'HAR-OLD-007',
            'role' => 'harvester',
            'active' => true,
        ]);
        $harvesterId = $this->masterHarvester('HAR-OLD-007', 'Saved Legacy Name', [
            'source_user_id' => $legacyUser->id,
            'contact_number' => '0900-000-0007',
            'address' => 'Old address',
            'is_active' => true,
        ]);
        $legacyUserBefore = (array) DB::table('users')->where('id', $legacyUser->id)->first();
        $harvestRecordId = DB::table('harvest_records')->insertGetId([
            'harvest_date' => '2026-11-19',
            'beneficiary_name' => 'Historical Beneficiary',
            'harvester_name' => 'Saved Legacy Name',
            'harvester_id' => $harvesterId,
            'created_by' => $manager->id,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->actingAs($manager, 'web')
            ->putJson("/api/harvester-master-records/{$harvesterId}", [
                'code' => '000007',
                'name' => 'Saved Legacy Name',
                'contact' => '0900-111-2222',
                'address' => 'Updated address',
                'active' => false,
            ])
            ->assertOk()
            ->assertJsonPath('id', $harvesterId)
            ->assertJsonPath('code', '000007')
            ->assertJsonPath('full_name', 'Saved Legacy Name')
            ->assertJsonPath('is_active', 0);

        $this->assertDatabaseHas('harvesters', [
            'id' => $harvesterId,
            'source_user_id' => $legacyUser->id,
            'code' => '000007',
            'full_name' => 'Saved Legacy Name',
            'contact_number' => '0900-111-2222',
            'address' => 'Updated address',
            'is_active' => false,
        ]);
        $this->assertSame($legacyUserBefore, (array) DB::table('users')->where('id', $legacyUser->id)->first());
        $this->assertDatabaseHas('harvest_records', [
            'id' => $harvestRecordId,
            'harvester_id' => $harvesterId,
            'harvester_name' => 'Saved Legacy Name',
        ]);
    }

    public function test_duplicate_harvester_code_is_rejected_without_modifying_the_master_record(): void
    {
        $manager = $this->manager();
        $harvesterId = $this->masterHarvester('HAR-001', 'First Harvester');
        $this->masterHarvester('HAR-002', 'Second Harvester');

        $this->actingAs($manager, 'web')
            ->putJson("/api/harvester-master-records/{$harvesterId}", [
                'code' => 'HAR-002',
                'name' => 'First Harvester',
                'contact' => '',
                'address' => '',
                'active' => true,
            ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('code');

        $this->assertDatabaseHas('harvesters', [
            'id' => $harvesterId,
            'code' => 'HAR-001',
            'full_name' => 'First Harvester',
        ]);
    }

    public function test_legacy_name_conversion_requires_manual_confirmation_and_preserves_name_until_confirmed(): void
    {
        $manager = $this->manager();
        $harvesterId = $this->masterHarvester('HAR-LEGACY', 'Ambiguous Legacy Name');
        $original = DB::table('harvesters')->where('id', $harvesterId)->first();

        $this->actingAs($manager, 'web')
            ->putJson("/api/harvester-master-records/{$harvesterId}", [
                'code' => 'HAR-LEGACY',
                'name' => 'Corrected Name',
                'first_name' => 'Corrected',
                'middle_name' => 'C',
                'last_name' => 'Name',
                'contact' => '',
                'address' => '',
                'active' => true,
            ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('name_review_confirmed');

        $this->assertDatabaseHas('harvesters', [
            'id' => $harvesterId,
            'full_name' => $original->full_name,
            'first_name' => null,
            'last_name' => null,
        ]);

        $this->actingAs($manager, 'web')
            ->putJson("/api/harvester-master-records/{$harvesterId}", [
                'code' => 'HAR-LEGACY',
                'name' => 'Corrected C. Name',
                'first_name' => 'Corrected',
                'middle_name' => 'C.',
                'last_name' => 'Name',
                'name_review_confirmed' => true,
                'contact' => '',
                'address' => '',
                'active' => true,
            ])
            ->assertOk()
            ->assertJsonPath('full_name', 'Corrected C. Name')
            ->assertJsonPath('middle_name', 'C.');
    }

    public function test_only_manager_admin_can_list_or_edit_master_harvesters(): void
    {
        $harvesterId = $this->masterHarvester('HAR-001', 'Test Harvester');
        $clerk = User::factory()->create(['role' => 'production_clerk', 'active' => true]);
        $inactiveManager = User::factory()->create(['role' => 'manager_admin', 'active' => false]);

        $this->getJson('/api/harvester-master-records')->assertUnauthorized();
        $this->actingAs($clerk, 'web')
            ->getJson('/api/harvester-master-records')
            ->assertForbidden();
        $this->putJson("/api/harvester-master-records/{$harvesterId}", [])->assertForbidden();
        $this->actingAs($inactiveManager, 'web')
            ->getJson('/api/harvester-master-records')
            ->assertForbidden();
    }

    public function test_master_record_endpoint_does_not_expose_harvester_account_creation(): void
    {
        $manager = $this->manager();

        $this->actingAs($manager, 'web')
            ->postJson('/api/harvester-master-records', [
                'code' => 'HAR-NEW',
                'name' => 'New Harvester',
                'email' => 'generated@example.test',
                'password' => 'Generated-password',
            ])
            ->assertMethodNotAllowed();

        $this->assertDatabaseCount('harvesters', 0);
    }

    private function manager(): User
    {
        return User::factory()->create([
            'name' => 'Manager Admin',
            'role' => 'manager_admin',
            'active' => true,
        ]);
    }

    private function masterHarvester(string $code, string $fullName, array $overrides = []): int
    {
        return (int) DB::table('harvesters')->insertGetId(array_merge([
            'code' => $code,
            'full_name' => $fullName,
            'first_name' => null,
            'middle_name' => null,
            'last_name' => null,
            'contact_number' => null,
            'address' => null,
            'is_active' => true,
            'source_user_id' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ], $overrides));
    }
}
