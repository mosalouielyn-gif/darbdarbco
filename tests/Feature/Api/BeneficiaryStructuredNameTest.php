<?php

namespace Tests\Feature\Api;

use App\Models\User;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class BeneficiaryStructuredNameTest extends TestCase
{
    use RefreshDatabase;

    public function test_manager_can_create_structured_beneficiary_with_optional_middle_name(): void
    {
        $this->actingAs($this->manager(), 'web');

        $this->postJson('/api/beneficiaries', [
            'code' => 'BEN-STRUCT-001',
            'name' => 'Maria Teresa C. Santas',
            'first_name' => 'Maria Teresa',
            'middle_name' => 'c',
            'last_name' => 'Santas',
            'contact_number' => '09120000001',
            'address' => 'Tagum City',
            'active' => true,
        ])
            ->assertCreated()
            ->assertJsonPath('name', 'Maria Teresa C. Santas')
            ->assertJsonPath('first_name', 'Maria Teresa')
            ->assertJsonPath('middle_name', 'C.')
            ->assertJsonPath('last_name', 'Santas');

        $this->postJson('/api/beneficiaries', [
            'code' => 'BEN-STRUCT-002',
            'name' => 'Louie Lyn Mosa',
            'first_name' => 'Louie Lyn',
            'middle_name' => null,
            'last_name' => 'Mosa',
            'active' => true,
        ])
            ->assertCreated()
            ->assertJsonPath('name', 'Louie Lyn Mosa')
            ->assertJsonPath('middle_name', null);

        $this->postJson('/api/beneficiaries', [
            'code' => 'BEN-STRUCT-003',
            'name' => 'Elena C. Mendoza',
            'first_name' => 'Elena',
            'middle_name' => 'C.',
            'last_name' => 'Mendoza',
            'active' => true,
        ])
            ->assertCreated()
            ->assertJsonPath('middle_name', 'C.')
            ->assertJsonPath('name', 'Elena C. Mendoza');

        $this->assertDatabaseHas('beneficiaries', [
            'beneficiary_code' => 'BEN-STRUCT-001',
            'name' => 'Maria Teresa C. Santas',
            'first_name' => 'Maria Teresa',
            'middle_name' => 'C.',
            'last_name' => 'Santas',
        ]);
    }

    public function test_beneficiary_registration_requires_a_manual_code_and_preserves_leading_zeroes(): void
    {
        $this->actingAs($this->manager(), 'web');
        $payload = [
            'name' => 'Manual Code Beneficiary',
            'active' => true,
        ];

        $this->postJson('/api/beneficiaries', $payload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('code');

        $this->postJson('/api/beneficiaries', [...$payload, 'code' => '   '])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('code');

        $this->postJson('/api/beneficiaries', [...$payload, 'code' => '0007'])
            ->assertCreated()
            ->assertJsonPath('code', '0007');

        $this->assertDatabaseHas('beneficiaries', [
            'beneficiary_code' => '0007',
            'name' => 'Manual Code Beneficiary',
        ]);
    }

    public function test_beneficiary_registration_rejects_a_duplicate_manual_code(): void
    {
        $this->actingAs($this->manager(), 'web');
        DB::table('beneficiaries')->insert([
            'beneficiary_code' => 'BEN-MANUAL-DUPLICATE',
            'name' => 'Existing Beneficiary',
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->postJson('/api/beneficiaries', [
            'code' => 'BEN-MANUAL-DUPLICATE',
            'name' => 'Another Beneficiary',
            'active' => true,
        ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('code');

        $this->assertDatabaseCount('beneficiaries', 1);
    }

    public function test_beneficiary_edit_without_a_code_keeps_the_existing_code(): void
    {
        $this->actingAs($this->manager(), 'web');
        $beneficiaryId = DB::table('beneficiaries')->insertGetId([
            'beneficiary_code' => 'BEN-KEEP-CODE',
            'name' => 'Elena R. Mendoza',
            'contact_number' => '09120000010',
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->putJson("/api/beneficiaries/{$beneficiaryId}", [
            'name' => 'Elena R. Mendoza',
            'contact_number' => '09120000011',
            'active' => true,
        ])
            ->assertOk()
            ->assertJsonPath('code', 'BEN-KEEP-CODE');

        $this->assertDatabaseHas('beneficiaries', [
            'id' => $beneficiaryId,
            'beneficiary_code' => 'BEN-KEEP-CODE',
        ]);
    }

    public function test_manager_cannot_create_beneficiary_with_a_full_middle_name_in_the_initial_field(): void
    {
        $this->actingAs($this->manager(), 'web');

        $this->postJson('/api/beneficiaries', [
            'code' => 'BEN-STRUCT-INVALID',
            'name' => 'Maria Teresa Carlos Santas',
            'first_name' => 'Maria Teresa',
            'middle_name' => 'Carlos',
            'last_name' => 'Santas',
            'active' => true,
        ])
            ->assertUnprocessable()
            ->assertJsonPath('errors.middle_name.0', 'Middle Initial must be a single alphabetic letter, optionally followed by a period.');

        $this->assertDatabaseMissing('beneficiaries', ['beneficiary_code' => 'BEN-STRUCT-INVALID']);
    }

    public function test_beneficiary_edit_normalizes_an_initial_and_preserves_an_existing_full_middle_name(): void
    {
        $this->actingAs($this->manager(), 'web');
        $beneficiaryId = DB::table('beneficiaries')->insertGetId([
            'beneficiary_code' => 'BEN-STRUCT-EDIT',
            'name' => 'Maria Teresa B. Santas',
            'first_name' => 'Maria Teresa',
            'middle_name' => 'B.',
            'last_name' => 'Santas',
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->putJson("/api/beneficiaries/{$beneficiaryId}", [
            'code' => 'BEN-STRUCT-EDIT',
            'name' => 'Maria Teresa C. Santas',
            'first_name' => 'Maria Teresa',
            'middle_name' => 'c',
            'last_name' => 'Santas',
            'active' => true,
        ])
            ->assertOk()
            ->assertJsonPath('name', 'Maria Teresa C. Santas')
            ->assertJsonPath('middle_name', 'C.');

        $this->assertDatabaseHas('beneficiaries', [
            'id' => $beneficiaryId,
            'name' => 'Maria Teresa C. Santas',
            'middle_name' => 'C.',
        ]);
    }

    public function test_existing_full_beneficiary_middle_name_is_preserved_and_cannot_be_replaced_with_another_full_name(): void
    {
        $this->actingAs($this->manager(), 'web');
        $beneficiaryId = DB::table('beneficiaries')->insertGetId([
            'beneficiary_code' => 'BEN-STRUCT-FULL',
            'name' => 'Louie Lyn Carlos Mosa',
            'first_name' => 'Louie Lyn',
            'middle_name' => 'Carlos',
            'last_name' => 'Mosa',
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->putJson("/api/beneficiaries/{$beneficiaryId}", [
            'code' => 'BEN-STRUCT-FULL',
            'name' => 'Louie Lyn Carlos Mosa',
            'first_name' => 'Louie Lyn',
            'middle_name' => 'Carlos',
            'last_name' => 'Mosa',
            'active' => true,
        ])
            ->assertOk()
            ->assertJsonPath('name', 'Louie Lyn Carlos Mosa')
            ->assertJsonPath('middle_name', 'Carlos');

        $this->putJson("/api/beneficiaries/{$beneficiaryId}", [
            'code' => 'BEN-STRUCT-FULL',
            'name' => 'Louie Lyn Christopher Mosa',
            'first_name' => 'Louie Lyn',
            'middle_name' => 'Christopher',
            'last_name' => 'Mosa',
            'active' => true,
        ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('middle_name');

        $this->assertDatabaseHas('beneficiaries', [
            'id' => $beneficiaryId,
            'name' => 'Louie Lyn Carlos Mosa',
            'middle_name' => 'Carlos',
        ]);
    }

    public function test_legacy_beneficiary_name_is_preserved_without_automatic_splitting(): void
    {
        $this->actingAs($this->manager(), 'web');

        $response = $this->postJson('/api/beneficiaries', [
            'code' => 'BEN-LEGACY-001',
            'name' => 'Maria Teresa L. Santas',
            'active' => true,
        ])->assertCreated();

        $response->assertJsonPath('name', 'Maria Teresa L. Santas')
            ->assertJsonPath('first_name', null)
            ->assertJsonPath('middle_name', null)
            ->assertJsonPath('last_name', null);
    }

    public function test_legacy_beneficiary_edit_requires_manual_review_and_confirmation(): void
    {
        $this->actingAs($this->manager(), 'web');
        $beneficiaryId = DB::table('beneficiaries')->insertGetId([
            'beneficiary_code' => 'BEN-LEGACY-EDIT',
            'name' => 'Maria Teresa L. Santas',
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $payload = [
            'code' => 'BEN-LEGACY-EDIT',
            'name' => 'Maria Teresa L. Santas',
            'first_name' => 'Maria Teresa',
            'middle_name' => 'L.',
            'last_name' => 'Santas',
            'active' => true,
        ];

        $this->putJson("/api/beneficiaries/{$beneficiaryId}", $payload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('name_review_confirmed');
        $this->assertDatabaseHas('beneficiaries', [
            'id' => $beneficiaryId,
            'name' => 'Maria Teresa L. Santas',
            'first_name' => null,
            'last_name' => null,
        ]);

        $this->putJson("/api/beneficiaries/{$beneficiaryId}", [
            ...$payload,
            'name_review_confirmed' => true,
        ])
            ->assertOk()
            ->assertJsonPath('name', 'Maria Teresa L. Santas')
            ->assertJsonPath('first_name', 'Maria Teresa')
            ->assertJsonPath('last_name', 'Santas');
    }

    public function test_legacy_beneficiary_can_save_non_name_changes_without_name_confirmation(): void
    {
        $this->actingAs($this->manager(), 'web');
        $previousUpdatedAt = now()->subDay();
        $editedAt = now()->addMinutes(5);
        $beneficiaryId = DB::table('beneficiaries')->insertGetId([
            'beneficiary_code' => 'BEN-LEGACY-NONNAME',
            'name' => 'Elena R. Mendoza',
            'contact_number' => '09120000010',
            'address' => 'Tagum City',
            'active' => true,
            'created_at' => $previousUpdatedAt,
            'updated_at' => null,
        ]);

        $this->travelTo($editedAt);
        $response = $this->putJson("/api/beneficiaries/{$beneficiaryId}", [
            'code' => 'BEN-LEGACY-NONNAME',
            'name' => 'Elena R. Mendoza',
            'contact_number' => '09120000011',
            'address' => 'Panabo City',
            'active' => false,
        ])
            ->assertOk()
            ->assertJsonPath('name', 'Elena R. Mendoza');
        $this->assertNotNull($response->json('updated_at'));

        $this->assertDatabaseHas('beneficiaries', [
            'id' => $beneficiaryId,
            'name' => 'Elena R. Mendoza',
            'first_name' => null,
            'middle_name' => null,
            'last_name' => null,
            'contact_number' => '09120000011',
            'address' => 'Panabo City',
            'active' => false,
            'updated_at' => $editedAt->toDateTimeString(),
        ]);

        $managerAppData = $this->getJson('/api/app-data?role=manager_admin')->assertOk()->json();
        $appDataBeneficiary = collect($managerAppData['beneficiaries'])->firstWhere('id', $beneficiaryId);
        $this->assertSame($editedAt->toDateTimeString(), $appDataBeneficiary['updated_at']);

        $this->travelTo($editedAt->copy()->addMinute());
        $this->putJson("/api/beneficiaries/{$beneficiaryId}", [
            'code' => 'BEN-LEGACY-NONNAME',
            'name' => '',
            'active' => true,
        ])->assertUnprocessable();

        $this->assertDatabaseHas('beneficiaries', [
            'id' => $beneficiaryId,
            'updated_at' => $editedAt->toDateTimeString(),
        ]);
    }

    public function test_beneficiary_edit_does_not_change_updated_at_when_no_saved_values_change(): void
    {
        $this->actingAs($this->manager(), 'web');
        $savedAt = now()->subDay();
        $beneficiaryId = DB::table('beneficiaries')->insertGetId([
            'beneficiary_code' => 'BEN-NOOP-EDIT',
            'name' => 'Elena R. Mendoza',
            'contact_number' => '09120000012',
            'address' => 'Tagum City',
            'active' => true,
            'created_at' => $savedAt,
            'updated_at' => $savedAt,
        ]);

        $this->travelTo($savedAt->copy()->addMinutes(5));
        $response = $this->putJson("/api/beneficiaries/{$beneficiaryId}", [
            'code' => 'BEN-NOOP-EDIT',
            'name' => 'Elena R. Mendoza',
            'contact_number' => '09120000012',
            'address' => 'Tagum City',
            'active' => true,
        ])->assertOk();

        $this->assertSame($savedAt->toDateTimeString(), $response->json('updated_at'));
        $this->assertDatabaseHas('beneficiaries', [
            'id' => $beneficiaryId,
            'updated_at' => $savedAt->toDateTimeString(),
        ]);
    }

    public function test_beneficiary_edit_remains_compatible_when_updated_at_column_is_missing(): void
    {
        $this->actingAs($this->manager(), 'web');
        Schema::table('beneficiaries', function (Blueprint $table): void {
            $table->dropColumn('updated_at');
        });

        $beneficiaryId = DB::table('beneficiaries')->insertGetId([
            'beneficiary_code' => 'BEN-NO-UPDATED-AT',
            'name' => 'Elena R. Mendoza',
            'contact_number' => '09120000013',
            'address' => 'Tagum City',
            'active' => true,
            'created_at' => now(),
        ]);

        $this->putJson("/api/beneficiaries/{$beneficiaryId}", [
            'code' => 'BEN-NO-UPDATED-AT',
            'name' => 'Elena R. Mendoza',
            'contact_number' => '09120000014',
            'address' => 'Panabo City',
            'active' => true,
        ])
            ->assertOk()
            ->assertJsonPath('updated_at', null)
            ->assertJsonPath('name', 'Elena R. Mendoza')
            ->assertJsonPath('code', 'BEN-NO-UPDATED-AT');

        $appData = $this->getJson('/api/app-data?role=manager_admin')->assertOk()->json();
        $appDataBeneficiary = collect($appData['beneficiaries'])->firstWhere('id', $beneficiaryId);

        $this->assertNull($appDataBeneficiary['updated_at']);
        $this->assertDatabaseHas('beneficiaries', [
            'id' => $beneficiaryId,
            'name' => 'Elena R. Mendoza',
            'beneficiary_code' => 'BEN-NO-UPDATED-AT',
            'contact_number' => '09120000014',
            'address' => 'Panabo City',
        ]);
    }

    public function test_name_only_api_cannot_change_a_structured_beneficiary_name(): void
    {
        $this->actingAs($this->manager(), 'web');
        $beneficiaryId = DB::table('beneficiaries')->insertGetId([
            'beneficiary_code' => 'BEN-STRUCT-LOCK',
            'name' => 'Maria Teresa L. Santas',
            'first_name' => 'Maria Teresa',
            'middle_name' => 'L.',
            'last_name' => 'Santas',
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->putJson("/api/beneficiaries/{$beneficiaryId}", [
            'code' => 'BEN-STRUCT-LOCK',
            'name' => 'Different Person',
            'active' => true,
        ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('name');

        $this->assertDatabaseHas('beneficiaries', [
            'id' => $beneficiaryId,
            'name' => 'Maria Teresa L. Santas',
            'first_name' => 'Maria Teresa',
            'middle_name' => 'L.',
            'last_name' => 'Santas',
        ]);

        $this->putJson("/api/beneficiaries/{$beneficiaryId}", [
            'code' => 'BEN-STRUCT-LOCK',
            'name' => 'Maria Teresa L. Santas',
            'active' => true,
        ])->assertOk();

        $this->assertDatabaseHas('beneficiaries', [
            'id' => $beneficiaryId,
            'name' => 'Maria Teresa L. Santas',
            'first_name' => 'Maria Teresa',
            'middle_name' => 'L.',
            'last_name' => 'Santas',
        ]);
    }

    public function test_beneficiary_status_change_preserves_structured_name_and_non_manager_is_forbidden(): void
    {
        $manager = $this->manager();
        $previousUpdatedAt = now()->subDay();
        $statusChangedAt = now()->addMinutes(5);
        $beneficiaryId = DB::table('beneficiaries')->insertGetId([
            'beneficiary_code' => 'BEN-STRUCT-STATUS',
            'name' => 'Roberto M. Villanueva',
            'first_name' => 'Roberto',
            'middle_name' => 'M.',
            'last_name' => 'Villanueva',
            'active' => true,
            'created_at' => $previousUpdatedAt,
            'updated_at' => $previousUpdatedAt,
        ]);

        $this->actingAs(User::factory()->create(['role' => 'production_clerk', 'active' => true]), 'web')
            ->postJson('/api/beneficiaries', [
                'name' => 'Unauthorized Name',
                'active' => true,
            ])->assertForbidden();

        $this->travelTo($statusChangedAt);
        $statusResponse = $this->actingAs($manager, 'web')
            ->putJson("/api/beneficiaries/{$beneficiaryId}/status", ['active' => false])
            ->assertOk()
            ->assertJsonPath('active', 0)
            ->assertJsonPath('first_name', 'Roberto');
        $this->assertNotNull($statusResponse->json('updated_at'));

        $this->assertDatabaseHas('beneficiaries', [
            'id' => $beneficiaryId,
            'name' => 'Roberto M. Villanueva',
            'first_name' => 'Roberto',
            'middle_name' => 'M.',
            'last_name' => 'Villanueva',
            'active' => false,
            'updated_at' => $statusChangedAt->toDateTimeString(),
        ]);
    }

    private function manager(): User
    {
        return User::factory()->create(['role' => 'manager_admin', 'active' => true]);
    }
}
