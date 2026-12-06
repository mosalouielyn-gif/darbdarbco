<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Database\QueryException;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class ApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_login_returns_database_user(): void
    {
        User::query()->create([
            'name' => 'Maria Santos',
            'email' => 'clerk@darbco.coop',
            'username' => 'maria.santos',
            'password' => Hash::make('clerk123'),
            'role' => 'production_clerk',
            'active' => true,
        ]);

        $this->postJson('/api/login', [
            'email' => 'clerk@darbco.coop',
            'password' => 'clerk123',
        ])
            ->assertOk()
            ->assertJsonPath('user.role', 'production_clerk')
            ->assertJsonPath('user.email', 'clerk@darbco.coop');
    }

    public function test_local_clerk_account_can_sign_in_after_database_seeding(): void
    {
        $this->seed();

        $this->postJson('/api/login', [
            'email' => 'clerk@darbco.coop',
            'password' => 'clerk123',
        ])
            ->assertOk()
            ->assertJsonPath('user.email', 'clerk@darbco.coop')
            ->assertJsonPath('user.role', 'production_clerk');

        $this->assertDatabaseHas('users', [
            'email' => 'clerk@darbco.coop',
            'active' => true,
        ]);
    }

    public function test_login_supports_legacy_users_table_without_role_or_status_columns(): void
    {
        Schema::table('users', function (Blueprint $table): void {
            $table->dropUnique('users_username_unique');
        });

        Schema::table('users', function (Blueprint $table): void {
            $table->dropColumn(['username', 'role', 'active', 'last_login_at', 'contact_information', 'remarks']);
        });

        DB::table('users')->insert([
            'name' => 'Maria Santos',
            'email' => 'clerk@darbco.coop',
            'password' => Hash::make('clerk123'),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->postJson('/api/login', [
            'email' => 'clerk@darbco.coop',
            'password' => 'clerk123',
        ])
            ->assertOk()
            ->assertJsonPath('user.email', 'clerk@darbco.coop')
            ->assertJsonPath('user.role', 'production_clerk');
    }

    public function test_app_data_endpoint_returns_expected_sections(): void
    {
        $this->actAsRole('manager_admin');

        $this->getJson('/api/app-data?role=manager_admin')
            ->assertOk()
            ->assertJsonStructure([
                'beneficiaries',
                'harvestRecords',
                'productionRecords',
                'dailyBoxes',
                'inventoryItems',
                'stockTransactions',
                'restockRequests',
                'payrollSlips',
                'auditLogs',
                'users',
            ]);
    }

    public function test_inventory_bookkeeper_app_data_returns_all_master_beneficiaries_without_production_records(): void
    {
        $this->actAsRole('inventory_bookkeeper');
        $maricelId = $this->createBeneficiary('Maricel D. Villanueva');
        $junreyId = $this->createBeneficiary('Junrey P. Salazar');
        $rowenaId = $this->createBeneficiary('Rowena C. Mendoza');
        $this->createBeneficiary('Inactive Beneficiary', false);

        $this->getJson('/api/app-data?role=inventory_bookkeeper')
            ->assertOk()
            ->assertJsonCount(4, 'beneficiaries')
            ->assertJsonFragment([
                'id' => $maricelId,
                'code' => 'BEN-TEST-1',
                'name' => 'Maricel D. Villanueva',
                'active' => 1,
            ])
            ->assertJsonFragment([
                'id' => $junreyId,
                'code' => 'BEN-TEST-2',
                'name' => 'Junrey P. Salazar',
                'active' => 1,
            ])
            ->assertJsonFragment([
                'id' => $rowenaId,
                'code' => 'BEN-TEST-3',
                'name' => 'Rowena C. Mendoza',
                'active' => 1,
            ])
            ->assertJsonPath('harvestRecords', [])
            ->assertJsonPath('productionRecords', []);
    }

    public function test_harvest_record_can_be_created_and_audited(): void
    {
        $beneficiaryId = $this->createBeneficiary('Rowena C. Mendoza');
        $nameMatchId = $this->createBeneficiary('Mendoza, Rowena C.');
        $harvesterId = $this->createHarvester('Daniel Cruz');
        $user = User::query()->create([
            'name' => 'Maria Santos',
            'email' => 'clerk@darbco.coop',
            'username' => 'maria.santos',
            'password' => Hash::make('clerk123'),
            'role' => 'production_clerk',
            'active' => true,
        ]);
        $this->actingAs($user, 'web');
        $forgedActor = User::factory()->create([
            'role' => 'manager_admin',
            'active' => true,
        ]);

        $recordedAt = Carbon::parse('2026-11-27 09:30:00', 'Asia/Manila');
        Carbon::setTestNow($recordedAt);

        try {
            $response = $this->postJson('/api/harvest-records', [
                'harvest_date' => '2026-05-30',
                'created_at' => '2099-12-31 23:59:59',
                'beneficiary_id' => $beneficiaryId,
                'beneficiary_name' => 'Mendoza, Rowena C.',
                'harvester_id' => $harvesterId,
                'harvester_name' => 'Forged Harvester Name',
                'buligs_11_weeks' => 4,
                'buligs_12_weeks' => 6,
                'buligs_13_weeks' => 5,
                'buligs_14_weeks' => 1,
                'user_id' => $forgedActor->id,
                'user_name' => 'Forged Manager Actor',
                'role' => 'manager_admin',
            ])
                ->assertCreated()
                ->assertJsonPath('beneficiary_id', $beneficiaryId)
                ->assertJsonPath('beneficiary_name', 'Rowena C. Mendoza')
                ->assertJsonPath('harvester_id', $harvesterId)
                ->assertJsonPath('harvester_name', 'Daniel Cruz')
                ->assertJsonPath('total_buligs', 16)
                ->assertJsonPath('harvest_date', '2026-11-27');
        } finally {
            Carbon::setTestNow();
        }

        $this->assertTrue(Carbon::parse($response->json('created_at'))->equalTo($recordedAt));

        $this->assertDatabaseHas('harvest_records', [
            'beneficiary_id' => $beneficiaryId,
            'beneficiary_name' => 'Rowena C. Mendoza',
            'harvester_id' => $harvesterId,
            'harvester_name' => 'Daniel Cruz',
            'harvest_date' => '2026-11-27',
            'created_at' => '2026-11-27 09:30:00',
            'total_buligs' => 16,
            'created_by' => $user->id,
        ]);
        $this->assertNotSame($beneficiaryId, $nameMatchId);
        $this->assertDatabaseCount('beneficiaries', 2);

        $this->assertDatabaseHas('audit_logs', [
            'user_id' => $user->id,
            'user_name' => 'Maria Santos',
            'module' => 'Production',
            'action' => 'Created',
            'status' => 'Completed',
        ]);
    }

    public function test_harvest_record_can_be_updated_and_deleted_with_audit_logs(): void
    {
        $beneficiaryId = $this->createBeneficiary('SALUDEZ LISA');
        $user = User::query()->create([
            'name' => 'Maria Santos',
            'email' => 'clerk@darbco.coop',
            'username' => 'maria.santos',
            'password' => Hash::make('clerk123'),
            'role' => 'production_clerk',
            'active' => true,
        ]);
        $this->actingAs($user, 'web');

        $id = DB::table('harvest_records')->insertGetId([
            'harvest_date' => '2026-05-30',
            'beneficiary_id' => $beneficiaryId,
            'beneficiary_name' => 'SALUDEZ LISA',
            'harvester_name' => 'Daniel Cruz',
            'buligs_11_weeks' => 4,
            'buligs_12_weeks' => 6,
            'buligs_13_weeks' => 5,
            'buligs_14_weeks' => 1,
            'total_buligs' => 16,
            'created_by' => $user->id,
            'created_at' => '2026-05-30 08:15:00',
            'updated_at' => now(),
        ]);

        $this->putJson("/api/harvest-records/{$id}", [
            'harvest_date' => '2026-05-31',
            'created_at' => '2099-12-31 23:59:59',
            'beneficiary_id' => $beneficiaryId,
            'beneficiary_name' => 'SALUDEZ LISA',
            'harvester_name' => 'Daniel Cruz',
            'buligs_11_weeks' => 1,
            'buligs_12_weeks' => 2,
            'buligs_13_weeks' => 3,
            'buligs_14_weeks' => 4,
            'user_id' => $user->id,
            'user_name' => $user->name,
        ])
            ->assertOk()
            ->assertJsonPath('total_buligs', 10)
            ->assertJsonPath('harvest_date', '2026-05-30')
            ->assertJsonPath('created_at', '2026-05-30 08:15:00');

        $this->assertDatabaseHas('harvest_records', [
            'id' => $id,
            'harvest_date' => '2026-05-30',
            'created_at' => '2026-05-30 08:15:00',
            'total_buligs' => 10,
        ]);

        $this->deleteJson("/api/harvest-records/{$id}", [
            'user_id' => $user->id,
            'user_name' => $user->name,
        ])->assertOk();

        $this->assertDatabaseMissing('harvest_records', ['id' => $id]);
        $this->assertDatabaseHas('audit_logs', [
            'user_id' => $user->id,
            'module' => 'Production',
            'action' => 'Updated',
        ]);
        $this->assertDatabaseHas('audit_logs', [
            'user_id' => $user->id,
            'module' => 'Production',
            'action' => 'Deleted',
        ]);
    }

    public function test_production_box_record_can_be_created_and_audited(): void
    {
        $beneficiaryId = $this->createBeneficiary('Rowena C. Mendoza');
        $nameMatchId = $this->createBeneficiary('Mendoza, Rowena C.');
        $user = User::query()->create([
            'name' => 'Maria Santos',
            'email' => 'clerk@darbco.coop',
            'username' => 'maria.santos',
            'password' => Hash::make('clerk123'),
            'role' => 'production_clerk',
            'active' => true,
        ]);
        $this->actingAs($user, 'web');

        $recordedAt = '2026-11-29 18:15:00';
        $this->travelTo(Carbon::parse($recordedAt, 'Asia/Manila'));

        try {
            $response = $this->postJson('/api/production-box-records', [
                'created_at' => '2099-12-31 23:59:59',
                'updated_at' => '2099-12-31 23:59:59',
                'beneficiary_id' => $beneficiaryId,
                'beneficiary_name' => 'Mendoza, Rowena C.',
                'class_a_big_hands' => 45,
                'class_a_small_hands' => 30,
                'class_a_cps' => 12,
                'class_b_big_hands' => 20,
                'class_b_small_hands' => 15,
                'class_b_cps' => 8,
                'special_product' => 5,
                'user_id' => $user->id,
                'user_name' => $user->name,
            ])
                ->assertCreated()
                ->assertJsonPath('production_date', '2026-11-29')
                ->assertJsonPath('created_at', $recordedAt)
                ->assertJsonPath('updated_at', $recordedAt)
                ->assertJsonPath('beneficiary_id', $beneficiaryId)
                ->assertJsonPath('beneficiary_name', 'Rowena C. Mendoza')
                ->assertJsonPath('class_a_big_hands', 45)
                ->assertJsonMissingPaths([
                    'defects_11_weeks',
                    'defects_12_weeks',
                    'defects_13_weeks',
                    'defects_14_weeks',
                    'rejects_11_weeks',
                    'rejects_12_weeks',
                    'rejects_13_weeks',
                    'rejects_14_weeks',
                ]);
        } finally {
            $this->travelBack();
        }

        $productionRecordReference = $response->json('record_no');
        $this->assertIsString($productionRecordReference);
        $this->assertNotSame('', trim($productionRecordReference));

        $this->assertDatabaseHas('production_box_records', [
            'beneficiary_id' => $beneficiaryId,
            'record_no' => $productionRecordReference,
            'production_date' => '2026-11-29',
            'beneficiary_name' => 'Rowena C. Mendoza',
            'class_a_big_hands' => 45,
            'class_b_big_hands' => 20,
            'special_product' => 5,
            'created_by' => $user->id,
            'created_at' => $recordedAt,
            'updated_at' => $recordedAt,
        ]);
        $this->assertNotSame($beneficiaryId, $nameMatchId);
        $this->assertDatabaseCount('beneficiaries', 2);

        $this->getJson('/api/app-data?role=production_clerk')
            ->assertOk()
            ->assertJsonPath('productionRecords.0.id', $response->json('id'))
            ->assertJsonPath('productionRecords.0.class_a_big_hands', 45)
            ->assertJsonPath('productionRecords.0.class_b_big_hands', 20)
            ->assertJsonPath('productionRecords.0.special_total', 5)
            ->assertJsonMissingPaths([
                'productionRecords.0.defects_11_weeks',
                'productionRecords.0.rejects_11_weeks',
            ]);
        $this->getJson('/api/production-box-records')
            ->assertOk()
            ->assertJsonPath('0.created_at', $recordedAt)
            ->assertJsonPath('0.record_no', $productionRecordReference);

        $this->assertDatabaseHas('audit_logs', [
            'user_id' => $user->id,
            'user_name' => 'Maria Santos',
            'module' => 'Production',
            'action' => 'Created',
        ]);
    }

    public function test_new_production_box_record_ignores_a_client_supplied_production_date(): void
    {
        $beneficiaryId = $this->createBeneficiary('Juan Dela Cruz');
        $user = User::query()->create([
            'name' => 'Maria Santos',
            'email' => 'clerk@darbco.coop',
            'username' => 'maria.santos',
            'password' => Hash::make('clerk123'),
            'role' => 'production_clerk',
            'active' => true,
        ]);
        $this->actingAs($user, 'web');

        $recordedAt = '2026-11-29 18:15:00';
        $this->travelTo(Carbon::parse($recordedAt, 'Asia/Manila'));

        try {
            $response = $this->postJson('/api/production-box-records', [
                'production_date' => '2099-12-31',
                'created_at' => '2099-12-31 23:59:59',
                'beneficiary_id' => $beneficiaryId,
                'class_a_big_hands' => 1,
                'class_a_small_hands' => 0,
                'class_a_cps' => 0,
                'class_b_big_hands' => 0,
                'class_b_small_hands' => 0,
                'class_b_cps' => 0,
                'special_product' => 0,
                'user_id' => $user->id,
                'user_name' => $user->name,
            ])->assertCreated()
                ->assertJsonPath('production_date', '2026-11-29')
                ->assertJsonPath('created_at', $recordedAt);
        } finally {
            $this->travelBack();
        }

        $this->assertDatabaseHas('production_box_records', [
            'id' => $response->json('id'),
            'production_date' => '2026-11-29',
            'created_at' => $recordedAt,
        ]);
    }

    public function test_new_production_box_record_blocks_same_beneficiary_same_day_duplicates_without_an_override(): void
    {
        $beneficiaryId = $this->createBeneficiary('Jomar D. Rivera');
        $user = $this->actAsRole('production_clerk');
        $this->travelTo(Carbon::parse('2026-11-30 10:00:00', 'Asia/Manila'));

        try {
            $payload = [
                'beneficiary_id' => $beneficiaryId,
                'class_a_big_hands' => 1188,
                'class_a_small_hands' => 0,
                'class_a_cps' => 0,
                'class_b_big_hands' => 760,
                'class_b_small_hands' => 0,
                'class_b_cps' => 0,
                'special_product' => 342,
                'user_id' => $user->id,
                'user_name' => $user->name,
            ];

            $firstRecord = $this->postJson('/api/production-box-records', $payload)
                ->assertCreated();

            $duplicateResponse = $this->postJson('/api/production-box-records', $payload)
                ->assertStatus(409)
                ->assertJsonPath('code', 'production_record_already_exists')
                ->assertJsonPath('message', 'A Production Boxes record already exists for this beneficiary on this date. Please edit the existing record instead of creating another.')
                ->assertJsonPath('possible_duplicates.0.id', $firstRecord->json('id'))
                ->assertJsonPath('possible_duplicates.0.record_no', $firstRecord->json('record_no'))
                ->assertJsonPath('possible_duplicates.0.beneficiary_name', 'Jomar D. Rivera')
                ->assertJsonPath('possible_duplicates.0.production_date', '2026-11-30')
                ->assertJsonPath('possible_duplicates.0.class_a_big_hands', 1188)
                ->assertJsonPath('possible_duplicates.0.special_product', 342);

            $this->postJson('/api/production-box-records', $payload + [
                'confirm_possible_duplicate' => true,
            ])->assertStatus(409)
                ->assertJsonPath('code', 'production_record_already_exists');

            $this->assertDatabaseCount('production_box_records', 1);
            $this->assertDatabaseHas('production_box_records', [
                'id' => $firstRecord->json('id'),
                'class_a_big_hands' => 1188,
                'class_b_big_hands' => 760,
                'special_product' => 342,
            ]);
            $this->assertDatabaseCount('audit_logs', 1);
            $this->assertSame('production_record_already_exists', $duplicateResponse->json('code'));
        } finally {
            $this->travelBack();
        }
    }

    public function test_production_box_duplicate_rule_allows_other_dates_and_beneficiaries_and_rejects_conflicting_edits(): void
    {
        $firstBeneficiaryId = $this->createBeneficiary('First Beneficiary');
        $secondBeneficiaryId = $this->createBeneficiary('Second Beneficiary');
        $this->actAsRole('production_clerk');
        $this->travelTo(Carbon::parse('2026-11-30 10:00:00', 'Asia/Manila'));

        try {
            $basePayload = [
                'class_a_big_hands' => 10,
                'class_a_small_hands' => 0,
                'class_a_cps' => 0,
                'class_b_big_hands' => 0,
                'class_b_small_hands' => 0,
                'class_b_cps' => 0,
                'special_product' => 0,
            ];

            $firstRecord = $this->postJson('/api/production-box-records', $basePayload + [
                'beneficiary_id' => $firstBeneficiaryId,
            ])->assertCreated();

            $secondRecord = $this->postJson('/api/production-box-records', $basePayload + [
                'beneficiary_id' => $secondBeneficiaryId,
            ])->assertCreated();

            $this->travelTo(Carbon::parse('2026-12-01 10:00:00', 'Asia/Manila'));
            $this->postJson('/api/production-box-records', $basePayload + [
                'beneficiary_id' => $firstBeneficiaryId,
            ])->assertCreated();

            $this->putJson('/api/production-box-records/'.$firstRecord->json('id'), $basePayload + [
                'beneficiary_id' => $firstBeneficiaryId,
                'production_date' => '2026-11-30',
                'edit_reason' => 'Correct the saved production quantities.',
            ])->assertOk()
                ->assertJsonPath('production_date', '2026-11-30');

            $this->putJson('/api/production-box-records/'.$secondRecord->json('id'), $basePayload + [
                'beneficiary_id' => $firstBeneficiaryId,
                'production_date' => '2026-11-30',
                'edit_reason' => 'Attempt a conflicting beneficiary/date change.',
            ])->assertStatus(409)
                ->assertJsonPath('code', 'production_record_already_exists')
                ->assertJsonPath('possible_duplicates.0.id', $firstRecord->json('id'));

            $this->assertDatabaseCount('production_box_records', 3);
            $this->assertDatabaseHas('production_box_records', [
                'id' => $firstRecord->json('id'),
                'production_date' => '2026-11-30',
            ]);
            $this->assertDatabaseHas('production_box_records', [
                'id' => $secondRecord->json('id'),
                'beneficiary_id' => $secondBeneficiaryId,
                'production_date' => '2026-11-30',
            ]);
        } finally {
            $this->travelBack();
        }
    }

    public function test_production_box_database_unique_index_rejects_duplicate_beneficiary_date_pairs(): void
    {
        $beneficiaryId = $this->createBeneficiary('Index Guard Beneficiary');
        $recordValues = [
            'production_date' => '2026-11-30',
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
        ];

        DB::table('production_box_records')->insert($recordValues + ['record_no' => 'PBR-INDEX-001']);

        try {
            DB::table('production_box_records')->insert($recordValues + ['record_no' => 'PBR-INDEX-002']);
            $this->fail('The production beneficiary/date unique index should reject the duplicate pair.');
        } catch (QueryException) {
            $this->assertDatabaseCount('production_box_records', 1);
        }
    }

    public function test_production_box_unique_migration_stops_before_changing_existing_duplicates(): void
    {
        $beneficiaryId = $this->createBeneficiary('Migration Preflight Beneficiary');
        Schema::table('production_box_records', function (Blueprint $table): void {
            $table->dropUnique('production_box_records_beneficiary_date_unique');
        });

        $recordValues = [
            'production_date' => '2026-11-30',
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
        ];

        DB::table('production_box_records')->insert($recordValues + ['record_no' => 'PBR-PREFLIGHT-001']);
        DB::table('production_box_records')->insert($recordValues + ['record_no' => 'PBR-PREFLIGHT-002']);

        $migration = require database_path('migrations/2026_11_30_032011_add_unique_beneficiary_date_constraint_to_production_box_records_table.php');

        try {
            $migration->up();
            $this->fail('The migration should stop when duplicate beneficiary/date pairs exist.');
        } catch (\RuntimeException $exception) {
            $this->assertStringContainsString('Duplicate Production Boxes records already exist', $exception->getMessage());
        }

        $this->assertDatabaseCount('production_box_records', 2);
        $this->assertDatabaseHas('production_box_records', ['record_no' => 'PBR-PREFLIGHT-001']);
        $this->assertDatabaseHas('production_box_records', ['record_no' => 'PBR-PREFLIGHT-002']);
    }

    public function test_production_box_duplicate_check_keeps_create_restricted_to_production_clerks(): void
    {
        $beneficiaryId = $this->createBeneficiary('Restricted Beneficiary');
        $this->actAsRole('inventory_bookkeeper');

        $this->postJson('/api/production-box-records', [
            'beneficiary_id' => $beneficiaryId,
            'class_a_big_hands' => 1,
            'class_a_small_hands' => 0,
            'class_a_cps' => 0,
            'class_b_big_hands' => 0,
            'class_b_small_hands' => 0,
            'class_b_cps' => 0,
            'special_product' => 0,
        ])->assertForbidden();

        $this->assertDatabaseCount('production_box_records', 0);
    }

    public function test_production_box_record_can_be_updated_and_deleted_with_audit_logs(): void
    {
        $beneficiaryId = $this->createBeneficiary('Juan Dela Cruz');
        $user = User::query()->create([
            'name' => 'Maria Santos',
            'email' => 'clerk@darbco.coop',
            'username' => 'maria.santos',
            'password' => Hash::make('clerk123'),
            'role' => 'production_clerk',
            'active' => true,
        ]);
        $this->actingAs($user, 'web');

        $originalCreatedAt = '2026-05-30 08:15:00';
        $id = DB::table('production_box_records')->insertGetId([
            'record_no' => 'PBR-TEST-001',
            'production_date' => '2026-06-03',
            'beneficiary_id' => $beneficiaryId,
            'beneficiary_name' => 'Juan Dela Cruz',
            'class_a_big_hands' => 45,
            'class_a_small_hands' => 30,
            'class_a_cps' => 12,
            'class_b_big_hands' => 20,
            'class_b_small_hands' => 15,
            'class_b_cps' => 8,
            'special_product' => 5,
            'defects_11_weeks' => 2,
            'rejects_11_weeks' => 1,
            'created_by' => $user->id,
            'created_at' => $originalCreatedAt,
            'updated_at' => now(),
        ]);

        $this->putJson("/api/production-box-records/{$id}", [
            'production_date' => '2026-06-04',
            'created_at' => '2099-12-31 23:59:59',
            'beneficiary_id' => $beneficiaryId,
            'beneficiary_name' => 'Juan Dela Cruz',
            'class_a_big_hands' => 50,
            'class_a_small_hands' => 31,
            'class_a_cps' => 13,
            'class_b_big_hands' => 21,
            'class_b_small_hands' => 16,
            'class_b_cps' => 9,
            'special_product' => 6,
            'user_id' => $user->id,
            'user_name' => $user->name,
        ])
            ->assertOk()
            ->assertJsonPath('production_date', '2026-06-04')
            ->assertJsonPath('created_at', $originalCreatedAt)
            ->assertJsonPath('class_a_big_hands', 50)
            ->assertJsonMissingPaths([
                'defects_11_weeks',
                'rejects_11_weeks',
            ]);

        $this->assertDatabaseHas('production_box_records', [
            'id' => $id,
            'production_date' => '2026-06-04',
            'created_at' => $originalCreatedAt,
            'class_a_big_hands' => 50,
            'special_product' => 6,
            'defects_11_weeks' => 2,
            'rejects_11_weeks' => 1,
        ]);

        $this->deleteJson("/api/production-box-records/{$id}", [
            'user_id' => $user->id,
            'user_name' => $user->name,
        ])->assertOk();

        $this->assertDatabaseMissing('production_box_records', ['id' => $id]);
        $this->assertDatabaseHas('audit_logs', [
            'user_id' => $user->id,
            'module' => 'Production',
            'action' => 'Updated',
        ]);
        $this->assertDatabaseHas('audit_logs', [
            'user_id' => $user->id,
            'module' => 'Production',
            'action' => 'Deleted',
        ]);
    }

    public function test_harvest_and_production_records_reject_missing_or_invalid_beneficiary_ids(): void
    {
        $this->actAsRole('production_clerk');
        $beneficiaryCount = DB::table('beneficiaries')->count();
        $harvestPayload = [
            'harvest_date' => '2026-05-30',
            'harvester_name' => 'Daniel Cruz',
            'buligs_11_weeks' => 4,
            'buligs_12_weeks' => 6,
            'buligs_13_weeks' => 5,
            'buligs_14_weeks' => 1,
        ];
        $productionPayload = [
            'production_date' => '2026-06-03',
            'class_a_big_hands' => 45,
            'class_a_small_hands' => 30,
            'class_a_cps' => 12,
            'class_b_big_hands' => 20,
            'class_b_small_hands' => 15,
            'class_b_cps' => 8,
            'special_product' => 5,
        ];

        $this->postJson('/api/harvest-records', $harvestPayload)
            ->assertUnprocessable()
            ->assertJsonPath('errors.beneficiary_id.0', 'Select a registered beneficiary.');
        $this->postJson('/api/harvest-records', $harvestPayload + ['beneficiary_id' => 999999])
            ->assertUnprocessable()
            ->assertJsonPath('errors.beneficiary_id.0', 'The selected beneficiary is not registered.');
        $this->postJson('/api/production-box-records', $productionPayload)
            ->assertUnprocessable()
            ->assertJsonPath('errors.beneficiary_id.0', 'Select a registered beneficiary.');
        $this->postJson('/api/production-box-records', $productionPayload + ['beneficiary_id' => 999999])
            ->assertUnprocessable()
            ->assertJsonPath('errors.beneficiary_id.0', 'The selected beneficiary is not registered.');

        $this->assertDatabaseCount('beneficiaries', $beneficiaryCount);
        $this->assertDatabaseCount('harvest_records', 0);
        $this->assertDatabaseCount('production_box_records', 0);
    }

    private function createBeneficiary(string $name, bool $active = true): int
    {
        $nextCode = 'BEN-TEST-'.(DB::table('beneficiaries')->count() + 1);

        return (int) DB::table('beneficiaries')->insertGetId([
            'beneficiary_code' => $nextCode,
            'name' => $name,
            'active' => $active,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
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

    private function actAsRole(string $role): User
    {
        $user = User::factory()->create([
            'role' => $role,
            'active' => true,
        ]);

        $this->actingAs($user, 'web');

        return $user;
    }
}
