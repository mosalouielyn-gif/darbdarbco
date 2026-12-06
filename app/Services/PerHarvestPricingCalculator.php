<?php

namespace App\Services;

use Brick\Math\BigDecimal;
use Brick\Math\RoundingMode;
use InvalidArgumentException;
use OverflowException;

final class PerHarvestPricingCalculator
{
    private const CATEGORIES = [
        'class_a_big_hands' => 'Class A Big Hands',
        'class_a_small_hands' => 'Class A Small Hands',
        'class_a_cps' => 'Class A CPs',
        'class_b_big_hands' => 'Class B Big Hands',
        'class_b_small_hands' => 'Class B Small Hands',
        'class_b_cps' => 'Class B CPs',
        'special_product' => 'Special Product',
    ];

    private const USD_PRICE_MAX_WHOLE_DIGITS = 12;

    private const USD_PRICE_MAX_SCALE = 6;

    private const EXCHANGE_RATE_MAX_WHOLE_DIGITS = 10;

    private const EXCHANGE_RATE_MAX_SCALE = 8;

    private const EXACT_RESULT_SCALE = 14;

    private const MAX_SOURCE_QUANTITY = '4294967295';

    private const UNIT_RATE_MAX_WHOLE_DIGITS = 22;

    private const CATEGORY_EARNINGS_MAX_WHOLE_DIGITS = 32;

    private const SOURCE_GROSS_MAX_WHOLE_DIGITS = 33;

    /**
     * Calculate exact, unrounded PHP amounts for one production source.
     *
     * @param  array{
     *     class_a_big_hands: string,
     *     class_a_small_hands: string,
     *     class_a_cps: string,
     *     class_b_big_hands: string,
     *     class_b_small_hands: string,
     *     class_b_cps: string,
     *     special_product: string
     * }  $usdPrices
     * @param  array{
     *     class_a_big_hands: int|string,
     *     class_a_small_hands: int|string,
     *     class_a_cps: int|string,
     *     class_b_big_hands: int|string,
     *     class_b_small_hands: int|string,
     *     class_b_cps: int|string,
     *     special_product: int|string
     * }  $quantities
     * @param  string  $usdToPhpRate  Exact decimal string; non-string values are rejected at runtime.
     * @return array{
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
     *
     * @throws InvalidArgumentException When an input is missing or outside the supported contract.
     * @throws OverflowException When an exact result exceeds the pricing snapshot capacity.
     */
    public function calculate(mixed $usdToPhpRate, array $usdPrices, array $quantities): array
    {
        $this->assertCategoryKeys($usdPrices, 'USD prices');
        $this->assertCategoryKeys($quantities, 'Production quantities');

        if (! is_string($usdToPhpRate)) {
            throw new InvalidArgumentException('USD-to-PHP exchange rate must be provided as a decimal string.');
        }

        $exchangeRate = $this->parsePositiveDecimal(
            $usdToPhpRate,
            self::EXCHANGE_RATE_MAX_WHOLE_DIGITS,
            self::EXCHANGE_RATE_MAX_SCALE,
            'USD-to-PHP exchange rate',
        );

        $categories = [];
        $sourceGross = BigDecimal::of('0');

        foreach (self::CATEGORIES as $category => $label) {
            $usdPrice = $usdPrices[$category];
            if (! is_string($usdPrice)) {
                throw new InvalidArgumentException("{$label} USD price must be provided as a decimal string.");
            }

            $price = $this->parsePositiveDecimal(
                $usdPrice,
                self::USD_PRICE_MAX_WHOLE_DIGITS,
                self::USD_PRICE_MAX_SCALE,
                "{$label} USD price",
            );
            $quantity = $this->parseQuantity($quantities[$category], $label);

            $unitRate = $price->multipliedBy($exchangeRate);
            $unitRateExact = $this->formatExactDecimal(
                $unitRate,
                self::UNIT_RATE_MAX_WHOLE_DIGITS,
                "{$label} PHP unit rate",
            );

            $earnings = BigDecimal::of($unitRateExact)->multipliedBy($quantity);
            $earningsExact = $this->formatExactDecimal(
                $earnings,
                self::CATEGORY_EARNINGS_MAX_WHOLE_DIGITS,
                "{$label} PHP earnings",
            );

            $sourceGross = $sourceGross->plus($earningsExact);
            $categories[$category] = [
                'usd_price' => $usdPrice,
                'quantity' => $quantity,
                'php_unit_rate_exact' => $unitRateExact,
                'php_earnings_exact' => $earningsExact,
            ];
        }

        return [
            'usd_to_php_rate' => $usdToPhpRate,
            'categories' => $categories,
            'source_gross_php_exact' => $this->formatExactDecimal(
                $sourceGross,
                self::SOURCE_GROSS_MAX_WHOLE_DIGITS,
                'Source gross PHP amount',
            ),
            'is_final_payable' => false,
        ];
    }

    private function assertCategoryKeys(array $values, string $label): void
    {
        $expected = array_keys(self::CATEGORIES);
        $provided = array_keys($values);
        $missing = array_diff($expected, $provided);
        $unexpected = array_diff($provided, $expected);

        if ($missing !== [] || $unexpected !== []) {
            throw new InvalidArgumentException("{$label} must include exactly the seven DARBCO production categories.");
        }
    }

    private function parsePositiveDecimal(
        string $value,
        int $maxWholeDigits,
        int $maxScale,
        string $label,
    ): BigDecimal {
        $pattern = '/\A\d{1,'.$maxWholeDigits.'}(?:\.\d{1,'.$maxScale.'})?\z/';

        if (preg_match($pattern, $value) !== 1) {
            throw new InvalidArgumentException(
                "{$label} must have up to {$maxWholeDigits} whole digits and {$maxScale} decimal places.",
            );
        }

        $decimal = BigDecimal::of($value);
        if (! $decimal->isGreaterThan('0')) {
            throw new InvalidArgumentException("{$label} must be greater than zero.");
        }

        return $decimal;
    }

    private function parseQuantity(mixed $quantity, string $category): int
    {
        if (is_int($quantity)) {
            if ($quantity < 0) {
                throw new InvalidArgumentException("{$category} quantity must be a nonnegative integer.");
            }

            $quantityString = (string) $quantity;
        } elseif (is_string($quantity) && preg_match('/\A\d+\z/', $quantity) === 1) {
            $quantityString = ltrim($quantity, '0');
            $quantityString = $quantityString === '' ? '0' : $quantityString;
        } else {
            throw new InvalidArgumentException("{$category} quantity must be a nonnegative integer.");
        }

        if (strlen($quantityString) > strlen(self::MAX_SOURCE_QUANTITY)
            || (strlen($quantityString) === strlen(self::MAX_SOURCE_QUANTITY)
                && strcmp($quantityString, self::MAX_SOURCE_QUANTITY) > 0)) {
            throw new InvalidArgumentException(
                "{$category} quantity exceeds the supported unsigned 32-bit production quantity.",
            );
        }

        return (int) $quantityString;
    }

    private function formatExactDecimal(BigDecimal $amount, int $maxWholeDigits, string $label): string
    {
        $formatted = $amount->toScale(self::EXACT_RESULT_SCALE, RoundingMode::Unnecessary)->toString();
        $wholePart = explode('.', $formatted, 2)[0];
        $wholeDigits = strlen(ltrim($wholePart, '0'));
        $wholeDigits = $wholeDigits === 0 ? 1 : $wholeDigits;

        if ($wholeDigits > $maxWholeDigits) {
            throw new OverflowException("{$label} exceeds the exact pricing snapshot capacity.");
        }

        return $formatted;
    }
}
