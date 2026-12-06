<?php

namespace App\Services;

use Brick\Math\BigDecimal;
use Brick\Math\RoundingMode;
use InvalidArgumentException;
use OverflowException;

final class PayrollSettlementService
{
    public const PROVISIONAL_RULE_ID = 'usd_per_harvest_half_up_v1_provisional';

    private const MAX_STORED_CENTS = 999999999999;

    private const SNAPSHOT_SCALE = 14;

    /**
     * Settle exact source earnings at the consolidated payroll boundary.
     *
     * @param  array<int, string>  $sourceGrossAmounts
     * @return array{
     *     calculation_rule_id: string,
     *     exact_gross_php: string,
     *     gross_rounding_adjustment_php: string,
     *     gross_php: string,
     *     credit_deduction_php: string,
     *     previous_balance_php: string,
     *     labor_cost_php: string,
     *     other_deductions_php: string,
     *     total_deductions_php: string,
     *     net_php: string
     * }
     */
    public function settle(
        array $sourceGrossAmounts,
        mixed $creditDeduction,
        mixed $previousBalance,
        mixed $laborCost,
        mixed $otherDeductions,
    ): array {
        if ($sourceGrossAmounts === []) {
            throw new InvalidArgumentException('At least one exact production source amount is required.');
        }

        $exactGross = BigDecimal::zero();
        foreach ($sourceGrossAmounts as $amount) {
            if (! is_string($amount) || preg_match('/\A\d{1,33}(?:\.\d{1,14})?\z/', $amount) !== 1) {
                throw new InvalidArgumentException('Production source earnings must be exact nonnegative decimal strings.');
            }

            $exactGross = $exactGross->plus(BigDecimal::of($amount));
        }

        $exactGross = $this->toSnapshotAmount($exactGross, 'Exact consolidated gross');
        $roundedGross = $exactGross->toScale(2, RoundingMode::HALF_UP);
        $roundingAdjustment = $roundedGross->minus($exactGross);

        $creditCents = $this->moneyToCents($creditDeduction, 'Material credit deduction');
        $previousBalanceCents = $this->moneyToCents($previousBalance, 'Previous balance');
        $laborCostCents = $this->moneyToCents($laborCost, 'Labor cost');
        $otherDeductionsCents = $this->moneyToCents($otherDeductions, 'Other deductions');
        $totalDeductionCents = $creditCents + $previousBalanceCents + $laborCostCents + $otherDeductionsCents;
        $grossCents = $this->storedMoneyToCents($roundedGross, 'Consolidated gross');
        $netCents = $grossCents - $totalDeductionCents;

        return [
            'calculation_rule_id' => self::PROVISIONAL_RULE_ID,
            'exact_gross_php' => $this->formatSnapshotAmount($exactGross),
            'gross_rounding_adjustment_php' => $this->formatSnapshotAmount($roundingAdjustment),
            'gross_php' => $this->centsToMoney($grossCents, 'Consolidated gross'),
            'credit_deduction_php' => $this->centsToMoney($creditCents, 'Material credit deduction'),
            'previous_balance_php' => $this->centsToMoney($previousBalanceCents, 'Previous balance'),
            'labor_cost_php' => $this->centsToMoney($laborCostCents, 'Labor cost'),
            'other_deductions_php' => $this->centsToMoney($otherDeductionsCents, 'Other deductions'),
            'total_deductions_php' => $this->centsToMoney($totalDeductionCents, 'Total deductions'),
            'net_php' => $this->centsToMoney($netCents, 'Net pay'),
        ];
    }

    /** @param array<int, mixed> $amounts */
    public function sumMoneyAmounts(array $amounts, string $label): string
    {
        $totalCents = 0;
        foreach ($amounts as $amount) {
            $totalCents += $this->moneyToCents($amount, $label);
        }

        return $this->centsToMoney($totalCents, $label);
    }

    private function moneyToCents(mixed $amount, string $label): int
    {
        if (! is_int($amount) && ! is_string($amount)) {
            throw new InvalidArgumentException("{$label} must be submitted as an exact decimal string.");
        }

        $value = (string) $amount;
        if (preg_match('/\A\d{1,10}(?:\.\d{1,2})?\z/', $value) !== 1) {
            throw new InvalidArgumentException("{$label} must be a nonnegative PHP amount with at most two decimal places.");
        }

        [$whole, $fraction] = array_pad(explode('.', $value, 2), 2, '');

        return ((int) $whole * 100) + (int) str_pad($fraction, 2, '0');
    }

    private function storedMoneyToCents(BigDecimal $amount, string $label): int
    {
        $formatted = $amount->toScale(2, RoundingMode::UNNECESSARY)->toString();
        [$whole, $fraction] = array_pad(explode('.', $formatted, 2), 2, '00');

        return $this->checkedCents(((int) $whole * 100) + (int) $fraction, $label);
    }

    private function toSnapshotAmount(BigDecimal $amount, string $label): BigDecimal
    {
        if (strlen(explode('.', $amount->toString(), 2)[0]) > 33) {
            throw new OverflowException("{$label} exceeds the exact payroll snapshot capacity.");
        }

        return $amount->toScale(self::SNAPSHOT_SCALE, RoundingMode::UNNECESSARY);
    }

    private function formatSnapshotAmount(BigDecimal $amount): string
    {
        return $amount->toScale(self::SNAPSHOT_SCALE, RoundingMode::UNNECESSARY)->toString();
    }

    private function centsToMoney(int $cents, string $label): string
    {
        $cents = $this->checkedCents($cents, $label);
        $negative = $cents < 0;
        $absolute = abs($cents);

        return ($negative ? '-' : '').intdiv($absolute, 100).'.'.str_pad((string) ($absolute % 100), 2, '0', STR_PAD_LEFT);
    }

    private function checkedCents(int $cents, string $label): int
    {
        if (abs($cents) > self::MAX_STORED_CENTS) {
            throw new OverflowException("{$label} exceeds the payroll DECIMAL(12,2) storage capacity.");
        }

        return $cents;
    }
}
