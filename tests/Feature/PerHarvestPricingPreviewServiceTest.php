<?php

namespace Tests\Feature;

use App\Exceptions\PayrollBoxRateResolutionException;
use App\Services\PayrollBoxRateResolver;
use App\Services\PerHarvestPricingCalculator;
use App\Services\PerHarvestPricingPreviewService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class PerHarvestPricingPreviewServiceTest extends TestCase
{
    use RefreshDatabase;

    public function test_it_builds_complete_per_harvest_previews_with_the_applicable_rate_version(): void
    {
        $prices = [
            'class_a_big_hands' => '2.00',
            'class_a_small_hands' => '1.25',
            'class_a_cps' => '0.50',
            'class_b_big_hands' => '1.50',
            'class_b_small_hands' => '0.75',
            'class_b_cps' => '0.25',
            'special_product' => '3.00',
        ];
        $quantities = [
            'class_a_big_hands' => 10,
            'class_a_small_hands' => 2,
            'class_a_cps' => 3,
            'class_b_big_hands' => 4,
            'class_b_small_hands' => 5,
            'class_b_cps' => 6,
            'special_product' => 7,
        ];
        $versionA = $this->createRateVersion('2026-12-02', '63.00000001', $prices);
        $versionB = $this->createRateVersion('2026-12-09', '64.00000001', $prices);
        $service = $this->previewService();

        $harvestBeforeUpdate = $service->preview('2026-12-08', $quantities);
        $harvestOnUpdateDate = $service->preview('2026-12-09', $quantities);

        $this->assertSame('2026-12-08', $harvestBeforeUpdate['production_date']);
        $this->assertSame($versionA['version_id'], $harvestBeforeUpdate['applied_rate_version_id']);
        $this->assertSame('2026-12-02', $harvestBeforeUpdate['rate_effective_date']);
        $this->assertSame('63.00000001', $harvestBeforeUpdate['usd_to_php_rate']);
        $this->assertSame('126.00000002000000', $harvestBeforeUpdate['categories']['class_a_big_hands']['php_unit_rate_exact']);
        $this->assertSame('1260.00000020000000', $harvestBeforeUpdate['categories']['class_a_big_hands']['php_earnings_exact']);
        $this->assertSame('78.75000001250000', $harvestBeforeUpdate['categories']['class_a_small_hands']['php_unit_rate_exact']);
        $this->assertSame('157.50000002500000', $harvestBeforeUpdate['categories']['class_a_small_hands']['php_earnings_exact']);
        $this->assertSame('189.00000003000000', $harvestBeforeUpdate['categories']['special_product']['php_unit_rate_exact']);
        $this->assertSame('1323.00000021000000', $harvestBeforeUpdate['categories']['special_product']['php_earnings_exact']);
        $this->assertSame('3543.75000056250000', $harvestBeforeUpdate['source_gross_php_exact']);
        $this->assertCount(7, $harvestBeforeUpdate['categories']);
        $this->assertFalse($harvestBeforeUpdate['is_final_payable']);

        $this->assertSame($versionB['version_id'], $harvestOnUpdateDate['applied_rate_version_id']);
        $this->assertSame('2026-12-09', $harvestOnUpdateDate['rate_effective_date']);
        $this->assertSame('64.00000001', $harvestOnUpdateDate['usd_to_php_rate']);
        $this->assertSame('128.00000002000000', $harvestOnUpdateDate['categories']['class_a_big_hands']['php_unit_rate_exact']);
        $this->assertSame('1280.00000020000000', $harvestOnUpdateDate['categories']['class_a_big_hands']['php_earnings_exact']);
        $this->assertSame('3600.00000056250000', $harvestOnUpdateDate['source_gross_php_exact']);

        foreach ($harvestBeforeUpdate['categories'] as $category) {
            $this->assertIsString($category['usd_price']);
            $this->assertIsString($category['php_unit_rate_exact']);
            $this->assertIsString($category['php_earnings_exact']);
        }
    }

    public function test_it_preserves_full_exact_decimal_precision_without_rounding(): void
    {
        $prices = $this->defaultPrices(['class_a_big_hands' => '2.123456']);
        $version = $this->createRateVersion('2026-12-02', '63.47850001', $prices);

        $preview = $this->previewService()->preview('2026-12-05', [
            ...$this->zeroQuantities(),
            'class_a_big_hands' => 1,
        ]);

        $this->assertSame($version['version_id'], $preview['applied_rate_version_id']);
        $this->assertSame('63.47850001', $preview['usd_to_php_rate']);
        $this->assertSame('134.79380171723456', $preview['categories']['class_a_big_hands']['php_unit_rate_exact']);
        $this->assertSame('134.79380171723456', $preview['source_gross_php_exact']);
        $this->assertFalse($preview['is_final_payable']);
    }

    public function test_missing_rate_errors_are_preserved_and_include_the_production_date(): void
    {
        $this->createRateVersion('2026-12-09', '64.00', $this->defaultPrices());

        $exception = $this->assertPreviewResolutionFailure(
            '2026-12-08',
            PayrollBoxRateResolutionException::MISSING_RATE,
        );

        $this->assertNull($exception->effectiveDate);
        $this->assertStringContainsString('2026-12-08', $exception->getMessage());
    }

    public function test_ambiguous_latest_effective_dates_are_not_tie_broken(): void
    {
        $prices = $this->defaultPrices();
        $this->createRateVersion('2026-12-02', '63.00', $prices);
        $this->createRateVersion('2026-12-09', '64.00', $prices);
        $this->createRateVersion('2026-12-09', '65.00', $prices);

        $exception = $this->assertPreviewResolutionFailure(
            '2026-12-12',
            PayrollBoxRateResolutionException::AMBIGUOUS_EFFECTIVE_DATE,
        );

        $this->assertSame('2026-12-09', $exception->effectiveDate);
        $this->assertStringContainsString('2026-12-12', $exception->getMessage());
    }

    public function test_preview_does_not_create_or_modify_payroll_or_pricing_snapshot_records(): void
    {
        $payrollSlipId = DB::table('payroll_slips')->insertGetId([
            'slip_no' => 'PRICING-PREVIEW-READ-ONLY',
            'beneficiary_name' => 'Preview Test Beneficiary',
            'payroll_period' => 'December 1-15, 2026',
            'gross_income' => '100.25',
            'total_deductions' => '5.00',
            'net_income' => '95.25',
            'gross_amount' => '100.25',
            'net_amount' => '95.25',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $payrollSlipBefore = DB::table('payroll_slips')->where('id', $payrollSlipId)->first();
        $payrollCountBefore = DB::table('payroll_slips')->count();
        $snapshotCountBefore = DB::table('payroll_source_pricing_snapshots')->count();
        $this->createRateVersion('2026-12-02', '63.47850001', $this->defaultPrices());

        $this->previewService()->preview('2026-12-05', $this->zeroQuantities());

        $this->assertSame($payrollCountBefore, DB::table('payroll_slips')->count());
        $this->assertEquals($payrollSlipBefore, DB::table('payroll_slips')->where('id', $payrollSlipId)->first());
        $this->assertSame($snapshotCountBefore, DB::table('payroll_source_pricing_snapshots')->count());
    }

    private function assertPreviewResolutionFailure(
        string $productionDate,
        string $reason,
    ): PayrollBoxRateResolutionException {
        try {
            $this->previewService()->preview($productionDate, $this->zeroQuantities());
        } catch (PayrollBoxRateResolutionException $exception) {
            $this->assertSame($reason, $exception->reason);
            $this->assertSame($productionDate, $exception->productionDate);

            return $exception;
        }

        $this->fail('Expected the pricing preview to propagate the rate-resolution error.');
    }

    /** @return array<string, string> */
    private function defaultPrices(array $overrides = []): array
    {
        return array_replace([
            'class_a_big_hands' => '2.123456',
            'class_a_small_hands' => '1.234567',
            'class_a_cps' => '0.123456',
            'class_b_big_hands' => '1.500001',
            'class_b_small_hands' => '1.250001',
            'class_b_cps' => '0.999999',
            'special_product' => '3.000001',
        ], $overrides);
    }

    /** @return array<string, int> */
    private function zeroQuantities(array $overrides = []): array
    {
        return array_replace(array_fill_keys(array_keys($this->defaultPrices()), 0), $overrides);
    }

    private function createRateVersion(string $effectiveDate, string $exchangeRate, array $prices): array
    {
        $versionId = (string) Str::uuid();
        $id = DB::table('payroll_box_rate_versions')->insertGetId([
            'version_id' => $versionId,
            'usd_to_php_rate' => $exchangeRate,
            'class_a_big_hands_usd_price' => $prices['class_a_big_hands'],
            'class_a_small_hands_usd_price' => $prices['class_a_small_hands'],
            'class_a_cps_usd_price' => $prices['class_a_cps'],
            'class_b_big_hands_usd_price' => $prices['class_b_big_hands'],
            'class_b_small_hands_usd_price' => $prices['class_b_small_hands'],
            'class_b_cps_usd_price' => $prices['class_b_cps'],
            'special_usd_price' => $prices['special_product'],
            'effective_date' => $effectiveDate,
            'created_by' => null,
            'created_by_name' => 'Pricing Preview Test',
            'change_reason' => null,
            'created_at' => now(),
        ]);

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
            'id' => (int) $id,
            'version_id' => $versionId,
        ];
    }

    private function previewService(): PerHarvestPricingPreviewService
    {
        return new PerHarvestPricingPreviewService(
            new PayrollBoxRateResolver,
            new PerHarvestPricingCalculator,
        );
    }
}
