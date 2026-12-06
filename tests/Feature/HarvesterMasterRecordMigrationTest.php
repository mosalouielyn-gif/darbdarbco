<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class HarvesterMasterRecordMigrationTest extends TestCase
{
    use RefreshDatabase;

    public function test_migration_creates_the_master_table_and_nullable_harvester_reference(): void
    {
        $columns = Schema::getColumnListing('harvesters');
        $harvesterColumns = collect(Schema::getColumns('harvesters'))->keyBy('name');

        $this->assertSame([
            'id',
            'code',
            'full_name',
            'first_name',
            'middle_name',
            'last_name',
            'contact_number',
            'address',
            'is_active',
            'source_user_id',
            'created_at',
            'updated_at',
        ], $columns);
        $this->assertContains('harvester_id', Schema::getColumnListing('harvest_records'));
        $this->assertContains('harvester_name', Schema::getColumnListing('harvest_records'));
        $this->assertSame(false, $harvesterColumns->get('code')['nullable']);
        $this->assertSame('varchar', $harvesterColumns->get('code')['type_name']);
        $this->assertSame(true, $harvesterColumns->get('source_user_id')['nullable']);
        $this->assertSame(true, collect(Schema::getColumns('harvest_records'))
            ->firstWhere('name', 'harvester_id')['nullable']);
        $this->assertSame(
            Schema::getColumnType('harvesters', 'id'),
            Schema::getColumnType('harvest_records', 'harvester_id'),
        );

        $this->assertDatabaseCount('harvesters', 0);
        $this->assertDatabaseCount('harvest_records', 0);
    }

    public function test_postgres_int4_user_id_type_uses_the_integer_legacy_reference_type(): void
    {
        $migration = require database_path('migrations/2026_11_28_195156_create_harvesters_table.php');

        $this->assertSame('integer', $migration->normalizeUserIdTypeForForeignKey('int4'));
        $this->assertSame('integer', $migration->normalizeUserIdTypeForForeignKey('integer'));
        $this->assertSame('bigint', $migration->normalizeUserIdTypeForForeignKey('bigint'));
    }

    public function test_user_id_type_normalization_rejects_incompatible_types(): void
    {
        $migration = require database_path('migrations/2026_11_28_195156_create_harvesters_table.php');

        $this->expectException(\LogicException::class);

        $migration->normalizeUserIdTypeForForeignKey('uuid');
    }

    public function test_leading_zero_harvester_codes_are_preserved_as_strings(): void
    {
        DB::table('harvesters')->insert($this->harvesterAttributes('000042'));

        $savedCode = DB::table('harvesters')->value('code');

        $this->assertSame('000042', $savedCode);
    }

    public function test_duplicate_harvester_codes_are_rejected_by_the_unique_constraint(): void
    {
        DB::table('harvesters')->insert($this->harvesterAttributes('HAR-001'));

        $this->expectException(QueryException::class);

        DB::table('harvesters')->insert($this->harvesterAttributes('HAR-001'));
    }

    public function test_legacy_user_mapping_is_optional_and_unique(): void
    {
        DB::table('harvesters')->insert($this->harvesterAttributes('HAR-NULL-1'));
        DB::table('harvesters')->insert($this->harvesterAttributes('HAR-NULL-2'));
        $user = User::factory()->create();

        DB::table('harvesters')->insert($this->harvesterAttributes('HAR-MAPPED-1', $user->id));

        $this->assertDatabaseCount('harvesters', 3);
        $this->expectException(QueryException::class);

        DB::table('harvesters')->insert($this->harvesterAttributes('HAR-MAPPED-2', $user->id));
    }

    public function test_deleting_a_mapped_legacy_user_preserves_the_harvester_master_record(): void
    {
        $user = User::factory()->create();
        $harvesterId = DB::table('harvesters')->insertGetId($this->harvesterAttributes('HAR-MAPPED', $user->id));

        DB::table('users')->where('id', $user->id)->delete();

        $this->assertDatabaseHas('harvesters', [
            'id' => $harvesterId,
            'source_user_id' => null,
            'code' => 'HAR-MAPPED',
        ]);
    }

    public function test_deleting_a_harvester_clears_only_the_reference_and_keeps_the_name_snapshot(): void
    {
        $harvesterId = DB::table('harvesters')->insertGetId($this->harvesterAttributes('HAR-001'));
        $harvestRecordId = DB::table('harvest_records')->insertGetId([
            'harvest_date' => '2026-11-28',
            'beneficiary_name' => 'Saved Beneficiary Snapshot',
            'harvester_name' => 'Saved Harvester Snapshot',
            'harvester_id' => $harvesterId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('harvesters')->where('id', $harvesterId)->delete();

        $this->assertDatabaseHas('harvest_records', [
            'id' => $harvestRecordId,
            'harvester_id' => null,
            'harvester_name' => 'Saved Harvester Snapshot',
        ]);
    }

    public function test_adding_the_nullable_reference_preserves_historical_harvester_snapshots(): void
    {
        $migration = require database_path('migrations/2026_11_28_195156_create_harvesters_table.php');
        $migration->down();
        $legacyHarvesterUser = User::factory()->create([
            'role' => 'harvester',
        ]);

        $historicalRecordId = DB::table('harvest_records')->insertGetId([
            'harvest_date' => '2026-11-28',
            'beneficiary_name' => 'Historical Beneficiary Snapshot',
            'harvester_name' => 'Historical Harvester Snapshot',
            'created_at' => '2026-11-28 10:00:00',
            'updated_at' => '2026-11-28 10:00:00',
        ]);

        $migration->up();

        $this->assertDatabaseHas('harvest_records', [
            'id' => $historicalRecordId,
            'harvester_name' => 'Historical Harvester Snapshot',
            'harvester_id' => null,
        ]);
        $this->assertDatabaseHas('users', [
            'id' => $legacyHarvesterUser->id,
            'role' => 'harvester',
        ]);
        $this->assertDatabaseCount('harvesters', 0);
    }

    private function harvesterAttributes(string $code, ?int $sourceUserId = null): array
    {
        return [
            'code' => $code,
            'full_name' => 'Sample Harvester',
            'first_name' => null,
            'middle_name' => null,
            'last_name' => null,
            'contact_number' => null,
            'address' => null,
            'is_active' => true,
            'source_user_id' => $sourceUserId,
            'created_at' => now(),
            'updated_at' => now(),
        ];
    }
}
