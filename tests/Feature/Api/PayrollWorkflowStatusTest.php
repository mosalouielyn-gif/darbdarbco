<?php

namespace Tests\Feature\Api;

use App\Models\User;
use App\Notifications\PayrollAwaitingApproval;
use App\Notifications\PayrollReturnedByManager;
use App\Notifications\PayrollReturnedForCorrection;
use App\Notifications\PayrollSubmittedForValidation;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PayrollWorkflowStatusTest extends TestCase
{
    use RefreshDatabase;

    private bool $managerRateFixtureCreated = false;

    #[DataProvider('privilegedStatuses')]
    public function test_payroll_personnel_cannot_create_a_slip_with_a_privileged_status(string $status): void
    {
        $this->actAs('payroll_personnel');

        $this->postJson('/api/payroll-slips', $this->payrollPayload($status))
            ->assertUnprocessable()
            ->assertJsonValidationErrors('validation_status');

        $this->assertDatabaseCount('payroll_slips', 0);
    }

    public static function privilegedStatuses(): array
    {
        return [
            'validated' => ['Validated'],
            'approved' => ['Approved'],
            'arbitrary status' => ['Anything Else'],
        ];
    }

    public function test_new_payroll_must_be_created_as_a_draft_before_submission(): void
    {
        $this->actAs('payroll_personnel');

        $this->postJson('/api/payroll-slips', $this->payrollPayload('Submitted for Validation'))
            ->assertUnprocessable()
            ->assertJsonPath('message', 'New payroll slips must be saved as Draft before they can be submitted for validation.');

        $this->assertDatabaseCount('payroll_slips', 0);
    }

    public function test_forged_approval_status_is_ignored_when_a_draft_is_created_or_updated(): void
    {
        $this->actAs('payroll_personnel');
        $payload = $this->payrollPayload('Draft');
        $payload['approval_status'] = 'Approved';

        $created = $this->postJson('/api/payroll-slips', $payload)
            ->assertCreated()
            ->assertJsonPath('approval_status', 'Pending Approval');

        $updatedPayload = $payload;
        $updatedPayload['approval_status'] = 'Approved';
        $updated = $this->putJson('/api/payroll-slips/'.$created->json('id'), $updatedPayload)
            ->assertOk()
            ->assertJsonPath('validation_status', 'Draft')
            ->assertJsonPath('approval_status', 'Pending Approval');

        $this->assertDatabaseHas('payroll_slips', [
            'id' => $updated->json('id'),
            'validation_status' => 'Draft',
            'approval_status' => 'Pending Approval',
        ]);
    }

    public function test_payroll_date_is_generated_on_creation_and_preserved_when_a_draft_is_updated(): void
    {
        $this->actAs('payroll_personnel');
        $this->travelTo(Carbon::parse('2026-12-06 09:30:00', 'Asia/Manila'));
        $payload = $this->payrollPayload('Draft');
        $payload['created_at'] = '2020-01-02 03:04:05';

        $created = $this->postJson('/api/payroll-slips', $payload)
            ->assertCreated()
            ->json();
        $createdAt = (string) DB::table('payroll_slips')->where('id', $created['id'])->value('created_at');

        $this->assertSame(
            '2026-12-06 09:30:00',
            Carbon::parse($createdAt, 'Asia/Manila')->format('Y-m-d H:i:s'),
        );
        $this->assertSame($createdAt, (string) $created['created_at']);
        $this->assertSame($createdAt, (string) $created['payroll_date']);

        $this->travelTo(Carbon::parse('2026-12-07 11:45:00', 'Asia/Manila'));
        $updated = $this->putJson(
            '/api/payroll-slips/'.$created['id'],
            $this->payrollPayload('Draft', (int) $created['beneficiary_id'], (int) $created['id']),
        )->assertOk()->json();
        $updatedAt = (string) DB::table('payroll_slips')->where('id', $created['id'])->value('updated_at');

        $this->assertSame($createdAt, (string) $updated['created_at']);
        $this->assertSame(
            '2026-12-07 11:45:00',
            Carbon::parse($updatedAt, 'Asia/Manila')->format('Y-m-d H:i:s'),
        );

        $this->travelBack();
    }

    public function test_payroll_date_falls_back_to_creation_audit_when_payroll_timestamp_column_is_unavailable(): void
    {
        $this->actAs('payroll_personnel');
        $this->travelTo(Carbon::parse('2026-12-06 14:15:00', 'Asia/Manila'));
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))
            ->assertCreated()
            ->json();
        DB::table('payroll_slips')->where('id', $created['id'])->update(['created_at' => null]);

        $payrollSlips = $this->getJson('/api/app-data?role=payroll_personnel')
            ->assertOk()
            ->json('payrollSlips');
        $payrollSlip = collect($payrollSlips)->firstWhere('id', $created['id']);

        $this->assertNotNull($payrollSlip);
        $this->assertSame(
            '2026-12-06',
            Carbon::parse($payrollSlip['payroll_date'], 'Asia/Manila')->format('Y-m-d'),
        );

        $this->travelBack();
    }

    public function test_payroll_personnel_cannot_change_a_draft_directly_to_validated_or_approved(): void
    {
        $this->actAs('payroll_personnel');
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))->assertCreated();
        $payload = $this->payrollPayload('Validated');
        $payload['approval_status'] = 'Approved';

        $this->putJson('/api/payroll-slips/'.$created->json('id'), $payload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('validation_status');

        $this->assertDatabaseHas('payroll_slips', [
            'id' => $created->json('id'),
            'validation_status' => 'Draft',
            'approval_status' => 'Pending Approval',
        ]);
    }

    public function test_already_submitted_payroll_cannot_be_submitted_twice(): void
    {
        $this->actAs('payroll_personnel');
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))->assertCreated();
        $slipId = (int) $created->json('id');

        $this->submitPayrollSlip($slipId)->assertOk();
        $this->putJson("/api/payroll-slips/{$slipId}/submit", [])
            ->assertUnprocessable()
            ->assertJsonPath('message', 'Only Draft or returned payroll slips can be submitted for validation.');

        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Submitted for Validation',
        ]);
    }

    public function test_successful_submission_notifies_only_active_finance_officers_with_saved_payroll_details(): void
    {
        $payrollUser = $this->actAs('payroll_personnel');
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))->assertCreated();
        $slipId = (int) $created->json('id');
        $financeOfficer = User::factory()->create(['role' => 'finance_officer', 'active' => true]);
        $secondFinanceOfficer = User::factory()->create(['role' => 'finance_officer', 'active' => true]);
        $inactiveFinanceOfficer = User::factory()->create(['role' => 'finance_officer', 'active' => false]);
        $manager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);

        $this->assertDatabaseCount('notifications', 0);

        $submitted = $this->putJson("/api/payroll-slips/{$slipId}/submit", [
            'source_eligibility_fingerprint' => $this->sourceEligibilityFingerprintForSlip($slipId),
            'user_id' => $financeOfficer->id,
            'user_name' => 'Forged submitter',
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Submitted for Validation')
            ->json();

        $notification = $financeOfficer->notifications()->firstOrFail();
        $this->assertDatabaseCount('notifications', 2);
        $this->assertSame(PayrollSubmittedForValidation::class, $notification->type);
        $this->assertSame('Payroll Submitted for Validation', $notification->data['title']);
        $this->assertSame($slipId, $notification->data['payroll_slip_id']);
        $this->assertSame($submitted['slip_no'], $notification->data['slip_no']);
        $this->assertSame($submitted['beneficiary_id'], $notification->data['beneficiary_id']);
        $this->assertSame($submitted['beneficiary_name'], $notification->data['beneficiary_name']);
        $this->assertSame($payrollUser->id, $notification->data['submitter_id']);
        $this->assertSame($payrollUser->name, $notification->data['submitter_name']);
        $this->assertSame('Submitted for Validation', $notification->data['status']);
        $this->assertSame('A payroll slip is awaiting Finance Officer validation.', $notification->data['message']);
        $this->assertSame(
            Carbon::parse($submitted['submitted_at'])->toIso8601String(),
            $notification->data['submitted_at'],
        );
        $this->assertNotNull($notification->created_at);
        $this->assertSame($notification->data, $secondFinanceOfficer->notifications()->firstOrFail()->data);
        $this->assertCount(0, $inactiveFinanceOfficer->notifications);
        $this->assertCount(0, $manager->notifications);

        $this->actingAs($payrollUser, 'web')->getJson('/api/restock-request-notifications')
            ->assertOk()
            ->assertJsonPath('notifications', []);
        $this->patchJson("/api/restock-request-notifications/{$notification->id}/read")->assertNotFound();
        $this->assertNull($financeOfficer->notifications()->findOrFail($notification->id)->read_at);

        $this->actingAs($financeOfficer, 'web')->getJson('/api/restock-request-notifications')
            ->assertOk()
            ->assertJsonPath('unread_count', 1)
            ->assertJsonPath('notifications.0.type', PayrollSubmittedForValidation::class)
            ->assertJsonPath('notifications.0.data.payroll_slip_id', $slipId)
            ->assertJsonPath('notifications.0.data.slip_no', $submitted['slip_no'])
            ->assertJsonPath('notifications.0.data.beneficiary_name', $submitted['beneficiary_name']);
        $this->patchJson("/api/restock-request-notifications/{$notification->id}/read")->assertNoContent();

        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Submitted for Validation',
        ]);
    }

    public function test_draft_and_duplicate_submission_attempts_do_not_create_extra_notifications(): void
    {
        $this->actAs('payroll_personnel');
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))->assertCreated();
        $slipId = (int) $created->json('id');
        User::factory()->create(['role' => 'finance_officer', 'active' => true]);

        $this->submitPayrollSlip($slipId)->assertOk();
        $this->assertDatabaseCount('notifications', 1);

        $this->putJson("/api/payroll-slips/{$slipId}/submit", [])
            ->assertUnprocessable()
            ->assertJsonPath('message', 'Only Draft or returned payroll slips can be submitted for validation.');
        $duplicateUpdatePayload = $this->payrollPayload('Submitted for Validation', (int) $created->json('beneficiary_id'), $slipId);
        $this->putJson("/api/payroll-slips/{$slipId}", $duplicateUpdatePayload)->assertUnprocessable();

        $this->assertDatabaseCount('notifications', 1);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Submitted for Validation',
        ]);
    }

    public function test_successful_finance_validation_notifies_active_managers_and_exposes_a_reviewable_payroll(): void
    {
        $this->actAs('payroll_personnel');
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))->assertCreated();
        $slipId = (int) $created->json('id');
        $activeManager = User::query()->where('role', 'manager_admin')->where('active', true)->firstOrFail();
        $secondActiveManager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $inactiveManager = User::factory()->create(['role' => 'manager_admin', 'active' => false]);
        $financeOfficer = User::factory()->create(['name' => 'Finance Reviewer', 'role' => 'finance_officer', 'active' => true]);

        $this->assertSame(0, $activeManager->notifications()->where('type', PayrollAwaitingApproval::class)->count());
        $this->submitPayrollSlip($slipId)->assertOk()
            ->assertJsonPath('validation_status', 'Submitted for Validation');
        $this->assertSame(0, $activeManager->notifications()->where('type', PayrollAwaitingApproval::class)->count());

        $validated = $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/validate", [
            'manual_assessments' => $this->financeAssessments(),
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Validated')
            ->assertJsonPath('approval_status', 'Pending Manager Approval')
            ->json();

        $this->assertManagerPayrollApprovalNotification($activeManager, $validated, $financeOfficer);
        $this->assertManagerPayrollApprovalNotification($secondActiveManager, $validated, $financeOfficer);
        $this->assertCount(0, $inactiveManager->notifications()->where('type', PayrollAwaitingApproval::class)->get());
        $this->assertCount(0, $financeOfficer->notifications()->where('type', PayrollAwaitingApproval::class)->get());

        $managerNotification = $activeManager->notifications()->where('type', PayrollAwaitingApproval::class)->firstOrFail();
        $this->actingAs($activeManager, 'web')->getJson('/api/restock-request-notifications')
            ->assertOk()
            ->assertJsonPath('unread_count', 1)
            ->assertJsonPath('notifications.0.id', $managerNotification->id)
            ->assertJsonPath('notifications.0.data.title', 'Payroll Awaiting Approval')
            ->assertJsonPath('notifications.0.data.payroll_slip_id', $slipId)
            ->assertJsonPath('notifications.0.data.status', 'Pending Manager Approval');

        $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/validate", [
            'manual_assessments' => $this->financeAssessments(),
        ])->assertUnprocessable();
        $this->assertSame(1, $activeManager->notifications()->where('type', PayrollAwaitingApproval::class)->count());
        $this->assertSame(1, $secondActiveManager->notifications()->where('type', PayrollAwaitingApproval::class)->count());
    }

    public function test_manager_return_routes_to_finance_and_revalidation_returns_payroll_to_manager(): void
    {
        $payrollPersonnel = $this->actAs('payroll_personnel');
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))->assertCreated();
        $slipId = (int) $created->json('id');
        $manager = User::query()->where('role', 'manager_admin')->where('active', true)->firstOrFail();
        $financeOfficer = User::factory()->create(['role' => 'finance_officer', 'active' => true]);
        $secondFinanceOfficer = User::factory()->create(['role' => 'finance_officer', 'active' => true]);

        $this->submitPayrollSlip($slipId)->assertOk();
        $submissionNotice = $financeOfficer->notifications()->where('type', PayrollSubmittedForValidation::class)->firstOrFail();
        $validated = $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/validate", [
            'manual_assessments' => $this->financeAssessments(),
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Validated')
            ->json();
        $firstNotice = $manager->notifications()->where('type', PayrollAwaitingApproval::class)->firstOrFail();
        $pricingSnapshotsBeforeReturn = DB::table('payroll_source_pricing_snapshots')
            ->whereIn('payroll_slip_production_source_id', DB::table('payroll_slip_production_sources')->where('payroll_slip_id', $slipId)->pluck('id'))
            ->orderBy('id')
            ->get(['id', 'revision_number', 'usd_to_php_rate_snapshot', 'source_gross_php'])
            ->map(static fn (object $snapshot): array => (array) $snapshot)
            ->all();

        $returned = $this->actingAs($manager, 'web')->putJson("/api/payroll-slips/{$slipId}/manager-return", [
            'reason' => 'Please review the payroll information and production records.',
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Submitted for Validation')
            ->assertJsonPath('approval_status', 'Pending Approval')
            ->assertJsonPath('validated_by', null)
            ->assertJsonPath('validated_at', null)
            ->assertJsonPath('return_category', 'Manager Review')
            ->assertJsonPath('return_reason', 'Please review the payroll information and production records.')
            ->assertJsonPath('returned_by', $manager->id)
            ->json();
        $this->assertNotNull($returned['returned_at']);
        $this->assertSame($manager->name, $returned['returned_by_name']);
        $this->assertSame($validated['gross_amount'], $returned['gross_amount']);
        $this->assertSame($validated['total_deductions'], $returned['total_deductions']);
        $this->assertSame($validated['net_amount'], $returned['net_amount']);
        $this->assertSame(
            $pricingSnapshotsBeforeReturn,
            DB::table('payroll_source_pricing_snapshots')
                ->whereIn('payroll_slip_production_source_id', DB::table('payroll_slip_production_sources')->where('payroll_slip_id', $slipId)->pluck('id'))
                ->orderBy('id')
                ->get(['id', 'revision_number', 'usd_to_php_rate_snapshot', 'source_gross_php'])
                ->map(static fn (object $snapshot): array => (array) $snapshot)
                ->all(),
        );
        $this->assertSame(0, DB::table('credit_deductions')->where('payroll_slip_id', $slipId)->count());
        $this->assertNull(DB::table('payroll_slip_production_sources')->where('payroll_slip_id', $slipId)->value('settled_at'));

        $resolvedFirstNotice = $manager->notifications()->findOrFail($firstNotice->id);
        $this->assertSame('Returned for Finance Review', $resolvedFirstNotice->data['status']);
        $this->assertNotNull($resolvedFirstNotice->read_at);
        $this->assertSame('Validated', $financeOfficer->notifications()->findOrFail($submissionNotice->id)->data['status']);
        $this->assertNotNull($financeOfficer->notifications()->findOrFail($submissionNotice->id)->read_at);
        $this->assertCount(0, $payrollPersonnel->notifications()->where('type', PayrollReturnedByManager::class)->get());

        $financeNotice = $financeOfficer->notifications()->where('type', PayrollReturnedByManager::class)->firstOrFail();
        $this->assertSame('Payroll Returned by Manager', $financeNotice->data['title']);
        $this->assertSame($slipId, $financeNotice->data['payroll_slip_id']);
        $this->assertSame($returned['slip_no'], $financeNotice->data['slip_no']);
        $this->assertSame($returned['beneficiary_name'], $financeNotice->data['beneficiary_name']);
        $this->assertSame($returned['payroll_period'], $financeNotice->data['payroll_period']);
        $this->assertSame($manager->name, $financeNotice->data['manager_name']);
        $this->assertSame($returned['return_reason'], $financeNotice->data['reason']);
        $this->assertTrue(Carbon::parse($returned['returned_at'])->equalTo(Carbon::parse($financeNotice->data['returned_at'])));
        $this->assertSame('Returned for Finance Review', $financeNotice->data['status']);
        $this->assertSame($financeNotice->data, $secondFinanceOfficer->notifications()->where('type', PayrollReturnedByManager::class)->firstOrFail()->data);

        $this->actingAs($financeOfficer, 'web')->getJson('/api/app-data')
            ->assertOk()
            ->assertJsonPath('payrollSlips.0.id', $slipId)
            ->assertJsonPath('payrollSlips.0.validation_status', 'Submitted for Validation')
            ->assertJsonPath('payrollSlips.0.return_category', 'Manager Review')
            ->assertJsonPath('payrollSlips.0.return_reason', $returned['return_reason']);

        $secondValidation = $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/validate", [
            'manual_assessments' => $this->financeAssessments(),
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Validated')
            ->json();
        $resolvedFinanceNotice = $financeOfficer->notifications()->findOrFail($financeNotice->id);
        $this->assertSame('Validated', $resolvedFinanceNotice->data['status']);
        $this->assertNotNull($resolvedFinanceNotice->read_at);

        $notices = $manager->notifications()->where('type', PayrollAwaitingApproval::class)->orderBy('created_at')->get();
        $this->assertCount(2, $notices);
        $this->assertSame('Returned for Finance Review', $notices[0]->data['status']);
        $this->assertSame('Pending Manager Approval', $notices[1]->data['status']);
        $this->assertTrue(Carbon::parse($secondValidation['validated_at'])->equalTo(Carbon::parse($notices[1]->data['validated_at'])));
        $this->assertNull($notices[1]->read_at);

        $this->actingAs($manager, 'web')->putJson("/api/payroll-slips/{$slipId}/manager-approve", [])->assertOk()
            ->assertJsonPath('approval_status', 'Approved');
        $this->assertNotNull(DB::table('payroll_slip_production_sources')->where('payroll_slip_id', $slipId)->value('settled_at'));
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Validated',
            'approval_status' => 'Approved',
        ]);
    }

    public function test_manager_returned_payroll_can_be_returned_for_correction_and_complete_repeated_review_cycles(): void
    {
        $payrollPersonnel = $this->actAs('payroll_personnel');
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))->assertCreated();
        $slipId = (int) $created->json('id');
        $beneficiaryId = (int) $created->json('beneficiary_id');
        $manager = User::query()->where('role', 'manager_admin')->where('active', true)->firstOrFail();
        $financeOfficer = User::factory()->create(['role' => 'finance_officer', 'active' => true]);

        $this->submitPayrollSlip($slipId)->assertOk();
        $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/validate", [
            'manual_assessments' => $this->financeAssessments(),
        ])->assertOk()->assertJsonPath('validation_status', 'Validated');
        $this->putJson("/api/payroll-slips/{$slipId}/return", [
            'overall_result' => 'Not Matched',
            'discrepancies' => [
                ['key' => 'other', 'reason' => 'Review the authorized deduction details.'],
            ],
        ])->assertUnprocessable();
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Validated',
        ]);

        $firstManagerReturn = $this->actingAs($manager, 'web')->putJson("/api/payroll-slips/{$slipId}/manager-return", [
            'reason' => 'Please review the payroll information.',
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Submitted for Validation')
            ->assertJsonPath('return_category', 'Manager Review')
            ->json();
        $firstFinanceReturnNotice = $financeOfficer->notifications()
            ->where('type', PayrollReturnedByManager::class)
            ->firstOrFail();
        $this->assertSame('Returned for Finance Review', $firstFinanceReturnNotice->data['status']);

        $firstCorrectionReturn = $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/return", [
            'overall_result' => 'Not Matched',
            'discrepancies' => [
                ['key' => 'other', 'reason' => 'Review the authorized deduction details.'],
            ],
            'remarks' => 'Please correct the authorized deduction details.',
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Returned for Correction')
            ->assertJsonPath('return_category', 'Finance assessment discrepancies')
            ->json();

        $resolvedManagerReturnNotice = $financeOfficer->notifications()->findOrFail($firstFinanceReturnNotice->id);
        $this->assertSame('Returned for Correction', $resolvedManagerReturnNotice->data['status']);
        $this->assertSame('Payroll Sent for Correction', $resolvedManagerReturnNotice->data['title']);
        $this->assertNotNull($resolvedManagerReturnNotice->read_at);
        $this->assertSame('Please review the payroll information.', $resolvedManagerReturnNotice->data['reason']);
        $this->assertSame('Please correct the authorized deduction details.', $firstCorrectionReturn['return_remarks']);

        $correctionNotice = $payrollPersonnel->notifications()
            ->where('type', PayrollReturnedForCorrection::class)
            ->firstOrFail();
        $this->assertSame('Returned for Correction', $correctionNotice->data['status']);
        $this->assertSame($slipId, $correctionNotice->data['payroll_slip_id']);
        $this->assertSame(1, $correctionNotice->data['correction_area_count']);
        $this->assertSame($financeOfficer->name, $correctionNotice->data['finance_officer_name']);
        $this->assertSame('Please review the payroll information.', $firstFinanceReturnNotice->data['reason']);
        $this->assertNull(DB::table('payroll_slip_production_sources')->where('payroll_slip_id', $slipId)->value('settled_at'));
        $this->assertDatabaseCount('credit_deductions', 0);

        $resubmitted = $this->actingAs($payrollPersonnel, 'web')->putJson(
            "/api/payroll-slips/{$slipId}",
            $this->payrollPayload('Submitted for Validation', $beneficiaryId, $slipId),
        )->assertOk()
            ->assertJsonPath('validation_status', 'Submitted for Validation')
            ->json();
        $this->assertSame(1, (int) $resubmitted['resubmission_count']);

        $revalidated = $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/validate", [
            'manual_assessments' => $this->financeAssessments(),
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Validated')
            ->assertJsonPath('approval_status', 'Pending Manager Approval')
            ->json();
        $firstManagerApprovalNotice = $manager->notifications()
            ->where('type', PayrollAwaitingApproval::class)
            ->get()
            ->first(static fn ($notice): bool => ($notice->data['status'] ?? null) === 'Pending Manager Approval');
        $this->assertNotNull($firstManagerApprovalNotice);
        $this->assertSame('Pending Manager Approval', $firstManagerApprovalNotice->data['status']);

        $secondManagerReturn = $this->actingAs($manager, 'web')->putJson("/api/payroll-slips/{$slipId}/manager-return", [
            'reason' => 'Please confirm the corrected payroll before approval.',
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Submitted for Validation')
            ->assertJsonPath('return_category', 'Manager Review')
            ->json();
        $secondFinanceReturnNotice = $financeOfficer->notifications()
            ->where('type', PayrollReturnedByManager::class)
            ->get()
            ->first(static fn ($notice): bool => ($notice->data['status'] ?? null) === 'Returned for Finance Review');
        $this->assertNotNull($secondFinanceReturnNotice);
        $this->assertSame('Returned for Finance Review', $secondFinanceReturnNotice->data['status']);

        $secondValidation = $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/validate", [
            'manual_assessments' => $this->financeAssessments(),
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Validated')
            ->assertJsonPath('approval_status', 'Pending Manager Approval')
            ->json();

        $approvalNotices = $manager->notifications()->where('type', PayrollAwaitingApproval::class)->get();
        $this->assertCount(3, $approvalNotices);
        $this->assertSame(2, $approvalNotices->filter(static fn ($notice): bool => ($notice->data['status'] ?? null) === 'Returned for Finance Review')->count());
        $latestApprovalNotice = $approvalNotices->first(static fn ($notice): bool => ($notice->data['status'] ?? null) === 'Pending Manager Approval');
        $this->assertNotNull($latestApprovalNotice);
        $this->assertTrue(Carbon::parse($secondValidation['validated_at'])->equalTo(Carbon::parse($latestApprovalNotice->data['validated_at'])));
        $this->assertSame($firstManagerReturn['return_reason'], $resolvedManagerReturnNotice->data['reason']);
        $this->assertSame($secondManagerReturn['return_reason'], $secondFinanceReturnNotice->data['reason']);
        $this->assertSame(4, (int) DB::table('payroll_finance_assessment_batches')->where('payroll_slip_id', $slipId)->count());
        $this->assertDatabaseCount('credit_deductions', 0);
        $this->assertNull(DB::table('payroll_slip_production_sources')->where('payroll_slip_id', $slipId)->value('settled_at'));

        $this->actingAs($manager, 'web')->putJson("/api/payroll-slips/{$slipId}/manager-approve", [])->assertOk()
            ->assertJsonPath('approval_status', 'Approved');
        $this->assertSame('Approved', $latestApprovalNotice->refresh()->data['status']);
        $this->assertNotNull($latestApprovalNotice->read_at);
        $this->assertNotNull(DB::table('payroll_slip_production_sources')->where('payroll_slip_id', $slipId)->value('settled_at'));
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Validated',
            'approval_status' => 'Approved',
        ]);
    }

    public function test_manager_return_notification_failure_rolls_back_return_without_leaking_sql_error(): void
    {
        $this->actAs('payroll_personnel');
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))->assertCreated();
        $slipId = (int) $created->json('id');
        $manager = User::query()->where('role', 'manager_admin')->where('active', true)->firstOrFail();
        $financeOfficer = User::factory()->create(['role' => 'finance_officer', 'active' => true]);

        $this->submitPayrollSlip($slipId)->assertOk();
        $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/validate", [
            'manual_assessments' => $this->financeAssessments(),
        ])->assertOk();
        $notificationCountBeforeReturn = DB::table('notifications')->count();
        DB::unprepared("CREATE TRIGGER reject_manager_return_notification BEFORE INSERT ON notifications WHEN NEW.type = 'App\\Notifications\\PayrollReturnedByManager' BEGIN SELECT RAISE(ABORT, 'test manager return notification failure'); END");

        $this->actingAs($manager, 'web')->putJson("/api/payroll-slips/{$slipId}/manager-return", [
            'reason' => 'Please recheck this payroll.',
        ])->assertInternalServerError()
            ->assertJsonPath('message', 'Unable to return this payroll right now. Please try again. If the problem continues, contact support.')
            ->assertDontSee('SQLSTATE')
            ->assertDontSee('notifications');

        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Validated',
            'approval_status' => 'Pending Manager Approval',
            'return_reason' => null,
        ]);
        $this->assertSame($notificationCountBeforeReturn, DB::table('notifications')->count());
        $this->assertSame(0, $financeOfficer->notifications()->where('type', PayrollReturnedByManager::class)->count());
        $this->assertSame(0, DB::table('audit_logs')->where('module', 'Payroll')->where('action', 'Returned')->count());
    }

    public function test_failed_manager_notification_insert_rolls_back_finance_validation(): void
    {
        $this->actAs('payroll_personnel');
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))->assertCreated();
        $slipId = (int) $created->json('id');
        $financeOfficer = User::factory()->create(['role' => 'finance_officer', 'active' => true]);
        $this->submitPayrollSlip($slipId)->assertOk();
        DB::unprepared("CREATE TRIGGER reject_manager_approval_notification BEFORE INSERT ON notifications WHEN NEW.type = 'App\\Notifications\\PayrollAwaitingApproval' BEGIN SELECT RAISE(ABORT, 'test notification failure'); END");

        $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/validate", [
            'manual_assessments' => $this->financeAssessments(),
        ])->assertInternalServerError();

        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Submitted for Validation',
            'approval_status' => 'Pending Approval',
        ]);
        $this->assertDatabaseCount('payroll_finance_assessment_batches', 0);
        $this->assertDatabaseCount('notifications', 1);
        $this->assertSame(0, User::query()->where('role', 'manager_admin')->firstOrFail()->notifications()->where('type', PayrollAwaitingApproval::class)->count());
    }

    public function test_returning_a_payroll_notifies_its_preparer_and_closes_stale_validation_notices(): void
    {
        $payrollPersonnel = $this->actAs('payroll_personnel');
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))->assertCreated();
        $slipId = (int) $created->json('id');
        $financeOfficer = User::factory()->create([
            'name' => 'Finance Reviewer',
            'role' => 'finance_officer',
            'active' => true,
        ]);
        $this->submitPayrollSlip($slipId)->assertOk();

        $submittedNotification = $financeOfficer->notifications()->firstOrFail();
        $returned = $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/return", [
            'overall_result' => 'Not Matched',
            'discrepancies' => [
                ['key' => 'payroll_information', 'reason' => 'Review the payroll information.'],
                ['key' => 'labor', 'reason' => 'Confirm the saved labor cost.'],
            ],
            'remarks' => 'Please review both areas.',
        ])->assertOk()
            ->assertJsonPath('validation_status', 'Returned for Correction')
            ->json();

        $returnNotification = $payrollPersonnel->notifications()->firstOrFail();
        $this->assertDatabaseCount('notifications', 2);
        $this->assertSame(PayrollReturnedForCorrection::class, $returnNotification->type);
        $this->assertSame('Payroll Returned for Correction', $returnNotification->data['title']);
        $this->assertSame($slipId, $returnNotification->data['payroll_slip_id']);
        $this->assertSame($created->json('slip_no'), $returnNotification->data['slip_no']);
        $this->assertSame($created->json('beneficiary_name'), $returnNotification->data['beneficiary_name']);
        $this->assertSame(2, $returnNotification->data['correction_area_count']);
        $this->assertSame($financeOfficer->name, $returnNotification->data['finance_officer_name']);
        $this->assertSame(
            Carbon::parse($returned['returned_at'])->toIso8601String(),
            $returnNotification->data['returned_at'],
        );
        $this->assertSame('Returned for Correction', $returnNotification->data['status']);

        $resolvedSubmission = $financeOfficer->notifications()->findOrFail($submittedNotification->id);
        $this->assertSame('Payroll No Longer Awaiting Validation', $resolvedSubmission->data['title']);
        $this->assertSame('Returned for Correction', $resolvedSubmission->data['status']);
        $this->assertSame($financeOfficer->name, $resolvedSubmission->data['returned_by_name']);
        $this->assertNotNull($resolvedSubmission->read_at);

        $this->actingAs($payrollPersonnel, 'web')->getJson('/api/restock-request-notifications')
            ->assertOk()
            ->assertJsonPath('unread_count', 1)
            ->assertJsonPath('notifications.0.type', PayrollReturnedForCorrection::class)
            ->assertJsonPath('notifications.0.data.title', 'Payroll Returned for Correction')
            ->assertJsonPath('notifications.0.data.correction_area_count', 2)
            ->assertJsonPath('notifications.0.data.payroll_slip_id', $slipId);
        $this->patchJson("/api/restock-request-notifications/{$returnNotification->id}/read")->assertNoContent();
        $this->getJson('/api/restock-request-notifications')->assertOk()->assertJsonPath('unread_count', 0);

        $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/return", [
            'overall_result' => 'Not Matched',
            'discrepancies' => [['key' => 'production', 'reason' => 'Review source quantities.']],
        ])->assertUnprocessable();
        $this->assertDatabaseCount('notifications', 2);

        $this->submitPayrollSlip($slipId)->assertOk();
        $this->assertDatabaseCount('notifications', 3);
        $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/return", [
            'category' => 'Correction',
            'reason' => 'Review the production record again.',
            'manual_assessments' => $this->financeAssessments('beneficiary'),
        ])->assertOk();

        $this->assertDatabaseCount('notifications', 4);
        $this->assertCount(2, $payrollPersonnel->notifications()->where('type', PayrollReturnedForCorrection::class)->get());
        $this->assertEqualsCanonicalizing(
            [1, 2],
            $payrollPersonnel->notifications()
                ->where('type', PayrollReturnedForCorrection::class)
                ->get()
                ->pluck('data.correction_area_count')
                ->all(),
        );
    }

    public function test_return_notification_insert_failure_rolls_back_the_return_and_stale_notice_update(): void
    {
        $payrollPersonnel = $this->actAs('payroll_personnel');
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))->assertCreated();
        $slipId = (int) $created->json('id');
        $financeOfficer = User::factory()->create(['role' => 'finance_officer', 'active' => true]);
        $this->submitPayrollSlip($slipId)->assertOk();
        $submittedNotification = $financeOfficer->notifications()->firstOrFail();
        DB::unprepared("CREATE TRIGGER reject_return_notification BEFORE INSERT ON notifications WHEN NEW.type = 'App\\Notifications\\PayrollReturnedForCorrection' BEGIN SELECT RAISE(ABORT, 'test notification failure'); END");

        $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/return", [
            'category' => 'Correction',
            'reason' => 'Please review the saved production record.',
            'manual_assessments' => $this->financeAssessments('beneficiary'),
        ])->assertInternalServerError();

        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Submitted for Validation',
        ]);
        $this->assertDatabaseCount('payroll_finance_assessment_batches', 0);
        $this->assertDatabaseCount('notifications', 1);
        $this->assertSame('Submitted for Validation', $financeOfficer->notifications()->findOrFail($submittedNotification->id)->data['status']);
        $this->assertNull($financeOfficer->notifications()->findOrFail($submittedNotification->id)->read_at);
        $this->assertCount(0, $payrollPersonnel->notifications);
    }

    public function test_corrected_resubmission_through_update_creates_one_new_submission_notification(): void
    {
        $payrollUser = $this->actAs('payroll_personnel');
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))->assertCreated();
        $slipId = (int) $created->json('id');
        $originalCreatedAt = (string) DB::table('payroll_slips')->where('id', $slipId)->value('created_at');
        $financeOfficer = User::factory()->create(['role' => 'finance_officer', 'active' => true]);
        $this->submitPayrollSlip($slipId)->assertOk();

        $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/return", [
            'category' => 'Correction',
            'reason' => 'Please review the payroll details.',
            'manual_assessments' => $this->financeAssessments('beneficiary'),
        ])->assertOk()->assertJsonPath('validation_status', 'Returned for Correction');
        $this->assertDatabaseCount('notifications', 2);

        $resubmitted = $this->actingAs($payrollUser, 'web')->putJson(
            "/api/payroll-slips/{$slipId}",
            $this->payrollPayload('Submitted for Validation', (int) $created->json('beneficiary_id'), $slipId),
        )->assertOk()->assertJsonPath('validation_status', 'Submitted for Validation');

        $this->assertDatabaseCount('notifications', 3);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Submitted for Validation',
            'resubmission_count' => 1,
        ]);
        $this->assertSame($originalCreatedAt, (string) DB::table('payroll_slips')->where('id', $slipId)->value('created_at'));
        $notifications = $financeOfficer->notifications()->get();
        $this->assertCount(2, $notifications);
        $this->assertContains(
            Carbon::parse($resubmitted->json('submitted_at'))->toIso8601String(),
            $notifications->pluck('data.submitted_at')->all(),
        );
        $this->assertSame($payrollUser->name, $notifications->last()->data['submitter_name']);
    }

    public function test_returned_payroll_resubmitted_through_submit_action_notifies_once_for_the_new_cycle(): void
    {
        $this->actAs('payroll_personnel');
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))->assertCreated();
        $slipId = (int) $created->json('id');
        $financeOfficer = User::factory()->create(['role' => 'finance_officer', 'active' => true]);
        $this->submitPayrollSlip($slipId)->assertOk();

        $this->actingAs($financeOfficer, 'web')->putJson("/api/payroll-slips/{$slipId}/return", [
            'category' => 'Correction',
            'reason' => 'Please correct the production review.',
            'manual_assessments' => $this->financeAssessments('beneficiary'),
        ])->assertOk()->assertJsonPath('validation_status', 'Returned for Correction');
        $this->assertDatabaseCount('notifications', 2);

        $this->actAs('payroll_personnel');
        $this->submitPayrollSlip($slipId)->assertOk()
            ->assertJsonPath('validation_status', 'Submitted for Validation');
        $this->assertDatabaseCount('notifications', 3);

        $this->putJson("/api/payroll-slips/{$slipId}/submit", [])->assertUnprocessable();
        $this->assertDatabaseCount('notifications', 3);
        $this->assertCount(2, $financeOfficer->notifications);
    }

    public function test_invalid_submission_does_not_notify_finance_or_change_draft_status(): void
    {
        $this->actAs('payroll_personnel');
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))->assertCreated();
        User::factory()->create(['role' => 'finance_officer', 'active' => true]);
        DB::table('payroll_slips')->where('id', $created->json('id'))->update(['gross_amount' => 999]);

        $this->putJson('/api/payroll-slips/'.$created->json('id').'/submit', [])->assertUnprocessable();

        $this->assertDatabaseCount('notifications', 0);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $created->json('id'),
            'validation_status' => 'Draft',
        ]);
    }

    public function test_notification_insert_failure_rolls_back_payroll_submission(): void
    {
        $this->actAs('payroll_personnel');
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))->assertCreated();
        User::factory()->create(['role' => 'finance_officer', 'active' => true]);
        DB::unprepared("CREATE TRIGGER reject_notification_insert BEFORE INSERT ON notifications BEGIN SELECT RAISE(ABORT, 'test notification failure'); END");

        $this->submitPayrollSlip((int) $created->json('id'))->assertInternalServerError();

        $this->assertDatabaseCount('notifications', 0);
        $this->assertDatabaseHas('payroll_slips', [
            'id' => $created->json('id'),
            'validation_status' => 'Draft',
        ]);
    }

    public function test_finance_cannot_return_a_draft_payroll_slip(): void
    {
        $slipId = $this->createPayrollSlip('Draft');
        $this->actAs('finance_officer');

        $this->putJson("/api/payroll-slips/{$slipId}/return", [
            'category' => 'Missing information',
            'reason' => 'Please correct the source information.',
            'manual_assessments' => $this->financeAssessments('beneficiary'),
        ])->assertUnprocessable()
            ->assertJsonPath('message', 'Only submitted payroll slips can be returned for correction.');

        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Draft',
        ]);
    }

    public function test_returned_payroll_stays_returned_when_corrections_are_saved_and_can_be_resubmitted(): void
    {
        $this->actAs('payroll_personnel');
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))->assertCreated();
        $slipId = (int) $created->json('id');
        $this->submitPayrollSlip($slipId)->assertOk();

        $financeOfficer = User::factory()->create(['role' => 'finance_officer', 'active' => true]);
        $this->actingAs($financeOfficer, 'web');
        $this->putJson("/api/payroll-slips/{$slipId}/return", [
            'category' => 'Correction',
            'reason' => 'Review payroll details.',
            'manual_assessments' => $this->financeAssessments('beneficiary'),
        ])->assertOk()->assertJsonPath('validation_status', 'Returned for Correction');
        $this->assertDatabaseHas('payroll_finance_assessment_batches', [
            'payroll_slip_id' => $slipId,
            'decision' => 'returned',
        ]);
        $this->assertDatabaseHas('payroll_finance_assessments', [
            'assessment_key' => 'beneficiary',
            'result' => 'Not Matched',
        ]);

        $this->actAs('payroll_personnel');
        $returnedPayload = $this->payrollPayload('Draft', (int) $created->json('beneficiary_id'), $slipId);
        $savedCorrection = $this->putJson("/api/payroll-slips/{$slipId}", $returnedPayload)
            ->assertOk()
            ->assertJsonPath('validation_status', 'Returned for Correction');

        $resubmittedPayload = $this->payrollPayload('Submitted for Validation', (int) $created->json('beneficiary_id'), $slipId);
        $this->putJson("/api/payroll-slips/{$slipId}", $resubmittedPayload)
            ->assertOk()
            ->assertJsonPath('validation_status', 'Submitted for Validation');

        $this->assertDatabaseHas('payroll_slips', [
            'id' => $savedCorrection->json('id'),
            'validation_status' => 'Submitted for Validation',
            'approval_status' => 'Pending Approval',
        ]);
    }

    public function test_approved_payroll_is_immutable_after_the_authorized_workflow(): void
    {
        $payrollPersonnel = $this->actAs('payroll_personnel');
        $created = $this->postJson('/api/payroll-slips', $this->payrollPayload('Draft'))->assertCreated();
        $slipId = (int) $created->json('id');

        $this->submitPayrollSlip($slipId)->assertOk()
            ->assertJsonPath('validation_status', 'Submitted for Validation');

        $manager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);
        $financeOfficer = User::factory()->create(['role' => 'finance_officer', 'active' => true]);
        $this->actingAs($financeOfficer, 'web');
        $validated = $this->putJson("/api/payroll-slips/{$slipId}/validate", ['manual_assessments' => $this->financeAssessments()])->assertOk()
            ->assertJsonPath('validation_status', 'Validated')
            ->assertJsonPath('approval_status', 'Pending Manager Approval')
            ->json();
        $approvalNotice = $manager->notifications()->where('type', PayrollAwaitingApproval::class)->firstOrFail();
        $this->assertManagerPayrollApprovalNotification($manager, $validated, $financeOfficer);

        $this->actingAs($manager, 'web');
        $this->putJson("/api/payroll-slips/{$slipId}/manager-approve", [])->assertOk()
            ->assertJsonPath('approval_status', 'Approved');
        $resolvedApprovalNotice = $manager->notifications()->findOrFail($approvalNotice->id);
        $this->assertSame('Approved', $resolvedApprovalNotice->data['status']);
        $this->assertSame('Payroll Approval Completed', $resolvedApprovalNotice->data['title']);
        $this->assertNotNull($resolvedApprovalNotice->read_at);

        $updatePayload = $this->payrollPayload('Draft');
        $updatePayload['gross_amount'] = 500;
        $this->actingAs($payrollPersonnel, 'web');
        $this->putJson("/api/payroll-slips/{$slipId}", $updatePayload)->assertUnprocessable();

        $this->assertDatabaseHas('payroll_slips', [
            'id' => $slipId,
            'validation_status' => 'Validated',
            'approval_status' => 'Approved',
            'gross_amount' => '100.00',
        ]);
    }

    private function payrollPayload(string $status, ?int $existingBeneficiaryId = null, ?int $currentPayrollSlipId = null): array
    {
        $this->ensureManagerRateVersion();
        $beneficiaryCode = 'BEN-WORKFLOW-'.strtoupper(bin2hex(random_bytes(3)));
        $beneficiaryId = $existingBeneficiaryId ?? $this->createBeneficiary($beneficiaryCode);
        if ($existingBeneficiaryId === null) {
            $this->createProductionRecord($beneficiaryId);
        }
        $productionIds = DB::table('production_box_records')
            ->where('beneficiary_id', $beneficiaryId)
            ->whereBetween('production_date', ['2026-11-16', '2026-11-30'])
            ->orderBy('id')
            ->pluck('id')
            ->map(static fn (mixed $id): int => (int) $id)
            ->all();
        $classABoxes = count($productionIds);

        $productionSources = array_map(static fn (int $id): array => ['source_table' => 'production_box_records', 'id' => $id], $productionIds);
        $payload = [
            'pricing_mode' => 'manager_usd',
            'slip_no' => 'BP-WORKFLOW-'.strtoupper(bin2hex(random_bytes(3))),
            'beneficiary_id' => $beneficiaryId,
            'beneficiary_name' => 'Test Beneficiary',
            'beneficiary_code' => $existingBeneficiaryId === null
                ? $beneficiaryCode
                : DB::table('beneficiaries')->where('id', $beneficiaryId)->value(Schema::hasColumn('beneficiaries', 'code') ? 'code' : 'beneficiary_code'),
            'production_sources' => $productionSources,
            'payroll_period' => 'November 16-30, 2026',
            'class_a_boxes' => $classABoxes,
            'class_b_boxes' => 0,
            'special_boxes' => 0,
            'validation_status' => $status,
        ];

        $payload['source_eligibility_fingerprint'] = $this->sourceEligibilityFingerprint(
            $beneficiaryId,
            $payload['payroll_period'],
            $productionSources,
            $currentPayrollSlipId,
        );

        return $payload;
    }

    /** @param array<int, array{source_table: string, id: int}> $productionSources */
    private function sourceEligibilityFingerprint(
        int $beneficiaryId,
        string $payrollPeriod,
        array $productionSources,
        ?int $currentPayrollSlipId = null,
    ): string {
        $payrollPersonnel = auth('web')->user();
        if (! $payrollPersonnel instanceof User || $payrollPersonnel->getAttribute('role') !== 'payroll_personnel') {
            $payrollPersonnel = User::query()->where('role', 'payroll_personnel')->first()
                ?? User::factory()->create(['role' => 'payroll_personnel', 'active' => true]);
        }

        $previewPayload = [
            'beneficiary_id' => $beneficiaryId,
            'payroll_period' => $payrollPeriod,
            'production_sources' => $productionSources,
        ];
        if ($currentPayrollSlipId !== null) {
            $previewPayload['current_payroll_slip_id'] = $currentPayrollSlipId;
        }

        $preview = $this->actingAs($payrollPersonnel, 'web')->postJson('/api/payroll-pricing-preview', $previewPayload);
        if ($preview->getStatusCode() >= 200 && $preview->getStatusCode() < 300) {
            return (string) $preview->json('eligibility_fingerprint');
        }

        return str_repeat('0', 64);
    }

    private function submitPayrollSlip(int $payrollSlipId): TestResponse
    {
        $payrollPersonnel = User::query()->where('role', 'payroll_personnel')->firstOrFail();

        return $this->actingAs($payrollPersonnel, 'web')->putJson("/api/payroll-slips/{$payrollSlipId}/submit", [
            'source_eligibility_fingerprint' => $this->sourceEligibilityFingerprintForSlip($payrollSlipId),
        ]);
    }

    private function sourceEligibilityFingerprintForSlip(int $payrollSlipId): string
    {
        $slip = DB::table('payroll_slips')->where('id', $payrollSlipId)->first();
        $productionSources = DB::table('payroll_slip_production_sources')
            ->where('payroll_slip_id', $payrollSlipId)
            ->orderBy('id')
            ->get(['source_table', 'source_record_id'])
            ->map(static fn (object $source): array => [
                'source_table' => (string) $source->source_table,
                'id' => (int) $source->source_record_id,
            ])
            ->all();

        return $this->sourceEligibilityFingerprint(
            (int) $slip->beneficiary_id,
            (string) $slip->payroll_period,
            $productionSources,
            $payrollSlipId,
        );
    }

    private function assertManagerPayrollApprovalNotification(User $manager, array $validatedPayroll, User $financeOfficer): void
    {
        $notification = $manager->notifications()->where('type', PayrollAwaitingApproval::class)->firstOrFail();

        $this->assertSame('Payroll Awaiting Approval', $notification->data['title']);
        $this->assertSame((int) $validatedPayroll['id'], $notification->data['payroll_slip_id']);
        $this->assertSame($validatedPayroll['slip_no'], $notification->data['slip_no']);
        $this->assertSame($validatedPayroll['beneficiary_name'], $notification->data['beneficiary_name']);
        $this->assertSame($validatedPayroll['payroll_period'], $notification->data['payroll_period']);
        $this->assertSame((int) $financeOfficer->id, $notification->data['finance_officer_id']);
        $this->assertSame($financeOfficer->name, $notification->data['finance_officer_name']);
        $this->assertTrue(Carbon::parse($validatedPayroll['validated_at'])->equalTo(Carbon::parse($notification->data['validated_at'])));
        $this->assertSame('Pending Manager Approval', $notification->data['status']);
        $this->assertSame('A payroll slip is awaiting final Manager approval.', $notification->data['message']);
    }

    private function ensureManagerRateVersion(): void
    {
        if ($this->managerRateFixtureCreated) {
            return;
        }

        $manager = User::factory()->create(['role' => 'manager_admin', 'active' => true]);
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
            'change_reason' => 'Isolated payroll workflow test fixture',
            'created_at' => now(),
        ]);
        DB::table('payroll_box_rate_effective_versions')->insert([
            'effective_date' => '2026-01-01',
            'active_version_id' => $rateVersionId,
        ]);
        $this->managerRateFixtureCreated = true;
    }

    private function financeAssessments(?string $mismatchKey = null): array
    {
        return array_map(static fn (string $key): array => [
            'key' => $key,
            'result' => $key === $mismatchKey ? 'Not Matched' : 'Matched',
        ], ['beneficiary', 'production', 'classification', 'prices', 'gross', 'credits', 'labor', 'other', 'deductions', 'net']);
    }

    private function createPayrollSlip(string $status): int
    {
        $beneficiaryCode = 'BEN-WORKFLOW-'.strtoupper(bin2hex(random_bytes(3)));
        $beneficiaryId = $this->createBeneficiary($beneficiaryCode);

        return DB::table('payroll_slips')->insertGetId([
            'slip_no' => 'BP-WORKFLOW-FIXTURE-'.strtoupper(bin2hex(random_bytes(3))),
            'beneficiary_id' => $beneficiaryId,
            'beneficiary_name' => 'Test Beneficiary',
            'beneficiary_code' => $beneficiaryCode,
            'payroll_period' => 'November 16-30, 2026',
            'gross_amount' => 100,
            'total_deductions' => 0,
            'net_amount' => 100,
            'validation_status' => $status,
            'approval_status' => 'Pending Approval',
        ]);
    }

    private function createBeneficiary(string $code): int
    {
        $codeColumn = Schema::hasColumn('beneficiaries', 'code') ? 'code' : 'beneficiary_code';
        $nameColumn = Schema::hasColumn('beneficiaries', 'full_name') ? 'full_name' : 'name';
        $activeColumn = Schema::hasColumn('beneficiaries', 'is_active') ? 'is_active' : 'active';

        return DB::table('beneficiaries')->insertGetId([
            $codeColumn => $code,
            $nameColumn => 'Test Beneficiary',
            $activeColumn => true,
            'created_at' => now(),
        ]);
    }

    private function createProductionRecord(int $beneficiaryId): int
    {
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

        return $productionId;
    }

    private function actAs(string $role): User
    {
        $user = User::factory()->create(['role' => $role, 'active' => true]);
        $this->actingAs($user, 'web');

        return $user;
    }
}
