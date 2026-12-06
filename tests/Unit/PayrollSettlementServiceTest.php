<?php

namespace Tests\Unit;

use App\Services\PayrollSettlementService;
use OverflowException;
use PHPUnit\Framework\TestCase;

class PayrollSettlementServiceTest extends TestCase
{
    public function test_it_rounds_the_consolidated_gross_once_using_half_up(): void
    {
        $settlement = (new PayrollSettlementService)->settle(
            ['0.004', '0.001'],
            '0.00',
            '0.00',
            '0.00',
            '0.00',
        );

        $this->assertSame('0.00500000000000', $settlement['exact_gross_php']);
        $this->assertSame('0.00500000000000', $settlement['gross_rounding_adjustment_php']);
        $this->assertSame('0.01', $settlement['gross_php']);
        $this->assertSame('0.01', $settlement['net_php']);
        $this->assertSame(PayrollSettlementService::PROVISIONAL_RULE_ID, $settlement['calculation_rule_id']);
    }

    public function test_it_rejects_gross_values_that_exceed_payroll_storage_capacity(): void
    {
        $this->expectException(OverflowException::class);

        (new PayrollSettlementService)->settle(
            ['10000000000.00'],
            '0.00',
            '0.00',
            '0.00',
            '0.00',
        );
    }
}
