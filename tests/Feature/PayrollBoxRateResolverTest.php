<?php

namespace Tests\Feature;

use App\Exceptions\PayrollBoxRateResolutionException;
use App\Services\PayrollBoxRateResolver;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use InvalidArgumentException;
use Tests\TestCase;

class PayrollBoxRateResolverTest extends TestCase
{
    use RefreshDatabase;

    public function test_it_resolves_the_latest_rate_effective_on_or_before_the_production_date(): void
    {
        $versionA = $this->createRateVersion('2026-12-02', [
            'class_a_big_hands_usd_price' => '2.123456',
        ]);
        $versionB = $this->createRateVersion('2026-12-09', [
            'class_a_big_hands_usd_price' => '3.654321',
        ]);
        $resolver = new PayrollBoxRateResolver;

        $this->assertSame($versionA['version_id'], $resolver->resolve('2026-12-02')['version_id']);
        $this->assertSame($versionA['version_id'], $resolver->resolve('2026-12-05')['version_id']);
        $this->assertSame($versionB['version_id'], $resolver->resolve('2026-12-09')['version_id']);
        $this->assertSame($versionB['version_id'], $resolver->resolve('2026-12-12')['version_id']);
    }

    public function test_it_reports_a_missing_rate_for_empty_and_future_only_history(): void
    {
        $resolver = new PayrollBoxRateResolver;

        $this->assertResolutionFailure(
            fn () => $resolver->resolve('2026-12-08'),
            PayrollBoxRateResolutionException::MISSING_RATE,
            '2026-12-08',
        );

        $this->createRateVersion('2026-12-09');

        $exception = $this->assertResolutionFailure(
            fn () => $resolver->resolve('2026-12-08'),
            PayrollBoxRateResolutionException::MISSING_RATE,
            '2026-12-08',
        );

        $this->assertNull($exception->effectiveDate);
        $this->assertStringContainsString('2026-12-08', $exception->getMessage());
    }

    public function test_it_rejects_tied_versions_at_the_latest_applicable_effective_date(): void
    {
        $this->createRateVersion('2026-12-02');
        $this->createRateVersion('2026-12-09', ['usd_to_php_rate' => '63.00000000']);
        $this->createRateVersion('2026-12-09', ['usd_to_php_rate' => '64.00000000']);

        $exception = $this->assertResolutionFailure(
            fn () => (new PayrollBoxRateResolver)->resolve('2026-12-12'),
            PayrollBoxRateResolutionException::AMBIGUOUS_EFFECTIVE_DATE,
            '2026-12-12',
        );

        $this->assertSame('2026-12-09', $exception->effectiveDate);
        $this->assertStringContainsString('2026-12-09', $exception->getMessage());
    }

    public function test_it_returns_the_version_id_and_seven_independent_decimal_strings(): void
    {
        $version = $this->createRateVersion('2026-12-02');
        $resolved = (new PayrollBoxRateResolver)->resolve('2026-12-02');

        $expectedDecimals = [
            'usd_to_php_rate' => '63.47850001',
            'class_a_big_hands_usd_price' => '2.123456',
            'class_a_small_hands_usd_price' => '1.234567',
            'class_a_cps_usd_price' => '0.123456',
            'class_b_big_hands_usd_price' => '1.500001',
            'class_b_small_hands_usd_price' => '1.250001',
            'class_b_cps_usd_price' => '0.999999',
            'special_usd_price' => '3.000001',
        ];

        $this->assertSame($version['id'], $resolved['id']);
        $this->assertSame($version['version_id'], $resolved['version_id']);
        $this->assertSame('2026-12-02', $resolved['effective_date']);

        foreach ($expectedDecimals as $field => $expectedValue) {
            $this->assertIsString($resolved[$field]);
            $this->assertSame($expectedValue, $resolved[$field]);
        }
    }

    public function test_separate_harvest_dates_can_resolve_different_rate_versions(): void
    {
        $versionA = $this->createRateVersion('2026-12-02');
        $versionB = $this->createRateVersion('2026-12-09');
        $resolver = new PayrollBoxRateResolver;

        $harvestOnDecemberEighth = $resolver->resolve('2026-12-08');
        $harvestOnDecemberNinth = $resolver->resolve('2026-12-09');

        $this->assertSame($versionA['version_id'], $harvestOnDecemberEighth['version_id']);
        $this->assertSame($versionB['version_id'], $harvestOnDecemberNinth['version_id']);
    }

    public function test_it_rejects_non_iso_and_invalid_calendar_dates(): void
    {
        $resolver = new PayrollBoxRateResolver;

        foreach (['12/02/2026', '2026-02-30', '2026-12-02T00:00:00Z'] as $invalidDate) {
            try {
                $resolver->resolve($invalidDate);
                $this->fail("Expected {$invalidDate} to be rejected.");
            } catch (InvalidArgumentException $exception) {
                $this->assertSame('Production date must be a valid ISO YYYY-MM-DD date.', $exception->getMessage());
            }
        }
    }

    public function test_resolution_does_not_change_existing_payroll_amounts_or_records(): void
    {
        $payrollSlipId = DB::table('payroll_slips')->insertGetId([
            'slip_no' => 'BOX-RATE-RESOLVER-READ-ONLY',
            'beneficiary_name' => 'Resolver Test Beneficiary',
            'payroll_period' => 'December 1-15, 2026',
            'gross_income' => '100.25',
            'total_deductions' => '5.00',
            'net_income' => '95.25',
            'gross_amount' => '100.25',
            'net_amount' => '95.25',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $before = DB::table('payroll_slips')->where('id', $payrollSlipId)->first();
        $this->createRateVersion('2026-12-02');

        (new PayrollBoxRateResolver)->resolve('2026-12-02');

        $this->assertEquals($before, DB::table('payroll_slips')->where('id', $payrollSlipId)->first());
    }

    /**
     * @param  callable(): mixed  $resolve
     */
    private function assertResolutionFailure(
        callable $resolve,
        string $reason,
        string $productionDate,
    ): PayrollBoxRateResolutionException {
        try {
            $resolve();
        } catch (PayrollBoxRateResolutionException $exception) {
            $this->assertSame($reason, $exception->reason);
            $this->assertSame($productionDate, $exception->productionDate);

            return $exception;
        }

        $this->fail('Expected rate resolution to fail.');
    }

    /** @return array{id: int, version_id: string} */
    private function createRateVersion(string $effectiveDate, array $overrides = []): array
    {
        $values = array_merge([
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
            'created_by_name' => 'Rate Resolver Test',
            'change_reason' => null,
            'created_at' => now(),
        ], $overrides);

        $id = (int) DB::table('payroll_box_rate_versions')->insertGetId($values);

        $activeSelection = DB::table('payroll_box_rate_effective_versions')
            ->where('effective_date', $effectiveDate)
            ->first();

        if ($activeSelection === null) {
            DB::table('payroll_box_rate_effective_versions')->insert([
                'effective_date' => $effectiveDate,
                'active_version_id' => $id,
            ]);
        } else {
            DB::table('payroll_box_rate_effective_versions')
                ->where('effective_date', $effectiveDate)
                ->update(['active_version_id' => null]);
        }

        return [
            'id' => $id,
            'version_id' => $values['version_id'],
        ];
    }
}
