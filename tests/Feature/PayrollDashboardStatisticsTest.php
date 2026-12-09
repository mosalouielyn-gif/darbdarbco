<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class PayrollDashboardStatisticsTest extends TestCase
{
    use RefreshDatabase;

    public function test_statistics_are_zero_when_no_payroll_slips_exist(): void
    {
        $this->actingAs(User::factory()->create(['role' => 'payroll_personnel', 'active' => true]), 'web');

        $this->getJson('/api/payroll-slips/statistics')
            ->assertOk()
            ->assertJsonPath('pending', 0)
            ->assertJsonPath('for_validation', 0)
            ->assertJsonPath('approved', 0);
    }

    public function test_statistics_count_only_records_in_the_matching_workflow_state(): void
    {
        $this->actingAs(User::factory()->create(['role' => 'payroll_personnel', 'active' => true]), 'web');

        DB::table('payroll_slips')->insert([
            [
                'slip_no' => 'BP-DRAFT',
                'beneficiary_name' => 'Draft Beneficiary',
                'payroll_period' => 'June 1-15, 2026',
                'validation_status' => 'Draft',
                'approval_status' => 'Pending Approval',
            ],
            [
                'slip_no' => 'BP-SUBMITTED',
                'beneficiary_name' => 'Submitted Beneficiary',
                'payroll_period' => 'June 1-15, 2026',
                'validation_status' => 'Submitted for Validation',
                'approval_status' => 'Pending Approval',
            ],
            [
                'slip_no' => 'BP-UNDER-REVIEW',
                'beneficiary_name' => 'Under Review Beneficiary',
                'payroll_period' => 'June 1-15, 2026',
                'validation_status' => 'Validated',
                'approval_status' => 'Pending Manager Approval',
            ],
            [
                'slip_no' => 'BP-RETURNED',
                'beneficiary_name' => 'Returned Beneficiary',
                'payroll_period' => 'June 1-15, 2026',
                'validation_status' => 'Returned for Correction',
                'approval_status' => 'Pending Approval',
            ],
            [
                'slip_no' => 'BP-APPROVED',
                'beneficiary_name' => 'Approved Beneficiary',
                'payroll_period' => 'June 1-15, 2026',
                'validation_status' => 'Validated',
                'approval_status' => 'Approved',
            ],
        ]);

        $this->getJson('/api/payroll-slips/statistics')
            ->assertOk()
            ->assertJsonPath('pending', 1)
            ->assertJsonPath('for_validation', 1)
            ->assertJsonPath('approved', 1);

    }

    public function test_dashboard_returns_selected_period_counts_totals_action_items_and_five_recent_slips(): void
    {
        $this->actingAs(User::factory()->create(['role' => 'payroll_personnel', 'active' => true]), 'web');

        DB::table('payroll_slips')->insert([
            $this->dashboardSlip('BP-OLD-APPROVED', 'June 1-15, 2026', 'Validated', 'Approved', 30000, 3000, 27000, '2026-06-01 09:00:00'),
            $this->dashboardSlip('BP-APPROVED', 'June 1-15, 2026', 'Validated', 'Approved', 25000, 0, 25000, '2026-06-25 09:00:00'),
            $this->dashboardSlip('BP-DRAFT', 'June 1-15, 2026', 'Draft', 'Pending Approval', 0, 0, 0, '2026-06-10 09:00:00'),
            $this->dashboardSlip('BP-RECENT-DRAFT', 'June 1-15, 2026', 'Draft', 'Pending Approval', 0, 0, 0, '2026-06-21 09:00:00'),
            $this->dashboardSlip('BP-SUBMITTED', 'June 1-15, 2026', 'Submitted for Validation', 'Pending Approval', 0, 0, 0, '2026-06-22 09:00:00'),
            $this->dashboardSlip('BP-RETURNED', 'June 1-15, 2026', 'Returned for Correction', 'Pending Approval', 0, 0, 0, '2026-06-23 09:00:00', [
                'returned_at' => '2026-06-23 09:00:00',
                'return_remarks' => 'Correct the production record quantity.',
            ]),
            $this->dashboardSlip('BP-MANAGER-REVIEW', 'June 1-15, 2026', 'Validated', 'Pending Manager Approval', 0, 0, 0, '2026-06-24 09:00:00'),
            $this->dashboardSlip('BP-OTHER-PERIOD', 'June 16-30, 2026', 'Validated', 'Approved', 999999, 0, 999999, '2026-06-26 09:00:00'),
        ]);
        $returnedSlipId = (int) DB::table('payroll_slips')->where('slip_no', 'BP-RETURNED')->value('id');

        $this->getJson('/api/payroll-slips/dashboard?payroll_period=June%201-15%2C%202026')
            ->assertOk()
            ->assertJsonPath('counts.draft', 2)
            ->assertJsonPath('counts.for_validation', 1)
            ->assertJsonPath('counts.approved', 2)
            ->assertJsonPath('financial_summary.gross_income', '55000.00')
            ->assertJsonPath('financial_summary.total_deductions', '3000.00')
            ->assertJsonPath('financial_summary.net_payroll', '52000.00')
            ->assertJsonCount(1, 'action_required')
            ->assertJsonPath('action_required.0.id', $returnedSlipId)
            ->assertJsonPath('action_required.0.slip_no', 'BP-RETURNED')
            ->assertJsonPath('action_required.0.return_remarks', 'Correct the production record quantity.')
            ->assertJsonCount(5, 'recent_payrolls')
            ->assertJsonPath('recent_payrolls.0.slip_no', 'BP-APPROVED')
            ->assertJsonPath('recent_payrolls.4.slip_no', 'BP-RECENT-DRAFT');
    }

    public function test_dashboard_returns_zero_totals_and_empty_lists_for_a_period_without_payrolls(): void
    {
        $this->actingAs(User::factory()->create(['role' => 'payroll_personnel', 'active' => true]), 'web');

        $this->getJson('/api/payroll-slips/dashboard?payroll_period=July%201-15%2C%202026')
            ->assertOk()
            ->assertJsonPath('counts.draft', 0)
            ->assertJsonPath('counts.for_validation', 0)
            ->assertJsonPath('counts.approved', 0)
            ->assertJsonPath('financial_summary.gross_income', '0.00')
            ->assertJsonPath('financial_summary.total_deductions', '0.00')
            ->assertJsonPath('financial_summary.net_payroll', '0.00')
            ->assertJsonCount(0, 'action_required')
            ->assertJsonCount(0, 'recent_payrolls');
    }

    public function test_dashboard_requires_a_payroll_period(): void
    {
        $this->actingAs(User::factory()->create(['role' => 'payroll_personnel', 'active' => true]), 'web');

        $this->getJson('/api/payroll-slips/dashboard')
            ->assertUnprocessable()
            ->assertJsonValidationErrors('payroll_period');
    }

    public function test_dashboard_forbids_accounts_without_payroll_personnel_role(): void
    {
        $this->actingAs(User::factory()->create(['role' => 'inventory_bookkeeper', 'active' => true]), 'web');

        $this->getJson('/api/payroll-slips/dashboard?payroll_period=June%201-15%2C%202026')
            ->assertForbidden();
    }

    private function dashboardSlip(
        string $slipNumber,
        string $period,
        string $validationStatus,
        string $approvalStatus,
        int $grossAmount,
        int $deductions,
        int $netAmount,
        string $updatedAt,
        array $additionalValues = [],
    ): array {
        return array_merge([
            'slip_no' => $slipNumber,
            'beneficiary_name' => $slipNumber.' Beneficiary',
            'payroll_period' => $period,
            'gross_income' => $grossAmount,
            'gross_amount' => $grossAmount,
            'total_deductions' => $deductions,
            'net_income' => $netAmount,
            'net_amount' => $netAmount,
            'validation_status' => $validationStatus,
            'approval_status' => $approvalStatus,
            'return_remarks' => null,
            'return_reason' => null,
            'returned_at' => null,
            'created_at' => $updatedAt,
            'updated_at' => $updatedAt,
        ], $additionalValues);
    }
}
