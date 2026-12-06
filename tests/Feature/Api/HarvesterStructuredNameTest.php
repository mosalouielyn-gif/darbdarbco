<?php

namespace Tests\Feature\Api;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class HarvesterStructuredNameTest extends TestCase
{
    use RefreshDatabase;

    public function test_manager_can_create_structured_harvester_with_optional_middle_name(): void
    {
        $this->actingAs($this->manager(), 'web');

        $this->postJson('/api/users', [
            'name' => 'Daniel C. Flores',
            'first_name' => 'Daniel',
            'middle_name' => 'c',
            'last_name' => 'Flores',
            'email' => 'daniel.flores@example.test',
            'username' => 'HAR-STRUCT-001',
            'password' => 'Password-123',
            'role' => 'harvester',
            'active' => true,
            'contact' => '09120000002',
            'remarks' => 'Panabo City',
        ])
            ->assertCreated()
            ->assertJsonPath('name', 'Daniel C. Flores')
            ->assertJsonPath('first_name', 'Daniel')
            ->assertJsonPath('middle_name', 'C.')
            ->assertJsonPath('last_name', 'Flores');

        $this->postJson('/api/users', [
            'name' => 'Christine Basul',
            'first_name' => 'Christine',
            'middle_name' => null,
            'last_name' => 'Basul',
            'email' => 'christine.basul@example.test',
            'username' => 'HAR-STRUCT-002',
            'password' => 'Password-123',
            'role' => 'harvester',
            'active' => true,
        ])
            ->assertCreated()
            ->assertJsonPath('name', 'Christine Basul')
            ->assertJsonPath('middle_name', null);

        $this->postJson('/api/users', [
            'name' => 'Joseph B. Garcia',
            'first_name' => 'Joseph',
            'middle_name' => 'B.',
            'last_name' => 'Garcia',
            'email' => 'joseph.garcia@example.test',
            'username' => 'HAR-STRUCT-003',
            'password' => 'Password-123',
            'role' => 'harvester',
            'active' => true,
        ])
            ->assertCreated()
            ->assertJsonPath('middle_name', 'B.')
            ->assertJsonPath('name', 'Joseph B. Garcia');

        $this->assertDatabaseHas('users', [
            'username' => 'HAR-STRUCT-001',
            'name' => 'Daniel C. Flores',
            'first_name' => 'Daniel',
            'middle_name' => 'C.',
            'last_name' => 'Flores',
        ]);
    }

