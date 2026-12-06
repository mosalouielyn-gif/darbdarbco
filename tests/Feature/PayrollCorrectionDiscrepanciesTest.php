<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class PayrollCorrectionDiscrepanciesTest extends TestCase
{
    use RefreshDatabase;

    public function test_payroll_personnel_reopening_a_returned_slip_receives_saved_reviewer_discrepancies(): void
    {
        [$payrollPersonnel, $financeOfficer, $payrollSlipId] = $this->createPayrollSlipFixture('Submitted for Validation');

        $this->actingAs($financeOfficer, 'web')
            ->putJson("/api/payroll-slips/{$payrollSlipId}/return", [
                'overall_result' => 'Not Matched',
                'discrepancies' => [
                    ['key' => 'payroll_information', 'reason' => 'Confirm the saved payroll information.'],
                    ['key' => 'labor', 'reason' => 'Review the labor cost.'],
                    ['key' => 'other', 'reason' => 'Review the other deductions.'],
                ],
            ])
            ->assertOk()
            ->assertJsonPath('validation_status', 'Returned for Correction');

        $this->actingAs($payrollPersonnel, 'web')
            ->getJson("/api/payroll-slips/{$payrollSlipId}")
            ->assertOk()
            ->assertJsonPath('correction_discrepancies', [
                ['key' => 'payroll_information', 'reason' => 'Confirm the saved payroll information.'],
                ['key' => 'labor', 'reason' => 'Review the labor cost.'],
                ['key' => 'other', 'reason' => 'Review the other deductions.'],
            ]);

        $this->assertDatabaseHas('payroll_slips', [
            'id' => $payrollSlipId,
            'validation_status' => 'Returned for Correction',
        ]);
        $this->assertSame(3, DB::table('payroll_finance_assessments')->count());
        $this->assertSame(1, DB::table('payroll_finance_assessment_batches')->where('assessed_by', $financeOfficer->id)->count());
    }

    public function test_payroll_personnel_does_not_receive_stale_discrepancies_after_a_later_matched_batch(): void
    {
        [$payrollPersonnel, $financeOfficer, $payrollSlipId, $returnedBatchId] = $this->createReturnedPayrollWithDiscrepancies([
            'production' => 'Review the source record.',
        ]);

        DB::table('payroll_finance_assessment_batches')->insert([
            'payroll_slip_id' => $payrollSlipId,
            'assessed_by' => $financeOfficer->id,
            'decision' => 'validated',
            'overall_result' => 'Matched',
            'created_at' => now()->addSecond(),
            'updated_at' => now()->addSecond(),
        ]);
        DB::table('payroll_slips')->where('id', $payrollSlipId)->update([
            'validation_status' => 'Returned for Correction',
        ]);

        $this->actingAs($payrollPersonnel, 'web')
            ->getJson("/api/payroll-slips/{$payrollSlipId}")
            ->assertOk()
            ->assertJsonPath('correction_discrepancies', []);

        $this->assertDatabaseHas('payroll_finance_assessments', [
            'assessment_batch_id' => $returnedBatchId,
            'assessment_key' => 'production',
            'reason' => 'Review the source record.',
        ]);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $payrollSlipId,
            'validation_status' => 'Returned for Correction',
        ]);
    }

    public function test_other_roles_cannot_read_payroll_personnel_correction_details(): void
    {
        [, , $payrollSlipId] = $this->createReturnedPayrollWithDiscrepancies([
            'production' => 'Review the source record.',
        ]);

        $this->actingAs(User::factory()->create(['role' => 'finance_officer', 'active' => true]), 'web')
            ->getJson("/api/payroll-slips/{$payrollSlipId}")
            ->assertForbidden();
    }

    /** @param array<string, string> $discrepancies
     * @return array{0: User, 1: User, 2: int, 3: int}
     */
    private function createReturnedPayrollWithDiscrepancies(array $discrepancies): array
    {
        [$payrollPersonnel, $financeOfficer, $payrollSlipId] = $this->createPayrollSlipFixture('Returned for Correction');
        $batchId = (int) DB::table('payroll_finance_assessment_batches')->insertGetId([
            'payroll_slip_id' => $payrollSlipId,
            'assessed_by' => $financeOfficer->id,
            'decision' => 'returned',
            'overall_result' => 'Not Matched',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $timestamp = now();

        DB::table('payroll_finance_assessments')->insert(collect($discrepancies)
            ->map(static fn (string $reason, string $key): array => [
                'assessment_batch_id' => $batchId,
                'assessment_key' => $key,
                'result' => 'Not Matched',
                'reason' => $reason,
                'created_at' => $timestamp,
                'updated_at' => $timestamp,
            ])
            ->values()
            ->all());

        return [$payrollPersonnel, $financeOfficer, $payrollSlipId, $batchId];
    }

    /** @return array{0: User, 1: User, 2: int} */
    private function createPayrollSlipFixture(string $validationStatus): array
    {
        $payrollPersonnel = User::factory()->create(['role' => 'payroll_personnel', 'active' => true]);
        $financeOfficer = User::factory()->create(['role' => 'finance_officer', 'active' => true]);
        $beneficiaryCode = 'BEN-CORRECTION-'.Str::upper(Str::random(8));
        $beneficiaryAttributes = [
            Schema::hasColumn('beneficiaries', 'beneficiary_code') ? 'beneficiary_code' : 'code' => $beneficiaryCode,
            Schema::hasColumn('beneficiaries', 'name') ? 'name' : 'full_name' => 'Correction Test Beneficiary',
            'created_at' => now(),
        ];
        $beneficiaryId = DB::table('beneficiaries')->insertGetId($beneficiaryAttributes);
        $payrollSlipAttributes = [
            'slip_no' => 'BP-CORRECTION-'.Str::upper(Str::random(8)),
            'beneficiary_id' => $beneficiaryId,
            'beneficiary_name' => 'Correction Test Beneficiary',
            'payroll_period' => 'December 1-15, 2026',
            'validation_status' => $validationStatus,
            'approval_status' => 'Pending Manager Approval',
            'created_at' => now(),
            'updated_at' => now(),
        ];

        if (Schema::hasColumn('payroll_slips', 'prepared_by')) {
            $payrollSlipAttributes['prepared_by'] = $payrollPersonnel->id;
        }

        if (Schema::hasColumn('payroll_slips', 'return_category')) {
            $payrollSlipAttributes['return_category'] = 'Finance assessment discrepancies';
        }

        if (Schema::hasColumn('payroll_slips', 'return_reason')) {
            $payrollSlipAttributes['return_reason'] = 'Finance identified areas that need correction.';
        }

        $payrollSlipId = (int) DB::table('payroll_slips')->insertGetId($payrollSlipAttributes);

        return [$payrollPersonnel, $financeOfficer, $payrollSlipId];
    }
}
