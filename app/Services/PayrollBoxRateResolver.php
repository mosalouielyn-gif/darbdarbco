<?php

namespace App\Services;

use App\Exceptions\PayrollBoxRateResolutionException;
use Illuminate\Database\Query\Expression;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use InvalidArgumentException;

final class PayrollBoxRateResolver
{
    private const DECIMAL_FIELDS = [
        'usd_to_php_rate',
        'class_a_big_hands_usd_price',
        'class_a_small_hands_usd_price',
        'class_a_cps_usd_price',
        'class_b_big_hands_usd_price',
        'class_b_small_hands_usd_price',
        'class_b_cps_usd_price',
        'special_usd_price',
    ];

    /**
     * @return array{
     *     id: int,
     *     version_id: string,
     *     effective_date: string,
     *     usd_to_php_rate: string,
     *     class_a_big_hands_usd_price: string,
     *     class_a_small_hands_usd_price: string,
     *     class_a_cps_usd_price: string,
     *     class_b_big_hands_usd_price: string,
     *     class_b_small_hands_usd_price: string,
     *     class_b_cps_usd_price: string,
     *     special_usd_price: string
     * }
     */
    public function resolve(string $productionDate): array
    {
        $this->assertValidDateOnly($productionDate);

        if (! Schema::hasTable('payroll_box_rate_effective_versions')) {
            throw PayrollBoxRateResolutionException::activeSelectionUnavailable($productionDate);
        }

        $decimalSelections = array_map(
            static fn (string $field): Expression => DB::raw("CAST({$field} AS TEXT) AS {$field}"),
            self::DECIMAL_FIELDS,
        );

        $effectiveDate = DB::table('payroll_box_rate_effective_versions')
            ->where('effective_date', '<=', $productionDate)
            ->max('effective_date');

        if ($effectiveDate === null) {
            throw PayrollBoxRateResolutionException::missingRate($productionDate);
        }

        $activeVersionId = DB::table('payroll_box_rate_effective_versions')
            ->where('effective_date', $effectiveDate)
            ->value('active_version_id');

        if ($activeVersionId === null) {
            throw PayrollBoxRateResolutionException::ambiguousEffectiveDate(
                $productionDate,
                (string) $effectiveDate,
            );
        }

        $version = DB::table('payroll_box_rate_versions')
            ->where('id', $activeVersionId)
            ->where('effective_date', $effectiveDate)
            ->first([
                'id',
                'version_id',
                'effective_date',
                ...$decimalSelections,
            ]);

        if ($version === null) {
            throw PayrollBoxRateResolutionException::ambiguousEffectiveDate(
                $productionDate,
                (string) $effectiveDate,
            );
        }

        return [
            'id' => (int) $version->id,
            'version_id' => $version->version_id,
            'effective_date' => (string) $version->effective_date,
            'usd_to_php_rate' => $version->usd_to_php_rate,
            'class_a_big_hands_usd_price' => $version->class_a_big_hands_usd_price,
            'class_a_small_hands_usd_price' => $version->class_a_small_hands_usd_price,
            'class_a_cps_usd_price' => $version->class_a_cps_usd_price,
            'class_b_big_hands_usd_price' => $version->class_b_big_hands_usd_price,
            'class_b_small_hands_usd_price' => $version->class_b_small_hands_usd_price,
            'class_b_cps_usd_price' => $version->class_b_cps_usd_price,
            'special_usd_price' => $version->special_usd_price,
        ];
    }

    private function assertValidDateOnly(string $productionDate): void
    {
        if (preg_match('/\A(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})\z/', $productionDate, $matches) !== 1
            || ! checkdate((int) $matches['month'], (int) $matches['day'], (int) $matches['year'])) {
            throw new InvalidArgumentException('Production date must be a valid ISO YYYY-MM-DD date.');
        }
    }
}
