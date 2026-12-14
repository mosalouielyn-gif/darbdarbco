<?php

namespace Tests\Feature;

use App\Models\User;
use App\Notifications\PayrollAwaitingApproval;
use App\Services\PayrollDemoApprovalPolicy;
use App\Services\PayrollSettlementService;
use Brick\Math\BigDecimal;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class PayrollUsdPayrollIntegrationTest extends TestCase
{
    use RefreshDatabase;

    public function test_per_harvest_snapshots_are_preserved_while_all_eligible_sources_are_consolidated_through_correction_and_approval(): void
    {
        $payrollPersonnel = $this->createUser('payroll_personnel');
        $financeOfficer = $this->createUser('finance_officer');
        $manager = $this->createUser('manager_admin');
        $beneficiary = $this->createBeneficiary('BEN-USD-E2E-001');
        $rateA = $this->createRateVersion($manager, '2026-12-02', '63.00000000');
        $rateB = $this->createRateVersion($manager, '2026-12-09', '64.00000000');
        $firstSourceId = $this->createProductionRecord($beneficiary, '2026-12-02', 'PBR-USD-E2E-DEC02');
        $secondSourceId = $this->createProductionRecord($beneficiary, '2026-12-09', 'PBR-USD-E2E-DEC09');
        $creditId = $this->createCreditTransaction('BEN-USD-E2E-001', '5.00');
        $firstSources = $this->sourceReferences($firstSourceId, $secondSourceId);
        $payload = $this->managerPayrollPayload($beneficiary, $firstSources);

        $preview = $this->actingAs($payrollPersonnel, 'web')
            ->postJson('/api/payroll-pricing-preview', [
                'beneficiary_id' => $beneficiary['id'],
                'payroll_period' => 'December 1-15, 2026',
                'production_sources' => $firstSources,
            ])
            ->assertOk()
            ->assertJsonPath('pricing_mode', 'manager_usd')
            ->assertJsonPath('is_final_payable', false)
            ->assertJsonCount(1, 'credit_transactions')
            ->assertJsonPath('credit_transactions.0.id', $creditId);

        $this->assertDecimalEqual('5.00', $preview->json('credit_transactions.0.remaining_balance'));
        $this->assertDecimalEqual('63.00000000', $preview->json('sources.0.usd_to_php_rate'));
        $this->assertDecimalEqual('64.00000000', $preview->json('sources.1.usd_to_php_rate'));
        $this->assertSame($rateA['version_id'], $preview->json('sources.0.applied_rate_version_id'));
        $this->assertSame($rateB['version_id'], $preview->json('sources.1.applied_rate_version_id'));
        $this->assertSame('254.00000000000000', $preview->json('settlement.exact_gross_php'));
        $this->assertDatabaseCount('payroll_slips', 0);
        $this->assertDatabaseCount('payroll_source_pricing_snapshots', 0);

        $created = $this->postJson('/api/payroll-slips', $payload)
            ->assertCreated()
            ->assertJsonPath('validation_status', 'Draft')
            ->assertJsonPath('pricing_calculation_rule_id', PayrollSettlementService::PROVISIONAL_RULE_ID)
            ->json();
        $this->assertDecimalEqual('254.00', $created['gross_amount']);
        $this->assertDecimalEqual('249.00', $created['net_amount']);
        $slipId = (int) $created['id'];
        $allocationsBeforeAppend = DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $slipId)
            ->orderBy('source_record_id')
            ->get()
            ->all();
        $snapshotsBeforeAppend = DB::table('payroll_source_pricing_snapshots')
            ->whereIn('payroll_slip_production_source_id', collect($allocationsBeforeAppend)->pluck('id'))
            ->orderBy('payroll_slip_production_source_id')
            ->get()
            ->all();

        $this->assertCount(2, $allocationsBeforeAppend);
        $this->assertCount(2, $snapshotsBeforeAppend);
        $this->assertSame($rateA['id'], (int) $snapshotsBeforeAppend[0]->payroll_box_rate_version_id);
        $this->assertSame($rateB['id'], (int) $snapshotsBeforeAppend[1]->payroll_box_rate_version_id);
        $this->assertDecimalEqual('126.00000000000000', $snapshotsBeforeAppend[0]->source_gross_php);
        $this->assertDecimalEqual('128.00000000000000', $snapshotsBeforeAppend[1]->source_gross_php);

        $rateC = $this->createRateVersion($manager, '2026-12-10', '65.00000000');
        $thirdSourceId = $this->createProductionRecord($beneficiary, '2026-12-10', 'PBR-USD-E2E-DEC10');
        $allSources = $this->sourceReferences($firstSourceId, $secondSourceId, $thirdSourceId);
        $appendPayload = $this->managerPayrollPayload($beneficiary, $allSources, $slipId);

        $updated = $this->putJson("/api/payroll-slips/{$slipId}", $appendPayload)
            ->assertOk()
            ->json();
        $this->assertDecimalEqual('384.00', $updated['gross_amount']);
        $this->assertDecimalEqual('379.00', $updated['net_amount']);
        $this->assertSame(PayrollSettlementService::PROVISIONAL_RULE_ID, $updated['pricing_calculation_rule_id']);

        $allocationsAfterAppend = DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $slipId)
            ->orderBy('source_record_id')
            ->get()
            ->all();
        $snapshotsAfterAppend = DB::table('payroll_source_pricing_snapshots')
            ->whereIn('payroll_slip_production_source_id', collect($allocationsAfterAppend)->pluck('id'))
            ->orderBy('payroll_source_pricing_snapshots.payroll_slip_production_source_id')
            ->get()
            ->all();
        $this->assertCount(3, $allocationsAfterAppend);
        $this->assertCount(3, $snapshotsAfterAppend);
        $this->assertSame($allocationsBeforeAppend[0]->id, $allocationsAfterAppend[0]->id);
        $this->assertSame($allocationsBeforeAppend[1]->id, $allocationsAfterAppend[1]->id);
        $this->assertEquals($snapshotsBeforeAppend, array_slice($snapshotsAfterAppend, 0, 2));
        $this->assertSame($rateC['id'], (int) $snapshotsAfterAppend[2]->payroll_box_rate_version_id);
        $this->assertDecimalEqual('65.00000000', $snapshotsAfterAppend[2]->usd_to_php_rate_snapshot);
        $this->assertDecimalEqual('130.00000000000000', $snapshotsAfterAppend[2]->source_gross_php);

        $this->putJson("/api/payroll-slips/{$slipId}/submit", [
            'source_eligibility_fingerprint' => $appendPayload['source_eligibility_fingerprint'],
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Submitted for Validation');

        $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/return", [
            'overall_result' => 'Not Matched',
            'discrepancies' => [['key' => 'labor', 'reason' => 'Confirm the saved labor cost before resubmission.']],
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Returned for Correction');

        $fourthSourceId = $this->createProductionRecord($beneficiary, '2026-12-12', 'PBR-USD-E2E-DEC12');
        $allSources = $this->sourceReferences($firstSourceId, $secondSourceId, $thirdSourceId, $fourthSourceId);
        $correctionPayload = $this->managerPayrollPayload($beneficiary, $allSources, $slipId);
        $corrected = $this->actingAs($payrollPersonnel, 'web')
            ->putJson("/api/payroll-slips/{$slipId}", $correctionPayload)
            ->assertOk()
            ->assertJsonPath('validation_status', 'Returned for Correction')
            ->json();
        $this->assertDecimalEqual('514.00', $corrected['gross_amount']);
        $allocationsAfterCorrection = DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $slipId)
            ->orderBy('source_record_id')
            ->get();
        $snapshotsAfterCorrection = DB::table('payroll_source_pricing_snapshots')
            ->whereIn('payroll_slip_production_source_id', $allocationsAfterCorrection->pluck('id'))
            ->orderBy('payroll_slip_production_source_id')
            ->get();
        $this->assertCount(4, $allocationsAfterCorrection);
        $this->assertCount(4, $snapshotsAfterCorrection);
        $this->assertEquals($snapshotsAfterAppend, $snapshotsAfterCorrection->take(3)->all());
        $this->assertSame($rateC['id'], (int) $snapshotsAfterCorrection[3]->payroll_box_rate_version_id);
        $this->assertDatabaseCount('payroll_source_pricing_snapshots', 4);
        $this->assertCount(4, $allocationsAfterCorrection
            ->map(static fn (object $allocation): string => $allocation->source_table.':'.$allocation->source_record_id)
            ->unique());

        $this->putJson("/api/payroll-slips/{$slipId}/submit", [
            'source_eligibility_fingerprint' => $correctionPayload['source_eligibility_fingerprint'],
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Submitted for Validation');
        $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/validate", [
            'overall_result' => 'Matched',
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Validated')
            ->assertJsonPath('approval_status', 'Pending Manager Approval');

        $this->assertTrue(defined('PHPUNIT_COMPOSER_INSTALL'));
        $this->assertSame('sqlite', DB::connection()->getDriverName());
        $this->assertSame(':memory:', DB::connection()->getDatabaseName());
        $demoApprovalPolicy = app(PayrollDemoApprovalPolicy::class);
        $this->assertTrue($demoApprovalPolicy->isAuthorizedForCurrentConnection());
        $managerAppData = $this->actingAs($manager, 'web')->getJson('/api/app-data?role=manager_admin')->assertOk();
        $this->assertTrue($managerAppData->json('darbcoCapstoneDemoApprovalEnabled'));

        $approvalConnection = DB::connection();
        $isolatedDatabaseName = $approvalConnection->getDatabaseName();
        $approvalConnection->setDatabaseName('shared_demo.sqlite');
        try {
            $this->assertFalse($demoApprovalPolicy->isAuthorizedForCurrentConnection());
            $this->actingAs($manager, 'web')->putJson("/api/payroll-slips/{$slipId}/manager-approve", [])
                ->assertStatus(409)
                ->assertJsonPath('message', 'This USD payroll uses a provisional rounding rule. Manager approval is blocked until DARBCO approves the settlement policy.');
        } finally {
            $approvalConnection->setDatabaseName($isolatedDatabaseName);
        }
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Validated',
            'approval_status' => 'Pending Manager Approval',
        ]);
        $this->assertDatabaseHas('credit_transactions', [
            'id' => $creditId,
            'remaining_balance' => '5.00',
            'status' => 'Pending',
        ]);
        $this->assertDatabaseCount('credit_deductions', 0);

        $this->actingAs($manager, 'web')->putJson("/api/payroll-slips/{$slipId}/manager-approve", [])
            ->assertOk()
            ->assertJsonPath('approval_status', 'Approved')
            ->assertJsonPath('approval_context', 'capstone_demo_only');
        $this->assertDatabaseHas('audit_logs', [
            'module' => 'Payroll',
            'action' => 'Approved',
            'description' => "CAPSTONE DEMO ONLY: Payroll slip {$created['slip_no']} was manager-approved using the proposed HALF_UP 2-decimal settlement policy. This is not official DARBCO financial-policy authorization.",
        ]);
        $this->assertDatabaseHas('credit_transactions', [
            'id' => $creditId,
            'remaining_balance' => '0.00',
            'status' => 'Fully Deducted',
        ]);
        $this->assertDatabaseHas('credit_deductions', [
            'credit_transaction_id' => $creditId,
            'payroll_slip_id' => $slipId,
            'amount' => '5.00',
        ]);
        $this->assertDatabaseCount('credit_deductions', 1);
        $settledAllocations = DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $slipId)
            ->orderBy('source_record_id')
            ->get();
        $this->assertCount(4, $settledAllocations);
        foreach ($settledAllocations as $allocation) {
            $this->assertNotNull($allocation->settled_at);
            $this->assertSame($manager->id, (int) $allocation->settled_by);
        }
        $approvalNotifications = DB::table('notifications')
            ->where('type', PayrollAwaitingApproval::class)
            ->where('notifiable_id', $manager->id)
            ->get();
        $this->assertCount(1, $approvalNotifications);
        $this->assertSame('Approved', json_decode($approvalNotifications->first()->data, true)['status']);

        $approvedAmounts = DB::table('payroll_slips')->where('id', $slipId)->first();
        $this->assertSame(PayrollSettlementService::PROVISIONAL_RULE_ID, $approvedAmounts->pricing_calculation_rule_id);
        $this->assertDecimalEqual('514.00', $approvedAmounts->gross_amount);
        $this->assertDecimalEqual('514.00', $approvedAmounts->gross_income);
        $this->assertDecimalEqual('5.00', $approvedAmounts->credit_deduction);
        $this->assertDecimalEqual('5.00', $approvedAmounts->material_deduction);
        $this->assertDecimalEqual('5.00', $approvedAmounts->total_deductions);
        $this->assertDecimalEqual('509.00', $approvedAmounts->net_amount);
        $this->assertDecimalEqual('509.00', $approvedAmounts->net_income);

        $nextEligibleSourceId = $this->createProductionRecord($beneficiary, '2026-12-16', 'PBR-USD-E2E-DEC16');
        $nextPayrollPreview = $this->actingAs($payrollPersonnel, 'web')
            ->postJson('/api/payroll-pricing-preview', [
                'beneficiary_id' => $beneficiary['id'],
                'payroll_period' => 'December 16-31, 2026',
                'production_sources' => $this->sourceReferences($nextEligibleSourceId),
            ])
            ->assertOk()
            ->assertJsonCount(1, 'sources')
            ->assertJsonCount(0, 'credit_transactions');
        $this->assertSame($nextEligibleSourceId, $nextPayrollPreview->json('sources.0.source_record_id'));

        $financeAppData = $this->actingAs($financeOfficer, 'web')->getJson('/api/app-data?role=finance_officer')->assertOk();
        $this->assertSame('Approved', $financeAppData->json('payrollSlips.0.approval_status'));
        $this->assertSame('matched', $financeAppData->json('payrollSlips.0.production_reconciliation.status'), json_encode($financeAppData->json('payrollSlips.0.production_reconciliation')));
        $this->assertSame('matched', $financeAppData->json('payrollSlips.0.production_reconciliation.financial.status'), json_encode($financeAppData->json('payrollSlips.0.production_reconciliation.financial')));
        $this->assertDecimalEqual('5.00', $financeAppData->json('payrollSlips.0.production_reconciliation.financial.outstanding_credit_balance'));

        $this->actingAs($payrollPersonnel, 'web')->putJson("/api/payroll-slips/{$slipId}", $correctionPayload)
            ->assertUnprocessable();
        $this->actingAs($manager, 'web')->putJson("/api/payroll-slips/{$slipId}/manager-approve", [])->assertUnprocessable();
        $this->assertDatabaseCount('credit_deductions', 1);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'gross_amount' => '514.00',
            'total_deductions' => '5.00',
            'net_amount' => '509.00',
            'approval_status' => 'Approved',
        ]);
    }

    public function test_manager_approval_settles_only_included_production_sources_without_material_credits(): void
    {
        $payrollPersonnel = $this->createUser('payroll_personnel');
        $financeOfficer = $this->createUser('finance_officer');
        $manager = $this->createUser('manager_admin');
        $beneficiary = $this->createBeneficiary('BEN-USD-SETTLEMENT-001');
        $this->createRateVersion($manager, '2026-12-02', '63.00000000');
        $firstSourceId = $this->createProductionRecord($beneficiary, '2026-12-02', 'PBR-USD-SETTLE-DEC02');
        $secondSourceId = $this->createProductionRecord($beneficiary, '2026-12-03', 'PBR-USD-SETTLE-DEC03');
        $sourceReferences = $this->sourceReferences($firstSourceId, $secondSourceId);

        $initialPayload = $this->managerPayrollPayload($beneficiary, $sourceReferences);
        $created = $this->actingAs($payrollPersonnel, 'web')
            ->postJson('/api/payroll-slips', $initialPayload)
            ->assertCreated()
            ->json();
        $slipId = (int) $created['id'];
        $allocations = DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $slipId)
            ->orderBy('source_record_id')
            ->get();

        $this->assertCount(2, $allocations);
        $this->assertSame([null, null], $allocations->pluck('settled_at')->all());
        $this->assertSame([null, null], $allocations->pluck('settled_by')->all());
        $this->assertDecimalEqual('0.00', $created['credit_deduction']);

        $this->putJson("/api/payroll-slips/{$slipId}/submit", [
            'source_eligibility_fingerprint' => $initialPayload['source_eligibility_fingerprint'],
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Submitted for Validation');
        $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/validate", [
            'overall_result' => 'Matched',
        ])->assertOk()->assertJsonPath('validation_status', 'Validated');

        $unallocatedSourceId = $this->createProductionRecord($beneficiary, '2026-12-04', 'PBR-USD-UNALLOCATED-DEC04');
        $this->assertSame(2, DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $slipId)
            ->whereNull('settled_at')
            ->count());

        $this->actingAs($manager, 'web')->putJson("/api/payroll-slips/{$slipId}/manager-approve", [])
            ->assertOk()
            ->assertJsonPath('approval_status', 'Approved');

        $settledAllocations = DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $slipId)
            ->orderBy('source_record_id')
            ->get();
        $this->assertCount(2, $settledAllocations);
        foreach ($settledAllocations as $allocation) {
            $this->assertNotNull($allocation->settled_at);
            $this->assertSame($manager->id, (int) $allocation->settled_by);
        }
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'approval_status' => 'Approved',
            'approved_by' => $manager->id,
        ]);
        $this->assertDatabaseHas('production_box_records', ['id' => $firstSourceId]);
        $this->assertDatabaseHas('production_box_records', ['id' => $secondSourceId]);
        $this->assertDatabaseHas('production_box_records', ['id' => $unallocatedSourceId]);
        $this->assertDatabaseMissing('payroll_slip_production_sources', [
            'payroll_slip_id' => $slipId,
            'source_record_id' => $unallocatedSourceId,
        ]);
        $this->assertDatabaseCount('credit_transactions', 0);
        $this->assertDatabaseCount('credit_deductions', 0);

        $availableSources = $this->actingAs($payrollPersonnel, 'web')
            ->getJson('/api/payroll-production-sources?'.http_build_query([
                'beneficiary_id' => $beneficiary['id'],
                'payroll_period' => 'December 1-15, 2026',
            ]))
            ->assertOk()
            ->json('data');
        $availableIdentities = array_map(static fn (array $source): array => [
            'source_table' => $source['source_table'],
            'id' => $source['id'],
        ], $availableSources);
        $this->assertSame([['source_table' => 'production_box_records', 'id' => $unallocatedSourceId]], $availableIdentities);
    }

    public function test_demo_negative_net_approval_records_calculation_without_settling_credits_or_production(): void
    {
        $payrollPersonnel = $this->createUser('payroll_personnel');
        $financeOfficer = $this->createUser('finance_officer');
        $manager = $this->createUser('manager_admin');
        $beneficiary = $this->createBeneficiary('BEN-USD-NEGATIVE-APPROVAL');
        $this->createRateVersion($manager, '2026-12-02', '63.00000000');
        $creditId = $this->createCreditTransaction($beneficiary['code'], '200.00');
        $sourceId = $this->createProductionRecord($beneficiary, '2026-12-02', 'PBR-USD-NEGATIVE-APPROVAL');
        $payload = $this->managerPayrollPayload($beneficiary, $this->sourceReferences($sourceId));
        $payload['slip_no'] = 'BP-USD-NEGATIVE-APPROVAL';

        $created = $this->actingAs($payrollPersonnel, 'web')
            ->postJson('/api/payroll-slips', $payload)
            ->assertCreated()
            ->json();
        $this->assertDecimalEqual('-74.00', $created['net_amount']);
        $slipId = (int) $created['id'];

        $this->putJson("/api/payroll-slips/{$slipId}/submit", [
            'source_eligibility_fingerprint' => $payload['source_eligibility_fingerprint'],
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Submitted for Validation');
        $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/validate", [
            'overall_result' => 'Matched',
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Validated');

        $this->actingAs($manager, 'web')->putJson("/api/payroll-slips/{$slipId}/manager-approve", [])
            ->assertOk()
            ->assertJsonPath('approval_status', 'Approved')
            ->assertJsonPath('approval_context', 'capstone_demo_calculation_review_only')
            ->assertJsonPath('calculation_approval_only', true)
            ->assertJsonPath('financial_settlement_status', 'not_settled')
            ->assertJsonPath('remaining_outstanding_credit_balance', '200.00');

        $allocation = DB::table('payroll_slip_production_sources')->where('payroll_slip_id', $slipId)->first();
        $this->assertNotNull($allocation);
        $this->assertNull($allocation->settled_at);
        $this->assertNull($allocation->settled_by);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Validated',
            'approval_status' => 'Approved',
        ]);
        $this->assertDatabaseCount('credit_deductions', 0);
        $this->assertDatabaseHas('credit_transactions', [
            'id' => $creditId,
            'remaining_balance' => '200.00',
            'status' => 'Pending',
        ]);
        $this->assertDatabaseHas('audit_logs', [
            'module' => 'Payroll',
            'action' => 'Approved',
            'description' => "CAPSTONE DEMO ONLY: Payroll slip {$created['slip_no']} was approved for negative-net calculation review only. No financial settlement was performed; any outstanding material credit balances remain unchanged. The provisional settlement policy is not officially approved.",
        ]);

        $managerData = $this->actingAs($manager, 'web')->getJson('/api/app-data?role=manager_admin')->assertOk();
        $approvedSlip = collect($managerData->json('payrollSlips'))->firstWhere('id', $slipId);
        $this->assertTrue($approvedSlip['calculation_approval_only']);
        $this->assertSame('matched', $approvedSlip['production_reconciliation']['financial']['status']);
        $this->assertSame('not_settled', $approvedSlip['production_reconciliation']['financial']['financial_settlement_status']);
        $this->assertDecimalEqual('-74.00', $approvedSlip['net_amount']);
        $this->assertDecimalEqual('200.00', $approvedSlip['production_reconciliation']['financial']['remaining_outstanding_credit_balance']);
        $this->assertSame([], $approvedSlip['production_reconciliation']['financial']['credit_transactions']);

        $unavailableSources = $this->actingAs($payrollPersonnel, 'web')
            ->getJson('/api/payroll-production-sources?'.http_build_query([
                'beneficiary_id' => $beneficiary['id'],
                'payroll_period' => 'December 1-15, 2026',
            ]))
            ->assertOk()
            ->json('data');
        $this->assertSame([], $unavailableSources);
        $this->actingAs($manager, 'web')->putJson("/api/payroll-slips/{$slipId}/manager-approve", [])->assertUnprocessable();
        $this->assertDatabaseCount('credit_deductions', 0);
    }

    public function test_demo_zero_net_payroll_uses_the_existing_approval_and_settlement_workflow(): void
    {
        $payrollPersonnel = $this->createUser('payroll_personnel');
        $financeOfficer = $this->createUser('finance_officer');
        $manager = $this->createUser('manager_admin');
        $beneficiary = $this->createBeneficiary('BEN-USD-ZERO-APPROVAL');
        $this->createRateVersion($manager, '2026-12-02', '63.00000000');
        $sourceId = $this->createProductionRecord($beneficiary, '2026-12-02', 'PBR-USD-ZERO-APPROVAL');
        $payload = $this->managerPayrollPayload($beneficiary, $this->sourceReferences($sourceId));
        $payload['slip_no'] = 'BP-USD-ZERO-APPROVAL';
        $payload['other_deduction_items'] = [['type' => 'Authorized test deduction', 'amount' => '126.00']];

        $created = $this->actingAs($payrollPersonnel, 'web')
            ->postJson('/api/payroll-slips', $payload)
            ->assertCreated()
            ->json();
        $this->assertDecimalEqual('0.00', $created['net_amount']);
        $slipId = (int) $created['id'];

        $this->putJson("/api/payroll-slips/{$slipId}/submit", [
            'source_eligibility_fingerprint' => $payload['source_eligibility_fingerprint'],
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Submitted for Validation');
        $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/validate", [
            'overall_result' => 'Matched',
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Validated');

        $this->actingAs($manager, 'web')->putJson("/api/payroll-slips/{$slipId}/manager-approve", [])
            ->assertOk()
            ->assertJsonPath('approval_status', 'Approved')
            ->assertJsonPath('approval_context', 'capstone_demo_only');

        $allocation = DB::table('payroll_slip_production_sources')->where('payroll_slip_id', $slipId)->first();
        $this->assertNotNull($allocation->settled_at);
        $this->assertSame($manager->id, (int) $allocation->settled_by);
        $this->assertDatabaseHas('payroll_slips', ['id' => $slipId, 'net_amount' => '0.00', 'approval_status' => 'Approved']);
    }

    public function test_stale_eligible_sources_and_credit_balances_require_refresh_before_save_or_submit(): void
    {
        $payrollPersonnel = $this->createUser('payroll_personnel');
        $this->createUser('finance_officer');
        $manager = $this->createUser('manager_admin');
        $beneficiary = $this->createBeneficiary('BEN-USD-FRESHNESS-001');
        $this->createRateVersion($manager, '2026-12-02', '63.00000000');
        $firstSourceId = $this->createProductionRecord($beneficiary, '2026-12-02', 'PBR-FRESHNESS-DEC02');
        $creditId = $this->createCreditTransaction('BEN-USD-FRESHNESS-001', '5.00');
        $firstSources = $this->sourceReferences($firstSourceId);
        $initialPayload = $this->managerPayrollPayload($beneficiary, $firstSources);
        $created = $this->actingAs($payrollPersonnel, 'web')
            ->postJson('/api/payroll-slips', $initialPayload)
            ->assertCreated()
            ->json();
        $slipId = (int) $created['id'];

        $secondSourceId = $this->createProductionRecord($beneficiary, '2026-12-03', 'PBR-FRESHNESS-DEC03');
        $twoSources = $this->sourceReferences($firstSourceId, $secondSourceId);
        $staleSourcePreview = $this->managerPayrollPayload($beneficiary, $twoSources, $slipId);
        DB::table('production_box_records')->where('id', $secondSourceId)->update([
            'class_a_big_hands' => 3,
            'updated_at' => now()->addSecond(),
        ]);

        $this->actingAs($payrollPersonnel, 'web')
            ->putJson("/api/payroll-slips/{$slipId}", $staleSourcePreview)
            ->assertStatus(409)
            ->assertJsonPath('message', 'Production or material credit information changed after the preview. Refresh and review the updated payroll before saving or submitting.');
        $this->assertDatabaseCount('payroll_slip_production_sources', 1);
        $this->assertDatabaseCount('payroll_source_pricing_snapshots', 1);
        $this->assertDatabaseHas('payroll_slips', ['id' => $slipId, 'gross_amount' => '126.00']);

        $staleCreditPreview = $this->managerPayrollPayload($beneficiary, $twoSources, $slipId);
        DB::table('credit_transactions')->where('id', $creditId)->update([
            'remaining_balance' => '6.00',
            'updated_at' => now()->addSeconds(2),
        ]);
        $this->actingAs($payrollPersonnel, 'web')
            ->putJson("/api/payroll-slips/{$slipId}", $staleCreditPreview)
            ->assertStatus(409);
        $this->assertDatabaseCount('payroll_slip_production_sources', 1);
        $this->assertDatabaseCount('payroll_source_pricing_snapshots', 1);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'gross_amount' => '126.00',
            'credit_deduction' => '5.00',
        ]);

        $freshTwoSourcePayload = $this->managerPayrollPayload($beneficiary, $twoSources, $slipId);
        $updated = $this->actingAs($payrollPersonnel, 'web')
            ->putJson("/api/payroll-slips/{$slipId}", $freshTwoSourcePayload)
            ->assertOk()
            ->json();
        $this->assertDecimalEqual('504.00', $updated['gross_amount']);
        $this->assertDecimalEqual('6.00', $updated['credit_deduction']);
        $this->assertDatabaseCount('payroll_slip_production_sources', 2);
        $this->assertDatabaseCount('payroll_source_pricing_snapshots', 2);

        $thirdSourceId = $this->createProductionRecord($beneficiary, '2026-12-04', 'PBR-FRESHNESS-DEC04');
        $this->putJson("/api/payroll-slips/{$slipId}/submit", [
            'source_eligibility_fingerprint' => $freshTwoSourcePayload['source_eligibility_fingerprint'],
        ])->assertStatus(409);
        $this->assertDatabaseHas('payroll_slips', ['id' => $slipId, 'validation_status' => 'Draft']);

        $allSources = $this->sourceReferences($firstSourceId, $secondSourceId, $thirdSourceId);
        $freshAllSourcePayload = $this->managerPayrollPayload($beneficiary, $allSources, $slipId);
        $updated = $this->actingAs($payrollPersonnel, 'web')
            ->putJson("/api/payroll-slips/{$slipId}", $freshAllSourcePayload)
            ->assertOk()
            ->json();
        $this->assertDecimalEqual('630.00', $updated['gross_amount']);
        $this->assertDecimalEqual('6.00', $updated['credit_deduction']);
        $this->assertDatabaseCount('payroll_slip_production_sources', 3);
        $this->assertDatabaseCount('payroll_source_pricing_snapshots', 3);

        DB::table('credit_transactions')->where('id', $creditId)->update([
            'remaining_balance' => '7.00',
            'updated_at' => now()->addSeconds(3),
        ]);
        $this->putJson("/api/payroll-slips/{$slipId}/submit", [
            'source_eligibility_fingerprint' => $freshAllSourcePayload['source_eligibility_fingerprint'],
        ])->assertStatus(409);
        $this->assertDatabaseHas('payroll_slips', ['id' => $slipId, 'validation_status' => 'Draft']);

        $freshCreditPayload = $this->managerPayrollPayload($beneficiary, $allSources, $slipId);
        $updated = $this->actingAs($payrollPersonnel, 'web')
            ->putJson("/api/payroll-slips/{$slipId}", $freshCreditPayload)
            ->assertOk()
            ->json();
        $this->assertDecimalEqual('7.00', $updated['credit_deduction']);
        $this->putJson("/api/payroll-slips/{$slipId}/submit", [
            'source_eligibility_fingerprint' => $freshCreditPayload['source_eligibility_fingerprint'],
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Submitted for Validation');

        $allocationKeys = DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $slipId)
            ->get(['source_table', 'source_record_id'])
            ->map(static fn (object $allocation): string => $allocation->source_table.':'.$allocation->source_record_id);
        $this->assertCount(3, $allocationKeys->unique());
        $this->assertDatabaseCount('payroll_source_pricing_snapshots', 3);
        $this->assertDatabaseCount('credit_deductions', 0);
    }

    public function test_missing_and_ambiguous_rates_fail_payroll_creation_without_partial_records(): void
    {
        $payrollPersonnel = $this->createUser('payroll_personnel');
        $manager = $this->createUser('manager_admin');
        $beneficiary = $this->createBeneficiary('BEN-USD-E2E-002');
        $this->createRateVersion($manager, '2026-12-02', '63.00000000');
        $sourceId = $this->createProductionRecord($beneficiary, '2026-12-01', 'PBR-USD-E2E-MISSING');

        $this->actingAs($payrollPersonnel, 'web')->postJson('/api/payroll-slips', $this->managerPayrollPayload(
            $beneficiary,
            [['source_table' => 'production_box_records', 'id' => $sourceId]],
        ))->assertUnprocessable()
            ->assertJsonPath('message', 'No Box Rate Version applies to production date 2026-12-01.');
        $this->assertDatabaseCount('payroll_slips', 0);
        $this->assertDatabaseCount('payroll_slip_production_sources', 0);
        $this->assertDatabaseCount('payroll_source_pricing_snapshots', 0);

        $ambiguousBeneficiary = $this->createBeneficiary('BEN-USD-E2E-003');
        $ambiguousSourceId = $this->createProductionRecord($ambiguousBeneficiary, '2026-12-09', 'PBR-USD-E2E-AMBIGUOUS');
        $this->createRateVersion($manager, '2026-12-09', '64.00000000');
        $this->createRateVersion($manager, '2026-12-09', '65.00000000');

        $this->actingAs($payrollPersonnel, 'web')->postJson('/api/payroll-slips', $this->managerPayrollPayload(
            $ambiguousBeneficiary,
            [['source_table' => 'production_box_records', 'id' => $ambiguousSourceId]],
        ))->assertStatus(409)
            ->assertJsonPath('message', 'Multiple Box Rate Versions share the latest applicable effective date 2026-12-09 for production date 2026-12-09.');
        $this->assertDatabaseCount('payroll_slips', 0);
        $this->assertDatabaseCount('payroll_slip_production_sources', 0);
        $this->assertDatabaseCount('payroll_source_pricing_snapshots', 0);
    }

    public function test_duplicate_source_references_are_rejected_without_creating_payroll_records(): void
    {
        $payrollPersonnel = $this->createUser('payroll_personnel');
        $manager = $this->createUser('manager_admin');
        $beneficiary = $this->createBeneficiary('BEN-USD-E2E-DUPLICATE');
        $this->createRateVersion($manager, '2026-12-02', '63.00000000');
        $sourceId = $this->createProductionRecord($beneficiary, '2026-12-02', 'PBR-USD-E2E-DUPLICATE');

        $this->actingAs($payrollPersonnel, 'web')->postJson('/api/payroll-slips', $this->managerPayrollPayload(
            $beneficiary,
            $this->sourceReferences($sourceId, $sourceId),
        ))->assertUnprocessable();

        $this->assertDatabaseCount('payroll_slips', 0);
        $this->assertDatabaseCount('payroll_slip_production_sources', 0);
        $this->assertDatabaseCount('payroll_source_pricing_snapshots', 0);
    }

    public function test_snapshot_write_failure_rolls_back_payroll_and_source_allocation(): void
    {
        $payrollPersonnel = $this->createUser('payroll_personnel');
        $manager = $this->createUser('manager_admin');
        $beneficiary = $this->createBeneficiary('BEN-USD-E2E-ROLLBACK');
        $this->createRateVersion($manager, '2026-12-02', '63.00000000');
        $sourceId = $this->createProductionRecord($beneficiary, '2026-12-02', 'PBR-USD-E2E-ROLLBACK');

        DB::unprepared(<<<'SQL'
            CREATE TRIGGER fail_payroll_pricing_snapshot_insert
            BEFORE INSERT ON payroll_source_pricing_snapshots
            BEGIN
                SELECT RAISE(ABORT, 'forced pricing snapshot failure');
            END
            SQL);

        try {
            $this->actingAs($payrollPersonnel, 'web')->postJson('/api/payroll-slips', $this->managerPayrollPayload(
                $beneficiary,
                [['source_table' => 'production_box_records', 'id' => $sourceId]],
            ))->assertStatus(500);

            $this->assertDatabaseCount('payroll_slips', 0);
            $this->assertDatabaseCount('payroll_slip_production_sources', 0);
            $this->assertDatabaseCount('payroll_source_pricing_snapshots', 0);
        } finally {
            DB::unprepared('DROP TRIGGER IF EXISTS fail_payroll_pricing_snapshot_insert');
        }
    }

    public function test_existing_legacy_php_payroll_remains_readable_without_fabricated_usd_snapshots(): void
    {
        $payrollPersonnel = $this->createUser('payroll_personnel');
        $beneficiary = $this->createBeneficiary('BEN-USD-E2E-LEGACY');
        $sourceId = $this->createProductionRecord($beneficiary, '2026-12-02', 'PBR-USD-E2E-LEGACY');
        $slipId = (int) DB::table('payroll_slips')->insertGetId([
            'slip_no' => 'BP-USD-E2E-LEGACY',
            'beneficiary_id' => $beneficiary['id'],
            'beneficiary_name' => $beneficiary['name'],
            'beneficiary_code' => $beneficiary['code'],
            'payroll_period' => 'December 1-15, 2026',
            'production_box_record_id' => $sourceId,
            'class_a_boxes' => 1,
            'class_b_boxes' => 0,
            'special_boxes' => 0,
            'special_product_boxes' => 0,
            'class_a_price' => '100.00',
            'class_b_price' => '0.00',
            'class_a_big_hands_price' => '100.00',
            'class_a_small_hands_price' => '0.00',
            'class_a_cps_price' => '0.00',
            'class_b_big_hands_price' => '0.00',
            'class_b_small_hands_price' => '0.00',
            'class_b_cps_price' => '0.00',
            'special_price' => '0.00',
            'gross_amount' => '100.00',
            'gross_income' => '100.00',
            'credit_deduction' => '0.00',
            'material_deduction' => '0.00',
            'previous_balance' => '0.00',
            'labor_cost' => '0.00',
            'other_deductions' => '0.00',
            'total_deductions' => '0.00',
            'net_amount' => '100.00',
            'net_income' => '100.00',
            'validation_status' => 'Draft',
            'approval_status' => 'Pending Approval',
            'prepared_by' => $payrollPersonnel->id,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $legacySlip = $this->actingAs($payrollPersonnel, 'web')
            ->getJson("/api/payroll-slips/{$slipId}")
            ->assertOk();

        $this->assertDecimalEqual('100.00', $legacySlip->json('class_a_big_hands_price'));
        $this->assertDecimalEqual('100.00', $legacySlip->json('gross_income'));
        $this->assertNull($legacySlip->json('pricing_calculation_rule_id'));
        $this->assertSame([], $legacySlip->json('pricing_sources'));
        $this->assertDatabaseCount('payroll_source_pricing_snapshots', 0);
    }

    /** @return array{id: int, code: string, name: string} */
    private function createBeneficiary(string $code): array
    {
        $codeColumn = Schema::hasColumn('beneficiaries', 'code') ? 'code' : 'beneficiary_code';
        $nameColumn = Schema::hasColumn('beneficiaries', 'full_name') ? 'full_name' : 'name';
        $activeColumn = Schema::hasColumn('beneficiaries', 'is_active') ? 'is_active' : 'active';
        $values = [
            $codeColumn => $code,
            $nameColumn => 'USD Integration Beneficiary',
            $activeColumn => true,
            'created_at' => now(),
            'updated_at' => now(),
        ];
        $id = (int) DB::table('beneficiaries')->insertGetId($values);

        return ['id' => $id, 'code' => $code, 'name' => 'USD Integration Beneficiary'];
    }

    private function createUser(string $role): User
    {
        return User::factory()->create(['role' => $role, 'active' => true]);
    }

    private function createRateVersion(User $manager, string $effectiveDate, string $exchangeRate): array
    {
        $versionId = (string) Str::uuid();
        $id = (int) DB::table('payroll_box_rate_versions')->insertGetId([
            'version_id' => $versionId,
            'usd_to_php_rate' => $exchangeRate,
            'class_a_big_hands_usd_price' => '2.000000',
            'class_a_small_hands_usd_price' => '1.000000',
            'class_a_cps_usd_price' => '1.000000',
            'class_b_big_hands_usd_price' => '1.000000',
            'class_b_small_hands_usd_price' => '1.000000',
            'class_b_cps_usd_price' => '1.000000',
            'special_usd_price' => '1.000000',
            'effective_date' => $effectiveDate,
            'created_by' => $manager->id,
            'created_by_name' => $manager->name,
            'change_reason' => 'Isolated payroll integration fixture',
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

        return ['id' => $id, 'version_id' => $versionId];
    }

    private function createProductionRecord(array $beneficiary, string $date, string $reference): int
    {
        return (int) DB::table('production_box_records')->insertGetId([
            'record_no' => $reference,
            'production_date' => $date,
            'beneficiary_id' => $beneficiary['id'],
            'class_a_big_hands' => 1,
            'class_a_small_hands' => 0,
            'class_a_cps' => 0,
            'class_b_big_hands' => 0,
            'class_b_small_hands' => 0,
            'class_b_cps' => 0,
            'special_product' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function createCreditTransaction(string $beneficiaryCode, string $balance): int
    {
        return (int) DB::table('credit_transactions')->insertGetId([
            'credit_no' => 'CR-USD-E2E-001',
            'beneficiary_name' => 'USD Integration Beneficiary',
            'beneficiary_account_id' => $beneficiaryCode,
            'material_name' => 'Integration test material',
            'quantity' => '1.00',
            'unit' => 'kg',
            'unit_cost' => $balance,
            'amount' => $balance,
            'remaining_balance' => $balance,
            'status' => 'Pending',
            'credit_date' => '2026-12-02',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    /** @return array<int, array{source_table: string, id: int}> */
    private function sourceReferences(int ...$sourceIds): array
    {
        return array_map(static fn (int $id): array => [
            'source_table' => 'production_box_records',
            'id' => $id,
        ], $sourceIds);
    }

    /** @param array<int, array{source_table: string, id: int}> $sources */
    private function managerPayrollPayload(array $beneficiary, array $sources, ?int $currentPayrollSlipId = null): array
    {
        $payload = [
            'pricing_mode' => 'manager_usd',
            'slip_no' => 'BP-USD-E2E-001',
            'beneficiary_id' => $beneficiary['id'],
            'beneficiary_name' => $beneficiary['name'],
            'beneficiary_code' => $beneficiary['code'],
            'payroll_period' => 'December 1-15, 2026',
            'production_sources' => $sources,
            'source_eligibility_fingerprint' => str_repeat('0', 64),
            'validation_status' => 'Draft',
            'previous_balance' => '0.00',
            'labor_cost' => '0.00',
            'other_deduction_items' => [],
        ];

        $payrollPersonnel = User::query()->where('role', 'payroll_personnel')->latest('id')->first();
        if (! $payrollPersonnel) {
            return $payload;
        }

        $previewPayload = [
            'beneficiary_id' => $beneficiary['id'],
            'payroll_period' => 'December 1-15, 2026',
            'production_sources' => $sources,
        ];
        if ($currentPayrollSlipId !== null) {
            $previewPayload['current_payroll_slip_id'] = $currentPayrollSlipId;
        }

        $preview = $this->actingAs($payrollPersonnel, 'web')
            ->postJson('/api/payroll-pricing-preview', $previewPayload);
        if ($preview->getStatusCode() >= 200 && $preview->getStatusCode() < 300) {
            $payload['source_eligibility_fingerprint'] = $preview->json('eligibility_fingerprint');
        }

        return $payload;
    }

    private function assertDecimalEqual(string $expected, mixed $actual): void
    {
        $this->assertTrue(is_string($actual) || is_int($actual), 'Expected an exact decimal string or an SQLite integer representation.');
        $this->assertTrue(BigDecimal::of($expected)->isEqualTo((string) $actual), "Expected decimal {$expected}, got {$actual}.");
    }
}
