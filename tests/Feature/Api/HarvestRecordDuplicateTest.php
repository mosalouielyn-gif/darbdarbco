<?php

namespace Tests\Feature\Api;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class HarvestRecordDuplicateTest extends TestCase
{
    use RefreshDatabase;

    public function test_same_beneficiary_and_manila_date_rejects_a_second_record_even_with_a_different_harvester(): void
    {
        $this->travelTo(Carbon::parse('2026-11-27 23:55:00', 'Asia/Manila'));
        $this->authenticateProductionClerk();
        $beneficiaryId = $this->createBeneficiary('First Beneficiary');
        $firstHarvesterId = $this->createHarvester('Harvester One');
        $secondHarvesterId = $this->createHarvester('Harvester Two');

        $this->saveHarvest($beneficiaryId, $firstHarvesterId)
            ->assertCreated()
            ->assertJsonPath('harvest_date', '2026-11-27');

        $this->saveHarvest($beneficiaryId, $secondHarvesterId)
            ->assertConflict()
            ->assertJsonPath('message', 'A harvest record already exists for this beneficiary on this date. Use Edit on the existing record to make corrections.');

        $this->assertDatabaseCount('harvest_records', 1);
    }

    public function test_different_beneficiaries_can_share_a_harvester_on_the_same_date(): void
    {
        $this->travelTo(Carbon::parse('2026-11-27 10:00:00', 'Asia/Manila'));
        $this->authenticateProductionClerk();
        $firstBeneficiaryId = $this->createBeneficiary('First Beneficiary');
        $secondBeneficiaryId = $this->createBeneficiary('Second Beneficiary');
        $harvesterId = $this->createHarvester('Shared Harvester');

        $this->saveHarvest($firstBeneficiaryId, $harvesterId)->assertCreated();
        $this->saveHarvest($secondBeneficiaryId, $harvesterId)->assertCreated();

        $this->assertDatabaseCount('harvest_records', 2);
    }

    public function test_same_beneficiary_can_have_another_record_on_the_next_manila_date(): void
    {
        $this->travelTo(Carbon::parse('2026-11-27 23:55:00', 'Asia/Manila'));
        $this->authenticateProductionClerk();
        $beneficiaryId = $this->createBeneficiary('First Beneficiary');
        $harvesterId = $this->createHarvester('Harvester One');

        $this->saveHarvest($beneficiaryId, $harvesterId)
            ->assertCreated()
            ->assertJsonPath('harvest_date', '2026-11-27');

        $this->travelTo(Carbon::parse('2026-11-28 00:05:00', 'Asia/Manila'));
        $this->saveHarvest($beneficiaryId, $harvesterId)
            ->assertCreated()
            ->assertJsonPath('harvest_date', '2026-11-28');

        $this->assertDatabaseCount('harvest_records', 2);
    }

    public function test_existing_record_can_be_corrected_without_changing_its_harvest_timestamp(): void
    {
        $this->travelTo(Carbon::parse('2026-11-27 10:00:00', 'Asia/Manila'));
        $user = $this->authenticateProductionClerk();
        $beneficiaryId = $this->createBeneficiary('First Beneficiary');
        $firstHarvesterId = $this->createHarvester('Harvester One');
        $correctedHarvesterId = $this->createHarvester('Corrected Harvester');
        $created = $this->saveHarvest($beneficiaryId, $firstHarvesterId)->assertCreated();
        $recordId = (int) $created->json('id');
        $createdAt = $created->json('created_at');

        $this->putJson("/api/harvest-records/{$recordId}", $this->harvestPayload($beneficiaryId, $correctedHarvesterId, $user))
            ->assertOk()
            ->assertJsonPath('harvest_date', '2026-11-27')
            ->assertJsonPath('created_at', '2026-11-27 10:00:00')
            ->assertJsonPath('harvester_id', $correctedHarvesterId)
            ->assertJsonPath('harvester_name', 'Corrected Harvester');

        $this->assertTrue(Carbon::parse($createdAt)->equalTo(Carbon::parse('2026-11-27 10:00:00', 'Asia/Manila')));
        $this->assertDatabaseCount('harvest_records', 1);
        $this->assertDatabaseHas('harvest_records', [
            'id' => $recordId,
            'harvest_date' => '2026-11-27',
            'created_at' => '2026-11-27 10:00:00',
            'harvester_id' => $correctedHarvesterId,
            'harvester_name' => 'Corrected Harvester',
        ]);
    }

