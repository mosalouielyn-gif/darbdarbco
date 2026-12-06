<?php

namespace Tests\Feature;

use App\Models\User;
use App\Notifications\PayrollProductionCorrectionRequested;
use App\Notifications\PayrollProductionSourceCorrected;
use App\Notifications\PayrollReturnedForCorrection;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PayrollSourceCorrectionWorkflowTest extends TestCase
{
    use RefreshDatabase;

    public function test_finance_can_return_a_flagged_production_source_and_production_clerk_can_correct_only_its_quantities(): void
    {
        [$payrollPersonnel, $financeOfficer, $productionClerk, $beneficiaryId, $sourceId, $slipId] = $this->createManagerPricedPayroll();
        DB::table('payroll_slips')->where('id', $slipId)->update(['validation_status' => 'Submitted for Validation']);

        $this->actingAs($financeOfficer, 'web')
            ->putJson("/api/payroll-slips/{$slipId}/return", [
                'overall_result' => 'Not Matched',
                'discrepancies' => [['key' => 'credits', 'reason' => 'Review a material credit.']],
            ])
            ->assertUnprocessable();

        $this->actingAs($financeOfficer, 'web')
            ->putJson("/api/payroll-slips/{$slipId}/return", [
                'overall_result' => 'Not Matched',
                'discrepancies' => [['key' => 'production', 'reason' => 'Verify the source quantities.']],
            ])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('discrepancies.0.source_records');

        $this->actingAs($financeOfficer, 'web')
            ->putJson("/api/payroll-slips/{$slipId}/return", [
                'overall_result' => 'Not Matched',
                'discrepancies' => [[
                    'key' => 'production',
                    'reason' => 'Verify the saved Class A quantity.',
                    'source_records' => [[
                        'source_table' => 'production_box_records',
                        'source_record_id' => $sourceId,
                    ]],
                ]],
            ])
            ->assertOk()
            ->assertJsonPath('validation_status', 'Returned for Correction');

        $correction = DB::table('payroll_source_correction_requests')->where('payroll_slip_id', $slipId)->first();
        $this->assertNotNull($correction);
        $this->assertSame('awaiting_correction', $correction->status);
        $this->assertSame($sourceId, (int) $correction->source_record_id);
        $this->assertSame(1, $productionClerk->notifications()->where('type', PayrollProductionCorrectionRequested::class)->count());

        $this->actingAs($payrollPersonnel, 'web')
            ->getJson("/api/payroll-source-correction-requests/{$correction->id}")
            ->assertForbidden();

        $this->actingAs($productionClerk, 'web')
            ->getJson("/api/payroll-source-correction-requests/{$correction->id}")
            ->assertOk()
            ->assertJsonPath('request.slip_no', 'BP-SOURCE-CORRECTION-TEST')
            ->assertJsonPath('source.id', $sourceId)
            ->assertJsonPath('source.class_a_big_hands', 1);

        $this->actingAs($payrollPersonnel, 'web')
            ->putJson("/api/payroll-slips/{$slipId}", [
                'pricing_mode' => 'manager_usd',
                'beneficiary_id' => $beneficiaryId,
                'production_sources' => [['source_table' => 'production_box_records', 'id' => $sourceId]],
                'source_eligibility_fingerprint' => $this->sourceEligibilityFingerprint($payrollPersonnel, $beneficiaryId, $slipId, $sourceId),
                'payroll_period' => 'November 16-30, 2026',
                'previous_balance' => '0.00',
                'labor_cost' => '0.00',
                'other_deduction_items' => [],
                'validation_status' => 'Submitted for Validation',
            ])
            ->assertUnprocessable()
            ->assertJsonPath('message', 'Every flagged production record must be corrected and refreshed before payroll can be resubmitted.');
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Returned for Correction',
        ]);

        $this->actingAs($productionClerk, 'web')
            ->putJson("/api/payroll-source-correction-requests/{$correction->id}", [
                'quantities' => $this->correctedQuantities(3),
                'reason' => 'Corrected from the verified source record.',
            ])
            ->assertOk()
            ->assertJsonPath('source.class_a_big_hands', 3);

        $source = DB::table('production_box_records')->where('id', $sourceId)->first();
        $this->assertSame($beneficiaryId, (int) $source->beneficiary_id);
        $this->assertSame('2026-11-19', $source->production_date);
        $this->assertSame(3, (int) $source->class_a_big_hands);
        $this->assertDatabaseHas('payroll_slip_production_sources', [
            'payroll_slip_id' => $slipId,
            'source_table' => 'production_box_records',
            'source_record_id' => $sourceId,
        ]);
        $this->assertDatabaseHas('payroll_source_correction_requests', [
            'id' => $correction->id,
            'status' => 'source_updated',
            'source_correction_reason' => 'Corrected from the verified source record.',
            'source_after_quantities' => json_encode($this->correctedQuantities(3)),
        ]);
        $this->assertSame(1, $payrollPersonnel->notifications()->where('type', PayrollProductionSourceCorrected::class)->count());

        $this->actingAs($productionClerk, 'web')
            ->putJson("/api/payroll-source-correction-requests/{$correction->id}", [
                'quantities' => $this->correctedQuantities(3),
                'reason' => 'No-op corrections are not permitted.',
            ])
            ->assertConflict();
    }

    public function test_refreshed_source_correction_appends_a_snapshot_revision_and_requires_finance_revalidation(): void
    {
        [$payrollPersonnel, $financeOfficer, $productionClerk, $beneficiaryId, $sourceId, $slipId] = $this->createManagerPricedPayroll();
        $allocation = DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $slipId)
            ->where('source_table', 'production_box_records')
            ->where('source_record_id', $sourceId)
            ->first();
        $originalSnapshot = DB::table('payroll_source_pricing_snapshots')
            ->where('payroll_slip_production_source_id', $allocation->id)
            ->first();

        DB::table('payroll_slips')->where('id', $slipId)->update(['validation_status' => 'Submitted for Validation']);
        $this->returnProductionForCorrection($financeOfficer, $slipId, $sourceId);
        $correction = DB::table('payroll_source_correction_requests')->where('payroll_slip_id', $slipId)->first();

        $this->actingAs($productionClerk, 'web')
            ->putJson("/api/payroll-source-correction-requests/{$correction->id}", [
                'quantities' => $this->correctedQuantities(3),
                'reason' => 'The source entry was checked against the production log.',
            ])
            ->assertOk();

        $this->actingAs($payrollPersonnel, 'web')
            ->putJson("/api/payroll-slips/{$slipId}", [
                'pricing_mode' => 'manager_usd',
                'beneficiary_id' => $beneficiaryId,
                'production_sources' => [['source_table' => 'production_box_records', 'id' => $sourceId]],
                'source_eligibility_fingerprint' => $this->sourceEligibilityFingerprint($payrollPersonnel, $beneficiaryId, $slipId, $sourceId),
                'payroll_period' => 'November 16-30, 2026',
                'previous_balance' => '0.00',
                'labor_cost' => '0.00',
                'other_deduction_items' => [],
                'validation_status' => 'Submitted for Validation',
            ])
            ->assertOk()
            ->assertJsonPath('validation_status', 'Submitted for Validation')
            ->assertJsonPath('gross_amount', 378);

        $revisions = DB::table('payroll_source_pricing_snapshots')
            ->where('payroll_slip_production_source_id', $allocation->id)
            ->orderBy('revision_number')
            ->get();
        $this->assertCount(2, $revisions);
        $this->assertSame((array) $originalSnapshot, (array) $revisions[0]);
        $this->assertSame(2, (int) $revisions[1]->revision_number);
        $this->assertSame((int) $originalSnapshot->payroll_box_rate_version_id, (int) $revisions[1]->payroll_box_rate_version_id);
        $this->assertSame('63', $this->normalizeTestDecimal($revisions[1]->usd_to_php_rate_snapshot));
        $this->assertSame('2', $this->normalizeTestDecimal($revisions[1]->class_a_big_hands_usd_price_snapshot));
        $this->assertSame(3, (int) $revisions[1]->class_a_big_hands_quantity);
        $this->assertSame('378', $this->normalizeTestDecimal($revisions[1]->source_gross_php));
        $this->assertSame('pending_verification', DB::table('payroll_source_correction_requests')->where('id', $correction->id)->value('status'));
        $this->assertSame(378, (int) DB::table('payroll_slips')->where('id', $slipId)->value('gross_amount'));

        $this->actingAs($financeOfficer, 'web')
            ->putJson("/api/payroll-slips/{$slipId}/validate", ['overall_result' => 'Matched'])
            ->assertOk()
            ->assertJsonPath('validation_status', 'Validated');

        $this->assertSame('verified', DB::table('payroll_source_correction_requests')->where('id', $correction->id)->value('status'));
        $this->assertSame('Validated', DB::table('payroll_slips')->where('id', $slipId)->value('validation_status'));
    }

    public function test_source_correction_is_blocked_for_approved_payroll_and_material_credit_area_is_not_selectable(): void
    {
        [, $financeOfficer, $productionClerk, , $sourceId, $slipId] = $this->createManagerPricedPayroll();
        DB::table('payroll_slips')->where('id', $slipId)->update(['validation_status' => 'Submitted for Validation']);
        $this->returnProductionForCorrection($financeOfficer, $slipId, $sourceId);
        $correction = DB::table('payroll_source_correction_requests')->where('payroll_slip_id', $slipId)->first();
        DB::table('payroll_slips')->where('id', $slipId)->update(['approval_status' => 'Approved']);

        $this->actingAs($productionClerk, 'web')
            ->putJson("/api/payroll-source-correction-requests/{$correction->id}", [
                'quantities' => $this->correctedQuantities(4),
                'reason' => 'Attempt to change an approved source.',
            ])
            ->assertConflict();

        $this->assertSame(1, (int) DB::table('production_box_records')->where('id', $sourceId)->value('class_a_big_hands'));
        $this->assertSame('awaiting_correction', DB::table('payroll_source_correction_requests')->where('id', $correction->id)->value('status'));
    }

    public function test_return_uses_role_assignments_and_notifies_only_active_production_clerks(): void
    {
        [$payrollPersonnel, $financeOfficer, $productionClerk, , $sourceId, $slipId] = $this->createManagerPricedPayroll();
        $inactiveProductionClerk = User::factory()->create(['role' => 'production_clerk', 'active' => false]);
        DB::table('payroll_slips')->where('id', $slipId)->update(['validation_status' => 'Submitted for Validation']);
        $this->convertUsersToRoleIdSchema();

        $this->actingAs($financeOfficer, 'web')
            ->putJson("/api/payroll-slips/{$slipId}/return", [
                'overall_result' => 'Not Matched',
                'discrepancies' => [
                    [
                        'key' => 'production',
                        'reason' => 'Correct the flagged production record.',
                        'source_records' => [[
                            'source_table' => 'production_box_records',
                            'source_record_id' => $sourceId,
                        ]],
                    ],
                    ['key' => 'labor', 'reason' => 'Review labor cost.'],
                    ['key' => 'other', 'reason' => 'Review other deductions.'],
                ],
            ])
            ->assertOk()
            ->assertJsonPath('validation_status', 'Returned for Correction');

        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Returned for Correction',
        ]);
        $this->assertDatabaseCount('payroll_source_correction_requests', 1);
        $this->assertSame(1, $productionClerk->notifications()->where('type', PayrollProductionCorrectionRequested::class)->count());
        $this->assertSame(0, $inactiveProductionClerk->notifications()->where('type', PayrollProductionCorrectionRequested::class)->count());
        $this->assertSame(1, $payrollPersonnel->notifications()->where('type', PayrollReturnedForCorrection::class)->count());
        $this->assertNull(DB::table('payroll_slip_production_sources')->where('payroll_slip_id', $slipId)->value('settled_at'));
    }

    #[DataProvider('nonProductionCorrectionAreas')]
    public function test_non_production_correction_returns_do_not_create_source_correction_requests(string $area): void
    {
        [$payrollPersonnel, $financeOfficer, $productionClerk, , , $slipId] = $this->createManagerPricedPayroll();
        DB::table('payroll_slips')->where('id', $slipId)->update(['validation_status' => 'Submitted for Validation']);

        $this->actingAs($financeOfficer, 'web')
            ->putJson("/api/payroll-slips/{$slipId}/return", [
                'overall_result' => 'Not Matched',
                'discrepancies' => [[
                    'key' => $area,
                    'reason' => "Review the {$area} amount.",
                ]],
            ])
            ->assertOk()
            ->assertJsonPath('validation_status', 'Returned for Correction');

        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Returned for Correction',
        ]);
        $this->assertSame(0, DB::table('payroll_source_correction_requests')->where('payroll_slip_id', $slipId)->count());
        $this->assertSame(0, $productionClerk->notifications()->where('type', PayrollProductionCorrectionRequested::class)->count());
        $this->assertSame(1, $payrollPersonnel->notifications()->where('type', PayrollReturnedForCorrection::class)->count());
    }

    /** @return array<string, array{string}> */
    public static function nonProductionCorrectionAreas(): array
    {
        return [
            'Labor Cost' => ['labor'],
            'Other Deductions' => ['other'],
        ];
    }

    public function test_database_failure_during_source_correction_return_is_logged_without_exposing_sql_details(): void
    {
        [$payrollPersonnel, $financeOfficer, , , $sourceId, $slipId] = $this->createManagerPricedPayroll();
        DB::table('payroll_slips')->where('id', $slipId)->update(['validation_status' => 'Submitted for Validation']);
        DB::unprepared("CREATE TRIGGER reject_source_correction BEFORE INSERT ON payroll_source_correction_requests BEGIN SELECT RAISE(ABORT, 'test role query failure'); END");

        $this->actingAs($financeOfficer, 'web')
            ->putJson("/api/payroll-slips/{$slipId}/return", [
                'overall_result' => 'Not Matched',
                'discrepancies' => [[
                    'key' => 'production',
                    'reason' => 'Correct the source record.',
                    'source_records' => [[
                        'source_table' => 'production_box_records',
                        'source_record_id' => $sourceId,
                    ]],
                ]],
            ])
            ->assertInternalServerError()
            ->assertJsonPath('message', 'The payroll could not be returned right now. Please try again or contact an administrator if the problem continues.')
            ->assertDontSee('SQLSTATE')
            ->assertDontSee('test role query failure');

        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Submitted for Validation',
        ]);
        $this->assertDatabaseCount('payroll_finance_assessment_batches', 0);
        $this->assertDatabaseCount('payroll_source_correction_requests', 0);
        $this->assertDatabaseCount('notifications', 0);
        $this->assertCount(0, $payrollPersonnel->notifications);
    }

    /** @return array{0: User, 1: User, 2: User, 3: int, 4: int, 5: int} */
    private function createManagerPricedPayroll(): array
    {
        $payrollPersonnel = User::factory()->create(['role' => 'payroll_personnel', 'active' => true]);
        $financeOfficer = User::factory()->create(['role' => 'finance_officer', 'active' => true]);
        $productionClerk = User::factory()->create(['role' => 'production_clerk', 'active' => true]);
        $manager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);

        $beneficiaryValues = [
            Schema::hasColumn('beneficiaries', 'beneficiary_code') ? 'beneficiary_code' : 'code' => 'BEN-SOURCE-CORRECTION-'.Str::upper(Str::random(6)),
            Schema::hasColumn('beneficiaries', 'name') ? 'name' : 'full_name' => 'Source Correction Beneficiary',
            Schema::hasColumn('beneficiaries', 'active') ? 'active' : 'is_active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ];
        $beneficiaryId = (int) DB::table('beneficiaries')->insertGetId($beneficiaryValues);
        $sourceId = (int) DB::table('production_box_records')->insertGetId([
            'record_no' => 'PBR-SOURCE-CORRECTION-'.Str::upper(Str::random(6)),
            'production_date' => '2026-11-19',
            'beneficiary_id' => $beneficiaryId,
            'class_a_big_hands' => 1,
            'class_a_small_hands' => 0,
            'class_a_cps' => 0,
            'class_b_big_hands' => 0,
            'class_b_small_hands' => 0,
            'class_b_cps' => 0,
            'special_product' => 0,
            'created_by' => $productionClerk->id,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $rateVersionId = (int) DB::table('payroll_box_rate_versions')->insertGetId([
            'version_id' => (string) Str::uuid(),
            'usd_to_php_rate' => '63.00000000',
            'class_a_big_hands_usd_price' => '2.000000',
            'class_a_small_hands_usd_price' => '1.000000',
            'class_a_cps_usd_price' => '1.000000',
            'class_b_big_hands_usd_price' => '1.000000',
            'class_b_small_hands_usd_price' => '1.000000',
            'class_b_cps_usd_price' => '1.000000',
            'special_usd_price' => '1.000000',
            'effective_date' => '2026-11-19',
            'created_by' => $manager->id,
            'created_by_name' => $manager->name,
            'change_reason' => 'Isolated source correction test fixture',
            'created_at' => now(),
        ]);
        DB::table('payroll_box_rate_effective_versions')->insert([
            'effective_date' => '2026-11-19',
            'active_version_id' => $rateVersionId,
        ]);

        $sourceReferences = [['source_table' => 'production_box_records', 'id' => $sourceId]];
        $preview = $this->actingAs($payrollPersonnel, 'web')
            ->postJson('/api/payroll-pricing-preview', [
                'beneficiary_id' => $beneficiaryId,
                'payroll_period' => 'November 16-30, 2026',
                'production_sources' => $sourceReferences,
            ])
            ->assertOk();
        $response = $this->actingAs($payrollPersonnel, 'web')
            ->postJson('/api/payroll-slips', [
                'slip_no' => 'BP-SOURCE-CORRECTION-TEST',
                'beneficiary_id' => $beneficiaryId,
                'beneficiary_name' => 'Source Correction Beneficiary',
                'production_sources' => $sourceReferences,
                'source_eligibility_fingerprint' => $preview->json('eligibility_fingerprint'),
                'payroll_period' => 'November 16-30, 2026',
                'previous_balance' => '0.00',
                'labor_cost' => '0.00',
                'other_deduction_items' => [],
                'validation_status' => 'Draft',
                'pricing_mode' => 'manager_usd',
            ]);
        $response->assertCreated();
        $slipId = (int) DB::table('payroll_slips')->where('slip_no', 'BP-SOURCE-CORRECTION-TEST')->value('id');

        return [$payrollPersonnel, $financeOfficer, $productionClerk, $beneficiaryId, $sourceId, $slipId];
    }

    private function sourceEligibilityFingerprint(User $payrollPersonnel, int $beneficiaryId, int $payrollSlipId, int $sourceId): string
    {
        return $this->actingAs($payrollPersonnel, 'web')
            ->postJson('/api/payroll-pricing-preview', [
                'beneficiary_id' => $beneficiaryId,
                'payroll_period' => 'November 16-30, 2026',
                'production_sources' => [['source_table' => 'production_box_records', 'id' => $sourceId]],
                'current_payroll_slip_id' => $payrollSlipId,
            ])
            ->assertOk()
            ->json('eligibility_fingerprint');
    }

    private function returnProductionForCorrection(User $financeOfficer, int $slipId, int $sourceId): void
    {
        $this->actingAs($financeOfficer, 'web')
            ->putJson("/api/payroll-slips/{$slipId}/return", [
                'overall_result' => 'Not Matched',
                'discrepancies' => [[
                    'key' => 'production',
                    'reason' => 'Verify the saved source quantities.',
                    'source_records' => [[
                        'source_table' => 'production_box_records',
                        'source_record_id' => $sourceId,
                    ]],
                ]],
            ])
            ->assertOk();
    }

    private function convertUsersToRoleIdSchema(): void
    {
        Schema::create('roles', function (Blueprint $table): void {
            $table->id();
            $table->string('code')->unique();
            $table->string('label');
        });
        Schema::table('users', function (Blueprint $table): void {
            $table->unsignedBigInteger('role_id')->nullable();
            $table->smallInteger('is_active')->default(1);
        });

        foreach (User::query()->get() as $user) {
            $roleCode = (string) $user->getAttribute('role');
            $roleId = DB::table('roles')->where('code', $roleCode)->value('id');
            if ($roleId === null) {
                $roleId = DB::table('roles')->insertGetId([
                    'code' => $roleCode,
                    'label' => str($roleCode)->replace('_', ' ')->title()->toString(),
                ]);
            }

            DB::table('users')->where('id', $user->getKey())->update([
                'role_id' => $roleId,
                'is_active' => (bool) $user->getAttribute('active') ? 1 : 0,
            ]);
        }

        Schema::table('users', function (Blueprint $table): void {
            $table->dropColumn(['role', 'active']);
        });
    }

    /** @return array<string, int> */
    private function correctedQuantities(int $classABigHands): array
    {
        return [
            'class_a_big_hands' => $classABigHands,
            'class_a_small_hands' => 0,
            'class_a_cps' => 0,
            'class_b_big_hands' => 0,
            'class_b_small_hands' => 0,
            'class_b_cps' => 0,
            'special_product' => 0,
        ];
    }

    private function normalizeTestDecimal(mixed $value): string
    {
        $decimal = (string) $value;
        if (str_contains($decimal, '.')) {
            $decimal = rtrim(rtrim($decimal, '0'), '.');
        }

        return $decimal === '' ? '0' : $decimal;
    }
}
