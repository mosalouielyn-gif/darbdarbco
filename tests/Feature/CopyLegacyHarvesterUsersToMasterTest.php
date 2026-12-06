<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class CopyLegacyHarvesterUsersToMasterTest extends TestCase
{
    use RefreshDatabase;

    public function test_default_run_previews_without_writing_master_records(): void
    {
        $source = $this->createLegacyHarvester('000042', 'Legacy Full Name');

        $this->artisan('harvesters:copy-legacy-users', ['--database' => 'sqlite'])
            ->assertExitCode(0);

        $this->assertDatabaseCount('harvesters', 0);
        $this->assertDatabaseHas('users', [
            'id' => $source->id,
            'username' => '000042',
        ]);
    }

    public function test_apply_copies_only_master_attributes_and_preserves_legacy_snapshots(): void
    {
        $structuredSource = $this->createLegacyHarvester(
            '000042',
            'Christine C. Basul',
            active: false,
            firstName: 'Christine',
            middleName: 'C.',
            lastName: 'Basul',
            contact: '0900-000-0042',
            address: 'Davao City',
        );
        $legacySource = $this->createLegacyHarvester('HAR-LEGACY-001', 'Legacy Compound Family Name');
        $structuredBefore = (array) DB::table('users')->where('id', $structuredSource->id)->first();
        $legacyBefore = (array) DB::table('users')->where('id', $legacySource->id)->first();
        $historicalRecordId = DB::table('harvest_records')->insertGetId([
            'harvest_date' => '2026-11-20',
            'beneficiary_name' => 'Saved Beneficiary Snapshot',
            'harvester_name' => 'Legacy Compound Family Name',
            'harvester_id' => null,
            'created_at' => '2026-11-20 08:00:00',
            'updated_at' => '2026-11-20 08:00:00',
        ]);

        $this->artisan('harvesters:copy-legacy-users', [
            '--apply' => true,
            '--database' => 'sqlite',
        ])->assertExitCode(0);

        $copiedStructured = DB::table('harvesters')->where('source_user_id', $structuredSource->id)->first();
        $this->assertSame('000042', $copiedStructured->code);
        $this->assertSame('Christine C. Basul', $copiedStructured->full_name);
        $this->assertSame('Christine', $copiedStructured->first_name);
        $this->assertSame('C.', $copiedStructured->middle_name);
        $this->assertSame('Basul', $copiedStructured->last_name);
        $this->assertSame('0900-000-0042', $copiedStructured->contact_number);
        $this->assertSame('Davao City', $copiedStructured->address);
        $this->assertFalse((bool) $copiedStructured->is_active);
        $this->assertSame($structuredBefore['created_at'], $copiedStructured->created_at);
        $this->assertSame($structuredBefore['updated_at'], $copiedStructured->updated_at);

        $copiedLegacy = DB::table('harvesters')->where('source_user_id', $legacySource->id)->first();
        $this->assertSame('Legacy Compound Family Name', $copiedLegacy->full_name);
        $this->assertNull($copiedLegacy->first_name);
        $this->assertNull($copiedLegacy->middle_name);
        $this->assertNull($copiedLegacy->last_name);

        $this->assertSame($structuredBefore, (array) DB::table('users')->where('id', $structuredSource->id)->first());
        $this->assertSame($legacyBefore, (array) DB::table('users')->where('id', $legacySource->id)->first());
        $this->assertDatabaseHas('harvest_records', [
            'id' => $historicalRecordId,
            'harvester_name' => 'Legacy Compound Family Name',
            'harvester_id' => null,
        ]);
        $this->assertDatabaseCount('harvesters', 2);
        $this->assertFalse(Schema::hasColumn('harvesters', 'email'));
        $this->assertFalse(Schema::hasColumn('harvesters', 'password'));
        $this->assertFalse(Schema::hasColumn('harvesters', 'password_hash'));
    }

    public function test_repeated_apply_reuses_exact_source_mappings_without_duplicates(): void
    {
        $source = $this->createLegacyHarvester('HAR-REPLAY-001', 'Replay Harvester');
        $options = ['--apply' => true, '--database' => 'sqlite'];

        $this->artisan('harvesters:copy-legacy-users', $options)->assertExitCode(0);
        $this->artisan('harvesters:copy-legacy-users', $options)->assertExitCode(0);

        $this->assertDatabaseCount('harvesters', 1);
        $this->assertDatabaseHas('harvesters', [
            'source_user_id' => $source->id,
            'code' => 'HAR-REPLAY-001',
        ]);
    }

    public function test_missing_required_source_values_block_the_entire_copy(): void
    {
        $this->createLegacyHarvester('HAR-VALID-001', 'Valid Harvester');
        $this->createLegacyHarvester('   ', ' ');

        $this->artisan('harvesters:copy-legacy-users', [
            '--apply' => true,
            '--database' => 'sqlite',
        ])->assertExitCode(1);

        $this->assertDatabaseCount('harvesters', 0);
        $this->assertDatabaseCount('users', 2);
    }

    public function test_existing_unmapped_target_code_collision_blocks_the_entire_copy(): void
    {
        $source = $this->createLegacyHarvester('HAR-COLLISION-001', 'Collision Source');
        DB::table('harvesters')->insert($this->harvesterAttributes('HAR-COLLISION-001'));

        $this->artisan('harvesters:copy-legacy-users', [
            '--apply' => true,
            '--database' => 'sqlite',
        ])->assertExitCode(1);

        $this->assertDatabaseCount('harvesters', 1);
        $this->assertDatabaseHas('harvesters', [
            'code' => 'HAR-COLLISION-001',
            'source_user_id' => null,
        ]);
        $this->assertDatabaseHas('users', ['id' => $source->id, 'username' => 'HAR-COLLISION-001']);
    }

    public function test_database_failure_rolls_back_rows_inserted_earlier_in_the_copy(): void
    {
        $firstSource = $this->createLegacyHarvester('HAR-ROLLBACK-001', 'First Source');
        $secondSource = $this->createLegacyHarvester('HAR-ROLLBACK-002', 'Second Source');

        DB::unprepared("CREATE TRIGGER fail_second_harvester_copy BEFORE INSERT ON harvesters WHEN NEW.source_user_id = {$secondSource->id} BEGIN SELECT RAISE(ABORT, 'test-only copy failure'); END");

        $this->artisan('harvesters:copy-legacy-users', [
            '--apply' => true,
            '--database' => 'sqlite',
        ])->assertExitCode(1);

        $this->assertDatabaseCount('harvesters', 0);
        $this->assertDatabaseHas('users', ['id' => $firstSource->id, 'username' => 'HAR-ROLLBACK-001']);
        $this->assertDatabaseHas('users', ['id' => $secondSource->id, 'username' => 'HAR-ROLLBACK-002']);
    }

    public function test_role_id_schema_and_current_full_name_status_columns_are_supported(): void
    {
        Schema::create('roles', function (Blueprint $table): void {
            $table->increments('id');
            $table->string('code')->unique();
        });
        Schema::table('users', function (Blueprint $table): void {
            $table->unsignedInteger('role_id')->nullable();
            $table->string('full_name')->nullable();
            $table->smallInteger('is_active')->nullable();
        });
        $harvesterRoleId = DB::table('roles')->insertGetId(['code' => 'harvester']);
        $managerRoleId = DB::table('roles')->insertGetId(['code' => 'manager_admin']);

        $source = $this->createLegacyHarvester('HAR-PG-SHAPE-001', 'Local Name Column', active: true);
        DB::table('users')->where('id', $source->id)->update([
            'role' => 'manager_admin',
            'role_id' => $harvesterRoleId,
            'full_name' => 'Saved PostgreSQL Full Name',
            'is_active' => 0,
        ]);
        $unrelatedAccount = $this->createLegacyHarvester('USER-OTHER-001', 'Other Account', active: true);
        DB::table('users')->where('id', $unrelatedAccount->id)->update([
            'role_id' => $managerRoleId,
        ]);

        $this->artisan('harvesters:copy-legacy-users', [
            '--apply' => true,
            '--database' => 'sqlite',
        ])->assertExitCode(0);

        $this->assertDatabaseCount('harvesters', 1);
        $this->assertDatabaseHas('harvesters', [
            'source_user_id' => $source->id,
            'code' => 'HAR-PG-SHAPE-001',
            'full_name' => 'Saved PostgreSQL Full Name',
            'is_active' => false,
        ]);
        $this->assertDatabaseMissing('harvesters', ['source_user_id' => $unrelatedAccount->id]);
    }

    private function createLegacyHarvester(
        string $code,
        string $fullName,
        bool $active = true,
        ?string $firstName = null,
        ?string $middleName = null,
        ?string $lastName = null,
        ?string $contact = null,
        ?string $address = null,
    ): User {
        $user = User::factory()->create([
            'name' => $fullName,
            'username' => $code,
            'role' => 'harvester',
            'active' => $active,
        ]);

        DB::table('users')->where('id', $user->id)->update([
            'first_name' => $firstName,
            'middle_name' => $middleName,
            'last_name' => $lastName,
            'contact_information' => $contact,
            'remarks' => $address,
            'created_at' => '2026-11-01 09:15:00',
            'updated_at' => '2026-11-02 10:30:00',
        ]);

        return $user;
    }

    private function harvesterAttributes(string $code): array
    {
        return [
            'code' => $code,
            'full_name' => 'Existing Master Record',
            'first_name' => null,
            'middle_name' => null,
            'last_name' => null,
            'contact_number' => null,
            'address' => null,
            'is_active' => true,
            'source_user_id' => null,
            'created_at' => '2026-11-01 09:15:00',
            'updated_at' => '2026-11-02 10:30:00',
        ];
    }
}