    public function test_edit_cannot_move_a_record_to_a_beneficiary_with_an_existing_same_date_record(): void
    {
        $this->travelTo(Carbon::parse('2026-11-27 10:00:00', 'Asia/Manila'));
        $user = $this->authenticateProductionClerk();
        $firstBeneficiaryId = $this->createBeneficiary('First Beneficiary');
        $secondBeneficiaryId = $this->createBeneficiary('Second Beneficiary');
        $firstHarvesterId = $this->createHarvester('Harvester One');
        $secondHarvesterId = $this->createHarvester('Harvester Two');
        $firstRecord = $this->saveHarvest($firstBeneficiaryId, $firstHarvesterId)->assertCreated();
        $this->saveHarvest($secondBeneficiaryId, $secondHarvesterId)->assertCreated();

        $this->putJson(
            '/api/harvest-records/'.$firstRecord->json('id'),
            $this->harvestPayload($secondBeneficiaryId, $firstHarvesterId, $user),
        )
            ->assertConflict()
            ->assertJsonPath('message', 'A harvest record already exists for this beneficiary on this date. Use Edit on the existing record to make corrections.');

        $this->assertDatabaseCount('harvest_records', 2);
        $this->assertDatabaseHas('harvest_records', [
            'id' => $firstRecord->json('id'),
            'beneficiary_id' => $firstBeneficiaryId,
            'harvest_date' => '2026-11-27',
        ]);
    }

    public function test_new_record_uses_only_an_active_harvester_master_record_and_ignores_submitted_name(): void
    {
        $this->travelTo(Carbon::parse('2026-11-27 10:00:00', 'Asia/Manila'));
        $this->authenticateProductionClerk();
        $beneficiaryId = $this->createBeneficiary('First Beneficiary');
        $harvesterId = $this->createHarvester('Master Record Name');

        $this->saveHarvest($beneficiaryId, $harvesterId)
            ->assertCreated()
            ->assertJsonPath('harvester_id', $harvesterId)
            ->assertJsonPath('harvester_name', 'Master Record Name');

        $this->assertDatabaseHas('harvest_records', [
            'harvester_id' => $harvesterId,
            'harvester_name' => 'Master Record Name',
        ]);

        $this->getJson('/api/harvest-records')
            ->assertOk()
            ->assertJsonPath('0.harvester_id', $harvesterId)
            ->assertJsonPath('0.harvester_name', 'Master Record Name');
    }

    public function test_new_record_rejects_unknown_and_inactive_harvester_master_records(): void
    {
        $this->authenticateProductionClerk();
        $beneficiaryId = $this->createBeneficiary('First Beneficiary');
        $inactiveHarvesterId = $this->createHarvester('Inactive Harvester', false);
        $user = User::query()->where('role', 'production_clerk')->firstOrFail();

        $this->postJson('/api/harvest-records', $this->harvestPayload($beneficiaryId, 999999, $user))
            ->assertUnprocessable()
            ->assertJsonPath('errors.harvester_id.0', 'Select an active registered harvester.');
        $this->postJson('/api/harvest-records', $this->harvestPayload($beneficiaryId, $inactiveHarvesterId, $user))
            ->assertUnprocessable()
            ->assertJsonPath('errors.harvester_id.0', 'Select an active registered harvester.');

        $this->assertDatabaseCount('harvest_records', 0);
    }

