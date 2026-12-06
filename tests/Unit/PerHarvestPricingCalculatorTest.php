<?php

namespace Tests\Unit;

use App\Services\PerHarvestPricingCalculator;
use Brick\Math\BigDecimal;
use Brick\Math\RoundingMode;
use InvalidArgumentException;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

class PerHarvestPricingCalculatorTest extends TestCase
{
    public function test_it_calculates_each_production_category_independently(): void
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

        $result = (new PerHarvestPricingCalculator)->calculate('63.00', $prices, $quantities);

        $this->assertSame('126.00000000000000', $result['categories']['class_a_big_hands']['php_unit_rate_exact']);
        $this->assertSame('1260.00000000000000', $result['categories']['class_a_big_hands']['php_earnings_exact']);
        $this->assertSame('78.75000000000000', $result['categories']['class_a_small_hands']['php_unit_rate_exact']);
        $this->assertSame('157.50000000000000', $result['categories']['class_a_small_hands']['php_earnings_exact']);
        $this->assertSame('31.50000000000000', $result['categories']['class_a_cps']['php_unit_rate_exact']);
        $this->assertSame('94.50000000000000', $result['categories']['class_a_cps']['php_earnings_exact']);
        $this->assertSame('94.50000000000000', $result['categories']['class_b_big_hands']['php_unit_rate_exact']);
        $this->assertSame('378.00000000000000', $result['categories']['class_b_big_hands']['php_earnings_exact']);
        $this->assertSame('47.25000000000000', $result['categories']['class_b_small_hands']['php_unit_rate_exact']);
        $this->assertSame('236.25000000000000', $result['categories']['class_b_small_hands']['php_earnings_exact']);
        $this->assertSame('15.75000000000000', $result['categories']['class_b_cps']['php_unit_rate_exact']);
        $this->assertSame('94.50000000000000', $result['categories']['class_b_cps']['php_earnings_exact']);
        $this->assertSame('189.00000000000000', $result['categories']['special_product']['php_unit_rate_exact']);
        $this->assertSame('1323.00000000000000', $result['categories']['special_product']['php_earnings_exact']);
        $this->assertSame('3543.75000000000000', $result['source_gross_php_exact']);
        $this->assertFalse($result['is_final_payable']);
    }

    public function test_all_zero_quantities_produce_zero_exact_earnings(): void
    {
        $result = (new PerHarvestPricingCalculator)->calculate(
            '63.47850001',
            $this->defaultPrices(),
            $this->zeroQuantities(),
        );

        foreach ($result['categories'] as $category) {
            $this->assertSame(0, $category['quantity']);
            $this->assertSame('0.00000000000000', $category['php_earnings_exact']);
        }

        $this->assertSame('0.00000000000000', $result['source_gross_php_exact']);
    }

    public function test_different_harvest_sources_can_use_independent_exchange_rates(): void
    {
        $prices = $this->defaultPrices(['class_a_big_hands' => '2.00']);
        $quantities = $this->zeroQuantities(['class_a_big_hands' => 10]);
        $calculator = new PerHarvestPricingCalculator;

        $firstHarvest = $calculator->calculate('63.00', $prices, $quantities);
        $secondHarvest = $calculator->calculate('64.00', $prices, $quantities);
        $combinedExactGross = BigDecimal::of($firstHarvest['source_gross_php_exact'])
            ->plus($secondHarvest['source_gross_php_exact'])
            ->toScale(14, RoundingMode::Unnecessary)
            ->toString();

        $this->assertSame('1260.00000000000000', $firstHarvest['source_gross_php_exact']);
        $this->assertSame('1280.00000000000000', $secondHarvest['source_gross_php_exact']);
        $this->assertSame('2540.00000000000000', $combinedExactGross);
    }

    public function test_it_preserves_unrounded_unit_rate_precision_before_quantity_multiplication(): void
    {
        $result = (new PerHarvestPricingCalculator)->calculate(
            '2.34567891',
            $this->defaultPrices(['class_a_big_hands' => '1.23']),
            $this->zeroQuantities(['class_a_big_hands' => 100]),
        );

        $this->assertSame('2.88518505930000', $result['categories']['class_a_big_hands']['php_unit_rate_exact']);
        $this->assertSame('288.51850593000000', $result['categories']['class_a_big_hands']['php_earnings_exact']);
    }

    public function test_it_retains_the_full_fourteen_decimal_places_from_supported_inputs(): void
    {
        $result = (new PerHarvestPricingCalculator)->calculate(
            '0.00000001',
            $this->defaultPrices(['class_a_big_hands' => '0.000001']),
            $this->zeroQuantities(['class_a_big_hands' => 1]),
        );

        $this->assertSame('0.00000000000001', $result['categories']['class_a_big_hands']['php_unit_rate_exact']);
        $this->assertSame('0.00000000000001', $result['categories']['class_a_big_hands']['php_earnings_exact']);
    }

    public function test_the_calculation_does_not_use_php_float_arithmetic(): void
    {
        $result = (new PerHarvestPricingCalculator)->calculate(
            '3.0',
            $this->defaultPrices(['class_a_big_hands' => '0.1']),
            $this->zeroQuantities(['class_a_big_hands' => 1]),
        );

        $this->assertSame('0.30000000000000', $result['categories']['class_a_big_hands']['php_unit_rate_exact']);
        $this->assertSame('0.30000000000000', $result['source_gross_php_exact']);
    }

    public function test_values_at_snapshot_precision_limits_are_calculated_exactly(): void
    {
        $maxPrice = '999999999999.999999';
        $result = (new PerHarvestPricingCalculator)->calculate(
            '9999999999.99999999',
            $this->defaultPrices(array_fill_keys(array_keys($this->defaultPrices()), $maxPrice)),
            array_fill_keys(array_keys($this->zeroQuantities()), 4294967295),
        );

        foreach ($result['categories'] as $category) {
            $this->assertLessThanOrEqual(22, $this->wholeDigitCount($category['php_unit_rate_exact']));
            $this->assertLessThanOrEqual(32, $this->wholeDigitCount($category['php_earnings_exact']));
        }

        $this->assertLessThanOrEqual(33, $this->wholeDigitCount($result['source_gross_php_exact']));

        try {
            (new PerHarvestPricingCalculator)->calculate(
                '63.00',
                $this->defaultPrices(),
                $this->zeroQuantities(['class_a_big_hands' => '4294967296']),
            );
            $this->fail('A quantity beyond the snapshot unsigned-integer capacity must be rejected.');
        } catch (InvalidArgumentException $exception) {
            $this->assertStringContainsString('unsigned 32-bit', $exception->getMessage());
        }
    }

    #[DataProvider('invalidDecimalInputs')]
    public function test_invalid_decimal_values_are_rejected(string $field, mixed $value): void
    {
        $rate = '63.00';
        $prices = $this->defaultPrices();

        if ($field === 'usd_to_php_rate') {
            $rate = $value;
        } else {
            $prices['class_a_big_hands'] = $value;
        }

        $this->expectException(InvalidArgumentException::class);
        (new PerHarvestPricingCalculator)->calculate($rate, $prices, $this->zeroQuantities());
    }

    public static function invalidDecimalInputs(): array
    {
        return [
            'numeric exchange rates are rejected' => ['usd_to_php_rate', 63.0],
            'zero exchange rate is rejected' => ['usd_to_php_rate', '0.00000000'],
            'negative exchange rate is rejected' => ['usd_to_php_rate', '-63.00'],
            'exchange rate scale is bounded' => ['usd_to_php_rate', '1.123456789'],
            'exchange rate whole digits are bounded' => ['usd_to_php_rate', '12345678901'],
            'invalid exchange decimal syntax is rejected' => ['usd_to_php_rate', '1e3'],
            'numeric USD prices are rejected' => ['class_a_big_hands_usd_price', 2.0],
            'zero USD price is rejected' => ['class_a_big_hands_usd_price', '0'],
            'negative USD price is rejected' => ['class_a_big_hands_usd_price', '-1.00'],
            'USD price scale is bounded' => ['class_a_big_hands_usd_price', '1.1234567'],
            'USD price whole digits are bounded' => ['class_a_big_hands_usd_price', '1234567890123'],
            'invalid USD decimal syntax is rejected' => ['class_a_big_hands_usd_price', '1e3'],
        ];
    }

    public function test_invalid_and_negative_quantities_are_rejected(): void
    {
        foreach ([-1, '-1', 1.5, '1.5', true, '4294967296'] as $invalidQuantity) {
            try {
                (new PerHarvestPricingCalculator)->calculate(
                    '63.00',
                    $this->defaultPrices(),
                    $this->zeroQuantities(['class_a_big_hands' => $invalidQuantity]),
                );
                $this->fail('Expected the invalid production quantity to be rejected.');
            } catch (InvalidArgumentException $exception) {
                $this->assertStringContainsString('quantity', strtolower($exception->getMessage()));
            }
        }
    }

    public function test_it_requires_exactly_the_seven_darbco_categories(): void
    {
        $prices = $this->defaultPrices();
        unset($prices['special_product']);

        $this->expectException(InvalidArgumentException::class);
        (new PerHarvestPricingCalculator)->calculate('63.00', $prices, $this->zeroQuantities());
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

    /** @return array<string, int|string> */
    private function zeroQuantities(array $overrides = []): array
    {
        return array_replace(array_fill_keys(array_keys($this->defaultPrices()), 0), $overrides);
    }

    private function wholeDigitCount(string $decimal): int
    {
        $wholePart = explode('.', $decimal, 2)[0];
        $digits = strlen(ltrim($wholePart, '0'));

        return $digits === 0 ? 1 : $digits;
    }
}
