<?php

namespace Tests\Feature\Api;

use App\Models\User;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class MasterRecordBatchRegistrationControllerTest extends TestCase
{
    use RefreshDatabase;

    public function test_beneficiary_batch_accepts_a_single_entry(): void
    {
        $this->actingAs($this->manager(), 'web')
            ->postJson('/api/beneficiaries/batch', [
                'entries' => [$this->beneficiaryEntry('BEN-SINGLE', 'Single', null, 'Beneficiary')],
            ])
            ->assertCreated()
            ->assertJsonPath('created_count', 1)
            ->assertJsonPath('records.0.code', 'BEN-SINGLE');

        $this->assertDatabaseCount('beneficiaries', 1);
    }

    public function test_manager_can_create_one_or_many_beneficiaries_with_manual_codes(): void
    {
        $manager = $this->manager();

        $entries = [
            $this->beneficiaryEntry('00007', 'Louie Lyn', 'C', 'Mosa'),
            $this->beneficiaryEntry('123', 'Maria Teresa', null, 'Santas', false),
        ];
        $response = $this->actingAs($manager, 'web')
            ->postJson('/api/beneficiaries/batch', ['entries' => $entries])
            ->assertCreated()
            ->assertJsonPath('created_count', 2)
            ->assertJsonPath('records.0.code', '00007')
            ->assertJsonPath('records.0.name', 'Louie Lyn C. Mosa')
            ->assertJsonPath('records.0.middle_name', 'C.')
            ->assertJsonPath('records.1.name', 'Maria Teresa Santas')
            ->assertJsonPath('records.1.code', '123')
            ->assertJsonPath('records.1.active', 0)
            ->assertJsonPath('records.1.middle_name', null);

        $this->assertSame(2, $response->json('created_count'));
        $this->assertDatabaseHas('beneficiaries', [
            'beneficiary_code' => '00007',
            'name' => 'Louie Lyn C. Mosa',
            'first_name' => 'Louie Lyn',
            'middle_name' => 'C.',
            'last_name' => 'Mosa',
        ]);
        $this->assertDatabaseCount('beneficiaries', 2);

        $this->postJson('/api/beneficiaries/batch', ['entries' => $entries])
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['entries.0.code', 'entries.1.code']);
        $this->assertDatabaseCount('beneficiaries', 2);
    }

    public function test_beneficiary_batch_rejects_missing_fields_and_duplicate_codes_without_inserting(): void
    {
        $manager = $this->manager();
        DB::table('beneficiaries')->insert([
            'beneficiary_code' => 'EXISTING',
            'name' => 'Existing Beneficiary',
            'active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->actingAs($manager, 'web')
            ->postJson('/api/beneficiaries/batch', [
                'entries' => [
                    $this->beneficiaryEntry('DUPLICATE', 'First', null, 'Person'),
                    $this->beneficiaryEntry('DUPLICATE', 'Second', null, 'Person'),
                    $this->beneficiaryEntry('EXISTING', 'Third', null, 'Person'),
                ],
            ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors([
                'entries.0.code',
                'entries.1.code',
                'entries.2.code',
            ]);

        $this->postJson('/api/beneficiaries/batch', [
            'entries' => [
                [
                    'code' => '   ',
                    'first_name' => '',
                    'middle_name' => 'Multiple',
                    'last_name' => '',
                    'active' => true,
                ],
                [
                    'first_name' => 'Missing',
                    'last_name' => 'Code',
                    'active' => true,
                ],
            ],
        ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors([
                'entries.0.code',
                'entries.0.first_name',
                'entries.0.middle_name',
                'entries.0.last_name',
                'entries.1.code',
            ]);

        $this->assertDatabaseCount('beneficiaries', 1);
    }

    public function test_manager_can_create_harvesters_without_creating_login_accounts(): void
    {
        $manager = $this->manager();
        $userCount = User::query()->count();
        $entries = [
            $this->harvesterEntry('000041', 'Christine Ann', 'A', 'Basul', true),
            $this->harvesterEntry('123', 'Daniel', null, 'Flores', false),
        ];

        $this->actingAs($manager, 'web')
            ->postJson('/api/harvester-master-records/batch', ['entries' => $entries])
            ->assertCreated()
            ->assertJsonPath('created_count', 2)
            ->assertJsonPath('records.0.code', '000041')
            ->assertJsonPath('records.0.full_name', 'Christine Ann A. Basul')
            ->assertJsonPath('records.0.middle_name', 'A.')
            ->assertJsonPath('records.1.is_active', 0);

        $this->assertDatabaseCount('harvesters', 2);
        $this->assertDatabaseCount('users', $userCount);
        $this->assertDatabaseHas('harvesters', [
            'code' => '000041',
            'full_name' => 'Christine Ann A. Basul',
            'first_name' => 'Christine Ann',
            'middle_name' => 'A.',
            'last_name' => 'Basul',
            'is_active' => true,
            'source_user_id' => null,
        ]);
        $this->assertDatabaseHas('harvesters', [
            'code' => '123',
            'full_name' => 'Daniel Flores',
            'is_active' => false,
        ]);

        $this->postJson('/api/harvester-master-records/batch', ['entries' => $entries])
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['entries.0.code', 'entries.1.code']);
        $this->assertDatabaseCount('harvesters', 2);
    }

    public function test_harvester_batch_accepts_a_single_entry_without_creating_a_login_account(): void
    {
        $manager = $this->manager();
        $userCount = User::query()->count();

        $this->actingAs($manager, 'web')
            ->postJson('/api/harvester-master-records/batch', [
                'entries' => [$this->harvesterEntry('HAR-SINGLE', 'Single', null, 'Harvester')],
            ])
            ->assertCreated()
            ->assertJsonPath('created_count', 1)
            ->assertJsonPath('records.0.code', 'HAR-SINGLE');

        $this->postJson('/api/harvester-master-records/batch', [
            'entries' => [[
                ...$this->harvesterEntry('HAR-CREDENTIALS', 'No', null, 'Account'),
                'email' => 'should-not-be-accepted@example.test',
                'password' => 'must-not-be-used',
            ]],
        ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('entries.0');

        $this->assertDatabaseCount('harvesters', 1);
        $this->assertDatabaseCount('users', $userCount);
    }

    public function test_harvester_batch_rejects_blank_missing_and_duplicate_code_or_name_fields(): void
    {
        $manager = $this->manager();
        DB::table('harvesters')->insert($this->harvesterRow('HAR-EXISTING', 'Existing Harvester'));

        $this->actingAs($manager, 'web')
            ->postJson('/api/harvester-master-records/batch', [
                'entries' => [
                    $this->harvesterEntry('HAR-DUP', 'First', null, 'Person'),
                    $this->harvesterEntry('HAR-DUP', 'Second', null, 'Person'),
                    $this->harvesterEntry('HAR-EXISTING', 'Third', null, 'Person'),
                ],
            ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors([
                'entries.0.code',
                'entries.1.code',
                'entries.2.code',
            ]);

        $this->postJson('/api/harvester-master-records/batch', [
            'entries' => [
                [
                    'code' => "\t",
                    'first_name' => '',
                    'middle_name' => 'Full Name',
                    'last_name' => '',
                    'active' => true,
                ],
                [
                    'first_name' => 'Missing',
                    'last_name' => 'Code',
                    'active' => true,
                ],
            ],
        ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors([
                'entries.0.code',
                'entries.0.first_name',
                'entries.0.middle_name',
                'entries.0.last_name',
                'entries.1.code',
            ]);

        $this->assertDatabaseCount('harvesters', 1);
    }

    public function test_batch_registration_is_manager_only_and_rejects_inactive_managers(): void
    {
        $this->postJson('/api/beneficiaries/batch', ['entries' => []])->assertUnauthorized();
        $this->postJson('/api/harvester-master-records/batch', ['entries' => []])->assertUnauthorized();

        $clerk = User::factory()->create(['role' => 'production_clerk', 'active' => true]);
        $this->actingAs($clerk, 'web')
            ->postJson('/api/beneficiaries/batch', ['entries' => [$this->beneficiaryEntry('B-1', 'First', null, 'Person')]])
            ->assertForbidden();
        $this->postJson('/api/harvester-master-records/batch', ['entries' => [$this->harvesterEntry('H-1', 'First', null, 'Person')]])
            ->assertForbidden();

        $inactiveManager = User::factory()->create(['role' => 'manager_admin', 'active' => false]);
        $this->actingAs($inactiveManager, 'web')
            ->postJson('/api/beneficiaries/batch', ['entries' => [$this->beneficiaryEntry('B-2', 'First', null, 'Person')]])
            ->assertForbidden();
        $this->postJson('/api/harvester-master-records/batch', ['entries' => [$this->harvesterEntry('H-2', 'First', null, 'Person')]])
            ->assertForbidden();

        $this->assertDatabaseCount('beneficiaries', 0);
        $this->assertDatabaseCount('harvesters', 0);
    }

    public function test_beneficiary_batch_rolls_back_after_an_insert_time_unique_conflict(): void
    {
        $manager = $this->manager();
        $injected = false;
        DB::listen(function (QueryExecuted $query) use (&$injected): void {
            if ($injected || ! str_contains(strtolower($query->sql), 'insert into "beneficiaries"')
                || ($query->bindings[0] ?? null) !== 'B-RACE-1') {
                return;
            }

            $injected = true;
            DB::table('beneficiaries')->insert([
                'beneficiary_code' => 'B-RACE-2',
                'name' => 'Concurrent Beneficiary',
                'active' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });

        $this->actingAs($manager, 'web')
            ->postJson('/api/beneficiaries/batch', [
                'entries' => [
                    $this->beneficiaryEntry('B-RACE-1', 'First', null, 'Person'),
                    $this->beneficiaryEntry('B-RACE-2', 'Second', null, 'Person'),
                ],
            ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('entries.1.code');

        $this->assertTrue($injected);
        $this->assertDatabaseCount('beneficiaries', 0);
    }

    public function test_harvester_batch_rolls_back_after_an_insert_time_unique_conflict(): void
    {
        $manager = $this->manager();
        $injected = false;
        DB::listen(function (QueryExecuted $query) use (&$injected): void {
            if ($injected || ! str_contains(strtolower($query->sql), 'insert into "harvesters"')
                || ($query->bindings[0] ?? null) !== 'H-RACE-1') {
                return;
            }

            $injected = true;
            DB::table('harvesters')->insert($this->harvesterRow('H-RACE-2', 'Concurrent Harvester'));
        });

        $this->actingAs($manager, 'web')
            ->postJson('/api/harvester-master-records/batch', [
                'entries' => [
                    $this->harvesterEntry('H-RACE-1', 'First', null, 'Person'),
                    $this->harvesterEntry('H-RACE-2', 'Second', null, 'Person'),
                ],
            ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('entries.1.code');

        $this->assertTrue($injected);
        $this->assertDatabaseCount('harvesters', 0);
    }

    /**
     * @return array{code: string, first_name: string, middle_name: ?string, last_name: string, contact_number: string, address: string, active: bool}
     */
    private function beneficiaryEntry(string $code, string $firstName, ?string $middleName, string $lastName, bool $active = true): array
    {
        return [
            'code' => $code,
            'first_name' => $firstName,
            'middle_name' => $middleName,
            'last_name' => $lastName,
            'contact_number' => '09120000001',
            'address' => 'Tagum City',
            'active' => $active,
        ];
    }

    /**
     * @return array{code: string, first_name: string, middle_name: ?string, last_name: string, contact_number: string, address: string, active: bool}
     */
    private function harvesterEntry(string $code, string $firstName, ?string $middleName, string $lastName, bool $active = true): array
    {
        return [
            'code' => $code,
            'first_name' => $firstName,
            'middle_name' => $middleName,
            'last_name' => $lastName,
            'contact_number' => '09990002001',
            'address' => 'Davao City',
            'active' => $active,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function harvesterRow(string $code, string $fullName): array
    {
        return [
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
        ];
    }

    private function manager(): User
    {
        return User::factory()->create(['role' => 'manager_admin', 'active' => true]);
    }
}