    public function test_harvester_registration_requires_a_manual_code_and_preserves_leading_zeroes(): void
    {
        $this->actingAs($this->manager(), 'web');
        $payload = [
            'name' => 'Manual Code Harvester',
            'email' => 'manual.harvester@example.test',
            'password' => 'Password-123',
            'role' => 'harvester',
            'active' => true,
        ];

        $this->postJson('/api/users', $payload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('username');

        $this->postJson('/api/users', [...$payload, 'username' => '   '])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('username');

        $this->postJson('/api/users', [...$payload, 'username' => '0007'])
            ->assertCreated()
            ->assertJsonPath('username', '0007')
            ->assertJsonPath('role', 'harvester');

        $this->assertDatabaseHas('users', [
            'username' => '0007',
            'role' => 'harvester',
        ]);
    }

    public function test_harvester_registration_rejects_duplicate_codes(): void
    {
        $this->actingAs($this->manager(), 'web');
        User::factory()->create([
            'username' => 'HAR-MANUAL-DUPLICATE',
            'role' => 'harvester',
            'active' => true,
        ]);

        $this->postJson('/api/users', [
            'name' => 'Duplicate Code Harvester',
            'email' => 'duplicate.harvester@example.test',
            'username' => 'HAR-MANUAL-DUPLICATE',
            'password' => 'Password-123',
            'role' => 'harvester',
            'active' => true,
        ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('username');

        $this->assertDatabaseCount('users', 2);
    }

    public function test_non_harvester_account_creation_keeps_its_existing_manual_username_flow(): void
    {
        $this->actingAs($this->manager(), 'web');

        $this->postJson('/api/users', [
            'name' => 'Payroll User',
            'email' => 'payroll.user@example.test',
            'username' => 'PAYROLL-001',
            'password' => 'Password-123',
            'role' => 'payroll_personnel',
            'active' => true,
        ])
            ->assertCreated()
            ->assertJsonPath('username', 'PAYROLL-001')
            ->assertJsonPath('role', 'payroll_personnel');
    }

    public function test_manager_cannot_create_harvester_with_a_full_middle_name_in_the_initial_field(): void
    {
        $this->actingAs($this->manager(), 'web');

        $this->postJson('/api/users', [
            'name' => 'Daniel Peter Flores',
            'first_name' => 'Daniel',
            'middle_name' => 'Peter',
            'last_name' => 'Flores',
            'email' => 'daniel.invalid@example.test',
            'username' => 'HAR-STRUCT-INVALID',
            'password' => 'Password-123',
            'role' => 'harvester',
            'active' => true,
        ])
            ->assertUnprocessable()
            ->assertJsonPath('errors.middle_name.0', 'Middle Initial must be a single alphabetic letter, optionally followed by a period.');

        $this->assertDatabaseMissing('users', ['username' => 'HAR-STRUCT-INVALID']);
    }

    public function test_harvester_edit_normalizes_an_entered_middle_initial(): void
    {
        $this->actingAs($this->manager(), 'web');
        $harvester = User::factory()->create([
            'name' => 'Daniel B. Flores',
            'username' => 'HAR-STRUCT-EDIT',
            'role' => 'harvester',
            'active' => true,
        ]);
        DB::table('users')->where('id', $harvester->id)->update([
            'first_name' => 'Daniel',
            'middle_name' => 'B.',
            'last_name' => 'Flores',
        ]);

        $this->putJson("/api/harvesters/{$harvester->id}", [
            'name' => 'Daniel C. Flores',
            'first_name' => 'Daniel',
            'middle_name' => 'c.',
            'last_name' => 'Flores',
            'contact' => '09120000004',
            'address' => 'Tagum City',
            'active' => true,
        ])
            ->assertOk()
            ->assertJsonPath('name', 'Daniel C. Flores')
            ->assertJsonPath('middle_name', 'C.');

        $this->assertDatabaseHas('users', [
            'id' => $harvester->id,
            'name' => 'Daniel C. Flores',
            'middle_name' => 'C.',
        ]);
    }

    public function test_existing_full_harvester_middle_name_is_preserved_and_cannot_be_replaced_with_another_full_name(): void
    {
        $this->actingAs($this->manager(), 'web');
        $harvester = User::factory()->create([
            'name' => 'Louie Lyn Carlos Mosa',
            'username' => 'HAR-STRUCT-FULL',
            'role' => 'harvester',
            'active' => true,
        ]);
        DB::table('users')->where('id', $harvester->id)->update([
            'first_name' => 'Louie Lyn',
            'middle_name' => 'Carlos',
            'last_name' => 'Mosa',
        ]);

        $this->putJson("/api/harvesters/{$harvester->id}", [
            'name' => 'Louie Lyn Carlos Mosa',
            'first_name' => 'Louie Lyn',
            'middle_name' => 'Carlos',
            'last_name' => 'Mosa',
            'contact' => '09120000005',
            'address' => 'Tagum City',
            'active' => true,
        ])
            ->assertOk()
            ->assertJsonPath('name', 'Louie Lyn Carlos Mosa')
            ->assertJsonPath('middle_name', 'Carlos');

        $this->putJson("/api/harvesters/{$harvester->id}", [
            'name' => 'Louie Lyn Christopher Mosa',
            'first_name' => 'Louie Lyn',
            'middle_name' => 'Christopher',
            'last_name' => 'Mosa',
            'contact' => '09120000005',
            'address' => 'Tagum City',
            'active' => true,
        ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('middle_name');

        $this->assertDatabaseHas('users', [
            'id' => $harvester->id,
            'name' => 'Louie Lyn Carlos Mosa',
            'middle_name' => 'Carlos',
        ]);
    }

    public function test_legacy_harvester_edit_requires_manual_review_and_confirmation(): void
    {
        $this->actingAs($this->manager(), 'web');
        $harvester = User::factory()->create([
            'name' => 'Joseph B. Garcia',
            'role' => 'harvester',
            'active' => true,
        ]);
        $payload = [
            'name' => 'Joseph B. Garcia',
            'first_name' => 'Joseph',
            'middle_name' => 'B.',
            'last_name' => 'Garcia',
            'contact' => '09120000003',
            'address' => 'Carmen, Davao del Norte',
            'active' => true,
        ];

        $this->putJson("/api/harvesters/{$harvester->id}", $payload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('name_review_confirmed');
        $this->assertDatabaseHas('users', [
            'id' => $harvester->id,
            'name' => 'Joseph B. Garcia',
            'first_name' => null,
            'last_name' => null,
        ]);

        $this->putJson("/api/harvesters/{$harvester->id}", [
            ...$payload,
            'name_review_confirmed' => true,
        ])
            ->assertOk()
            ->assertJsonPath('name', 'Joseph B. Garcia')
            ->assertJsonPath('first_name', 'Joseph')
            ->assertJsonPath('middle_name', 'B.')
            ->assertJsonPath('last_name', 'Garcia');
    }

    public function test_legacy_harvester_can_save_non_name_changes_without_name_confirmation(): void
    {
        $this->actingAs($this->manager(), 'web');
        $harvester = User::factory()->create([
            'name' => 'Christine Basul',
            'username' => 'HAR-LEGACY-NONNAME',
            'role' => 'harvester',
            'active' => true,
            'contact_information' => '09120000012',
            'remarks' => 'Tagum City',
        ]);

        $this->putJson("/api/harvesters/{$harvester->id}", [
            'name' => 'Christine Basul',
            'contact' => '09120000013',
            'address' => 'Panabo City',
            'active' => false,
        ])
            ->assertOk()
            ->assertJsonPath('name', 'Christine Basul');

        $this->assertDatabaseHas('users', [
            'id' => $harvester->id,
            'name' => 'Christine Basul',
            'first_name' => null,
            'middle_name' => null,
            'last_name' => null,
            'contact_information' => '09120000013',
            'remarks' => 'Panabo City',
            'active' => false,
        ]);
    }

    public function test_name_only_user_update_cannot_change_a_structured_harvester_name(): void
    {
        $this->actingAs($this->manager(), 'web');
        $harvester = User::factory()->create([
            'name' => 'Mark Anthony S. Reyes',
            'username' => 'HAR-STRUCT-LOCK',
            'role' => 'harvester',
            'active' => true,
        ]);
        DB::table('users')->where('id', $harvester->id)->update([
            'first_name' => 'Mark Anthony',
            'middle_name' => 'S.',
            'last_name' => 'Reyes',
        ]);

        $this->putJson("/api/users/{$harvester->id}", [
            'name' => 'Different Person',
            'email' => $harvester->email,
            'username' => $harvester->username,
            'role' => 'harvester',
            'active' => true,
        ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('name');

        $this->assertDatabaseHas('users', [
            'id' => $harvester->id,
            'name' => 'Mark Anthony S. Reyes',
            'first_name' => 'Mark Anthony',
            'middle_name' => 'S.',
            'last_name' => 'Reyes',
        ]);

        $this->putJson("/api/users/{$harvester->id}", [
            'name' => 'Mark Anthony S. Reyes',
            'email' => $harvester->email,
            'username' => $harvester->username,
            'role' => 'harvester',
            'active' => true,
        ])->assertOk();

        $this->putJson("/api/users/{$harvester->id}", [
            'name' => 'Different Person',
            'email' => $harvester->email,
            'username' => $harvester->username,
            'role' => 'manager_admin',
            'active' => true,
        ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('name');

        $this->assertDatabaseHas('users', [
            'id' => $harvester->id,
            'name' => 'Mark Anthony S. Reyes',
            'first_name' => 'Mark Anthony',
            'middle_name' => 'S.',
            'last_name' => 'Reyes',
        ]);
    }

    public function test_manager_app_data_exposes_structured_names_without_changing_legacy_names_or_status(): void
    {
        $manager = $this->manager();
        $beneficiaryId = DB::table('beneficiaries')->insertGetId([
            'beneficiary_code' => 'BEN-APPDATA-001',
            'name' => 'Roberto M. Villanueva',
            'first_name' => 'Roberto',
            'middle_name' => 'M.',
            'last_name' => 'Villanueva',
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $legacyBeneficiaryId = DB::table('beneficiaries')->insertGetId([
            'beneficiary_code' => 'BEN-APPDATA-LEGACY',
            'name' => 'Maria Teresa L. Santas',
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $harvester = User::factory()->create([
            'name' => 'Louie Lyn Carlos Mosa',
            'role' => 'harvester',
            'active' => true,
        ]);
        DB::table('users')->where('id', $harvester->id)->update([
            'first_name' => 'Louie Lyn',
            'middle_name' => 'Carlos',
            'last_name' => 'Mosa',
        ]);

        $response = $this->actingAs($manager, 'web')->getJson('/api/app-data?role=manager_admin')->assertOk();

        $response->assertJsonFragment([
            'id' => $beneficiaryId,
            'name' => 'Roberto M. Villanueva',
            'first_name' => 'Roberto',
            'middle_name' => 'M.',
            'last_name' => 'Villanueva',
        ])
            ->assertJsonFragment([
                'id' => $legacyBeneficiaryId,
                'name' => 'Maria Teresa L. Santas',
                'first_name' => null,
                'middle_name' => null,
                'last_name' => null,
            ])
            ->assertJsonFragment([
                'id' => $harvester->id,
                'name' => 'Louie Lyn Carlos Mosa',
                'first_name' => 'Louie Lyn',
                'middle_name' => 'Carlos',
                'last_name' => 'Mosa',
            ]);
    }

    public function test_harvester_status_change_preserves_name_parts_and_non_manager_creation_is_forbidden(): void
    {
        $harvester = User::factory()->create([
            'name' => 'Christine Basul',
            'role' => 'harvester',
            'active' => true,
        ]);
        DB::table('users')->where('id', $harvester->id)->update([
            'first_name' => 'Christine',
            'last_name' => 'Basul',
        ]);

        $this->actingAs(User::factory()->create(['role' => 'production_clerk', 'active' => true]), 'web')
            ->postJson('/api/users', [
                'name' => 'Unauthorized',
                'email' => 'unauthorized@example.test',
                'username' => 'unauthorized',
                'password' => 'Password-123',
                'role' => 'harvester',
                'active' => true,
            ])->assertForbidden();

        $this->actingAs($this->manager(), 'web')
            ->putJson("/api/users/{$harvester->id}/status", ['active' => false])
            ->assertOk()
            ->assertJsonPath('active', 0)
            ->assertJsonPath('first_name', 'Christine');

        $this->assertDatabaseHas('users', [
            'id' => $harvester->id,
            'name' => 'Christine Basul',
            'first_name' => 'Christine',
            'last_name' => 'Basul',
            'active' => false,
        ]);
    }

    private function manager(): User
    {
        return User::factory()->create(['role' => 'manager_admin', 'active' => true]);
    }
}
