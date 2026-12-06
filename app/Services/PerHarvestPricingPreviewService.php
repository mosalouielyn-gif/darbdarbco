<?php

namespace App\Services;

final class PerHarvestPricingPreviewService
{
    public function __construct(
        private readonly PayrollBoxRateResolver $rateResolver,
        private readonly PerHarvestPricingCalculator $calculator,
    ) {}

    /**
     * Build a read-only, exact pricing preview for one production source.
     *
     * @param  array{
     *     class_a_big_hands: int|string,
     *     class_a_small_hands: int|string,
     *     class_a_cps: int|string,
     *     class_b_big_hands: int|string,
     *     class_b_small_hands: int|string,
     *     class_b_cps: int|string,
     *     special_product: int|string
     * }  $quantities
     * @return array{
     *     production_date: string,
     *     applied_rate_version_id: string,
     *     rate_version_record_id: int,
     *     rate_effective_date: string,
     *     usd_to_php_rate: string,
     *     categories: array<string, array{
     *         usd_price: string,
     *         quantity: int,
     *         php_unit_rate_exact: string,
     *         php_earnings_exact: string
     *     }>,
     *     source_gross_php_exact: string,
     *     is_final_payable: false
     * }
     */
    public function preview(string $productionDate, array $quantities): array
    {
        $rateVersion = $this->rateResolver->resolve($productionDate);
        $usdPrices = [
            'class_a_big_hands' => $rateVersion['class_a_big_hands_usd_price'],
            'class_a_small_hands' => $rateVersion['class_a_small_hands_usd_price'],
            'class_a_cps' => $rateVersion['class_a_cps_usd_price'],
            'class_b_big_hands' => $rateVersion['class_b_big_hands_usd_price'],
            'class_b_small_hands' => $rateVersion['class_b_small_hands_usd_price'],
            'class_b_cps' => $rateVersion['class_b_cps_usd_price'],
            'special_product' => $rateVersion['special_usd_price'],
        ];

        $calculation = $this->calculator->calculate(
            $rateVersion['usd_to_php_rate'],
            $usdPrices,
            $quantities,
        );

        return [
            'production_date' => $productionDate,
            'applied_rate_version_id' => $rateVersion['version_id'],
            'rate_version_record_id' => $rateVersion['id'],
            'rate_effective_date' => $rateVersion['effective_date'],
            'usd_to_php_rate' => $calculation['usd_to_php_rate'],
            'categories' => $calculation['categories'],
            'source_gross_php_exact' => $calculation['source_gross_php_exact'],
            'is_final_payable' => false,
        ];
    }
}