    public function test_editing_a_historical_name_only_record_does_not_link_by_matching_name(): void
    {
        $user = $this->authenticateProductionClerk();
        $beneficiaryId = $this->createBeneficiary('First Beneficiary');
        $this->createHarvester('Saved Historical Name');
        $recordId = (int) DB::table('harvest_records')->insertGetId([
            'harvest_date' => '2026-11-26',
            'beneficiary_id' => $beneficiaryId,
            'beneficiary_name' => 'First Beneficiary',
            'harvester_id' => null,
            'harvester_name' => 'Saved Historical Name',
            'buligs_11_weeks' => 1,
            'buligs_12_weeks' => 2,
            'buligs_13_weeks' => 3,
            'buligs_14_weeks' => 4,
            'total_buligs' => 10,
            'created_by' => $user->id,
            'created_at' => '2026-11-26 10:00:00',
            'updated_at' => '2026-11-26 10:00:00',
        ]);

        $payload = $this->harvestPayload($beneficiaryId, 0, $user);
        $payload['harvester_id'] = null;

        $this->putJson("/api/harvest-records/{$recordId}", $payload)
            ->assertOk()
            ->assertJsonPath('harvester_id', null)
            ->assertJsonPath('harvester_name', 'Saved Historical Name');

        $this->assertDatabaseHas('harvest_records', [
            'id' => $recordId,
            'harvester_id' => null,
            'harvester_name' => 'Saved Historical Name',
        ]);
    }

    public function test_an_existing_inactive_harvester_link_remains_editable_without_relinking(): void
    {
        $user = $this->authenticateProductionClerk();
        $beneficiaryId = $this->createBeneficiary('First Beneficiary');
        $harvesterId = $this->createHarvester('Saved Harvester Name');
        $created = $this->saveHarvest($beneficiaryId, $harvesterId)->assertCreated();

        DB::table('harvesters')->where('id', $harvesterId)->update(['is_active' => false]);

        $this->putJson('/api/harvest-records/'.$created->json('id'), $this->harvestPayload($beneficiaryId, $harvesterId, $user))
            ->assertOk()
            ->assertJsonPath('harvester_id', $harvesterId)
            ->assertJsonPath('harvester_name', 'Saved Harvester Name');

        $this->assertDatabaseHas('harvest_records', [
            'id' => $created->json('id'),
            'harvester_id' => $harvesterId,
            'harvester_name' => 'Saved Harvester Name',
        ]);
    }

    private function authenticateProductionClerk(): User
    {
        $user = User::factory()->create([
            'role' => 'production_clerk',
            'active' => true,
        ]);

        $this->actingAs($user, 'web');

        return $user;
    }

    private function createBeneficiary(string $name): int
    {
        $nextCode = 'BEN-HARVEST-'.(DB::table('beneficiaries')->count() + 1);

        return (int) DB::table('beneficiaries')->insertGetId([
            'beneficiary_code' => $nextCode,
            'name' => $name,
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function harvestPayload(int $beneficiaryId, int $harvesterId, User $user): array
    {
        return [
            'harvest_date' => '2099-12-31',
            'created_at' => '2099-12-31 23:59:59',
            'beneficiary_id' => $beneficiaryId,
            'beneficiary_name' => 'Client-supplied name is ignored',
            'harvester_id' => $harvesterId,
            'harvester_name' => 'Client-supplied harvester name is ignored',
            'buligs_11_weeks' => 4,
            'buligs_12_weeks' => 6,
            'buligs_13_weeks' => 5,
            'buligs_14_weeks' => 1,
            'user_id' => $user->id,
            'user_name' => $user->name,
        ];
    }

    private function saveHarvest(int $beneficiaryId, int $harvesterId): TestResponse
    {
        $user = User::query()->where('role', 'production_clerk')->firstOrFail();

        return $this->postJson('/api/harvest-records', $this->harvestPayload($beneficiaryId, $harvesterId, $user));
    }

    private function createHarvester(string $fullName, bool $active = true): int
    {
        return (int) DB::table('harvesters')->insertGetId([
            'code' => 'HAR-TEST-'.(DB::table('harvesters')->count() + 1),
            'full_name' => $fullName,
            'first_name' => null,
            'middle_name' => null,
            'last_name' => null,
            'contact_number' => null,
            'address' => null,
            'is_active' => $active,
            'source_user_id' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }
}
