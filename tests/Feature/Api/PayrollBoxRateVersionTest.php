<?php

namespace Tests\Feature\Api;

use App\Models\User;
use App\Services\PayrollBoxRateResolver;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PayrollBoxRateVersionTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelTo(Carbon::parse('2026-12-03 12:00:00', 'Asia/Manila'));
    }

    public function test_manager_admin_can_create_and_read_rate_version_without_changing_payroll_slips(): void
    {
        $manager = $this->createRoleUser('manager_admin');
        $payrollSlipId = DB::table('payroll_slips')->insertGetId([
            'slip_no' => 'BP-RATE-SNAPSHOT-KEEP',
            'beneficiary_name' => 'Rate Snapshot Beneficiary',
            'payroll_period' => 'November 16-30, 2026',
            'gross_income' => '100.25',
            'total_deductions' => '5.00',
            'net_income' => '95.25',
            'gross_amount' => '100.25',
            'net_amount' => '95.25',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $this->actingAs($manager, 'web');

        $response = $this->postJson('/api/payroll-box-rate-versions', $this->validPayload())
            ->assertCreated()
            ->assertJsonPath('data.usd_to_php_rate', '63.47850001')
            ->assertJsonPath('data.class_a_big_hands_usd_price', '2.123456')
            ->assertJsonPath('data.class_a_small_hands_usd_price', '1.234567')
            ->assertJsonPath('data.class_a_cps_usd_price', '0.123456')
            ->assertJsonPath('data.class_b_big_hands_usd_price', '1.500001')
            ->assertJsonPath('data.class_b_small_hands_usd_price', '1.250001')
            ->assertJsonPath('data.class_b_cps_usd_price', '0.999999')
            ->assertJsonPath('data.special_usd_price', '3.000001')
            ->assertJsonPath('data.effective_date', '2026-12-03')
            ->assertJsonPath('data.correction_state', 'active')
            ->assertJsonPath('meta.correction_workflow_ready', true)
            ->assertJsonPath('data.created_by', $manager->id)
            ->assertJsonPath('data.created_by_name', $manager->name);

        $versionId = $response->json('data.version_id');
        $this->assertIsString($versionId);
        $this->assertDatabaseHas('payroll_box_rate_versions', [
            'version_id' => $versionId,
            'usd_to_php_rate' => '63.47850001',
            'class_a_big_hands_usd_price' => '2.123456',
            'class_a_small_hands_usd_price' => '1.234567',
            'class_a_cps_usd_price' => '0.123456',
            'class_b_big_hands_usd_price' => '1.500001',
            'class_b_small_hands_usd_price' => '1.250001',
            'class_b_cps_usd_price' => '0.999999',
            'special_usd_price' => '3.000001',
            'effective_date' => '2026-12-03',
            'created_by' => $manager->id,
            'created_by_name' => $manager->name,
            'change_reason' => 'Approved rate update.',
        ]);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $payrollSlipId,
            'gross_income' => '100.25',
            'total_deductions' => '5.00',
            'net_income' => '95.25',
        ]);

        $this->getJson('/api/payroll-box-rate-versions')
            ->assertOk()
            ->assertJsonPath('data.0.version_id', $versionId)
            ->assertJsonPath('data.0.correction_state', 'active')
            ->assertJsonPath('meta.correction_workflow_ready', true);
        $this->getJson("/api/payroll-box-rate-versions/{$versionId}")
            ->assertOk()
            ->assertJsonPath('data.version_id', $versionId)
            ->assertJsonPath('data.usd_to_php_rate', '63.47850001');
    }

    public function test_same_day_correction_appends_a_new_version_and_preserves_the_superseded_version(): void
    {
        $manager = $this->createRoleUser('manager_admin');
        $this->actingAs($manager, 'web');

        $first = $this->postJson('/api/payroll-box-rate-versions', $this->validPayload())
            ->assertCreated()
            ->json('data');
        $this->postJson('/api/payroll-box-rate-versions', $this->validPayload([
            'usd_to_php_rate' => '64.00000001',
            'class_a_big_hands_usd_price' => '2.654321',
            'change_reason' => 'Second version.',
        ]))->assertStatus(409)->assertJsonPath('message', 'A Box Rate Version already exists for 2026-12-03. Use Correct Rate in Box Rate History.');

        $second = $this->postJson("/api/payroll-box-rate-versions/{$first['version_id']}/correct", $this->validCorrectionPayload([
            'usd_to_php_rate' => '64.00000001',
            'class_a_big_hands_usd_price' => '2.654321',
            'change_reason' => 'Corrected the accidentally saved exchange rate.',
        ]))->assertCreated()->json('data');

        $this->assertNotSame($first['version_id'], $second['version_id']);
        $this->assertSame(2, DB::table('payroll_box_rate_versions')->count());
        $this->assertSame('active', $second['correction_state']);
        $this->assertSame('Approved rate update.', $this->versionReason($first['version_id']));
        $this->assertDatabaseHas('payroll_box_rate_versions', [
            'version_id' => $first['version_id'],
            'usd_to_php_rate' => '63.47850001',
            'class_a_big_hands_usd_price' => '2.123456',
        ]);
        $this->assertDatabaseHas('payroll_box_rate_versions', [
            'version_id' => $second['version_id'],
            'usd_to_php_rate' => '64.00000001',
            'class_a_big_hands_usd_price' => '2.654321',
        ]);

        $this->putJson("/api/payroll-box-rate-versions/{$first['version_id']}", $this->validPayload())
            ->assertMethodNotAllowed();
        $this->deleteJson("/api/payroll-box-rate-versions/{$first['version_id']}")
            ->assertMethodNotAllowed();
        $this->getJson("/api/payroll-box-rate-versions/{$first['version_id']}")
            ->assertOk()
            ->assertJsonPath('data.usd_to_php_rate', '63.47850001')
            ->assertJsonPath('data.class_a_big_hands_usd_price', '2.123456');
        $this->assertDatabaseHas('payroll_box_rate_version_supersessions', [
            'superseded_rate_version_id' => DB::table('payroll_box_rate_versions')->where('version_id', $first['version_id'])->value('id'),
            'replacement_rate_version_id' => DB::table('payroll_box_rate_versions')->where('version_id', $second['version_id'])->value('id'),
        ]);
        $this->getJson('/api/payroll-box-rate-versions')
            ->assertOk()
            ->assertJsonPath('data.0.correction_state', 'active')
            ->assertJsonPath('data.1.correction_state', 'superseded')
            ->assertJsonPath('data.1.superseded_by_version_ids.0', $second['version_id']);
    }

    public function test_ordinary_rate_creation_rejects_past_and_future_effective_dates(): void
    {
        $manager = $this->createRoleUser('manager_admin');
        $this->actingAs($manager, 'web');

        foreach (['2026-12-02', '2026-12-04'] as $effectiveDate) {
            $this->postJson('/api/payroll-box-rate-versions', $this->validPayload(['effective_date' => $effectiveDate]))
                ->assertUnprocessable()
                ->assertJsonValidationErrors(['effective_date'])
                ->assertJsonPath('errors.effective_date.0', "New Box Rate Versions must use today's date in Asia/Manila. Use Correct Rate to change an existing version.");
        }

        $this->assertDatabaseCount('payroll_box_rate_versions', 0);
    }

    public function test_correction_requires_a_reason_and_rejects_correction_of_a_superseded_version(): void
    {
        $manager = $this->createRoleUser('manager_admin');
        $this->actingAs($manager, 'web');
        $first = $this->postJson('/api/payroll-box-rate-versions', $this->validPayload())->assertCreated()->json('data');

        $this->postJson("/api/payroll-box-rate-versions/{$first['version_id']}/correct", $this->validCorrectionPayload(['change_reason' => '   ']))
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['change_reason']);

        $corrected = $this->postJson("/api/payroll-box-rate-versions/{$first['version_id']}/correct", $this->validCorrectionPayload())
            ->assertCreated()
            ->json('data');

        $this->postJson("/api/payroll-box-rate-versions/{$first['version_id']}/correct", $this->validCorrectionPayload())
            ->assertStatus(409);

        $this->assertSame(2, DB::table('payroll_box_rate_versions')->count());
        $this->assertSame('active', $corrected['correction_state']);
    }

    public function test_correction_can_resolve_legacy_duplicate_dates_without_arbitrary_selection(): void
    {
        $manager = $this->createRoleUser('manager_admin');
        $firstId = $this->insertExistingRateVersion('2026-12-02', '63.00000000');
        $secondId = $this->insertExistingRateVersion('2026-12-02', '64.00000000');
        DB::table('payroll_box_rate_effective_versions')->insert([
            'effective_date' => '2026-12-02',
            'active_version_id' => null,
        ]);
        $this->actingAs($manager, 'web');

        $history = $this->getJson('/api/payroll-box-rate-versions')->assertOk()->json('data');
        $this->assertSame(['unresolved', 'unresolved'], array_column($history, 'correction_state'));
        $this->assertSame([true, true], array_column($history, 'can_correct'));

        $corrected = $this->postJson('/api/payroll-box-rate-versions/'.$history[0]['version_id'].'/correct', $this->validCorrectionPayload([
            'usd_to_php_rate' => '65.00000000',
            'change_reason' => 'Resolve duplicate effective-date records after review.',
        ]))->assertCreated()->json('data');

        $this->assertDatabaseHas('payroll_box_rate_version_supersessions', [
            'superseded_rate_version_id' => $firstId,
            'replacement_rate_version_id' => DB::table('payroll_box_rate_versions')->where('version_id', $corrected['version_id'])->value('id'),
        ]);
        $this->assertDatabaseHas('payroll_box_rate_version_supersessions', [
            'superseded_rate_version_id' => $secondId,
            'replacement_rate_version_id' => DB::table('payroll_box_rate_versions')->where('version_id', $corrected['version_id'])->value('id'),
        ]);
        $this->assertSame(1, DB::table('payroll_box_rate_effective_versions')->where('effective_date', '2026-12-02')->count());
        $this->assertSame(
            $corrected['version_id'],
            app(PayrollBoxRateResolver::class)->resolve('2026-12-02')['version_id'],
        );
        $this->assertSame(0, DB::table('payroll_box_rate_version_supersessions')
            ->where('superseded_rate_version_id', DB::table('payroll_box_rate_versions')->where('version_id', $corrected['version_id'])->value('id'))
            ->count());
    }

    public function test_correction_preserves_existing_snapshot_and_original_rate_version(): void
    {
        $manager = $this->createRoleUser('manager_admin');
        $this->actingAs($manager, 'web');
        $original = $this->postJson('/api/payroll-box-rate-versions', $this->validPayload())->assertCreated()->json('data');
        $originalRateVersionId = (int) DB::table('payroll_box_rate_versions')->where('version_id', $original['version_id'])->value('id');
        $snapshotId = $this->createSnapshotForRateVersion($originalRateVersionId);
        $snapshotBefore = DB::table('payroll_source_pricing_snapshots')->where('id', $snapshotId)->first();
        $originalRateBefore = DB::table('payroll_box_rate_versions')->where('id', $originalRateVersionId)->first();

        $this->postJson('/api/payroll-box-rate-versions/'.$original['version_id'].'/correct', $this->validCorrectionPayload([
            'usd_to_php_rate' => '64.00000000',
            'change_reason' => 'Corrected exchange rate after verification.',
        ]))->assertCreated();

        $this->assertEquals($snapshotBefore, DB::table('payroll_source_pricing_snapshots')->where('id', $snapshotId)->first());
        $this->assertEquals($originalRateBefore, DB::table('payroll_box_rate_versions')->where('id', $originalRateVersionId)->first());
        $this->assertDatabaseHas('payroll_source_pricing_snapshots', [
            'id' => $snapshotId,
            'payroll_box_rate_version_id' => $originalRateVersionId,
            'usd_to_php_rate_snapshot' => '63.00000000',
        ]);
    }

    public function test_migration_rollback_refuses_to_drop_saved_rate_history(): void
    {
        $manager = $this->createRoleUser('manager_admin');
        $this->actingAs($manager, 'web')
            ->postJson('/api/payroll-box-rate-versions', $this->validPayload())
            ->assertCreated();
        $migration = require database_path('migrations/2026_12_02_201109_create_payroll_box_rate_versions_table.php');

        try {
            $migration->down();
            $this->fail('A populated rate-version table must not be dropped by rollback.');
        } catch (\RuntimeException $exception) {
            $this->assertSame('Box rate history cannot be rolled back after versions have been created.', $exception->getMessage());
        }

        $this->assertDatabaseCount('payroll_box_rate_versions', 1);
    }

    public function test_rate_version_endpoints_require_manager_admin_authorization(): void
    {
        $this->getJson('/api/payroll-box-rate-versions')->assertUnauthorized();
        $this->postJson('/api/payroll-box-rate-versions', $this->validPayload())->assertUnauthorized();

        $bookkeeper = $this->createRoleUser('inventory_bookkeeper');
        $this->actingAs($bookkeeper, 'web');

        $this->getJson('/api/payroll-box-rate-versions')->assertForbidden();
        $this->getJson('/api/payroll-box-rate-versions/00000000-0000-4000-8000-000000000000')->assertForbidden();
        $this->postJson('/api/payroll-box-rate-versions', $this->validPayload())->assertForbidden();
        $this->postJson('/api/payroll-box-rate-versions/00000000-0000-4000-8000-000000000000/correct', $this->validCorrectionPayload())->assertForbidden();
        $this->assertDatabaseCount('payroll_box_rate_versions', 0);
    }

    public function test_missing_prices_and_invalid_effective_date_return_validation_errors(): void
    {
        $manager = $this->createRoleUser('manager_admin');
        $this->actingAs($manager, 'web');
        $payload = $this->validPayload();
        unset($payload['special_usd_price']);
        unset($payload['usd_to_php_rate']);
        $payload['effective_date'] = '12/02/2026';

        $this->postJson('/api/payroll-box-rate-versions', $payload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['usd_to_php_rate', 'special_usd_price', 'effective_date'])
            ->assertJsonPath('errors.usd_to_php_rate.0', 'The USD-to-PHP exchange rate is required.')
            ->assertJsonPath('errors.special_usd_price.0', 'The Special USD price is required.')
            ->assertJsonPath('errors.effective_date.0', 'The effective date must use the YYYY-MM-DD format.');
        $this->assertDatabaseCount('payroll_box_rate_versions', 0);
    }

    #[DataProvider('invalidDecimalValues')]
    public function test_invalid_decimal_values_are_rejected_without_saving(string $field, mixed $value, string $expectedMessage): void
    {
        $manager = $this->createRoleUser('manager_admin');
        $this->actingAs($manager, 'web');
        $payload = $this->validPayload([$field => $value]);

        $this->postJson('/api/payroll-box-rate-versions', $payload)
            ->assertUnprocessable()
            ->assertJsonValidationErrorFor($field)
            ->assertJsonPath("errors.{$field}.0", $expectedMessage);
        $this->assertDatabaseCount('payroll_box_rate_versions', 0);
    }

    public static function invalidDecimalValues(): array
    {
        return [
            'zero exchange rate' => ['usd_to_php_rate', '0', 'The USD-to-PHP exchange rate must be greater than zero.'],
            'numeric JSON rate is not precision safe' => ['usd_to_php_rate', 63.4785, 'The USD-to-PHP exchange rate must be provided as a decimal string to preserve precision.'],
            'too many exchange rate decimal places' => ['usd_to_php_rate', '63.478500001', 'The USD-to-PHP exchange rate may have up to 8 decimal places.'],
            'too many exchange rate whole digits' => ['usd_to_php_rate', '12345678901', 'The USD-to-PHP exchange rate must be a positive decimal with up to 10 whole digits and 8 decimal places.'],
            'too many category price decimal places' => ['class_a_big_hands_usd_price', '1.1234567', 'The Class A Big Hands USD price may have up to 6 decimal places.'],
            'negative category price' => ['class_b_cps_usd_price', '-0.01', 'The Class B CPs USD price must be a positive decimal with up to 12 whole digits and 6 decimal places.'],
            'zero category price' => ['special_usd_price', '0.000000', 'The Special USD price must be greater than zero.'],
        ];
    }

    private function validPayload(array $overrides = []): array
    {
        return array_merge([
            'usd_to_php_rate' => '63.47850001',
            'class_a_big_hands_usd_price' => '2.123456',
            'class_a_small_hands_usd_price' => '1.234567',
            'class_a_cps_usd_price' => '0.123456',
            'class_b_big_hands_usd_price' => '1.500001',
            'class_b_small_hands_usd_price' => '1.250001',
            'class_b_cps_usd_price' => '0.999999',
            'special_usd_price' => '3.000001',
            'effective_date' => '2026-12-03',
            'change_reason' => 'Approved rate update.',
        ], $overrides);
    }

    private function validCorrectionPayload(array $overrides = []): array
    {
        $payload = $this->validPayload($overrides);
        unset($payload['effective_date']);

        return $payload;
    }

    private function insertExistingRateVersion(string $effectiveDate, string $exchangeRate): int
    {
        $payload = $this->validPayload([
            'usd_to_php_rate' => $exchangeRate,
            'effective_date' => $effectiveDate,
            'change_reason' => 'Pre-existing isolated fixture.',
        ]);
        $payload['version_id'] = (string) Str::uuid();
        $payload['created_by'] = null;
        $payload['created_by_name'] = 'Existing Rate Fixture';
        unset($payload['effective_date']);
        unset($payload['change_reason']);
        $payload['effective_date'] = $effectiveDate;
        $payload['created_by'] = null;
        $payload['created_by_name'] = 'Existing Rate Fixture';
        $payload['change_reason'] = 'Pre-existing isolated fixture.';
        $payload['created_at'] = now();

        return (int) DB::table('payroll_box_rate_versions')->insertGetId($payload);
    }

    private function createSnapshotForRateVersion(int $rateVersionId): int
    {
        $payrollSlipId = (int) DB::table('payroll_slips')->insertGetId([
            'slip_no' => 'BOX-RATE-CORRECTION-SNAPSHOT',
            'beneficiary_name' => 'Snapshot Preservation Fixture',
            'payroll_period' => 'December 1-15, 2026',
            'gross_income' => '126.00',
            'total_deductions' => '0.00',
            'net_income' => '126.00',
            'gross_amount' => '126.00',
            'net_amount' => '126.00',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $allocationId = (int) DB::table('payroll_slip_production_sources')->insertGetId([
            'payroll_slip_id' => $payrollSlipId,
            'source_table' => 'production_box_records',
            'source_record_id' => 987654,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $snapshot = [
            'payroll_slip_production_source_id' => $allocationId,
            'revision_number' => 1,
            'source_production_date' => '2026-12-03',
            'payroll_box_rate_version_id' => $rateVersionId,
            'usd_to_php_rate_snapshot' => '63.00000000',
            'source_gross_php' => '126.00000000000000',
            'calculation_rule_id' => 'exact-product-before-rounding-v1',
            'created_by' => null,
            'created_by_name' => 'Snapshot Preservation Fixture',
            'correction_reason' => null,
            'created_at' => now(),
        ];
        $categories = [
            'class_a_big_hands' => [1, '2.000000', '126.00000000000000', '126.00000000000000'],
            'class_a_small_hands' => [0, '1.234567', '77.77772100000000', '0.00000000000000'],
            'class_a_cps' => [0, '0.123456', '7.77772800000000', '0.00000000000000'],
            'class_b_big_hands' => [0, '1.500001', '94.50006300000000', '0.00000000000000'],
            'class_b_small_hands' => [0, '1.250001', '78.75006300000000', '0.00000000000000'],
            'class_b_cps' => [0, '0.999999', '62.99993700000000', '0.00000000000000'],
            'special' => [0, '3.000001', '189.00006300000000', '0.00000000000000'],
        ];

        foreach ($categories as $category => [$quantity, $usdPrice, $phpUnitRate, $earnings]) {
            $snapshot["{$category}_quantity"] = $quantity;
            $snapshot["{$category}_usd_price_snapshot"] = $usdPrice;
            $snapshot["{$category}_php_unit_rate_snapshot"] = $phpUnitRate;
            $snapshot["{$category}_php_earnings"] = $earnings;
        }

        return (int) DB::table('payroll_source_pricing_snapshots')->insertGetId($snapshot);
    }

    private function versionReason(string $versionId): ?string
    {
        return DB::table('payroll_box_rate_versions')->where('version_id', $versionId)->value('change_reason');
    }

    private function createRoleUser(string $role): User
    {
        return User::factory()->create([
            'role' => $role,
            'active' => true,
        ]);
    }
}
