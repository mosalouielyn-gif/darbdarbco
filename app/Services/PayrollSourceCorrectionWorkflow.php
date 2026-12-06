<?php

namespace App\Services;

use App\Models\User;
use App\Notifications\PayrollProductionCorrectionRequested;
use App\Notifications\PayrollProductionSourceCorrected;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

final class PayrollSourceCorrectionWorkflow
{
    /** @var array<string, array<int, string>> */
    private const QUANTITY_COLUMNS = [
        'class_a_big_hands' => ['class_a_big_hands', 'class_a_big'],
        'class_a_small_hands' => ['class_a_small_hands', 'class_a_small'],
        'class_a_cps' => ['class_a_cps', 'class_a_cp'],
        'class_b_big_hands' => ['class_b_big_hands', 'class_b_big'],
        'class_b_small_hands' => ['class_b_small_hands', 'class_b_small'],
        'class_b_cps' => ['class_b_cps', 'class_b_cp'],
        'special_product' => ['special_product', 'special_total'],
    ];

    /**
     * Create one audited Production Clerk request for each source selected by Finance.
     *
     * @param  array<int, array{source_table: string, source_record_id: int}>  $sources
     */
    public function createRequestsForAssessment(
        int $payrollSlipId,
        int $assessmentBatchId,
        int $assessmentId,
        array $sources,
        string $financeReason,
        int $preparedBy,
        int $financeOfficerId,
        string $financeOfficerName,
    ): void {
        $this->assertSchemaAvailable();
        abort_unless(Schema::hasTable('notifications'), 503, 'Notifications are unavailable. The payroll was not returned.');

        $activeColumn = Schema::hasColumn('users', 'is_active')
            ? 'is_active'
            : (Schema::hasColumn('users', 'active') ? 'active' : null);
        abort_unless($activeColumn !== null, 503, 'User account status could not be verified. The payroll was not returned.');

        $productionClerkQuery = User::query()->select('users.*');
        if (Schema::hasColumn('users', 'role_id')
            && Schema::hasTable('roles')
            && Schema::hasColumn('roles', 'code')) {
            $productionClerkQuery->join('roles', 'roles.id', '=', 'users.role_id')
                ->where('roles.code', 'production_clerk');
        } elseif (Schema::hasColumn('users', 'role')) {
            $productionClerkQuery->where('users.role', 'production_clerk');
        } else {
            abort(503, 'User roles could not be verified. The payroll was not returned.');
        }

        $productionClerks = $productionClerkQuery->get()
            ->filter(static fn (User $user): bool => (bool) $user->getAttribute($activeColumn))
            ->values();
        abort_unless(
            $productionClerks->isNotEmpty(),
            409,
            'No active Production Clerk account is available to receive the source correction request. The payroll was not returned.',
        );

        $payrollSlip = DB::table('payroll_slips')->where('id', $payrollSlipId)->first();
        abort_if(! $payrollSlip, 404, 'Payroll slip not found.');

        foreach ($sources as $sourceIdentity) {
            $allocation = DB::table('payroll_slip_production_sources')
                ->where('payroll_slip_id', $payrollSlipId)
                ->where('source_table', $sourceIdentity['source_table'])
                ->where('source_record_id', $sourceIdentity['source_record_id'])
                ->first();
            abort_unless($allocation, 422, 'Each flagged production record must be allocated to this payroll slip.');

            $source = $this->findSource((string) $allocation->source_table, (int) $allocation->source_record_id, true);
            $quantities = $this->readQuantities((string) $allocation->source_table, $source);
            $reference = $this->sourceReference((string) $allocation->source_table, $source);
            $requestId = DB::table('payroll_source_correction_requests')->insertGetId([
                'payroll_slip_id' => $payrollSlipId,
                'assessment_batch_id' => $assessmentBatchId,
                'assessment_id' => $assessmentId,
                'allocation_id' => $allocation->id,
                'source_table' => $allocation->source_table,
                'source_record_id' => $allocation->source_record_id,
                'source_reference' => $reference,
                'prepared_by' => $preparedBy,
                'requested_by' => $financeOfficerId,
                'requested_by_name' => $financeOfficerName,
                'finance_reason' => $financeReason,
                'status' => 'awaiting_correction',
                'source_before_quantities' => json_encode($quantities, JSON_THROW_ON_ERROR),
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $notification = new PayrollProductionCorrectionRequested([
                'title' => 'Payroll Production Record Needs Correction',
                'message' => "{$reference} was flagged in payroll review {$payrollSlip->slip_no}. {$financeReason}",
                'correction_request_id' => $requestId,
                'payroll_slip_id' => $payrollSlipId,
                'slip_no' => (string) ($payrollSlip->slip_no ?? $payrollSlipId),
                'source_table' => (string) $allocation->source_table,
                'source_record_id' => (int) $allocation->source_record_id,
                'source_reference' => $reference,
                'beneficiary_name' => (string) ($payrollSlip->beneficiary_name ?? 'Beneficiary unavailable'),
                'finance_officer_name' => $financeOfficerName,
                'status' => 'awaiting_correction',
            ]);

            foreach ($productionClerks as $productionClerk) {
                $productionClerk->notify($notification);
            }
        }
    }

    /** @return array{request: object, source: array<string, mixed>} */
    public function correctionRequestForClerk(int $requestId): array
    {
        $this->assertSchemaAvailable();
        $request = DB::table('payroll_source_correction_requests as correction')
            ->join('payroll_slips as slips', 'slips.id', '=', 'correction.payroll_slip_id')
            ->where('correction.id', $requestId)
            ->first([
                'correction.*',
                'slips.slip_no',
                'slips.beneficiary_name',
                'slips.validation_status',
                'slips.approval_status',
            ]);
        abort_if(! $request, 404, 'Production correction request not found.');

        return [
            'request' => $request,
            'source' => $this->sourceForEditor((string) $request->source_table, (int) $request->source_record_id),
        ];
    }

    /**
     * Save an exact source quantity correction and notify the payroll preparer atomically.
     *
     * @param  array<string, int>  $quantities
     * @return array{request: object, source: array<string, mixed>}
     */
    public function correctSource(User $actor, int $requestId, array $quantities, string $reason): array
    {
        $this->assertSchemaAvailable();
        abort_unless(Schema::hasTable('notifications'), 503, 'Notifications are unavailable. The source record was not changed.');

        $normalizedQuantities = [];
        foreach (self::QUANTITY_COLUMNS as $category => $_columns) {
            abort_unless(array_key_exists($category, $quantities), 422, 'All seven production quantities are required.');
            $normalizedQuantities[$category] = (int) $quantities[$category];
        }

        return DB::transaction(function () use ($actor, $requestId, $normalizedQuantities, $reason): array {
            $correction = DB::table('payroll_source_correction_requests')
                ->where('id', $requestId)
                ->lockForUpdate()
                ->first();
            abort_if(! $correction, 404, 'Production correction request not found.');
            abort_unless($correction->status === 'awaiting_correction', 409, 'This production correction request is no longer open.');

            $payrollSlip = DB::table('payroll_slips')->where('id', $correction->payroll_slip_id)->lockForUpdate()->first();
            abort_if(! $payrollSlip, 404, 'Payroll slip not found.');
            abort_unless(
                ($payrollSlip->validation_status ?? null) === 'Returned for Correction'
                    && ($payrollSlip->approval_status ?? null) !== 'Approved',
                409,
                'Source records can only be corrected while the linked payroll is returned and unapproved.',
            );

            $allocation = DB::table('payroll_slip_production_sources')
                ->where('id', $correction->allocation_id)
                ->where('payroll_slip_id', $correction->payroll_slip_id)
                ->where('source_table', $correction->source_table)
                ->where('source_record_id', $correction->source_record_id)
                ->lockForUpdate()
                ->first();
            abort_unless($allocation, 409, 'The flagged production source is no longer allocated to this payroll.');
            if (Schema::hasColumn('payroll_slip_production_sources', 'settled_at')) {
                abort_if($allocation->settled_at !== null, 409, 'Settled production sources are locked.');
            }

            $source = $this->findSource((string) $correction->source_table, (int) $correction->source_record_id, true);
            $before = $this->readQuantities((string) $correction->source_table, $source);
            $recordedBefore = json_decode((string) $correction->source_before_quantities, true);
            abort_unless(
                is_array($recordedBefore) && $recordedBefore === $before,
                409,
                'The production record changed after Finance flagged it. Refresh payroll review before making another correction.',
            );
            abort_unless($before !== $normalizedQuantities, 422, 'Change at least one production quantity to complete the correction.');

            $preparedBy = $payrollSlip->prepared_by === null ? null : User::query()->find($payrollSlip->prepared_by);
            abort_unless($preparedBy, 409, 'The Payroll Personnel account responsible for this payroll could not be found.');

            $values = $this->quantityUpdateValues((string) $correction->source_table, $normalizedQuantities);
            $values['updated_at'] = now();
            DB::table((string) $correction->source_table)
                ->where('id', $correction->source_record_id)
                ->update($values);

            DB::table('payroll_source_correction_requests')->where('id', $requestId)->update([
                'source_after_quantities' => json_encode($normalizedQuantities, JSON_THROW_ON_ERROR),
                'source_correction_reason' => $reason,
                'corrected_by' => $actor->getAuthIdentifier(),
                'corrected_by_name' => (string) ($actor->getAttribute('full_name') ?? $actor->getAttribute('name')),
                'source_updated_at' => now(),
                'status' => 'source_updated',
                'updated_at' => now(),
            ]);

            $reference = (string) $correction->source_reference;
            $this->recordAudit($actor, $reference, $before, $normalizedQuantities, $reason, (int) $correction->source_record_id);
            $preparedBy->notify(new PayrollProductionSourceCorrected([
                'title' => 'Production Record Corrected',
                'message' => "{$reference} was corrected by Production Clerk. Review the returned payroll to refresh and resubmit it for Finance validation.",
                'correction_request_id' => $requestId,
                'payroll_slip_id' => (int) $payrollSlip->id,
                'slip_no' => (string) ($payrollSlip->slip_no ?? $payrollSlip->id),
                'source_reference' => $reference,
                'status' => 'Returned for Correction',
            ]));

            return [
                'request' => DB::table('payroll_source_correction_requests')->where('id', $requestId)->first(),
                'source' => $this->sourceForEditor((string) $correction->source_table, (int) $correction->source_record_id),
            ];
        });
    }

    /** @return array<int, object> */
    public function sourceUpdatedRequestsForPayroll(int $payrollSlipId): array
    {
        if (! Schema::hasTable('payroll_source_correction_requests')) {
            return [];
        }

        return DB::table('payroll_source_correction_requests')
            ->where('payroll_slip_id', $payrollSlipId)
            ->where('status', 'source_updated')
            ->orderBy('id')
            ->lockForUpdate()
            ->get()
            ->all();
    }

    public function markRequestsRefreshed(array $requestIds): void
    {
        if ($requestIds === [] || ! Schema::hasTable('payroll_source_correction_requests')) {
            return;
        }

        DB::table('payroll_source_correction_requests')->whereIn('id', $requestIds)
            ->where('status', 'source_updated')
            ->update([
                'status' => 'pending_verification',
                'payroll_refreshed_at' => now(),
                'updated_at' => now(),
            ]);
    }

    public function markPendingRequestsVerified(int $payrollSlipId): void
    {
        if (! Schema::hasTable('payroll_source_correction_requests')) {
            return;
        }

        DB::table('payroll_source_correction_requests')->where('payroll_slip_id', $payrollSlipId)
            ->where('status', 'pending_verification')
            ->update([
                'status' => 'verified',
                'verified_at' => now(),
                'updated_at' => now(),
            ]);
    }

    public function hasUnrefreshedRequests(int $payrollSlipId): bool
    {
        return Schema::hasTable('payroll_source_correction_requests')
            && DB::table('payroll_source_correction_requests')
                ->where('payroll_slip_id', $payrollSlipId)
                ->whereIn('status', ['awaiting_correction', 'source_updated'])
                ->exists();
    }

    /** @return array<int, object> */
    public function requestsForAssessment(int $assessmentId): array
    {
        if (! Schema::hasTable('payroll_source_correction_requests')) {
            return [];
        }

        return DB::table('payroll_source_correction_requests')
            ->where('assessment_id', $assessmentId)
            ->orderBy('id')
            ->get()
            ->all();
    }

    private function assertSchemaAvailable(): void
    {
        abort_unless(
            Schema::hasTable('payroll_source_correction_requests')
                && Schema::hasTable('payroll_slip_production_sources'),
            503,
            'Production record correction is unavailable until its correction tracking migration is deployed.',
        );
    }

    private function findSource(string $table, int $sourceId, bool $lockForUpdate = false): object
    {
        abort_unless(
            in_array($table, ['production_records', 'production_box_records'], true) && Schema::hasTable($table),
            409,
            'This production source type cannot be corrected in the payroll workflow.',
        );
        $query = DB::table($table)->where('id', $sourceId);
        if ($lockForUpdate) {
            $query->lockForUpdate();
        }
        $source = $query->first();
        abort_if(! $source, 404, 'Flagged production record not found.');

        return $source;
    }

    /** @return array<string, int> */
    private function readQuantities(string $table, object $source): array
    {
        $quantities = [];
        foreach (self::QUANTITY_COLUMNS as $category => $columns) {
            $column = collect($columns)->first(static fn (string $candidate): bool => Schema::hasColumn($table, $candidate));
            abort_unless($column, 503, 'The flagged production record does not have all required category quantities.');
            $quantities[$category] = (int) ($source->{$column} ?? 0);
        }

        return $quantities;
    }

    /** @param array<string, int> $quantities @return array<string, int> */
    private function quantityUpdateValues(string $table, array $quantities): array
    {
        $values = [];
        foreach (self::QUANTITY_COLUMNS as $category => $columns) {
            $column = collect($columns)->first(static fn (string $candidate): bool => Schema::hasColumn($table, $candidate));
            abort_unless($column, 503, 'The flagged production record does not have all required category quantities.');
            $values[$column] = $quantities[$category];
        }

        return $values;
    }

    /** @return array<string, mixed> */
    private function sourceForEditor(string $table, int $sourceId): array
    {
        $source = $this->findSource($table, $sourceId);
        $quantities = $this->readQuantities($table, $source);

        return [
            'id' => $sourceId,
            'source_table' => $table,
            'record_no' => $this->sourceReference($table, $source),
            'production_date' => (string) ($source->production_date ?? $source->harvest_date ?? $source->packing_date ?? ''),
            'beneficiary_id' => (int) ($source->beneficiary_id ?? 0),
            'beneficiary_name' => (string) ($source->beneficiary_name ?? ''),
            ...$quantities,
        ];
    }

    private function sourceReference(string $table, object $source): string
    {
        return (string) ($source->record_no ?? $source->production_no ?? $source->reference_no ?? "{$table} #{$source->id}");
    }

    /** @param array<string, int> $before @param array<string, int> $after */
    private function recordAudit(User $actor, string $reference, array $before, array $after, string $reason, int $sourceId): void
    {
        if (! Schema::hasTable('audit_logs')) {
            return;
        }

        $details = "Payroll source correction for {$reference} (source ID {$sourceId}); before: ".json_encode($before, JSON_THROW_ON_ERROR)
            .'; after: '.json_encode($after, JSON_THROW_ON_ERROR)."; reason: {$reason}";
        $values = [
            'module' => 'Production',
            'action' => 'Payroll Source Corrected',
        ];
        if (Schema::hasColumn('audit_logs', 'user_id')) {
            $values['user_id'] = $actor->getAuthIdentifier();
        }
        if (Schema::hasColumn('audit_logs', 'user_name')) {
            $values['user_name'] = $actor->getAttribute('full_name') ?? $actor->getAttribute('name');
        }
        if (Schema::hasColumn('audit_logs', 'description')) {
            $values['description'] = $details;
        }
        if (Schema::hasColumn('audit_logs', 'details')) {
            $values['details'] = $details;
        }
        foreach (['logged_at', 'created_at', 'updated_at'] as $timestampColumn) {
            if (Schema::hasColumn('audit_logs', $timestampColumn)) {
                $values[$timestampColumn] = now();
            }
        }

        DB::table('audit_logs')->insert($values);
    }
}
