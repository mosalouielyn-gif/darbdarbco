<?php

namespace Tests\Feature\Api;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class ConsolidatedFinanceAssessmentTest extends TestCase
{
    use RefreshDatabase;

    private bool $managerRateFixtureCreated = false;

    private const ASSESSMENT_KEYS = [
        'beneficiary',
        'production',
        'classification',
        'prices',
        'gross',
        'credits',
        'labor',
        'other',
        'deductions',
        'net',
    ];

    public function test_additive_assessment_columns_are_nullable_and_existing_columns_remain(): void
    {
        $this->assertTrue(Schema::hasColumn('payroll_finance_assessment_batches', 'overall_result'));
        $this->assertTrue(Schema::hasColumn('payroll_finance_assessments', 'reason'));
        $this->assertTrue(Schema::hasColumn('payroll_finance_assessment_batches', 'decision'));
        $this->assertTrue(Schema::hasColumn('payroll_finance_assessments', 'result'));

        $batchColumns = collect(DB::select('PRAGMA table_info(payroll_finance_assessment_batches)'));
        $assessmentColumns = collect(DB::select('PRAGMA table_info(payroll_finance_assessments)'));

        $this->assertSame(0, (int) $batchColumns->firstWhere('name', 'overall_result')->notnull);
        $this->assertSame(0, (int) $assessmentColumns->firstWhere('name', 'reason')->notnull);
    }

    public function test_consolidated_matched_decision_validates_without_creating_fake_assessment_rows(): void
    {
        $slip = $this->createSubmittedPayroll();
        $financeOfficer = $this->userWithRole('finance_officer');

        $response = $this->actingAs($financeOfficer, 'web')->putJson(
            "/api/payroll-slips/{$slip['id']}/validate",
            ['overall_result' => 'Matched'],
        )->assertOk()
            ->assertJsonPath('validation_status', 'Validated')
            ->assertJsonPath('approval_status', 'Pending Manager Approval');

        $batchId = (int) DB::table('payroll_finance_assessment_batches')
            ->where('payroll_slip_id', $slip['id'])
            ->value('id');
        $this->assertDatabaseHas('payroll_finance_assessment_batches', [
            'id' => $batchId,
            'decision' => 'validated',
            'overall_result' => 'Matched',
        ]);
        $this->assertDatabaseCount('payroll_finance_assessments', 0);
        $this->assertSame(100, $response->json('gross_amount'));
        $this->assertSame(100, $response->json('net_amount'));
        $this->assertDatabaseCount('credit_deductions', 0);

        $this->actingAs($this->userWithRole('manager_admin'), 'web')
            ->putJson("/api/payroll-slips/{$slip['id']}/manager-approve", [])
            ->assertOk()
            ->assertJsonPath('approval_status', 'Approved');
    }

