<?php

namespace Tests\Feature\Api;

use App\Http\Controllers\Api\AppDataController;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class ProductionClerkAppDataSchemaMetadataTest extends TestCase
{
    public function test_current_schema_response_is_preserved_with_one_metadata_lookup_per_table(): void
    {
        $this->createCurrentSchema();
        $this->insertCurrentSchemaRecords();

        $queries = [];
        DB::listen(function (QueryExecuted $query) use (&$queries): void {
            $queries[] = $query->sql;
        });

        $this->simulatePreviousProductionClerkSchemaLookups();
        $previousMetadataQueryCount = $this->schemaMetadataQueryCount($queries);
        $queries = [];

        $response = $this->invokeProductionClerkAppData(new AppDataController);
        $payload = json_decode($response->getContent(), true, flags: JSON_THROW_ON_ERROR);

        $this->assertSame([
            'beneficiaries' => [[
                'id' => 1,
                'code' => 'BEN-001',
                'name' => 'Current Beneficiary',
                'first_name' => null,
                'middle_name' => null,
                'last_name' => null,
                'created_at' => '2026-11-27 09:00:00',
                'updated_at' => '2026-11-27 09:00:00',
                'active' => 1,
                'contact_number' => '09123456789',
                'address' => 'Davao del Norte',
            ]],
            'harvestRecords' => [[
                'id' => 1,
                'harvest_date' => '2026-11-26',
                'beneficiary_id' => 1,
                'beneficiary_name' => 'Current Beneficiary',
                'harvester_name' => 'Harvester Account',
                'buligs_11_weeks' => 1,
                'buligs_12_weeks' => 2,
                'buligs_13_weeks' => 3,
                'buligs_14_weeks' => 4,
                'total_buligs' => 10,
                'created_by' => null,
                'created_at' => '2026-11-27 09:00:00',
                'updated_at' => '2026-11-27 09:00:00',
                'harvester_id' => null,
            ]],
            'productionRecords' => [[
                'source_table' => 'production_records',
                'id' => 1,
                'record_no' => 'PR-TEST-LEGACY-001',
                'beneficiary_id' => 1,
                'harvest_date' => '2026-11-24',
                'packing_date' => '2026-11-25',
                'beneficiary_name' => 'Current Beneficiary',
                'harvester_name' => 'Harvester Account',
                'buligs_11w' => 1,
                'buligs_12w' => 2,
                'buligs_13w' => 3,
                'buligs_14w' => 4,
                'buligs_total' => 10,
                'class_a_big_hands' => 10,
                'class_a_small_hands' => 8,
                'class_a_cps' => 6,
                'class_b_big_hands' => 4,
                'class_b_small_hands' => 2,
                'class_b_cps' => 1,
                'special_total' => 3,
            ]],
            'dailyBoxes' => [],
            'inventoryItems' => [],
            'stockTransactions' => [],
            'salesReceipts' => [],
            'borrowedMaterials' => [],
            'creditTransactions' => [],
            'restockRequests' => [],
            'payrollSlips' => [],
            'auditLogs' => [],
            'users' => [],
            'harvesters' => [
                [
                    'id' => 1,
                    'code' => 'HAR-001',
                    'name' => 'Louie Lyn C. Mosa',
                    'first_name' => 'Louie Lyn',
                    'middle_name' => 'C.',
                    'last_name' => 'Mosa',
                    'active' => 1,
                ],
            ],
            'rolePermissions' => [],
        ], $payload);

        $this->assertSame(28, $previousMetadataQueryCount);
        $currentMetadataQueryCount = $this->schemaMetadataQueryCount($queries);
        $this->assertLessThanOrEqual(10, $currentMetadataQueryCount);
        $this->assertGreaterThanOrEqual(18, $previousMetadataQueryCount - $currentMetadataQueryCount);
    }

    public function test_legacy_schema_and_missing_optional_columns_keep_existing_fallbacks(): void
    {
        $this->createLegacySchema();
        DB::table('beneficiaries')->insert([
            'beneficiary_code' => 'BEN-LEGACY-001',
            'name' => 'Legacy Beneficiary',
        ]);
        DB::table('roles')->insert(['code' => 'harvester']);
        DB::table('users')->insert([
            'name' => 'Legacy Harvester',
            'email' => 'legacy-harvester@example.test',
            'role_id' => 1,
        ]);
        DB::table('production_box_records')->insert([
            'record_no' => 'PBR-LEGACY-001',
            'beneficiary_id' => 1,
            'beneficiary_name' => 'Legacy Beneficiary',
            'production_date' => '2026-11-25',
            'class_a_big_hands' => 7,
            'class_a_small_hands' => 6,
            'class_a_cps' => 5,
            'class_b_big_hands' => 4,
            'class_b_small_hands' => 3,
            'class_b_cps' => 2,
            'special_product' => 1,
        ]);

        $payload = json_decode(
            $this->invokeProductionClerkAppData(new AppDataController)->getContent(),
            true,
            flags: JSON_THROW_ON_ERROR,
        );

        $this->assertSame([
            'id' => 1,
            'code' => 'BEN-LEGACY-001',
            'name' => 'Legacy Beneficiary',
            'first_name' => null,
            'middle_name' => null,
            'last_name' => null,
            'created_at' => null,
            'updated_at' => null,
            'active' => 1,
        ], $payload['beneficiaries'][0]);
        $this->assertArrayNotHasKey('contact_number', $payload['beneficiaries'][0]);
        $this->assertArrayNotHasKey('address', $payload['beneficiaries'][0]);
        $this->assertSame([], $payload['harvesters']);
        $this->assertSame('production_box_records', $payload['productionRecords'][0]['source_table']);
        $this->assertSame(7, $payload['productionRecords'][0]['class_a_big_hands']);
        $this->assertSame([], $payload['harvestRecords']);
    }

    public function test_schema_metadata_is_discarded_after_each_request(): void
    {
        $this->createLegacySchema();
        DB::table('beneficiaries')->insert([
            'beneficiary_code' => 'BEN-LEGACY-002',
            'name' => 'Changing Schema Beneficiary',
        ]);

        $controller = new AppDataController;
        $firstPayload = json_decode(
            $this->invokeProductionClerkAppData($controller)->getContent(),
            true,
            flags: JSON_THROW_ON_ERROR,
        );

        $this->assertArrayNotHasKey('address', $firstPayload['beneficiaries'][0]);

        Schema::table('beneficiaries', function (Blueprint $table): void {
            $table->string('address')->nullable();
        });
        DB::table('beneficiaries')->update(['address' => 'Updated between requests']);

        $secondPayload = json_decode(
            $this->invokeProductionClerkAppData($controller)->getContent(),
            true,
            flags: JSON_THROW_ON_ERROR,
        );

        $this->assertSame('Updated between requests', $secondPayload['beneficiaries'][0]['address']);
    }

    private function invokeProductionClerkAppData(AppDataController $controller): JsonResponse
    {
        $request = Request::create('/api/app-data?role=production_clerk', 'GET');
        $request->attributes->set('authenticated_role', 'production_clerk');

        return $controller($request);
    }

    private function schemaMetadataQueryCount(array $queries): int
    {
        return count(array_filter(
            $queries,
            fn (string $sql): bool => str_contains(strtolower($sql), 'sqlite_master')
                || str_contains(strtolower($sql), 'pragma_table_xinfo'),
        ));
    }

    private function simulatePreviousProductionClerkSchemaLookups(): void
    {
        Schema::hasTable('harvest_records');
        Schema::hasTable('beneficiaries');
        Schema::hasColumn('beneficiaries', 'full_name');
        Schema::hasColumn('beneficiaries', 'code');
        Schema::hasColumn('beneficiaries', 'created_at');
        Schema::hasColumn('beneficiaries', 'updated_at');
        Schema::hasColumn('beneficiaries', 'is_active');
        Schema::hasTable('beneficiaries');
        Schema::hasColumn('beneficiaries', 'contact_number');
        Schema::hasColumn('beneficiaries', 'address');
        Schema::hasTable('users');
        Schema::hasColumn('users', 'full_name');
        Schema::hasColumn('users', 'is_active');
        Schema::hasColumn('users', 'role');
        Schema::hasTable('harvest_records');
        Schema::hasColumn('harvest_records', 'harvester_name');
        Schema::hasTable('production_records');
    }

    private function createCurrentSchema(): void
    {
        Schema::create('beneficiaries', function (Blueprint $table): void {
            $table->increments('id');
            $table->string('code')->unique();
            $table->string('full_name');
            $table->string('contact_number')->nullable();
            $table->string('address')->nullable();
            $table->boolean('is_active')->default(true);
            $table->timestamps();
        });

        Schema::create('users', function (Blueprint $table): void {
            $table->increments('id');
            $table->string('name');
            $table->string('email');
            $table->string('role');
            $table->boolean('is_active')->default(true);
        });

        $this->createHarvesterMasterTable();

        $this->createHarvestRecordsTable();
        $this->createProductionRecordsTable();
        $this->createProductionBoxRecordsTable();
    }

    private function createLegacySchema(): void
    {
        Schema::create('beneficiaries', function (Blueprint $table): void {
            $table->increments('id');
            $table->string('beneficiary_code')->unique();
            $table->string('name');
        });

        Schema::create('users', function (Blueprint $table): void {
            $table->increments('id');
            $table->string('name');
            $table->string('email');
            $table->unsignedInteger('role_id');
        });

        Schema::create('roles', function (Blueprint $table): void {
            $table->increments('id');
            $table->string('code');
        });

        $this->createHarvestRecordsTable();
        $this->createProductionBoxRecordsTable();
    }

    private function createHarvestRecordsTable(): void
    {
        Schema::create('harvest_records', function (Blueprint $table): void {
            $table->increments('id');
            $table->date('harvest_date');
            $table->unsignedInteger('beneficiary_id')->nullable();
            $table->string('beneficiary_name');
            $table->unsignedBigInteger('harvester_id')->nullable();
            $table->string('harvester_name')->nullable();
            $table->unsignedInteger('buligs_11_weeks')->default(0);
            $table->unsignedInteger('buligs_12_weeks')->default(0);
            $table->unsignedInteger('buligs_13_weeks')->default(0);
            $table->unsignedInteger('buligs_14_weeks')->default(0);
            $table->unsignedInteger('total_buligs')->default(0);
            $table->unsignedInteger('created_by')->nullable();
            $table->timestamps();
        });
    }

    private function createProductionRecordsTable(): void
    {
        Schema::create('production_records', function (Blueprint $table): void {
            $table->increments('id');
            $table->string('record_no');
            $table->unsignedInteger('beneficiary_id')->nullable();
            $table->date('harvest_date')->nullable();
            $table->date('packing_date')->nullable();
            $table->string('harvester_name')->nullable();
            $table->unsignedInteger('buligs_11w')->default(0);
            $table->unsignedInteger('buligs_12w')->default(0);
            $table->unsignedInteger('buligs_13w')->default(0);
            $table->unsignedInteger('buligs_14w')->default(0);
            $table->unsignedInteger('buligs_total')->default(0);
            $table->unsignedInteger('class_a_big_hands')->default(0);
            $table->unsignedInteger('class_a_small_hands')->default(0);
            $table->unsignedInteger('class_a_cps')->default(0);
            $table->unsignedInteger('class_b_big_hands')->default(0);
            $table->unsignedInteger('class_b_small_hands')->default(0);
            $table->unsignedInteger('class_b_cps')->default(0);
            $table->unsignedInteger('special_total')->default(0);
        });
    }

    private function createProductionBoxRecordsTable(): void
    {
        Schema::create('production_box_records', function (Blueprint $table): void {
            $table->increments('id');
            $table->string('record_no');
            $table->unsignedInteger('beneficiary_id')->nullable();
            $table->string('beneficiary_name');
            $table->date('production_date');
            $table->unsignedInteger('class_a_big_hands')->default(0);
            $table->unsignedInteger('class_a_small_hands')->default(0);
            $table->unsignedInteger('class_a_cps')->default(0);
            $table->unsignedInteger('class_b_big_hands')->default(0);
            $table->unsignedInteger('class_b_small_hands')->default(0);
            $table->unsignedInteger('class_b_cps')->default(0);
            $table->unsignedInteger('special_product')->default(0);
        });
    }

    private function insertCurrentSchemaRecords(): void
    {
        DB::table('beneficiaries')->insert([
            'code' => 'BEN-001',
            'full_name' => 'Current Beneficiary',
            'contact_number' => '09123456789',
            'address' => 'Davao del Norte',
            'is_active' => true,
            'created_at' => '2026-11-27 09:00:00',
            'updated_at' => '2026-11-27 09:00:00',
        ]);
        DB::table('users')->insert([
            'name' => 'Harvester Account',
            'email' => 'harvester@example.test',
            'role' => 'harvester',
            'is_active' => true,
        ]);
        DB::table('harvesters')->insert([
            'code' => 'HAR-001',
            'full_name' => 'Louie Lyn C. Mosa',
            'first_name' => 'Louie Lyn',
            'middle_name' => 'C.',
            'last_name' => 'Mosa',
            'contact_number' => '09120000001',
            'address' => 'Davao del Norte',
            'is_active' => true,
            'source_user_id' => null,
            'created_at' => '2026-11-27 09:00:00',
            'updated_at' => '2026-11-27 09:00:00',
        ]);
        DB::table('harvesters')->insert([
            'code' => 'HAR-INACTIVE',
            'full_name' => 'Inactive Harvester',
            'first_name' => null,
            'middle_name' => null,
            'last_name' => null,
            'contact_number' => null,
            'address' => null,
            'is_active' => false,
            'source_user_id' => null,
            'created_at' => '2026-11-27 09:00:00',
            'updated_at' => '2026-11-27 09:00:00',
        ]);
        DB::table('harvest_records')->insert([
            'harvest_date' => '2026-11-26',
            'beneficiary_id' => 1,
            'beneficiary_name' => 'Current Beneficiary',
            'harvester_id' => null,
            'harvester_name' => 'Harvester Account',
            'buligs_11_weeks' => 1,
            'buligs_12_weeks' => 2,
            'buligs_13_weeks' => 3,
            'buligs_14_weeks' => 4,
            'total_buligs' => 10,
            'created_by' => null,
            'created_at' => '2026-11-27 09:00:00',
            'updated_at' => '2026-11-27 09:00:00',
        ]);
        DB::table('production_records')->insert([
            'record_no' => 'PR-TEST-LEGACY-001',
            'beneficiary_id' => 1,
            'harvest_date' => '2026-11-24',
            'packing_date' => '2026-11-25',
            'harvester_name' => 'Harvester Account',
            'buligs_11w' => 1,
            'buligs_12w' => 2,
            'buligs_13w' => 3,
            'buligs_14w' => 4,
            'buligs_total' => 10,
            'class_a_big_hands' => 10,
            'class_a_small_hands' => 8,
            'class_a_cps' => 6,
            'class_b_big_hands' => 4,
            'class_b_small_hands' => 2,
            'class_b_cps' => 1,
            'special_total' => 3,
        ]);
        DB::table('production_box_records')->insert([
            'record_no' => 'PBR-TEST-001',
            'beneficiary_id' => 1,
            'beneficiary_name' => 'Current Beneficiary',
            'production_date' => '2026-11-26',
            'class_a_big_hands' => 10,
            'class_a_small_hands' => 8,
            'class_a_cps' => 6,
            'class_b_big_hands' => 4,
            'class_b_small_hands' => 2,
            'class_b_cps' => 1,
            'special_product' => 3,
        ]);
    }

    private function createHarvesterMasterTable(): void
    {
        Schema::create('harvesters', function (Blueprint $table): void {
            $table->bigIncrements('id');
            $table->string('code')->unique();
            $table->string('full_name');
            $table->string('first_name', 120)->nullable();
            $table->string('middle_name', 120)->nullable();
            $table->string('last_name', 120)->nullable();
            $table->string('contact_number')->nullable();
            $table->text('address')->nullable();
            $table->boolean('is_active')->default(true);
            $table->unsignedInteger('source_user_id')->nullable()->unique();
            $table->timestamps();
        });
    }
}
