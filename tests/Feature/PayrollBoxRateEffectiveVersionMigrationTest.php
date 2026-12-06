<?php

namespace Tests\Feature;

use App\Exceptions\PayrollBoxRateResolutionException;
use App\Services\PayrollBoxRateResolver;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class PayrollBoxRateEffectiveVersionMigrationTest extends TestCase
{
    use RefreshDatabase;

    public function test_migration_backfills_unique_dates_and_marks_duplicate_dates_unresolved(): void
    {
        Schema::dropIfExists('payroll_box_rate_version_supersessions');
        Schema::dropIfExists('payroll_box_rate_effective_versions');

        $singleVersionId = $this->createRateVersion('2026-12-01');
        $firstDuplicateId = $this->createRateVersion('2026-12-02');
        $secondDuplicateId = $this->createRateVersion('2026-12-02');
        $rateRowsBefore = DB::table('payroll_box_rate_versions')->orderBy('id')->get()->all();

        $migration = require database_path('migrations/2026_12_03_061743_create_payroll_box_rate_effective_versions_and_supersessions_tables.php');
        $migration->up();

        $this->assertDatabaseHas('payroll_box_rate_effective_versions', [
            'effective_date' => '2026-12-01',
            'active_version_id' => $singleVersionId,
        ]);
        $this->assertDatabaseHas('payroll_box_rate_effective_versions', [
            'effective_date' => '2026-12-02',
            'active_version_id' => null,
        ]);
        $this->assertEquals($rateRowsBefore, DB::table('payroll_box_rate_versions')->orderBy('id')->get()->all());
        $this->assertSame(2, DB::table('payroll_box_rate_versions')->whereIn('id', [$firstDuplicateId, $secondDuplicateId])->count());
        $this->assertSame(0, DB::table('payroll_box_rate_version_supersessions')->count());

        $expectedVersionId = DB::table('payroll_box_rate_versions')->where('id', $singleVersionId)->value('version_id');
        $this->assertSame($expectedVersionId, (new PayrollBoxRateResolver)->resolve('2026-12-01')['version_id']);

        try {
            (new PayrollBoxRateResolver)->resolve('2026-12-02');
            $this->fail('Duplicate effective dates must remain unresolved until an authorized correction.');
        } catch (PayrollBoxRateResolutionException $exception) {
            $this->assertSame(PayrollBoxRateResolutionException::AMBIGUOUS_EFFECTIVE_DATE, $exception->reason);
            $this->assertSame('2026-12-02', $exception->effectiveDate);
        }
    }

    public function test_rate_versions_cannot_be_deleted_after_active_selections_exist(): void
    {
        $rateVersionId = $this->createRateVersion('2026-12-01');
        DB::table('payroll_box_rate_effective_versions')->insert([
            'effective_date' => '2026-12-01',
            'active_version_id' => $rateVersionId,
        ]);

        $this->expectException(\RuntimeException::class);
        $this->expectExceptionMessage('Active box rate selections cannot be rolled back after they have been created.');

        $migration = require database_path('migrations/2026_12_03_061743_create_payroll_box_rate_effective_versions_and_supersessions_tables.php');
        $migration->down();
    }

    private function createRateVersion(string $effectiveDate): int
    {
        return (int) DB::table('payroll_box_rate_versions')->insertGetId([
            'version_id' => (string) Str::uuid(),
            'usd_to_php_rate' => '63.47850001',
            'class_a_big_hands_usd_price' => '2.123456',
            'class_a_small_hands_usd_price' => '1.234567',
            'class_a_cps_usd_price' => '0.123456',
            'class_b_big_hands_usd_price' => '1.500001',
            'class_b_small_hands_usd_price' => '1.250001',
            'class_b_cps_usd_price' => '0.999999',
            'special_usd_price' => '3.000001',
            'effective_date' => $effectiveDate,
            'created_by' => null,
            'created_by_name' => 'Isolated Migration Test',
            'change_reason' => null,
            'created_at' => now(),
        ]);
    }
}