    public function test_consolidated_not_matched_return_stores_each_discrepancy_and_reason(): void
    {
        $slip = $this->createSubmittedPayroll(legacyPhpPriced: true);
        $financeOfficer = $this->userWithRole('finance_officer');
        $this->userWithRole('production_clerk');

        $this->actingAs($financeOfficer, 'web')->putJson(
            "/api/payroll-slips/{$slip['id']}/return",
            [
                'overall_result' => 'Not Matched',
                'discrepancies' => [
                    ['key' => 'payroll_information', 'reason' => 'The payroll information needs review.'],
                    [
                        'key' => 'production',
                        'reason' => 'The recorded box total differs from the source record.',
                        'source_records' => [[
                            'source_table' => 'production_box_records',
                            'source_record_id' => (int) DB::table('payroll_slip_production_sources')
                                ->where('payroll_slip_id', $slip['id'])
                                ->value('source_record_id'),
                        ]],
                    ],
                    ['key' => 'labor', 'reason' => 'The labor cost needs review.'],
                    ['key' => 'other', 'reason' => 'An authorized deduction needs review.'],
                ],
            ],
        )->assertOk()
            ->assertJsonPath('validation_status', 'Returned for Correction')
            ->assertJsonPath('return_category', 'Finance assessment discrepancies')
            ->assertJsonPath('return_reason', "payroll_information: The payroll information needs review.\nproduction: The recorded box total differs from the source record.\nlabor: The labor cost needs review.\nother: An authorized deduction needs review.");

        $batch = DB::table('payroll_finance_assessment_batches')
            ->where('payroll_slip_id', $slip['id'])
            ->first();
        $this->assertSame('returned', $batch->decision);
        $this->assertSame('Not Matched', $batch->overall_result);
        $this->assertDatabaseHas('payroll_finance_assessments', [
            'assessment_batch_id' => $batch->id,
            'assessment_key' => 'payroll_information',
            'result' => 'Not Matched',
            'reason' => 'The payroll information needs review.',
        ]);
        $this->assertDatabaseHas('payroll_finance_assessments', [
            'assessment_batch_id' => $batch->id,
            'assessment_key' => 'production',
            'result' => 'Not Matched',
            'reason' => 'The recorded box total differs from the source record.',
        ]);
        $this->assertDatabaseHas('payroll_finance_assessments', [
            'assessment_batch_id' => $batch->id,
            'assessment_key' => 'labor',
            'result' => 'Not Matched',
            'reason' => 'The labor cost needs review.',
        ]);
        $this->assertDatabaseHas('payroll_finance_assessments', [
            'assessment_batch_id' => $batch->id,
            'assessment_key' => 'other',
            'result' => 'Not Matched',
            'reason' => 'An authorized deduction needs review.',
        ]);
        $this->assertDatabaseCount('payroll_finance_assessments', 4);
        $this->assertDatabaseCount('credit_deductions', 0);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slip['id'],
            'gross_amount' => '100.00',
            'net_amount' => '100.00',
        ]);
    }

    public function test_consolidated_assessment_rejects_missing_reasons_and_invalid_discrepancy_areas(): void
    {
        $slip = $this->createSubmittedPayroll(legacyPhpPriced: true);
        $financeOfficer = $this->userWithRole('finance_officer');
        $sourceRecord = [[
            'source_table' => 'production_box_records',
            'source_record_id' => (int) DB::table('payroll_slip_production_sources')
                ->where('payroll_slip_id', $slip['id'])
                ->value('source_record_id'),
        ]];

        $this->actingAs($financeOfficer, 'web')->putJson(
            "/api/payroll-slips/{$slip['id']}/return",
            ['overall_result' => 'Not Matched'],
        )->assertUnprocessable()
            ->assertJsonValidationErrors('discrepancies');

        $this->putJson("/api/payroll-slips/{$slip['id']}/return", [
            'overall_result' => 'Not Matched',
            'discrepancies' => [
                ['key' => 'production', 'reason' => 'First reason.', 'source_records' => $sourceRecord],
                ['key' => 'production', 'reason' => 'Second reason.', 'source_records' => $sourceRecord],
            ],
        ])->assertUnprocessable()
            ->assertJsonValidationErrors('discrepancies.1.key');

        $this->putJson("/api/payroll-slips/{$slip['id']}/return", [
            'overall_result' => 'Not Matched',
            'discrepancies' => [[
                'key' => 'production',
                'reason' => " \t ",
                'source_records' => $sourceRecord,
            ]],
        ])->assertUnprocessable()
            ->assertJsonValidationErrors('discrepancies.0.reason');

        $this->putJson("/api/payroll-slips/{$slip['id']}/return", [
            'overall_result' => 'Not Matched',
            'discrepancies' => [['key' => 'unknown-category', 'reason' => 'Needs correction.']],
        ])->assertUnprocessable()
            ->assertJsonValidationErrors('discrepancies.0.key');

        foreach (['beneficiary', 'classification', 'prices', 'credits', 'gross', 'deductions', 'net'] as $computedOrRemovedCategory) {
            $this->putJson("/api/payroll-slips/{$slip['id']}/return", [
                'overall_result' => 'Not Matched',
                'discrepancies' => [[
                    'key' => $computedOrRemovedCategory,
                    'reason' => 'This category is no longer selectable.',
                ]],
            ])->assertUnprocessable()
                ->assertJsonValidationErrors('discrepancies.0.key');
        }

        $this->assertDatabaseCount('payroll_finance_assessment_batches', 0);
        $this->assertDatabaseCount('payroll_finance_assessments', 0);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slip['id'],
            'validation_status' => 'Submitted for Validation',
        ]);
    }

    public function test_a_not_matched_assessment_cannot_validate_and_matched_cannot_be_returned(): void
    {
        $slip = $this->createSubmittedPayroll();
        $financeOfficer = $this->userWithRole('finance_officer');

        $this->actingAs($financeOfficer, 'web')->putJson(
            "/api/payroll-slips/{$slip['id']}/validate",
            [
                'overall_result' => 'Not Matched',
                'discrepancies' => [['key' => 'production', 'reason' => 'Box totals differ.']],
            ],
        )->assertUnprocessable()
            ->assertJsonValidationErrors('overall_result');

        $this->putJson("/api/payroll-slips/{$slip['id']}/validate", [
            'overall_result' => 'Matched',
            'discrepancies' => [['key' => 'labor', 'reason' => 'Stale correction details must not be submitted.']],
        ])->assertUnprocessable()
            ->assertJsonValidationErrors('discrepancies');

        $this->putJson("/api/payroll-slips/{$slip['id']}/return", ['overall_result' => 'Matched'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('overall_result');

        $this->assertDatabaseCount('payroll_finance_assessment_batches', 0);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slip['id'],
            'validation_status' => 'Submitted for Validation',
        ]);
    }

    public function test_revalidation_after_return_preserves_historical_correction_records(): void
    {
        $slip = $this->createSubmittedPayroll(legacyPhpPriced: true);
        $financeOfficer = $this->userWithRole('finance_officer');

        $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slip['id']}/return", [
            'overall_result' => 'Not Matched',
            'discrepancies' => [[
                'key' => 'payroll_information',
                'reason' => 'Confirm the payroll period before resubmission.',
            ]],
        ])->assertOk();

        $historicalBatch = DB::table('payroll_finance_assessment_batches')
            ->where('payroll_slip_id', $slip['id'])
            ->first();
        $this->assertNotNull($historicalBatch);
        $historicalAssessment = DB::table('payroll_finance_assessments')
            ->where('assessment_batch_id', $historicalBatch->id)
            ->first();
        $this->assertNotNull($historicalAssessment);

        $this->actingAs($this->userWithRole('payroll_personnel'), 'web')
            ->putJson("/api/payroll-slips/{$slip['id']}/submit", [])
            ->assertOk()
            ->assertJsonPath('validation_status', 'Submitted for Validation');

        $this->actingAs($financeOfficer, 'web')
            ->putJson("/api/payroll-slips/{$slip['id']}/validate", ['overall_result' => 'Matched'])
            ->assertOk()
            ->assertJsonPath('validation_status', 'Validated');

        $this->assertDatabaseCount('payroll_finance_assessment_batches', 2);
        $this->assertDatabaseHas('payroll_finance_assessment_batches', [
            'id' => $historicalBatch->id,
            'decision' => 'returned',
            'overall_result' => 'Not Matched',
        ]);
        $this->assertDatabaseHas('payroll_finance_assessments', [
            'id' => $historicalAssessment->id,
            'assessment_batch_id' => $historicalBatch->id,
            'assessment_key' => 'payroll_information',
            'reason' => 'Confirm the payroll period before resubmission.',
        ]);
    }

    public function test_repeated_finance_validation_is_rejected_without_creating_a_second_batch(): void
    {
        $slip = $this->createSubmittedPayroll();
        $financeOfficer = $this->userWithRole('finance_officer');
        $request = ['overall_result' => 'Matched'];

        $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slip['id']}/validate", $request)->assertOk();
        $this->putJson("/api/payroll-slips/{$slip['id']}/validate", $request)->assertUnprocessable();

        $this->assertDatabaseCount('payroll_finance_assessment_batches', 1);
        $this->assertDatabaseCount('payroll_finance_assessments', 0);
    }

    public function test_assessment_write_failure_rolls_back_the_entire_finance_return(): void
    {
        $slip = $this->createSubmittedPayroll();
        $financeOfficer = $this->userWithRole('finance_officer');
        DB::unprepared("CREATE TRIGGER fail_finance_assessment_insert BEFORE INSERT ON payroll_finance_assessments BEGIN SELECT RAISE(ABORT, 'test assessment insert failure'); END");

        $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slip['id']}/return", [
            'overall_result' => 'Not Matched',
            'discrepancies' => [['key' => 'payroll_information', 'reason' => 'Payroll information requires review.']],
        ])->assertInternalServerError();

        $this->assertDatabaseCount('payroll_finance_assessment_batches', 0);
        $this->assertDatabaseCount('payroll_finance_assessments', 0);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slip['id'],
            'validation_status' => 'Submitted for Validation',
            'gross_amount' => '100.00',
            'net_amount' => '100.00',
        ]);
        $this->assertDatabaseCount('credit_deductions', 0);
    }

    public function test_non_finance_roles_cannot_submit_consolidated_assessments(): void
    {
        $slip = $this->createSubmittedPayroll();

        $this->actingAs($this->userWithRole('payroll_personnel'), 'web')
            ->putJson("/api/payroll-slips/{$slip['id']}/validate", ['overall_result' => 'Matched'])
            ->assertForbidden();

        $this->assertDatabaseCount('payroll_finance_assessment_batches', 0);
    }

    public function test_manager_approval_accepts_a_historical_legacy_batch_with_ten_matched_results(): void
    {
        $slip = $this->createSubmittedPayroll(legacyPhpPriced: true);
        DB::table('payroll_slips')->where('id', $slip['id'])->update([
            'validation_status' => 'Validated',
            'approval_status' => 'Pending Manager Approval',
        ]);
        $batchId = DB::table('payroll_finance_assessment_batches')->insertGetId([
            'payroll_slip_id' => $slip['id'],
            'assessed_by' => null,
            'decision' => 'validated',
            'overall_result' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $this->insertAssessments($batchId, array_fill_keys(self::ASSESSMENT_KEYS, ['result' => 'Matched', 'reason' => null]));

        $this->actingAs($this->userWithRole('manager_admin'), 'web')
            ->putJson("/api/payroll-slips/{$slip['id']}/manager-approve", [])
            ->assertOk()
            ->assertJsonPath('approval_status', 'Approved');
    }

    public function test_manager_approval_rejects_incomplete_legacy_and_not_matched_batches(): void
    {
        foreach (['incomplete', 'not_matched'] as $case) {
            $slip = $this->createSubmittedPayroll(legacyPhpPriced: true);
            DB::table('payroll_slips')->where('id', $slip['id'])->update([
                'validation_status' => 'Validated',
                'approval_status' => 'Pending Manager Approval',
            ]);
            $batchId = DB::table('payroll_finance_assessment_batches')->insertGetId([
                'payroll_slip_id' => $slip['id'],
                'assessed_by' => null,
                'decision' => 'validated',
                'overall_result' => $case === 'not_matched' ? 'Not Matched' : null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $assessments = array_fill_keys(self::ASSESSMENT_KEYS, ['result' => 'Matched', 'reason' => null]);
            if ($case === 'incomplete') {
                array_pop($assessments);
            } else {
                $assessments = ['production' => ['result' => 'Not Matched', 'reason' => 'Source totals differ.']];
            }
            $this->insertAssessments($batchId, $assessments);

            $this->actingAs($this->userWithRole('manager_admin'), 'web')
                ->putJson("/api/payroll-slips/{$slip['id']}/manager-approve", [])
                ->assertUnprocessable()
                ->assertJsonValidationErrors('manual_assessments');

            $this->assertDatabaseHas('payroll_slips', [
                'id' => $slip['id'],
                'approval_status' => 'Pending Manager Approval',
            ]);
            $this->assertDatabaseMissing('credit_deductions', ['payroll_slip_id' => $slip['id']]);
        }
    }

    /** @return array{id: int, beneficiary_id: int} */
    private function createSubmittedPayroll(bool $legacyPhpPriced = false): array
    {
        $payrollPersonnel = $this->userWithRole('payroll_personnel');
        $this->actingAs($payrollPersonnel, 'web');

        $beneficiaryCode = 'BEN-CONSOLIDATED-'.strtoupper(bin2hex(random_bytes(3)));
        $codeColumn = Schema::hasColumn('beneficiaries', 'code') ? 'code' : 'beneficiary_code';
        $nameColumn = Schema::hasColumn('beneficiaries', 'full_name') ? 'full_name' : 'name';
        $activeColumn = Schema::hasColumn('beneficiaries', 'is_active') ? 'is_active' : 'active';
        $beneficiaryId = DB::table('beneficiaries')->insertGetId([
            $codeColumn => $beneficiaryCode,
            $nameColumn => 'Test Beneficiary',
            $activeColumn => true,
            'created_at' => now(),
        ]);
        $productionId = DB::table('production_box_records')->insertGetId([
            'production_date' => '2026-11-19',
            'beneficiary_id' => $beneficiaryId,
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
        if ($legacyPhpPriced) {
            $values = [
                'slip_no' => 'BP-CONSOLIDATED-LEGACY-'.strtoupper(bin2hex(random_bytes(3))),
                'beneficiary_id' => $beneficiaryId,
                'beneficiary_name' => 'Test Beneficiary',
                'beneficiary_code' => $beneficiaryCode,
                'payroll_period' => 'November 16-30, 2026',
                'class_a_boxes' => 1,
                'class_b_boxes' => 0,
                'special_boxes' => 0,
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
                'validation_status' => 'Submitted for Validation',
                'approval_status' => 'Pending Manager Approval',
                'prepared_by' => $payrollPersonnel->id,
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('payroll_slips', 'production_box_record_id')) {
                $values['production_box_record_id'] = $productionId;
            }
            if (Schema::hasColumn('payroll_slips', 'special_product_boxes')) {
                $values['special_product_boxes'] = 0;
            }
            $slipId = (int) DB::table('payroll_slips')->insertGetId($values);
            DB::table('payroll_slip_production_sources')->insert([
                'payroll_slip_id' => $slipId,
                'source_table' => 'production_box_records',
                'source_record_id' => $productionId,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        } else {
            $this->ensureManagerRateVersion();
            $payload = [
                'pricing_mode' => 'manager_usd',
                'slip_no' => 'BP-CONSOLIDATED-'.strtoupper(bin2hex(random_bytes(3))),
                'beneficiary_id' => $beneficiaryId,
                'beneficiary_name' => 'Test Beneficiary',
                'beneficiary_code' => $beneficiaryCode,
                'production_sources' => [['source_table' => 'production_box_records', 'id' => $productionId]],
                'payroll_period' => 'November 16-30, 2026',
                'class_a_boxes' => 1,
                'class_b_boxes' => 0,
                'special_boxes' => 0,
                'validation_status' => 'Draft',
            ];
            $created = $this->postJson('/api/payroll-slips', $payload)->assertCreated();
            $slipId = (int) $created->json('id');
            $this->putJson("/api/payroll-slips/{$slipId}/submit", [])->assertOk();
        }

        return ['id' => $slipId, 'beneficiary_id' => $beneficiaryId];
    }

    private function ensureManagerRateVersion(): void
    {
        if ($this->managerRateFixtureCreated) {
            return;
        }

        $manager = $this->userWithRole('manager_admin');
        $rateVersionId = (int) DB::table('payroll_box_rate_versions')->insertGetId([
            'version_id' => (string) Str::uuid(),
            'usd_to_php_rate' => '1.00000000',
            'class_a_big_hands_usd_price' => '100.000000',
            'class_a_small_hands_usd_price' => '1.000000',
            'class_a_cps_usd_price' => '1.000000',
            'class_b_big_hands_usd_price' => '1.000000',
            'class_b_small_hands_usd_price' => '1.000000',
            'class_b_cps_usd_price' => '1.000000',
            'special_usd_price' => '1.000000',
            'effective_date' => '2026-01-01',
            'created_by' => $manager->id,
            'created_by_name' => $manager->name,
            'change_reason' => 'Isolated consolidated finance assessment fixture',
            'created_at' => now(),
        ]);
        DB::table('payroll_box_rate_effective_versions')->insert([
            'effective_date' => '2026-01-01',
            'active_version_id' => $rateVersionId,
        ]);
        $this->managerRateFixtureCreated = true;
    }

    /** @param array<string, array{result: string, reason: ?string}> $assessments */
    private function insertAssessments(int $batchId, array $assessments): void
    {
        if ($assessments === []) {
            return;
        }

        $timestamp = now();
        DB::table('payroll_finance_assessments')->insert(array_map(
            static fn (string $key, array $assessment): array => [
                'assessment_batch_id' => $batchId,
                'assessment_key' => $key,
                'result' => $assessment['result'],
                'reason' => $assessment['reason'],
                'created_at' => $timestamp,
                'updated_at' => $timestamp,
            ],
            array_keys($assessments),
            array_values($assessments),
        ));
    }

    private function userWithRole(string $role): User
    {
        return User::factory()->create(['role' => $role, 'active' => true]);
    }
}
